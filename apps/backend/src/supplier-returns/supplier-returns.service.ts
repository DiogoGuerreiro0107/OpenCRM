import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, SupplierReturnOutcome, SupplierReturnStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { RealtimeService } from "../realtime/realtime.service";
import { WebhooksService } from "../webhooks/webhooks.service";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { lockedTransaction } from "../common/locked-transaction";
import { monotonicNow } from "../common/monotonic-clock";
import { recordMovement } from "../stock/stock.service";
import { allocateWaiting, lockProducts, reservationText } from "../stock/reservations";
import { OrderPreparationService } from "../orders/order-preparation.service";
import { returnCode } from "../returns/return-code";
import { supplierReturnCode } from "./supplier-return-code";
import { CancelSupplierReturnDto, CloseSupplierReturnDto, CreateSupplierReturnDto, QuerySupplierReturnsDto, SendSupplierReturnDto, UpdateSupplierReturnDto } from "./dto/supplier-return.dto";

export const SUPPLIER_RETURNS_MODULE = "devolucoes-fornecedor";
/** Origem dos movimentos de stock lançados pelas devoluções ao fornecedor. */
export const SUPPLIER_RETURN_SOURCE = "SUPPLIER_RETURN";

type Tx = Prisma.TransactionClient;

const STATUS_LABEL: Record<SupplierReturnStatus, string> = { OPEN: "aberta", SENT: "enviada", CLOSED: "fechada", CANCELLED: "cancelada" };
export const OUTCOME_LABEL: Record<SupplierReturnOutcome, string> = {
  CREDITED: "creditado",
  REPLACED: "trocado",
  REPAIRED: "reparado",
  REJECTED: "recusado e devolvido",
  WRITTEN_OFF: "abatido",
};
/** Resultados em que a mercadoria volta (e entra no stock). */
const COMES_BACK = new Set<SupplierReturnOutcome>(["REPLACED", "REPAIRED", "REJECTED"]);

const RECENT_FIRST: KeyField[] = [
  { field: "createdAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];

const round2 = (n: number) => Math.round(n * 100) / 100;
const pt = (n: number) => n.toLocaleString("pt-PT", { maximumFractionDigits: 2 });

const LIST_INCLUDE = {
  supplier: { select: { id: true, name: true } },
  lines: { select: { quantity: true } },
} as const;

const DETAIL_INCLUDE = {
  supplier: { select: { id: true, name: true } },
  lines: {
    include: {
      product: { select: { tracksStock: true, stockOnHand: true, reserved: true } },
      customerReturnLine: { select: { id: true, customerReturn: { select: { id: true, number: true } } } },
    },
    orderBy: [{ position: "asc" }, { id: "asc" }],
  },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.SupplierReturnInclude;

type LockedLine = Prisma.SupplierReturnLineGetPayload<{ include: { customerReturnLine: { select: { id: true; returnId: true } } } }>;

/**
 * Devoluções ao fornecedor (Fase 9j2, docs/plano-fase-9-extras.md): «DF-0001». Aberta → enviada (as linhas do stock
 * saem com `SUPPLIER_RETURN`, até ao disponível) → fechada (o que volta — trocado, reparado ou recusado — entra com
 * `SUPPLIER_RETURN` e serve as encomendas à espera); cancelada só antes de enviar. As linhas que vêm de uma devolução
 * de cliente (não voltaram ao stock) não saem do stock; o que seguiu fica em `CustomerReturnLine.supplierQty`.
 *
 * Bloqueios, sempre por esta ordem: devolução ao fornecedor → devoluções de clientes (por id) → produtos (por id).
 */
@Injectable()
export class SupplierReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly realtime: RealtimeService,
    private readonly webhooks: WebhooksService,
    private readonly preparation: OrderPreparationService,
  ) {}

  private note(tx: Tx, entityType: "SUPPLIER_RETURN" | "CUSTOMER_RETURN", entityId: string, description: string, userId: string) {
    return tx.timelineEvent.create({ data: { entityType, entityId, type: "SYSTEM", description, userId, createdAt: monotonicNow() } });
  }

  /** Uma nota em cada devolução de cliente de onde vêm linhas: «DF-0001: …». */
  private async customerNotes(tx: Tx, lines: LockedLine[], text: (lines: LockedLine[]) => string, userId: string) {
    const byReturn = new Map<string, LockedLine[]>();
    for (const l of lines) {
      if (!l.customerReturnLine) continue;
      const list = byReturn.get(l.customerReturnLine.returnId) ?? [];
      list.push(l);
      byReturn.set(l.customerReturnLine.returnId, list);
    }
    for (const [returnId, own] of [...byReturn.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      await this.note(tx, "CUSTOMER_RETURN", returnId, text(own), userId);
    }
  }

  private changed() {
    this.realtime.emit("supplier-returns", "CHANGED");
  }

  // ------------------------------------------------------------------------------------------------------ ler

  async list(query: QuerySupplierReturnsDto) {
    const where: Prisma.SupplierReturnWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.kind) where.kind = query.kind;
    if (query.supplierId) where.supplierId = query.supplierId;
    const term = query.search?.trim();
    if (term) {
      const code = /^(?:df-?)?0*(\d{1,9})$/i.exec(term);
      const contains = { contains: term, mode: "insensitive" as const };
      where.OR = [...(code ? [{ number: Number(code[1]) }] : []), { rmaNumber: contains }, { reason: contains }, { supplier: { name: contains } }];
    }
    const page = await readPage(RECENT_FIRST, query, (after, take) =>
      this.prisma.supplierReturn.findMany({ where: after ? { AND: [where, after] } : where, orderBy: orderByKey(RECENT_FIRST), take, include: LIST_INCLUDE }),
    );
    return {
      ...page,
      items: page.items.map((r) => ({
        id: r.id,
        code: supplierReturnCode(r.number),
        kind: r.kind,
        status: r.status,
        reason: r.reason,
        rmaNumber: r.rmaNumber,
        supplier: r.supplier,
        lineCount: r.lines.length,
        quantity: round2(r.lines.reduce((s, l) => s + Number(l.quantity), 0)),
        sentAt: r.sentAt,
        closedAt: r.closedAt,
        cancelledAt: r.cancelledAt,
        createdAt: r.createdAt,
      })),
    };
  }

  async findOne(id: string) {
    const r = await this.prisma.supplierReturn.findUnique({ where: { id }, include: DETAIL_INCLUDE });
    if (!r) throw new NotFoundException("Devolução ao fornecedor não encontrada");
    return {
      id: r.id,
      code: supplierReturnCode(r.number),
      kind: r.kind,
      status: r.status,
      reason: r.reason,
      rmaNumber: r.rmaNumber,
      notes: r.notes,
      supplierDocument: r.supplierDocument,
      supplier: r.supplier,
      lines: r.lines.map((l) => ({
        id: l.id,
        productId: l.productId,
        sku: l.sku,
        description: l.description,
        quantity: Number(l.quantity),
        /** De onde vem: o stock (null) ou uma devolução de cliente. */
        customerReturn: l.customerReturnLine
          ? { id: l.customerReturnLine.customerReturn.id, code: returnCode(l.customerReturnLine.customerReturn.number), lineId: l.customerReturnLine.id }
          : null,
        /** O disponível do produto (stock − reservado), para as linhas do stock que ainda não saíram. */
        available: r.status === "OPEN" && !l.customerReturnLine && l.product.tracksStock ? round2(Number(l.product.stockOnHand) - Number(l.product.reserved)) : null,
        outcome: l.outcome,
      })),
      sentAt: r.sentAt,
      closedAt: r.closedAt,
      cancelledAt: r.cancelledAt,
      cancelReason: r.cancelReason,
      createdBy: r.createdBy,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  // ---------------------------------------------------------------------------------------------------- escrever

  private async lockReturn(tx: Tx, id: string) {
    const [row] = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "SupplierReturn" WHERE "id" = ${id} FOR UPDATE`;
    if (!row) throw new NotFoundException("Devolução ao fornecedor não encontrada");
    return tx.supplierReturn.findUniqueOrThrow({
      where: { id },
      include: { lines: { include: { customerReturnLine: { select: { id: true, returnId: true } } }, orderBy: [{ position: "asc" }, { id: "asc" }] } },
    });
  }

  /** Bloqueia as devoluções de clientes por ordem de id. */
  private async lockCustomerReturns(tx: Tx, ids: string[]) {
    for (const id of [...new Set(ids)].sort()) await tx.$queryRaw`SELECT "id" FROM "CustomerReturn" WHERE "id" = ${id} FOR UPDATE`;
  }

  /**
   * Cria a devolução (aberta). As linhas do stock são produtos do catálogo (cada um uma vez); as de uma devolução de
   * cliente têm de vir de uma recebida, de uma linha com produto que não voltou ao stock, e até ao que falta mandar.
   */
  async create(dto: CreateSupplierReturnDto, userId: string) {
    const supplier = await this.prisma.company.findUnique({ where: { id: dto.supplierId }, select: { isSupplier: true } });
    if (!supplier) throw new BadRequestException("Fornecedor não encontrado");
    if (!supplier.isSupplier) throw new BadRequestException("Essa empresa não está marcada como fornecedor");
    for (const l of dto.lines) {
      if (!!l.productId === !!l.customerReturnLineId) throw new BadRequestException("Cada linha é um produto do stock ou uma linha de uma devolução de cliente");
    }
    const stockIds = dto.lines.flatMap((l) => (l.productId ? [l.productId] : []));
    const customerIds = dto.lines.flatMap((l) => (l.customerReturnLineId ? [l.customerReturnLineId] : []));
    if (new Set(stockIds).size !== stockIds.length) throw new BadRequestException("Cada produto do stock aparece uma vez");
    if (new Set(customerIds).size !== customerIds.length) throw new BadRequestException("Cada linha da devolução de cliente aparece uma vez");
    if (customerIds.length && !this.modules.isEnabled("devolucoes")) throw new BadRequestException("As devoluções de clientes estão desligadas");
    const notes = dto.notes?.trim() || null;
    const rmaNumber = dto.rmaNumber?.trim() || null;

    const id = await lockedTransaction(this.prisma, async (tx) => {
      const found = customerIds.length
        ? await tx.customerReturnLine.findMany({ where: { id: { in: customerIds } }, select: { id: true, returnId: true } })
        : [];
      if (found.length !== customerIds.length) throw new BadRequestException("Linha da devolução de cliente não encontrada");
      await this.lockCustomerReturns(tx, found.map((l) => l.returnId));
      const customerLines = await tx.customerReturnLine.findMany({
        where: { id: { in: customerIds } },
        include: { customerReturn: { select: { id: true, number: true, status: true } }, orderLine: { select: { productId: true, sku: true, description: true } } },
      });
      const byCustomerLine = new Map(customerLines.map((l) => [l.id, l]));
      const products = stockIds.length ? await tx.product.findMany({ where: { id: { in: stockIds } }, select: { id: true, sku: true, name: true } }) : [];
      if (products.length !== stockIds.length) throw new BadRequestException("Produto não encontrado");
      const byProduct = new Map(products.map((p) => [p.id, p]));

      const rows: Array<{ productId: string; sku: string; description: string; quantity: number; customerReturnLineId: string | null }> = [];
      for (const l of dto.lines) {
        if (l.productId) {
          const p = byProduct.get(l.productId)!;
          rows.push({ productId: p.id, sku: p.sku, description: p.name, quantity: l.quantity, customerReturnLineId: null });
          continue;
        }
        const c = byCustomerLine.get(l.customerReturnLineId!)!;
        const code = returnCode(c.customerReturn.number);
        if (c.customerReturn.status !== "RECEIVED") throw new BadRequestException(`${code}: só se manda ao fornecedor o que já foi recebido`);
        if (c.restock !== false) throw new BadRequestException(`${code}: ${c.orderLine.description} voltou ao stock (manda-se como linha do stock)`);
        if (!c.orderLine.productId) throw new BadRequestException(`${code}: ${c.orderLine.description} não é um produto do catálogo`);
        const left = round2(Number(c.quantity) - Number(c.supplierQty));
        if (l.quantity > left) {
          throw new BadRequestException(left > 0 ? `${code}: de ${c.orderLine.description} só falta mandar ${pt(left)}` : `${code}: ${c.orderLine.description} já seguiu todo para o fornecedor`);
        }
        rows.push({ productId: c.orderLine.productId, sku: c.orderLine.sku ?? "", description: c.orderLine.description, quantity: l.quantity, customerReturnLineId: c.id });
      }

      const created = await tx.supplierReturn.create({
        data: {
          supplierId: dto.supplierId,
          kind: dto.kind ?? "RETURN",
          reason: dto.reason,
          rmaNumber,
          notes,
          createdById: userId,
          lines: { create: rows.map((r, i) => ({ ...r, position: i + 1 })) },
        },
        include: { lines: { include: { customerReturnLine: { select: { id: true, returnId: true } } }, orderBy: { position: "asc" } } },
      });
      for (const r of rows) {
        if (r.customerReturnLineId) await tx.customerReturnLine.update({ where: { id: r.customerReturnLineId }, data: { supplierQty: { increment: r.quantity } } });
      }
      const code = supplierReturnCode(created.number);
      const items = created.lines.map((l) => reservationText(Number(l.quantity), l)).join("; ");
      await this.note(tx, "SUPPLIER_RETURN", created.id, `Devolução ao fornecedor criada: ${items} — ${dto.reason}`, userId);
      await this.customerNotes(tx, created.lines, (own) => `Segue para o fornecedor em ${code}: ${own.map((l) => reservationText(Number(l.quantity), l)).join("; ")}`, userId);
      return created.id;
    });
    this.changed();
    return this.findOne(id);
  }

  /** Muda o tipo, o motivo, o RMA e as observações (não de uma fechada ou cancelada). As linhas não mudam. */
  async update(id: string, dto: UpdateSupplierReturnDto) {
    await lockedTransaction(this.prisma, async (tx) => {
      const ret = await this.lockReturn(tx, id);
      if (ret.status === "CLOSED" || ret.status === "CANCELLED") throw new ConflictException(`A devolução está ${STATUS_LABEL[ret.status]}: já não se altera`);
      const data: Prisma.SupplierReturnUpdateInput = {};
      if (dto.kind !== undefined) data.kind = dto.kind;
      if (dto.reason !== undefined) data.reason = dto.reason;
      if (dto.rmaNumber !== undefined) data.rmaNumber = dto.rmaNumber?.trim() || null;
      if (dto.notes !== undefined) data.notes = dto.notes?.trim() || null;
      if (Object.keys(data).length) await tx.supplierReturn.update({ where: { id }, data });
    });
    this.changed();
    return this.findOne(id);
  }

  /**
   * Envia: as linhas do stock de produtos que controlam stock saem (`SUPPLIER_RETURN`, negativo), só até ao
   * disponível (o reservado para as encomendas não sai). As linhas de devoluções de clientes não mexem no stock.
   */
  async send(id: string, dto: SendSupplierReturnDto, userId: string) {
    const note = dto.note?.trim() || null;
    await lockedTransaction(this.prisma, async (tx) => {
      const ret = await this.lockReturn(tx, id);
      if (ret.status !== "OPEN") throw new ConflictException(`A devolução está ${STATUS_LABEL[ret.status]}: só se envia uma aberta`);
      const stockOn = this.modules.isEnabled("stock");
      const stockLines = ret.lines.filter((l) => !l.customerReturnLine);
      const products = stockOn ? await lockProducts(tx, stockLines.map((l) => l.productId)) : new Map();
      const code = supplierReturnCode(ret.number);
      const out: string[] = [];
      for (const line of stockLines) {
        const p = products.get(line.productId);
        if (!p?.tracksStock) continue;
        const quantity = Number(line.quantity);
        const available = round2(p.stockOnHand - p.reserved);
        if (quantity > available) {
          throw new ConflictException(
            `${line.description}: só há ${pt(Math.max(available, 0))} ${available === 1 ? "disponível" : "disponíveis"} (${pt(p.stockOnHand)} em stock, ${pt(p.reserved)} reservados)`,
          );
        }
        await recordMovement(tx, { productId: line.productId, type: "SUPPLIER_RETURN", quantity: -quantity, reason: `${code}: enviado ao fornecedor`, note, sourceType: SUPPLIER_RETURN_SOURCE, sourceId: id, userId });
        out.push(reservationText(quantity, line));
      }
      await tx.supplierReturn.update({ where: { id }, data: { status: "SENT", sentAt: new Date() } });
      await this.note(tx, "SUPPLIER_RETURN", id, `Enviada ao fornecedor${ret.rmaNumber ? ` (RMA ${ret.rmaNumber})` : ""}${note ? ` — ${note}` : ""}`, userId);
      if (out.length) await this.note(tx, "SUPPLIER_RETURN", id, `Saída do stock: ${out.join("; ")}`, userId);
      await this.customerNotes(tx, ret.lines, () => `${code}: enviada ao fornecedor`, userId);
    });
    const view = await this.findOne(id);
    this.webhooks.trigger("supplier_return.sent", this.payload(view));
    this.changed();
    return view;
  }

  /**
   * Fecha: um resultado por linha (todas). Trocado, reparado e recusado e devolvido entram no stock (`SUPPLIER_RETURN`,
   * positivo) nos produtos que controlam stock e servem as encomendas à espera; creditado e abatido não mexem.
   */
  async close(id: string, dto: CloseSupplierReturnDto, userId: string) {
    const chosen = new Map(dto.lines.map((l) => [l.lineId, l.outcome]));
    if (chosen.size !== dto.lines.length) throw new BadRequestException("Cada linha aparece uma vez");
    const note = dto.note?.trim() || null;
    const supplierDocument = dto.supplierDocument?.trim() || null;
    const result = await lockedTransaction(this.prisma, async (tx) => {
      const ret = await this.lockReturn(tx, id);
      if (ret.status !== "SENT") throw new ConflictException(`A devolução está ${STATUS_LABEL[ret.status]}: só se fecha uma enviada`);
      const own = new Set(ret.lines.map((l) => l.id));
      if ([...chosen.keys()].some((lineId) => !own.has(lineId))) throw new BadRequestException("Essa linha não é desta devolução");
      const missing = ret.lines.find((l) => !chosen.has(l.id));
      if (missing) throw new BadRequestException(`Indica o que o fornecedor fez a ${missing.description}`);
      await this.lockCustomerReturns(tx, ret.lines.flatMap((l) => (l.customerReturnLine ? [l.customerReturnLine.returnId] : [])));
      const stockOn = this.modules.isEnabled("stock");
      const products = stockOn ? await lockProducts(tx, ret.lines.map((l) => l.productId)) : new Map();
      const code = supplierReturnCode(ret.number);
      const results: string[] = [];
      const entered: string[] = [];
      const restocked = new Set<string>();
      for (const line of ret.lines) {
        const outcome = chosen.get(line.id)!;
        await tx.supplierReturnLine.update({ where: { id: line.id }, data: { outcome } });
        const quantity = Number(line.quantity);
        results.push(`${reservationText(quantity, line)}: ${OUTCOME_LABEL[outcome]}`);
        if (COMES_BACK.has(outcome) && products.get(line.productId)?.tracksStock) {
          await recordMovement(tx, { productId: line.productId, type: "SUPPLIER_RETURN", quantity, reason: `${code}: ${OUTCOME_LABEL[outcome]} pelo fornecedor`, note, sourceType: SUPPLIER_RETURN_SOURCE, sourceId: id, userId });
          entered.push(reservationText(quantity, line));
          restocked.add(line.productId);
        }
      }
      await tx.supplierReturn.update({ where: { id }, data: { status: "CLOSED", closedAt: new Date(), supplierDocument } });
      await this.note(tx, "SUPPLIER_RETURN", id, `Fechada — ${results.join("; ")}${supplierDocument ? ` (documento do fornecedor ${supplierDocument})` : ""}${note ? ` — ${note}` : ""}`, userId);
      if (entered.length) await this.note(tx, "SUPPLIER_RETURN", id, `Entrada no stock: ${entered.join("; ")}`, userId);
      await this.customerNotes(tx, ret.lines, (lines) => `${code}: ${lines.map((l) => `${reservationText(Number(l.quantity), l)}: ${OUTCOME_LABEL[chosen.get(l.id)!]}`).join("; ")}`, userId);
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
    this.webhooks.trigger("supplier_return.closed", this.payload(view));
    this.changed();
    return view;
  }

  /** Cancela uma aberta: liberta o que estava marcado nas devoluções de clientes. */
  async cancel(id: string, dto: CancelSupplierReturnDto, userId: string) {
    await lockedTransaction(this.prisma, async (tx) => {
      const ret = await this.lockReturn(tx, id);
      if (ret.status !== "OPEN") {
        throw new ConflictException(
          ret.status === "CANCELLED" ? "A devolução já está cancelada" : `A devolução já foi ${STATUS_LABEL[ret.status]}: já não se cancela (fecha-se com «recusado e devolvido»)`,
        );
      }
      await this.lockCustomerReturns(tx, ret.lines.flatMap((l) => (l.customerReturnLine ? [l.customerReturnLine.returnId] : [])));
      for (const line of ret.lines) {
        if (line.customerReturnLine) await tx.customerReturnLine.update({ where: { id: line.customerReturnLine.id }, data: { supplierQty: { decrement: Number(line.quantity) } } });
      }
      await tx.supplierReturn.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: dto.reason } });
      await this.note(tx, "SUPPLIER_RETURN", id, `Devolução ao fornecedor cancelada: ${dto.reason}`, userId);
      await this.customerNotes(tx, ret.lines, () => `${supplierReturnCode(ret.number)} cancelada: já não segue para o fornecedor`, userId);
    });
    this.changed();
    return this.findOne(id);
  }

  private payload(view: Awaited<ReturnType<SupplierReturnsService["findOne"]>>) {
    return {
      supplierReturnId: view.id,
      code: view.code,
      kind: view.kind,
      status: view.status,
      supplierId: view.supplier.id,
      supplierName: view.supplier.name,
      rmaNumber: view.rmaNumber,
      supplierDocument: view.supplierDocument,
      lines: view.lines.map((l) => ({ sku: l.sku, description: l.description, quantity: l.quantity, fromStock: !l.customerReturn, customerReturnCode: l.customerReturn?.code ?? null, outcome: l.outcome })),
    };
  }
}
