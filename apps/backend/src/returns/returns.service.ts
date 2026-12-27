import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { CustomerReturnStatus, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { RealtimeService } from "../realtime/realtime.service";
import { WebhooksService } from "../webhooks/webhooks.service";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { lockedTransaction } from "../common/locked-transaction";
import { monotonicNow } from "../common/monotonic-clock";
import { recordMovement } from "../stock/stock.service";
import { allocateWaiting, lockProducts, reservationText } from "../stock/reservations";
import { orderCode } from "../orders/order-code";
import { OrderPreparationService } from "../orders/order-preparation.service";
import { returnCode } from "./return-code";
import { supplierReturnCode } from "../supplier-returns/supplier-return-code";
import { CancelReturnDto, CreateReturnDto, QueryReturnsDto, ReceiveReturnDto, UpdateReturnDto } from "./dto/return.dto";

export const RETURNS_MODULE = "devolucoes";
/** Origem dos movimentos de stock lançados pelas devoluções. */
export const CUSTOMER_RETURN_SOURCE = "CUSTOMER_RETURN";

type Tx = Prisma.TransactionClient;

const STATUS_LABEL: Record<CustomerReturnStatus, string> = { REQUESTED: "pedida", RECEIVED: "recebida", CANCELLED: "cancelada" };
/** Estados da encomenda em que se devolve (com alguma coisa enviada). */
const RETURNABLE = new Set(["CONFIRMED", "SHIPPED", "DELIVERED"]);

const RECENT_FIRST: KeyField[] = [
  { field: "createdAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];

const round2 = (n: number) => Math.round(n * 100) / 100;
const pt = (n: number) => n.toLocaleString("pt-PT", { maximumFractionDigits: 2 });

const ORDER_SELECT = {
  id: true,
  number: true,
  status: true,
  companyId: true,
  contactId: true,
  company: { select: { id: true, name: true } },
  contact: { select: { id: true, name: true } },
} as const;

const CREDIT_SELECT = { id: true, status: true, documentNumber: true, lastError: true, issuedAt: true } as const;

const LIST_INCLUDE = {
  order: { select: ORDER_SELECT },
  lines: { select: { quantity: true } },
  creditRequest: { select: CREDIT_SELECT },
} as const;

const DETAIL_INCLUDE = {
  order: { select: { ...ORDER_SELECT, billingRequest: { select: { status: true, documentNumber: true } } } },
  lines: {
    include: {
      orderLine: { select: { id: true, position: true, productId: true, sku: true, description: true, quantity: true, shippedQuantity: true, unitPrice: true, discountPct: true, vatRate: true } },
      // O que seguiu para o fornecedor (Fase 9j2).
      supplierLines: { select: { quantity: true, outcome: true, supplierReturn: { select: { id: true, number: true, status: true } } }, orderBy: { supplierReturn: { number: "asc" } } },
    },
    orderBy: [{ orderLine: { position: "asc" } }, { id: "asc" }],
  },
  creditRequest: { select: CREDIT_SELECT },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.CustomerReturnInclude;

type OrderRow = Prisma.SalesOrderGetPayload<{ select: typeof ORDER_SELECT }>;

/**
 * Devoluções de clientes (Fase 9j1, docs/plano-fase-9-extras.md): sobre o que foi enviado numa encomenda. Pedida →
 * recebida (o que volta ao stock dá entrada `RETURN`) ou cancelada. A nota de crédito pede-se à faturação
 * (`BillingService.requestCreditNote`). O devolvido fica em `SalesOrderLine.returnedQuantity`, com um CHECK que
 * impede devolver mais do que saiu.
 *
 * Bloqueios pela ordem das encomendas (6b): devolução → encomenda → produtos (por id) → linhas.
 */
@Injectable()
export class ReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly realtime: RealtimeService,
    private readonly webhooks: WebhooksService,
    private readonly preparation: OrderPreparationService,
  ) {}

  private customer(o: OrderRow) {
    return o.company?.name ?? o.contact?.name ?? null;
  }

  private orderView(o: OrderRow) {
    return { id: o.id, code: orderCode(o.number), status: o.status, customer: this.customer(o), company: o.company, contact: o.contact };
  }

  private creditView(c: Prisma.BillingRequestGetPayload<{ select: typeof CREDIT_SELECT }> | null) {
    return c ? { id: c.id, status: c.status, documentNumber: c.documentNumber, lastError: c.lastError, issuedAt: c.issuedAt } : null;
  }

  private notes(tx: Tx, ret: { id: string; number: number; orderId: string }, description: string, userId: string, orderText?: string) {
    return Promise.all([
      tx.timelineEvent.create({ data: { entityType: "CUSTOMER_RETURN", entityId: ret.id, type: "SYSTEM", description, userId, createdAt: monotonicNow() } }),
      tx.timelineEvent.create({
        data: { entityType: "ORDER", entityId: ret.orderId, type: "SYSTEM", description: `Devolução ${returnCode(ret.number)}: ${orderText ?? description}`, userId, createdAt: monotonicNow() },
      }),
    ]);
  }

  private changed() {
    this.realtime.emit("returns", "CHANGED");
  }

  // ------------------------------------------------------------------------------------------------------ ler

  async list(query: QueryReturnsDto) {
    const where: Prisma.CustomerReturnWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.orderId) where.orderId = query.orderId;
    const term = query.search?.trim();
    if (term) {
      const ret = /^(?:dv-?)?0*(\d{1,9})$/i.exec(term);
      const order = /^en-?0*(\d{1,9})$/i.exec(term);
      const contains = { contains: term, mode: "insensitive" as const };
      where.OR = [
        ...(ret ? [{ number: Number(ret[1]) }] : []),
        ...(order ? [{ order: { number: Number(order[1]) } }] : []),
        { reason: contains },
        { order: { company: { name: contains } } },
        { order: { contact: { name: contains } } },
      ];
    }
    const page = await readPage(RECENT_FIRST, query, (after, take) =>
      this.prisma.customerReturn.findMany({ where: after ? { AND: [where, after] } : where, orderBy: orderByKey(RECENT_FIRST), take, include: LIST_INCLUDE }),
    );
    return {
      ...page,
      items: page.items.map((r) => ({
        id: r.id,
        code: returnCode(r.number),
        status: r.status,
        reason: r.reason,
        order: this.orderView(r.order),
        lineCount: r.lines.length,
        quantity: round2(r.lines.reduce((s, l) => s + Number(l.quantity), 0)),
        requestedAt: r.requestedAt,
        receivedAt: r.receivedAt,
        cancelledAt: r.cancelledAt,
        credit: this.creditView(r.creditRequest),
        createdAt: r.createdAt,
      })),
    };
  }

  async findOne(id: string) {
    const r = await this.prisma.customerReturn.findUnique({ where: { id }, include: DETAIL_INCLUDE });
    if (!r) throw new NotFoundException("Devolução não encontrada");
    const invoice = r.order.billingRequest;
    return {
      id: r.id,
      code: returnCode(r.number),
      status: r.status,
      reason: r.reason,
      notes: r.notes,
      order: { ...this.orderView(r.order), companyId: r.order.companyId, contactId: r.order.contactId, invoice: invoice ? { status: invoice.status, documentNumber: invoice.documentNumber } : null },
      lines: r.lines.map((l) => ({
        id: l.id,
        orderLineId: l.orderLineId,
        productId: l.orderLine.productId,
        sku: l.orderLine.sku,
        description: l.orderLine.description,
        quantity: Number(l.quantity),
        restock: l.restock,
        supplierQuantity: Number(l.supplierQty),
        supplierReturns: l.supplierLines.map((s) => ({ id: s.supplierReturn.id, code: supplierReturnCode(s.supplierReturn.number), status: s.supplierReturn.status, quantity: Number(s.quantity), outcome: s.outcome })),
        unitPrice: Number(l.orderLine.unitPrice),
        discountPct: Number(l.orderLine.discountPct),
        vatRate: Number(l.orderLine.vatRate),
      })),
      requestedAt: r.requestedAt,
      receivedAt: r.receivedAt,
      cancelledAt: r.cancelledAt,
      cancelReason: r.cancelReason,
      credit: this.creditView(r.creditRequest),
      createdBy: r.createdBy,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  // ---------------------------------------------------------------------------------------------------- escrever

  private async lockReturn(tx: Tx, id: string) {
    const [row] = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "CustomerReturn" WHERE "id" = ${id} FOR UPDATE`;
    if (!row) throw new NotFoundException("Devolução não encontrada");
    return tx.customerReturn.findUniqueOrThrow({ where: { id }, include: { lines: { include: { orderLine: true }, orderBy: [{ orderLine: { position: "asc" } }, { id: "asc" }] } } });
  }

  private async lockOrder(tx: Tx, id: string) {
    const [row] = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "SalesOrder" WHERE "id" = ${id} FOR UPDATE`;
    return row ?? null;
  }

  /** Cria a devolução: por linha, até ao que saiu menos o já devolvido (o CHECK da base garante o mesmo). */
  async create(dto: CreateReturnDto, userId: string) {
    const ids = dto.lines.map((l) => l.orderLineId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException("Cada linha aparece uma vez na devolução");
    const notes = dto.notes?.trim() || null;
    const id = await lockedTransaction(this.prisma, async (tx) => {
      if (!(await this.lockOrder(tx, dto.orderId))) throw new NotFoundException("Encomenda não encontrada");
      const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: dto.orderId }, select: { id: true, number: true, status: true } });
      if (!RETURNABLE.has(order.status)) throw new ConflictException("Só se devolve o que saiu de uma encomenda confirmada, enviada ou entregue");
      const lines = await tx.salesOrderLine.findMany({ where: { orderId: order.id, id: { in: ids } } });
      if (lines.length !== ids.length) throw new BadRequestException("Essa linha não é desta encomenda");
      const byId = new Map(lines.map((l) => [l.id, l]));
      const items: string[] = [];
      for (const r of dto.lines) {
        const line = byId.get(r.orderLineId)!;
        const left = round2(Number(line.shippedQuantity) - Number(line.returnedQuantity));
        if (r.quantity > left) {
          throw new BadRequestException(
            left > 0 ? `${line.description}: só se podem devolver ${pt(left)}` : Number(line.shippedQuantity) > 0 ? `${line.description}: já foi devolvido tudo o que saiu` : `${line.description}: ainda não saiu nada`,
          );
        }
      }
      const created = await tx.customerReturn.create({
        data: {
          orderId: order.id,
          reason: dto.reason,
          notes,
          createdById: userId,
          lines: { create: dto.lines.map((l) => ({ orderLineId: l.orderLineId, quantity: l.quantity })) },
        },
        select: { id: true, number: true, orderId: true },
      });
      for (const r of dto.lines) {
        await tx.salesOrderLine.update({ where: { id: r.orderLineId }, data: { returnedQuantity: { increment: r.quantity } } });
        items.push(reservationText(r.quantity, byId.get(r.orderLineId)!));
      }
      await this.notes(tx, created, `Devolução pedida: ${items.join("; ")} — ${dto.reason}`, userId, `pedida (${items.join("; ")}) — ${dto.reason}`);
      return created.id;
    });
    this.changed();
    return this.findOne(id);
  }

  /** Muda o motivo e as observações (não de uma cancelada). */
  async update(id: string, dto: UpdateReturnDto) {
    await lockedTransaction(this.prisma, async (tx) => {
      const ret = await this.lockReturn(tx, id);
      if (ret.status === "CANCELLED") throw new ConflictException("A devolução está cancelada: já não se altera");
      const data: Prisma.CustomerReturnUpdateInput = {};
      if (dto.reason !== undefined) data.reason = dto.reason;
      if (dto.notes !== undefined) data.notes = dto.notes?.trim() || null;
      if (Object.keys(data).length) await tx.customerReturn.update({ where: { id }, data });
    });
    this.changed();
    return this.findOne(id);
  }

  /**
   * Recebe a devolução (toda): por linha, se volta ao stock (por omissão sim). As que voltam, de produtos que
   * controlam stock e com o módulo «Stock» ligado, dão entrada `RETURN`; o que entra serve as encomendas à espera.
   */
  async receive(id: string, dto: ReceiveReturnDto, userId: string) {
    const choices = dto.lines ?? [];
    const chosen = new Map(choices.map((l) => [l.lineId, l.restock]));
    if (chosen.size !== choices.length) throw new BadRequestException("Cada linha aparece uma vez na receção");
    const note = dto.note?.trim() || null;
    const result = await lockedTransaction(this.prisma, async (tx) => {
      const ret = await this.lockReturn(tx, id);
      if (ret.status !== "REQUESTED") throw new ConflictException(`A devolução está ${STATUS_LABEL[ret.status]}: só se recebe uma pedida`);
      const own = new Set(ret.lines.map((l) => l.id));
      if (choices.some((c) => !own.has(c.lineId))) throw new BadRequestException("Essa linha não é desta devolução");
      const stockOn = this.modules.isEnabled("stock");
      const products = stockOn ? await lockProducts(tx, ret.lines.map((l) => l.orderLine.productId)) : new Map();
      const code = returnCode(ret.number);
      const back: string[] = [];
      const kept: string[] = [];
      const entered: string[] = [];
      const restocked = new Set<string>();
      for (const line of ret.lines) {
        const restock = chosen.get(line.id) ?? true;
        const quantity = Number(line.quantity);
        await tx.customerReturnLine.update({ where: { id: line.id }, data: { restock } });
        const text = reservationText(quantity, line.orderLine);
        (restock ? back : kept).push(text);
        const productId = line.orderLine.productId;
        if (restock && productId && products.get(productId)?.tracksStock) {
          await recordMovement(tx, { productId, type: "RETURN", quantity, reason: `${code}: devolução de cliente`, note, sourceType: CUSTOMER_RETURN_SOURCE, sourceId: id, userId });
          entered.push(text);
          restocked.add(productId);
        }
      }
      await tx.customerReturn.update({ where: { id }, data: { status: "RECEIVED", receivedAt: new Date() } });
      const parts = [back.length && `volta ao stock: ${back.join("; ")}`, kept.length && `não volta ao stock: ${kept.join("; ")}`].filter(Boolean);
      await this.notes(tx, ret, `Devolução recebida — ${parts.join(" | ")}${note ? ` — ${note}` : ""}`, userId, `recebida — ${parts.join(" | ")}`);
      if (entered.length) {
        await tx.timelineEvent.create({ data: { entityType: "CUSTOMER_RETURN", entityId: id, type: "SYSTEM", description: `Entrada no stock: ${entered.join("; ")}`, userId, createdAt: monotonicNow() } });
      }
      const served = new Set<string>();
      if (stockOn && this.modules.isEnabled("encomendas")) {
        for (const productId of [...restocked].sort()) {
          for (const orderId of (await allocateWaiting(tx, productId, userId)).keys()) served.add(orderId);
        }
      }
      return { served };
    });
    await this.preparation.afterAllocation(result.served, userId);
    const view = await this.findOne(id);
    this.webhooks.trigger("return.received", {
      returnId: view.id,
      code: view.code,
      orderId: view.order.id,
      orderCode: view.order.code,
      companyId: view.order.companyId,
      contactId: view.order.contactId,
      lines: view.lines.map((l) => ({ sku: l.sku, description: l.description, quantity: l.quantity, restock: l.restock })),
    });
    this.changed();
    return view;
  }

  /** Cancela uma devolução pedida: liberta o devolvido nas linhas da encomenda. */
  async cancel(id: string, dto: CancelReturnDto, userId: string) {
    await lockedTransaction(this.prisma, async (tx) => {
      const ret = await this.lockReturn(tx, id);
      if (ret.status !== "REQUESTED") {
        throw new ConflictException(
          ret.status === "RECEIVED" ? "A devolução já foi recebida: já não se cancela (corrige-se com movimentos de stock)" : "A devolução já está cancelada",
        );
      }
      await this.lockOrder(tx, ret.orderId);
      for (const line of ret.lines) {
        await tx.salesOrderLine.update({ where: { id: line.orderLineId }, data: { returnedQuantity: { decrement: Number(line.quantity) } } });
      }
      await tx.customerReturn.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: dto.reason } });
      await this.notes(tx, ret, `Devolução cancelada: ${dto.reason}`, userId, `cancelada: ${dto.reason}`);
    });
    this.changed();
    return this.findOne(id);
  }
}
