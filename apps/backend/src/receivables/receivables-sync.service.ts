import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { Prisma, ReceivableSync } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { RealtimeService } from "../realtime/realtime.service";
import { JobsService, shortError } from "../jobs/jobs.service";
import { JobOutcome } from "../jobs/job-catalog";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { BillingService, withTimeout } from "../billing/billing.service";
import { BillingProvider } from "../billing/billing-provider";
import { FieldRulesService } from "../field-rules/field-rules.service";
import { ComputedFieldsService, execOf } from "../field-rules/computed-fields.service";
import { NormalizedReceivable, normalizeReceivables, normalizeTaxId, orderNumberOf, planSync } from "./receivable-rules";
import { QueryReceivableSyncsDto } from "./dto/receivable.dto";

/** Limite da leitura da lista do programa. */
export const RECEIVABLES_TIMEOUT_MS = 60_000;
/** Uma atualização «a correr» há mais do que isto foi interrompida (o backend parou a meio). */
export const STALE_SYNC_MS = 15 * 60_000;
/** Quantas atualizações ficam no histórico (dois meses de atualizações diárias). */
export const KEEP_SYNCS = 60;

const RECENT_FIRST: KeyField[] = [
  { field: "startedAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];

type Tx = Prisma.TransactionClient;
type Link = { companyId: string | null; contactId: string | null; billingRequestId: string | null };
const day = (v: string) => new Date(`${v}T00:00:00.000Z`);

/**
 * Atualização das dívidas a partir do programa de faturação (Fase 9g). O programa manda nos saldos: o CRM cria os
 * documentos novos, atualiza os que já tinha, dá como pagos os que deixaram de vir e reabre os que voltam. Nunca
 * aplica uma lista com erros, e uma atualização de cada vez (o trinco único na base de dados).
 */
@Injectable()
export class ReceivablesSyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly billing: BillingService,
    private readonly realtime: RealtimeService,
    private readonly rules: FieldRulesService,
    private readonly computed: ComputedFieldsService,
    jobs: JobsService,
  ) {
    jobs.handle("billing.receivables-sync", () => this.scheduled());
  }

  /** Limite da leitura (método à parte para os testes o poderem encurtar). */
  protected timeoutMs() {
    return RECEIVABLES_TIMEOUT_MS;
  }

  /** A tarefa agendada: uma atualização falhada é uma falha da tarefa. */
  async scheduled(): Promise<JobOutcome> {
    if (!this.modules.isEnabled("cobrancas")) return { summary: "Módulo desligado", idle: true };
    const provider = this.billing.configuredProvider();
    if (!provider.readReceivables) return { summary: `O programa de faturação (${provider.label}) não dá as dívidas`, idle: true };
    let r: Awaited<ReturnType<ReceivablesSyncService["view"]>>;
    try {
      r = await this.run(provider, "job", null);
    } catch (err) {
      if (err instanceof ConflictException) return { summary: "Já estava a correr uma atualização", idle: true };
      throw err;
    }
    if (r.status === "FAILED") throw new Error(r.error ?? "A atualização das dívidas falhou");
    return { summary: `${r.documents} documento(s) em aberto; ${r.created} novo(s), ${r.settled} pago(s), ${r.reopened} reaberto(s)` };
  }

  /** «Atualizar agora»: responde com a atualização já feita (falhada, se o programa falhar). */
  async syncNow(userId: string) {
    const provider = this.billing.configuredProvider();
    if (!provider.readReceivables) throw new BadRequestException(`O programa de faturação (${provider.label}) não dá as dívidas`);
    return this.run(provider, "manual", userId);
  }

  private async run(provider: BillingProvider, trigger: "manual" | "job", userId: string | null) {
    await this.releaseStale();
    let id: string;
    try {
      ({ id } = await this.prisma.receivableSync.create({ data: { provider: provider.id, trigger, requestedById: userId, runningLock: "running" }, select: { id: true } }));
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw new ConflictException("Já está a correr uma atualização das dívidas");
      throw err;
    }
    this.realtime.emit("receivables", "SYNC_STARTED");
    try {
      await this.apply(id, provider);
    } catch (err) {
      await this.prisma.receivableSync.updateMany({ where: { id, status: "RUNNING" }, data: { status: "FAILED", runningLock: null, finishedAt: new Date(), error: shortError(err) } });
    }
    await this.purge();
    this.realtime.emit("receivables", "SYNC_FINISHED");
    return this.view(id);
  }

  private async apply(id: string, provider: BillingProvider) {
    const snapshot = await withTimeout(provider.readReceivables!(), this.timeoutMs());
    if (!snapshot || !Array.isArray(snapshot.items)) throw new Error("O programa não devolveu uma lista de documentos");
    const { documents, ignored, errors } = normalizeReceivables(snapshot.items);
    if (errors.length) {
      const more = errors.length > 5 ? ` (e mais ${errors.length - 5})` : "";
      throw new Error(`A lista do programa tem erros: ${errors.slice(0, 5).join("; ")}${more}`);
    }
    const asOf = typeof snapshot.asOf === "string" && !Number.isNaN(Date.parse(snapshot.asOf)) ? new Date(snapshot.asOf) : null;
    const source = typeof snapshot.source === "string" && snapshot.source.trim() ? snapshot.source.trim().slice(0, 300) : null;
    const now = new Date();
    // Os dados do programa entram como vêm (sem as regras dos campos: o CRM não manda neles).
    const createdIds = await this.rules.withoutRules(
      async () =>
        await this.prisma.$transaction(
          async (tx) => {
            const existing = await tx.receivable.findMany({ where: { provider: provider.id }, select: { id: true, externalId: true, status: true, companyId: true, contactId: true } });
            const plan = planSync(existing, documents);
            const unlinked = new Set(existing.filter((e) => !e.companyId && !e.contactId).map((e) => e.externalId));
            const links = await this.links(tx, provider.id, [...plan.create, ...plan.update.filter((u) => unlinked.has(u.document.externalId)).map((u) => u.document)]);
            const owners = await this.owners(tx, [...links.values()]);
            const created: string[] = [];
            for (const doc of plan.create) {
              const link = links.get(doc.externalId) ?? { companyId: null, contactId: null, billingRequestId: null };
              const r = await tx.receivable.create({
                data: { provider: provider.id, ...this.programData(doc), ...link, assigneeId: owners.get(link.companyId ?? "") ?? owners.get(link.contactId ?? "") ?? null, firstSeenAt: now, lastSeenAt: now },
                select: { id: true },
              });
              created.push(r.id);
            }
            for (const u of plan.update) {
              const link = unlinked.has(u.document.externalId) ? links.get(u.document.externalId) : undefined;
              await tx.receivable.update({
                where: { id: u.id },
                data: { ...this.programData(u.document), ...(link ?? {}), status: "OPEN", settledAt: null, lastSeenAt: now },
              });
            }
            if (plan.settle.length) await tx.receivable.updateMany({ where: { id: { in: plan.settle }, status: "OPEN" }, data: { status: "SETTLED", openAmount: 0, settledAt: now } });
            const done = await tx.receivableSync.updateMany({
              where: { id, status: "RUNNING" },
              data: {
                status: "OK",
                runningLock: null,
                finishedAt: new Date(),
                programAsOf: asOf,
                source,
                documents: documents.length,
                created: plan.create.length,
                settled: plan.settle.length,
                reopened: plan.update.filter((u) => u.reopen).length,
                ignored,
              },
            });
            // Dada como interrompida entretanto: não se grava nada.
            if (done.count !== 1) throw new Error("A atualização foi dada como interrompida antes de acabar");
            return created;
          },
          { timeout: 60_000, maxWait: 15_000 },
        ),
    );
    // Os campos calculados dos documentos novos (a escrita saltou o middleware).
    for (let i = 0; i < createdIds.length; i += 500) await this.computed.recompute("RECEIVABLE", createdIds.slice(i, i + 500), "all", execOf(this.prisma));
  }

  private programData(doc: NormalizedReceivable) {
    return {
      externalId: doc.externalId,
      documentNumber: doc.documentNumber,
      issueDate: doc.issueDate ? day(doc.issueDate) : null,
      dueDate: day(doc.dueDate),
      total: doc.total,
      openAmount: doc.openAmount,
      customerName: doc.customerName,
      customerTaxId: doc.customerTaxId,
      reference: doc.reference,
    };
  }

  /**
   * O cliente de cada documento: o pedido de fatura do CRM com o mesmo id externo, senão a encomenda da referência,
   * senão a única empresa com aquele NIF. Os que não se encontram ficam sem cliente (ligam-se à mão).
   */
  private async links(tx: Tx, provider: string, docs: NormalizedReceivable[]): Promise<Map<string, Link>> {
    const out = new Map<string, Link>();
    if (docs.length === 0) return out;
    const requests = await tx.billingRequest.findMany({
      where: { provider, kind: "INVOICE", externalId: { in: docs.map((d) => d.externalId) } },
      select: { id: true, externalId: true, order: { select: { companyId: true, contactId: true } } },
    });
    const byRequest = new Map(requests.map((r) => [r.externalId!, r]));
    const numbers = [...new Set(docs.map((d) => orderNumberOf(d.reference)).filter((n): n is number => n !== null))];
    const orders = numbers.length
      ? await tx.salesOrder.findMany({ where: { number: { in: numbers } }, select: { number: true, companyId: true, contactId: true, billingRequest: { select: { id: true } } } })
      : [];
    const byOrder = new Map(orders.map((o) => [o.number, o]));
    let byTaxId: Map<string, string[]> | null = null;
    for (const d of docs) {
      const request = byRequest.get(d.externalId);
      if (request?.order) {
        out.set(d.externalId, { companyId: request.order.companyId, contactId: request.order.contactId, billingRequestId: request.id });
        continue;
      }
      const order = byOrder.get(orderNumberOf(d.reference) ?? -1);
      if (order) {
        out.set(d.externalId, { companyId: order.companyId, contactId: order.contactId, billingRequestId: order.billingRequest?.id ?? null });
        continue;
      }
      const taxId = normalizeTaxId(d.customerTaxId);
      if (!taxId) continue;
      if (!byTaxId) {
        byTaxId = new Map();
        for (const c of await tx.company.findMany({ where: { taxId: { not: null } }, select: { id: true, taxId: true } })) {
          const key = normalizeTaxId(c.taxId);
          if (key) byTaxId.set(key, [...(byTaxId.get(key) ?? []), c.id]);
        }
      }
      const companies = byTaxId.get(taxId);
      if (companies?.length === 1) out.set(d.externalId, { companyId: companies[0], contactId: null, billingRequestId: null });
    }
    return out;
  }

  /** O responsável de cada empresa e contacto ligados (para o responsável da cobrança, ao criar). */
  private async owners(tx: Tx, links: Link[]): Promise<Map<string, string>> {
    const companyIds = [...new Set(links.map((l) => l.companyId).filter((v): v is string => !!v))];
    const contactIds = [...new Set(links.map((l) => l.contactId).filter((v): v is string => !!v))];
    const out = new Map<string, string>();
    if (companyIds.length) for (const c of await tx.company.findMany({ where: { id: { in: companyIds }, ownerId: { not: null } }, select: { id: true, ownerId: true } })) out.set(c.id, c.ownerId!);
    if (contactIds.length) for (const c of await tx.contact.findMany({ where: { id: { in: contactIds }, ownerId: { not: null } }, select: { id: true, ownerId: true } })) out.set(c.id, c.ownerId!);
    return out;
  }

  /** As que ficaram «a correr» há muito (o backend parou a meio) passam a falhadas, para não prender o trinco. */
  private releaseStale() {
    const now = new Date();
    return this.prisma.receivableSync.updateMany({
      where: { status: "RUNNING", startedAt: { lt: new Date(now.getTime() - STALE_SYNC_MS) } },
      data: { status: "FAILED", runningLock: null, finishedAt: now, error: "Interrompida (o servidor parou a meio da atualização)" },
    });
  }

  /** Ficam as KEEP_SYNCS mais recentes. */
  private async purge() {
    const old = await this.prisma.receivableSync.findMany({ where: { status: { not: "RUNNING" } }, orderBy: orderByKey(RECENT_FIRST), skip: KEEP_SYNCS, select: { id: true } });
    if (old.length) await this.prisma.receivableSync.deleteMany({ where: { id: { in: old.map((r) => r.id) } } });
  }

  // ------------------------------------------------------------------------------------------------------ ler

  private include = { requestedBy: { select: { id: true, name: true } } } as const;

  private toView(r: ReceivableSync & { requestedBy: { id: string; name: string } | null }) {
    return {
      id: r.id,
      provider: r.provider,
      status: r.status,
      trigger: r.trigger,
      requestedBy: r.requestedBy,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      programAsOf: r.programAsOf,
      source: r.source,
      error: r.error,
      documents: r.documents,
      created: r.created,
      settled: r.settled,
      reopened: r.reopened,
      ignored: r.ignored,
    };
  }

  async view(id: string) {
    const r = await this.prisma.receivableSync.findUniqueOrThrow({ where: { id }, include: this.include });
    return this.toView(r);
  }

  async list(query: QueryReceivableSyncsDto) {
    const page = await readPage(RECENT_FIRST, query, (after, take) =>
      this.prisma.receivableSync.findMany({ where: after ?? {}, orderBy: orderByKey(RECENT_FIRST), take, include: this.include }),
    );
    return { ...page, items: page.items.map((r) => this.toView(r)) };
  }
}
