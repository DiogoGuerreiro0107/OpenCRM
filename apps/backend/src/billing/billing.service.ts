import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { BillingRequest, BillingRequestStatus, Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import * as path from "node:path";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { ExtensionSettingsService } from "../extensions/extension-settings.service";
import { WebhooksService } from "../webhooks/webhooks.service";
import { RealtimeService } from "../realtime/realtime.service";
import { JobsService, shortError } from "../jobs/jobs.service";
import { JobOutcome } from "../jobs/job-catalog";
import { lockedTransaction } from "../common/locked-transaction";
import { monotonicNow } from "../common/monotonic-clock";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { orderCode } from "../orders/order-code";
import { returnCode } from "../returns/return-code";
import { BillingDocumentRequest, BillingProvider, BillingRejectedError, BillingResult } from "./billing-provider";
import { buildBillingDocument, buildCreditNoteDocument, CHECK_DELAY_MS, PROVIDER_TIMEOUT_MS, retryDelayMs, STUCK_SENDING_MS } from "./billing-document";
import { SimulatedBillingProvider, SimulatedState, SimulationMode, SimulationReceivablesMode, SimulationStockMode } from "./providers/simulated";
import { DEFAULT_RECEIVABLES_FOLDER, FilesBillingProvider, FilesFormat } from "./providers/files";
import { dayIn } from "../common/time-zone";
import { DEFAULT_TIME_ZONE } from "../time-entries/time-entry-rules";
import { QueryBillingRequestsDto } from "./dto/billing.dto";

type Tx = Prisma.TransactionClient;
type OrderSummary = { id: string; number: number; status: string; company: { id: string; name: string } | null; contact: { id: string; name: string } | null };

const STATUS_LABEL: Record<BillingRequestStatus, string> = {
  PENDING: "por enviar",
  SENDING: "a enviar",
  WAITING: "à espera do número",
  UNKNOWN: "resultado incerto",
  ISSUED: "emitida",
  FAILED: "em quarentena",
};

/** Estados da encomenda em que se pode pedir a fatura. */
const BILLABLE = new Set(["CONFIRMED", "SHIPPED", "DELIVERED"]);

const RECENT_FIRST: KeyField[] = [
  { field: "createdAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];

const ORDER_FIELDS = { id: true, number: true, status: true, company: { select: { id: true, name: true } }, contact: { select: { id: true, name: true } } } as const;
/** A encomenda do pedido: a faturada ou, numa nota de crédito, a da devolução (Fase 9j1). */
const ORDER_SUMMARY = {
  order: { select: ORDER_FIELDS },
  customerReturn: { select: { id: true, number: true, order: { select: ORDER_FIELDS } } },
} as const;

/** O que se diz de cada tipo de documento nas notas e nas mensagens. */
const KIND_TEXT = { INVOICE: "Fatura", CREDIT_NOTE: "Nota de crédito" } as const;

export async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`Sem resposta em ${ms / 1000} s`)), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Pedidos de fatura ao programa de faturação (Fase 7a, docs/plano-fase-7-faturacao.md). Fila de saída: o pedido fica
 * gravado e a tarefa «billing.deliver» envia-o; um resultado incerto é sempre CONFIRMADO antes de repetir (nunca duas
 * faturas), e as recusas repetem com recuo até à quarentena.
 */
@Injectable()
export class BillingService {
  private readonly logger = new Logger("Faturação");
  /** A passagem em curso (uma de cada vez neste processo; entre processos decide o `SKIP LOCKED`). */
  private running: Promise<JobOutcome> | null = null;
  private again = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly settings: ExtensionSettingsService,
    private readonly webhooks: WebhooksService,
    private readonly realtime: RealtimeService,
    jobs: JobsService,
  ) {
    jobs.handle("billing.deliver", () => this.deliver());
  }

  // ------------------------------------------------------------------------------------------------- adaptadores

  /** Limite de cada chamada ao programa (método à parte para os testes o poderem encurtar). */
  protected providerTimeoutMs() {
    return PROVIDER_TIMEOUT_MS;
  }

  /** Os adaptadores conhecidos: o simulado e o por ficheiros (7b). */
  private provider(id: string): BillingProvider | null {
    if (id === "ficheiros") {
      const s = this.settings.get("faturacao");
      return new FilesBillingProvider({
        root: process.env.BILLING_FILES_DIR ? path.resolve(process.env.BILLING_FILES_DIR) : null,
        exportFolder: String(s.filesExportFolder ?? "saida"),
        importFolder: String(s.filesImportFolder ?? "entrada"),
        stockFolder: String(s.filesStockFolder ?? "stock"),
        receivablesFolder: String(s.filesReceivablesFolder ?? DEFAULT_RECEIVABLES_FOLDER),
        format: (s.filesFormat as FilesFormat | null) === "csv" ? "csv" : "json",
        creditNotes: s.filesCreditNotes === true,
      });
    }
    if (id === "simulado") {
      return new SimulatedBillingProvider(
        {
          read: async () => ((await this.modules.getState("faturacao")).simulated ?? {}) as SimulatedState,
          update: (change) =>
            this.modules.updateState("faturacao", (state) => {
              const next = change((state.simulated ?? {}) as SimulatedState);
              return next ? { simulated: next } : null;
            }),
        },
        () => (this.settings.get("faturacao").simulation as SimulationMode | null) ?? "issue",
        {
          // A simulação do stock parte do stock do CRM (Fase 7c).
          crmStock: async () =>
            (await this.prisma.product.findMany({ where: { tracksStock: true }, select: { sku: true, stockOnHand: true } })).map((p) => ({ sku: p.sku, quantity: Number(p.stockOnHand) })),
          mode: () => ((this.settings.get("faturacao").simulationStock as SimulationStockMode | null) === "same" ? "same" : "differences"),
        },
        {
          // As dívidas da simulação partem das faturas que o simulado emitiu (Fase 9g).
          issued: async () => {
            const rows = await this.prisma.billingRequest.findMany({
              where: { provider: "simulado", kind: "INVOICE", status: "ISSUED", externalId: { not: null } },
              orderBy: [{ issuedAt: "asc" }, { id: "asc" }],
              select: { externalId: true, documentNumber: true, issuedAt: true, payload: true },
            });
            return rows.map((r) => {
              const doc = r.payload as unknown as BillingDocumentRequest;
              return {
                externalId: r.externalId!,
                number: r.documentNumber ?? r.externalId!,
                issueDate: dayIn(r.issuedAt ?? new Date(), DEFAULT_TIME_ZONE),
                total: Number(doc?.totals?.total ?? 0),
                customerTaxId: doc?.customer?.taxId ?? null,
                customerName: doc?.customer?.name ?? null,
                reference: doc?.reference ?? null,
              };
            });
          },
          mode: () => ((this.settings.get("faturacao").simulationReceivables as SimulationReceivablesMode | null) === "paid" ? "paid" : "debts"),
          today: () => dayIn(new Date(), DEFAULT_TIME_ZONE),
        },
      );
    }
    return null;
  }

  /** O programa configurado (também para a comparação do stock, Fase 7c). */
  configuredProvider() {
    const id = String(this.settings.get("faturacao").provider ?? "simulado");
    const provider = this.provider(id);
    if (!provider) throw new BadRequestException(`Programa de faturação desconhecido: ${id}`);
    return provider;
  }

  async testConnection() {
    const provider = this.configuredProvider();
    try {
      return { provider: provider.label, ...(await withTimeout(provider.testConnection(), this.providerTimeoutMs())) };
    } catch (err) {
      return { provider: provider.label, ok: false, message: shortError(err) };
    }
  }

  // ------------------------------------------------------------------------------------------------------ pedir

  private note(tx: Tx | PrismaService, orderId: string, description: string, userId: string) {
    return tx.timelineEvent.create({ data: { entityType: "ORDER", entityId: orderId, type: "SYSTEM", description, userId, createdAt: monotonicNow() } });
  }

  /**
   * Uma nota sobre um pedido: na encomenda (fatura) ou na devolução e na encomenda dela (nota de crédito, Fase 9j1).
   * Devolve a encomenda e a devolução, para quem precisar.
   */
  private async noteFor(tx: Tx | PrismaService, req: Pick<BillingRequest, "orderId" | "returnId">, description: string, userId: string) {
    if (req.orderId) {
      await this.note(tx, req.orderId, description, userId);
      return { orderId: req.orderId, ret: null };
    }
    const ret = await tx.customerReturn.findUniqueOrThrow({ where: { id: req.returnId! }, select: { id: true, number: true, orderId: true } });
    await tx.timelineEvent.create({ data: { entityType: "CUSTOMER_RETURN", entityId: ret.id, type: "SYSTEM", description, userId, createdAt: monotonicNow() } });
    await this.note(tx, ret.orderId, `${returnCode(ret.number)}: ${description.charAt(0).toLowerCase()}${description.slice(1)}`, userId);
    return { orderId: ret.orderId, ret };
  }

  /** Pede a fatura de uma encomenda: grava o pedido (fotografia da encomenda) e põe-o na fila. Um por encomenda. */
  async request(orderId: string, userId: string) {
    const provider = this.configuredProvider();
    const created = await lockedTransaction(this.prisma, async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "SalesOrder" WHERE "id" = ${orderId} FOR UPDATE`;
      if (!locked) throw new NotFoundException("Encomenda não encontrada");
      const order = await tx.salesOrder.findUniqueOrThrow({
        where: { id: orderId },
        include: {
          company: { select: { name: true, legalName: true, taxId: true, email: true, address: true, postalCode: true, city: true, country: true } },
          contact: { select: { name: true, email: true } },
          lines: { orderBy: [{ position: "asc" }, { id: "asc" }] },
          billingRequest: { select: { id: true } },
        },
      });
      if (order.billingRequest) throw new ConflictException("Já foi pedida a fatura desta encomenda");
      if (!BILLABLE.has(order.status)) throw new ConflictException("Só se pede a fatura de uma encomenda confirmada, enviada ou entregue");
      if (order.lines.length === 0) throw new BadRequestException("A encomenda não tem linhas");
      const id = randomUUID();
      const idempotencyKey = `crm-${id}`;
      const payload = buildBillingDocument(
        {
          code: orderCode(order.number),
          customerReference: order.customerReference,
          deliveryAddress: order.deliveryAddress,
          notes: order.notes,
          subtotal: Number(order.subtotal),
          vatTotal: Number(order.vatTotal),
          total: Number(order.total),
          company: order.company,
          contact: order.contact,
          lines: order.lines.map((l) => ({
            sku: l.sku,
            description: l.description,
            quantity: Number(l.quantity),
            unitPrice: Number(l.unitPrice),
            discountPct: Number(l.discountPct),
            vatRate: Number(l.vatRate),
            lineTotal: Number(l.lineTotal),
          })),
        },
        idempotencyKey,
      );
      const row = await tx.billingRequest.create({
        data: { id, orderId, provider: provider.id, idempotencyKey, payload: payload as unknown as Prisma.InputJsonValue, requestedById: userId },
      });
      await this.note(tx, orderId, `Fatura pedida ao programa de faturação (${provider.label})${payload.customer.taxId ? "" : " — cliente sem NIF"}`, userId);
      return row;
    });
    // Primeira tentativa logo, fora do pedido (a tarefa de minuto a minuto apanha-o se esta falhar).
    setImmediate(() => void this.deliver().catch((err: Error) => this.logger.error(`Envio imediato: ${err.message}`)));
    return this.view(created.id);
  }

  /**
   * Pede a nota de crédito de uma devolução recebida (Fase 9j1): uma por devolução, só com a fatura da encomenda
   * emitida. O cliente vem da fotografia do pedido da fatura (o mesmo que foi faturado); as linhas são as devolvidas,
   * com os preços da encomenda. Segue pela mesma fila das faturas.
   */
  async requestCreditNote(returnId: string, userId: string) {
    if (!this.modules.isEnabled("devolucoes")) throw new NotFoundException("Devolução não encontrada");
    const provider = this.configuredProvider();
    if (provider.creditNotes !== true) {
      throw new ConflictException(`O programa de faturação (${provider.label}) não está preparado para notas de crédito: pede-a no programa`);
    }
    const created = await lockedTransaction(this.prisma, async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "CustomerReturn" WHERE "id" = ${returnId} FOR UPDATE`;
      if (!locked) throw new NotFoundException("Devolução não encontrada");
      const ret = await tx.customerReturn.findUniqueOrThrow({
        where: { id: returnId },
        include: {
          order: { select: { id: true, number: true, billingRequest: true } },
          lines: { include: { orderLine: true }, orderBy: [{ orderLine: { position: "asc" } }, { id: "asc" }] },
          creditRequest: { select: { id: true } },
        },
      });
      if (ret.creditRequest) throw new ConflictException("Já foi pedida a nota de crédito desta devolução");
      if (ret.status !== "RECEIVED") throw new ConflictException("Só se pede a nota de crédito de uma devolução recebida");
      const invoice = ret.order.billingRequest;
      if (!invoice) throw new ConflictException("A encomenda não tem fatura pedida pelo CRM: não há nada a creditar aqui");
      if (invoice.status !== "ISSUED" || !invoice.documentNumber) throw new ConflictException("A fatura da encomenda ainda não foi emitida");
      const id = randomUUID();
      const idempotencyKey = `crm-${id}`;
      const code = returnCode(ret.number);
      const payload = buildCreditNoteDocument({
        returnCode: code,
        orderCode: orderCode(ret.order.number),
        reason: ret.reason,
        invoice: invoice.payload as unknown as BillingDocumentRequest,
        related: { number: invoice.documentNumber, externalId: invoice.externalId },
        lines: ret.lines.map((l) => ({
          sku: l.orderLine.sku,
          description: l.orderLine.description,
          quantity: Number(l.quantity),
          unitPrice: Number(l.orderLine.unitPrice),
          discountPct: Number(l.orderLine.discountPct),
          vatRate: Number(l.orderLine.vatRate),
        })),
        idempotencyKey,
      });
      const row = await tx.billingRequest.create({
        data: { id, kind: "CREDIT_NOTE", returnId, provider: provider.id, idempotencyKey, payload: payload as unknown as Prisma.InputJsonValue, requestedById: userId },
      });
      await this.noteFor(tx, row, `Nota de crédito pedida ao programa de faturação (${provider.label}), sobre a fatura ${invoice.documentNumber}`, userId);
      return row;
    });
    this.realtime.emit("returns", "CHANGED");
    setImmediate(() => void this.deliver().catch((err: Error) => this.logger.error(`Envio imediato: ${err.message}`)));
    return this.view(created.id);
  }

  /** «Tentar de novo» um pedido em quarentena: volta à fila, com a contagem das recusas a zero. */
  async retry(id: string, userId: string) {
    const req = await this.prisma.billingRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException("Pedido de fatura não encontrado");
    const updated = await this.prisma.billingRequest.updateMany({ where: { id, status: "FAILED" }, data: { status: "PENDING", attempts: 0, nextAttemptAt: new Date() } });
    if (updated.count !== 1) throw new ConflictException(`O pedido está ${STATUS_LABEL[req.status]}: só se repete um em quarentena`);
    await this.noteFor(this.prisma, req, req.kind === "CREDIT_NOTE" ? "Pedido de nota de crédito posto de novo na fila" : "Pedido de fatura posto de novo na fila", userId);
    setImmediate(() => void this.deliver().catch((err: Error) => this.logger.error(`Envio imediato: ${err.message}`)));
    return this.view(id);
  }

  // ----------------------------------------------------------------------------------------------------- enviar

  /**
   * Uma passagem da fila (tarefa «billing.deliver»): reserva os pedidos cuja hora chegou (uma só passagem pega em cada
   * um) e envia os por enviar ou confirma os incertos e os à espera do número. Um «a enviar» parado há muito (o backend
   * parou a meio) é confirmado, nunca reenviado às cegas.
   */
  deliver(): Promise<JobOutcome> {
    // Pedidos de passagem enquanto uma corre juntam-se: no fim, mais uma passagem apanha o que chegou entretanto.
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        let outcome: JobOutcome;
        do {
          this.again = false;
          outcome = await this.deliverOnce();
        } while (this.again);
        return outcome;
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private async deliverOnce(): Promise<JobOutcome> {
    if (!this.modules.isEnabled("faturacao")) return { summary: "Módulo desligado", idle: true };
    const now = new Date();
    const stuck = new Date(now.getTime() - STUCK_SENDING_MS);
    const claimed = await lockedTransaction(this.prisma, async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string; status: BillingRequestStatus }>>`
        SELECT "id", "status" FROM "BillingRequest"
        WHERE ("status" IN ('PENDING', 'UNKNOWN', 'WAITING') AND "nextAttemptAt" <= ${now})
           OR ("status" = 'SENDING' AND "updatedAt" < ${stuck})
        ORDER BY "nextAttemptAt" ASC, "id" ASC
        LIMIT 20
        FOR UPDATE SKIP LOCKED`;
      if (rows.length) await tx.billingRequest.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { status: "SENDING" } });
      return rows;
    });
    const counts = { issued: 0, waiting: 0, retry: 0, unknown: 0, failed: 0 };
    for (const { id, status } of claimed) {
      const outcome = await this.process(id, status === "SENDING" ? "UNKNOWN" : status);
      counts[outcome]++;
    }
    if (claimed.length) this.realtime.emit("billing", "delivered");
    const parts = [
      counts.issued && `${counts.issued} emitida(s)`,
      counts.waiting && `${counts.waiting} à espera do número`,
      counts.retry && `${counts.retry} a repetir`,
      counts.unknown && `${counts.unknown} incerto(s)`,
      counts.failed && `${counts.failed} em quarentena`,
    ].filter(Boolean);
    return { summary: parts.length ? parts.join(", ") : "Nada a enviar", idle: claimed.length === 0 };
  }

  private async process(id: string, previous: BillingRequestStatus): Promise<"issued" | "waiting" | "retry" | "unknown" | "failed"> {
    const req = await this.prisma.billingRequest.findUniqueOrThrow({ where: { id } });
    const provider = this.provider(req.provider);
    if (!provider) {
      await this.update(id, { status: "FAILED", lastError: `Programa de faturação desconhecido: ${req.provider}` });
      return "failed";
    }
    const timeout = this.providerTimeoutMs();
    if (previous === "PENDING") {
      try {
        return await this.apply(req, await withTimeout(provider.sendDocument(req.payload as unknown as BillingDocumentRequest), timeout));
      } catch (err) {
        if (err instanceof BillingRejectedError) return this.rejected(req, shortError(err));
        // Pode ter chegado ao programa: confirma-se antes de repetir.
        await this.update(id, { status: "UNKNOWN", lastError: `Resultado incerto: ${shortError(err)}`, nextAttemptAt: new Date(Date.now() + CHECK_DELAY_MS) });
        return "unknown";
      }
    }
    try {
      const check = await withTimeout(provider.checkDocument(req.idempotencyKey), timeout);
      if (check.status === "NOT_FOUND") {
        // O programa não o tem: é seguro enviar (com a mesma chave).
        await this.update(id, { status: "PENDING", nextAttemptAt: new Date() });
        return "retry";
      }
      if (check.status === "REJECTED") return this.rejected(req, check.reason);
      return await this.apply(req, check);
    } catch (err) {
      await this.update(id, { status: previous, lastError: `Não foi possível confirmar: ${shortError(err)}`, nextAttemptAt: new Date(Date.now() + 5 * CHECK_DELAY_MS) });
      return previous === "WAITING" ? "waiting" : "unknown";
    }
  }

  /** Uma recusa definitiva (no envio ou confirmada depois): conta, recua e, à última, quarentena. */
  private async rejected(req: BillingRequest, reason: string): Promise<"retry" | "failed"> {
    const attempts = req.attempts + 1;
    const delay = retryDelayMs(attempts);
    if (delay === null) {
      await this.update(req.id, { status: "FAILED", attempts, lastError: reason });
      return "failed";
    }
    await this.update(req.id, { status: "PENDING", attempts, lastError: reason, nextAttemptAt: new Date(Date.now() + delay) });
    return "retry";
  }

  private update(id: string, data: Prisma.BillingRequestUpdateInput) {
    return this.prisma.billingRequest.update({ where: { id }, data });
  }

  private async apply(req: BillingRequest, result: BillingResult): Promise<"issued" | "waiting"> {
    if (result.status === "ACCEPTED") {
      await this.update(req.id, { status: "WAITING", lastError: null, nextAttemptAt: new Date(Date.now() + CHECK_DELAY_MS) });
      return "waiting";
    }
    const issuedAt = result.issuedAt ? new Date(result.issuedAt) : new Date();
    if (req.kind === "CREDIT_NOTE") return this.applyCreditNote(req, result, issuedAt);
    const orderId = req.orderId!;
    const order = await this.prisma.$transaction(async (tx) => {
      await tx.billingRequest.update({ where: { id: req.id }, data: { status: "ISSUED", externalId: result.externalId, documentNumber: result.number, issuedAt, lastError: null } });
      await tx.externalLink.createMany({
        data: [{ provider: `billing:${req.provider}`, entityType: "order", entityId: orderId, externalId: result.number }],
        skipDuplicates: true,
      });
      const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { id: true, number: true, createdById: true, companyId: true, contactId: true, total: true } });
      const userId = req.requestedById ?? order.createdById;
      if (userId) await this.note(tx, orderId, `Fatura ${result.number} emitida no programa de faturação`, userId);
      return order;
    });
    this.webhooks.trigger("order.invoiced", {
      orderId: order.id,
      code: orderCode(order.number),
      companyId: order.companyId,
      contactId: order.contactId,
      total: Number(order.total),
      provider: req.provider,
      documentNumber: result.number,
      externalId: result.externalId,
    });
    return "issued";
  }

  /** A nota de crédito emitida (Fase 9j1): o número fica no pedido, as notas na devolução e na encomenda, e o webhook. */
  private async applyCreditNote(req: BillingRequest, result: Extract<BillingResult, { status: "ISSUED" }>, issuedAt: Date): Promise<"issued"> {
    const payload = req.payload as unknown as BillingDocumentRequest;
    const ret = await this.prisma.$transaction(async (tx) => {
      await tx.billingRequest.update({ where: { id: req.id }, data: { status: "ISSUED", externalId: result.externalId, documentNumber: result.number, issuedAt, lastError: null } });
      await tx.externalLink.createMany({
        data: [{ provider: `billing:${req.provider}`, entityType: "return", entityId: req.returnId!, externalId: result.number }],
        skipDuplicates: true,
      });
      const ret = await tx.customerReturn.findUniqueOrThrow({
        where: { id: req.returnId! },
        select: { id: true, number: true, createdById: true, order: { select: { id: true, number: true, companyId: true, contactId: true } } },
      });
      const userId = req.requestedById ?? ret.createdById;
      if (userId) await this.noteFor(tx, req, `Nota de crédito ${result.number} emitida no programa de faturação`, userId);
      return ret;
    });
    this.webhooks.trigger("return.credited", {
      returnId: ret.id,
      code: returnCode(ret.number),
      orderId: ret.order.id,
      orderCode: orderCode(ret.order.number),
      companyId: ret.order.companyId,
      contactId: ret.order.contactId,
      total: payload.totals.total,
      provider: req.provider,
      documentNumber: result.number,
      externalId: result.externalId,
      invoiceNumber: payload.relatedDocument?.number ?? null,
    });
    this.realtime.emit("returns", "CHANGED");
    return "issued";
  }

  // ------------------------------------------------------------------------------------------------------ ler

  private toView(
    r: BillingRequest & {
      order: OrderSummary | null;
      customerReturn: { id: string; number: number; order: OrderSummary } | null;
      requestedBy: { id: string; name: string } | null;
    },
  ) {
    const payload = r.payload as unknown as BillingDocumentRequest;
    const order = (r.order ?? r.customerReturn?.order)!;
    return {
      id: r.id,
      kind: r.kind,
      order: { id: order.id, code: orderCode(order.number), status: order.status, customer: order.company?.name ?? order.contact?.name ?? null },
      return: r.customerReturn ? { id: r.customerReturn.id, code: returnCode(r.customerReturn.number) } : null,
      relatedDocument: payload.relatedDocument?.number ?? null,
      provider: r.provider,
      status: r.status,
      attempts: r.attempts,
      nextAttemptAt: r.nextAttemptAt,
      lastError: r.lastError,
      externalId: r.externalId,
      documentNumber: r.documentNumber,
      issuedAt: r.issuedAt,
      total: payload.totals.total,
      customerTaxId: payload.customer.taxId,
      requestedBy: r.requestedBy,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  private include = { ...ORDER_SUMMARY, requestedBy: { select: { id: true, name: true } } } as const;

  async view(id: string) {
    const r = await this.prisma.billingRequest.findUnique({ where: { id }, include: this.include });
    if (!r) throw new NotFoundException("Pedido de fatura não encontrado");
    return this.toView(r);
  }

  async forOrder(orderId: string) {
    const r = await this.prisma.billingRequest.findUnique({ where: { orderId }, include: this.include });
    return r ? this.toView(r) : null;
  }

  /** O pedido da nota de crédito de uma devolução (ou null), Fase 9j1. */
  async forReturn(returnId: string) {
    const r = await this.prisma.billingRequest.findUnique({ where: { returnId }, include: this.include });
    return r ? this.toView(r) : null;
  }

  async list(query: QueryBillingRequestsDto) {
    const where: Prisma.BillingRequestWhereInput = { ...(query.status ? { status: query.status } : {}), ...(query.kind ? { kind: query.kind } : {}) };
    const page = await readPage(RECENT_FIRST, query, (after, take) =>
      this.prisma.billingRequest.findMany({ where: after ? { AND: [where, after] } : where, orderBy: orderByKey(RECENT_FIRST), take, include: this.include }),
    );
    return { ...page, items: page.items.map((r) => this.toView(r)) };
  }
}
