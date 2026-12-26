import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { CollectionChannel, CollectionEntry, Prisma, TimelineEventType } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { RealtimeService } from "../realtime/realtime.service";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { foldSearch } from "../common/search-text";
import { dayIn } from "../common/time-zone";
import { monotonicNow } from "../common/monotonic-clock";
import { DEFAULT_TIME_ZONE } from "../time-entries/time-entry-rules";
import { cents, daysOverdue, promiseState } from "./receivable-rules";
import { CreateCollectionEntryDto, QueryReceivablesDto, ReceivableSummaryQueryDto, UpdateReceivableDto } from "./dto/receivable.dto";

const BY_DUE: KeyField[] = [
  { field: "dueDate", dir: "asc", kind: "date" },
  { field: "id", dir: "asc", kind: "string" },
];
const BY_SETTLED: KeyField[] = [
  { field: "settledAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];

const INCLUDE = {
  company: { select: { id: true, name: true } },
  contact: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true } },
  billingRequest: { select: { id: true, order: { select: { id: true, number: true } } } },
} as const;

type Row = Prisma.ReceivableGetPayload<{ include: typeof INCLUDE }>;
type Tx = Prisma.TransactionClient;

const dayOf = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const day = (v: string) => new Date(`${v}T00:00:00.000Z`);
const money = (v: number) => new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR" }).format(v);
const ptDay = (v: string) => `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}`;

const CHANNEL_LABEL: Record<CollectionChannel, string> = { TELEFONE: "por telefone", EMAIL: "por email", WHATSAPP: "por WhatsApp", PRESENCIAL: "presencial", CARTA: "por carta" };
const CHANNEL_EVENT: Partial<Record<CollectionChannel, TimelineEventType>> = { TELEFONE: "CALL", EMAIL: "EMAIL", PRESENCIAL: "MEETING" };

/** Hoje, no fuso da empresa. */
export const todayDay = () => dayIn(new Date(), DEFAULT_TIME_ZONE);

/**
 * Documentos em dívida e o registo da cobrança (Fase 9g, docs/plano-fase-9-extras.md). Os dados do documento são do
 * programa de faturação (ReceivablesSyncService); aqui só se muda o que é do CRM: o cliente (quando o programa não o
 * deu), o responsável, as observações, os contactos e as promessas.
 */
@Injectable()
export class ReceivablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  // ------------------------------------------------------------------------------------------------------ ler

  /** Os documentos cuja promessa mais recente está pendente ou falhada (só os em aberto). */
  private async promiseIds(state: "pending" | "broken", today: string, scope: Prisma.Sql = Prisma.empty): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT r."id" FROM "Receivable" r
      JOIN LATERAL (
        SELECT e."promisedDate", e."promisedAmount", e."openAmountAtEntry" FROM "CollectionEntry" e
        WHERE e."receivableId" = r."id" AND e."kind" = 'PROMISE'
        ORDER BY e."createdAt" DESC, e."id" DESC LIMIT 1
      ) p ON true
      WHERE r."status" = 'OPEN' AND (p."openAmountAtEntry" - r."openAmount") < p."promisedAmount"
        AND ${state === "broken" ? Prisma.sql`p."promisedDate" < ${today}::date` : Prisma.sql`p."promisedDate" >= ${today}::date`}
        ${scope}`;
    return rows.map((r) => r.id);
  }

  private async toViews(rows: Row[], today: string) {
    const ids = rows.map((r) => r.id);
    const entries = ids.length
      ? await this.prisma.collectionEntry.findMany({ where: { receivableId: { in: ids } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { receivableId: true, kind: true, promisedDate: true, promisedAmount: true, openAmountAtEntry: true, createdAt: true } })
      : [];
    const latestPromise = new Map<string, (typeof entries)[number]>();
    const lastContact = new Map<string, Date>();
    for (const e of entries) {
      if (!lastContact.has(e.receivableId)) lastContact.set(e.receivableId, e.createdAt);
      if (e.kind === "PROMISE" && !latestPromise.has(e.receivableId)) latestPromise.set(e.receivableId, e);
    }
    return rows.map((r) => {
      const p = latestPromise.get(r.id);
      return this.view(r, today, p ? { promisedDate: dayOf(p.promisedDate)!, promisedAmount: Number(p.promisedAmount), openAmountAtEntry: Number(p.openAmountAtEntry) } : null, lastContact.get(r.id) ?? null);
    });
  }

  private view(r: Row, today: string, promise: { promisedDate: string; promisedAmount: number; openAmountAtEntry: number } | null, lastContactAt: Date | null) {
    const dueDate = dayOf(r.dueDate)!;
    const openAmount = Number(r.openAmount);
    const overdue = r.status === "OPEN" && dueDate < today;
    return {
      id: r.id,
      provider: r.provider,
      externalId: r.externalId,
      documentNumber: r.documentNumber,
      issueDate: dayOf(r.issueDate),
      dueDate,
      total: Number(r.total),
      openAmount,
      customerName: r.customerName,
      customerTaxId: r.customerTaxId,
      reference: r.reference,
      company: r.company,
      contact: r.contact,
      order: r.billingRequest?.order ?? null,
      status: r.status,
      settledAt: r.settledAt,
      assignee: r.assignee,
      notes: r.notes,
      overdue,
      daysOverdue: r.status === "OPEN" ? daysOverdue(dueDate, today) : 0,
      promise: promise ? { ...promise, state: promiseState(promise, { status: r.status, openAmount }, today) } : null,
      lastContactAt,
      firstSeenAt: r.firstSeenAt,
      lastSeenAt: r.lastSeenAt,
    };
  }

  async findPage(query: QueryReceivablesDto) {
    const today = todayDay();
    const view = query.view ?? "open";
    const and: Prisma.ReceivableWhereInput[] = [];
    if (view === "settled") and.push({ status: "SETTLED" });
    else and.push({ status: "OPEN" }, ...(view === "overdue" ? [{ dueDate: { lt: day(today) } }] : []));
    if (query.companyId) and.push({ companyId: query.companyId });
    if (query.contactId) and.push({ contactId: query.contactId });
    if (query.assigneeId) and.push({ assigneeId: query.assigneeId });
    if (query.unlinked === "true") and.push({ companyId: null, contactId: null });
    const term = query.q?.trim();
    if (term) {
      const folded = foldSearch(term);
      and.push({ OR: [{ searchText: { contains: folded } }, { company: { searchText: { contains: folded } } }, { contact: { searchText: { contains: folded } } }] });
    }
    if (query.promise) and.push({ id: { in: await this.promiseIds(query.promise, today) } });
    const where: Prisma.ReceivableWhereInput = { AND: and };
    const key = view === "settled" ? BY_SETTLED : BY_DUE;
    const page = await readPage(key, query, (after, take) =>
      this.prisma.receivable.findMany({ where: after ? { AND: [where, after] } : where, orderBy: orderByKey(key), take, include: INCLUDE }),
    );
    return { ...page, items: await this.toViews(page.items, today) };
  }

  /** Totais do que está em aberto (de todos, ou de uma empresa ou contacto). */
  async summary(query: ReceivableSummaryQueryDto) {
    const today = todayDay();
    const scope: Prisma.ReceivableWhereInput = { status: "OPEN", ...(query.companyId ? { companyId: query.companyId } : {}), ...(query.contactId ? { contactId: query.contactId } : {}) };
    const [open, overdue] = await Promise.all([
      this.prisma.receivable.aggregate({ where: scope, _sum: { openAmount: true }, _count: { _all: true } }),
      this.prisma.receivable.aggregate({ where: { ...scope, dueDate: { lt: day(today) } }, _sum: { openAmount: true }, _count: { _all: true } }),
    ]);
    const sqlScope = query.companyId ? Prisma.sql`AND r."companyId" = ${query.companyId}` : query.contactId ? Prisma.sql`AND r."contactId" = ${query.contactId}` : Prisma.empty;
    const broken = await this.promiseIds("broken", today, sqlScope);
    const openAmount = cents(Number(open._sum.openAmount ?? 0));
    const overdueAmount = cents(Number(overdue._sum.openAmount ?? 0));
    return {
      openAmount,
      openCount: open._count._all,
      overdueAmount,
      overdueCount: overdue._count._all,
      notDueAmount: cents(openAmount - overdueAmount),
      brokenPromises: broken.length,
    };
  }

  private async row(id: string, client: PrismaService | Tx = this.prisma) {
    const r = await client.receivable.findUnique({ where: { id }, include: INCLUDE });
    if (!r) throw new NotFoundException("Documento em dívida não encontrado");
    return r;
  }

  private entryView(e: CollectionEntry & { user: { id: string; name: string } | null }, r: Row, today: string) {
    const promise =
      e.kind === "PROMISE" && e.promisedDate && e.promisedAmount
        ? { promisedDate: dayOf(e.promisedDate)!, promisedAmount: Number(e.promisedAmount), openAmountAtEntry: Number(e.openAmountAtEntry) }
        : null;
    return {
      id: e.id,
      kind: e.kind,
      channel: e.channel,
      summary: e.summary,
      promisedDate: promise?.promisedDate ?? null,
      promisedAmount: promise?.promisedAmount ?? null,
      openAmountAtEntry: Number(e.openAmountAtEntry),
      state: promise ? promiseState(promise, { status: r.status, openAmount: Number(r.openAmount) }, today) : null,
      user: e.user,
      createdAt: e.createdAt,
    };
  }

  async findOne(id: string) {
    const today = todayDay();
    const r = await this.row(id);
    const [view] = await this.toViews([r], today);
    const entries = await this.prisma.collectionEntry.findMany({ where: { receivableId: id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], include: { user: { select: { id: true, name: true } } } });
    return { ...view, entries: entries.map((e) => this.entryView(e, r, today)) };
  }

  // ------------------------------------------------------------------------------------------------------ escrever

  private async activeUser(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id }, select: { id: true, active: true } });
    if (!user || !user.active) throw new BadRequestException("O responsável escolhido não existe ou está desativado");
  }

  async update(id: string, dto: UpdateReceivableDto) {
    const current = await this.row(id);
    const data: Prisma.ReceivableUncheckedUpdateInput = {};
    if (dto.assigneeId !== undefined) {
      if (dto.assigneeId) await this.activeUser(dto.assigneeId);
      data.assigneeId = dto.assigneeId;
    }
    if (dto.notes !== undefined) data.notes = dto.notes?.trim() ? dto.notes.trim() : null;
    if (dto.companyId !== undefined) {
      if (dto.companyId && !(await this.prisma.company.count({ where: { id: dto.companyId } }))) throw new BadRequestException("A empresa escolhida não existe");
      data.companyId = dto.companyId;
    }
    if (dto.contactId !== undefined) {
      if (dto.contactId) {
        const contact = await this.prisma.contact.findUnique({ where: { id: dto.contactId }, select: { companyId: true } });
        if (!contact) throw new BadRequestException("O contacto escolhido não existe");
        const companyId = dto.companyId !== undefined ? dto.companyId : current.companyId;
        if (companyId && contact.companyId && contact.companyId !== companyId) throw new BadRequestException("O contacto é de outra empresa");
      }
      data.contactId = dto.contactId;
    }
    if (Object.keys(data).length) await this.prisma.receivable.update({ where: { id }, data });
    this.realtime.emit("receivables", "UPDATED");
    return this.findOne(id);
  }

  /** Regista um contacto ou uma promessa (só nos documentos em aberto) e põe-no na timeline do cliente. */
  async addEntry(id: string, dto: CreateCollectionEntryDto, userId: string) {
    const today = todayDay();
    const summary = dto.summary?.trim() ? dto.summary.trim() : null;
    await this.prisma.$transaction(async (tx) => {
      // O documento trancado: a promessa guarda o que estava em dívida nesse momento (a atualização espera).
      await tx.$queryRaw`SELECT 1 FROM "Receivable" WHERE "id" = ${id} FOR UPDATE`;
      const r = await this.row(id, tx);
      if (r.status !== "OPEN") throw new ConflictException("O documento já está pago");
      const openAmount = Number(r.openAmount);
      let promisedDate: string | null = null;
      let promisedAmount: number | null = null;
      if (dto.kind === "CONTACT") {
        if (!summary) throw new BadRequestException("Escreve o que se falou com o cliente");
        if (dto.promisedDate !== undefined || dto.promisedAmount !== undefined) throw new BadRequestException("A data e o valor prometidos são só das promessas");
      } else {
        if (!dto.promisedDate) throw new BadRequestException("Indica o dia em que o cliente promete pagar");
        if (dto.promisedDate < today) throw new BadRequestException("A data prometida não pode ser antes de hoje");
        promisedDate = dto.promisedDate;
        promisedAmount = dto.promisedAmount ?? openAmount;
        if (cents(promisedAmount) > openAmount) throw new BadRequestException(`O valor prometido não pode passar do que está em dívida (${money(openAmount)})`);
      }
      await tx.collectionEntry.create({
        data: {
          receivableId: id,
          kind: dto.kind,
          channel: dto.channel ?? null,
          summary,
          promisedDate: promisedDate ? day(promisedDate) : null,
          promisedAmount,
          openAmountAtEntry: openAmount,
          userId,
        },
      });
      const target = r.companyId ? { entityType: "COMPANY" as const, entityId: r.companyId } : r.contactId ? { entityType: "CONTACT" as const, entityId: r.contactId } : null;
      if (target) {
        const what =
          dto.kind === "PROMISE"
            ? `promessa de pagamento de ${money(promisedAmount!)} até ${ptDay(promisedDate!)}`
            : `contacto${dto.channel ? ` ${CHANNEL_LABEL[dto.channel]}` : ""}`;
        await tx.timelineEvent.create({
          data: {
            ...target,
            type: (dto.channel && CHANNEL_EVENT[dto.channel]) || "NOTE",
            title: `Cobrança ${r.documentNumber}`,
            // A timeline mostra a descrição (não o título): leva o documento à frente.
            description: `Cobrança ${r.documentNumber} — ${what}${summary ? `: ${summary}` : ""}`,
            metadata: { receivableId: id },
            userId,
            createdAt: monotonicNow(),
          },
        });
      }
    });
    this.realtime.emit("receivables", "ENTRY_ADDED");
    return this.findOne(id);
  }

  async removeEntry(id: string, entryId: string) {
    const r = await this.prisma.collectionEntry.deleteMany({ where: { id: entryId, receivableId: id } });
    if (r.count === 0) throw new NotFoundException("Registo não encontrado");
    this.realtime.emit("receivables", "ENTRY_REMOVED");
  }
}
