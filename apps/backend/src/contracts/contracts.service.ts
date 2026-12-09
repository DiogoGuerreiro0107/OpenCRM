import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AutomationsService } from "../automations/automations.service";
import { ModulesService } from "../modules/modules.service";
import { foldSearch } from "../common/search-text";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { monotonicNow } from "../common/monotonic-clock";
import { dayIn } from "../common/time-zone";
import { DEFAULT_TIME_ZONE } from "../time-entries/time-entry-rules";
import { equipmentCode, sameOwner } from "../equipment/equipment-rules";
import { Period, Usage, contractCode, contractState, lastStartedIndex, periodAt, periodIndexOn, periodTotals, rangesOverlap } from "./contract-rules";
import { computeUsage, specOf } from "./contract-usage";
import { MeterReadingsService } from "./meter-readings.service";
import {
  ClosePeriodDto,
  CreateContractDto,
  InvoicePeriodDto,
  QueryBillingPeriodsDto,
  QueryContractsDto,
  QueryPeriodsDto,
  UpdateContractDto,
} from "./dto/contract.dto";

type Tx = Prisma.TransactionClient;

const EQUIPMENT_SELECT = {
  id: true, number: true, name: true, brand: true, model: true, serialNumber: true, active: true, companyId: true, contactId: true,
} satisfies Prisma.EquipmentSelect;

const LIST_INCLUDE = {
  company: { select: { id: true, name: true } },
  contact: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true } },
  slaPolicy: { select: { id: true, name: true, active: true } },
  _count: { select: { equipment: true } },
} satisfies Prisma.ContractInclude;

const ONE_INCLUDE = {
  ...LIST_INCLUDE,
  createdBy: { select: { id: true, name: true } },
  equipment: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { equipment: { select: EQUIPMENT_SELECT } } },
} satisfies Prisma.ContractInclude;

type ListRow = Prisma.ContractGetPayload<{ include: typeof LIST_INCLUDE }>;
type EquipmentLite = Prisma.EquipmentGetPayload<{ select: typeof EQUIPMENT_SELECT }>;

const PERIOD_INCLUDE = {
  closedBy: { select: { id: true, name: true } },
  invoicedBy: { select: { id: true, name: true } },
  lines: {
    include: {
      equipment: { select: EQUIPMENT_SELECT },
      startReading: { select: { readingDate: true } },
      endReading: { select: { readingDate: true } },
    },
  },
} satisfies Prisma.ContractPeriodInclude;

type ClosedRow = Prisma.ContractPeriodGetPayload<{ include: typeof PERIOD_INCLUDE }>;

/** Mais recentes primeiro. */
const LIST_KEY: KeyField[] = [
  { field: "createdAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];
/** Por faturar: os mais antigos primeiro. Faturados: os mais recentes primeiro. */
const TO_INVOICE_KEY: KeyField[] = [
  { field: "periodEnd", dir: "asc", kind: "date" },
  { field: "id", dir: "asc", kind: "string" },
];
const INVOICED_KEY: KeyField[] = [
  { field: "periodEnd", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];

const PERIODS_PAGE = 12;

const day = (d: Date) => d.toISOString().slice(0, 10);
const dayOrNull = (d: Date | null) => (d ? day(d) : null);
const toDay = (s: string) => new Date(`${s}T00:00:00Z`);
const ptDay = (s: string) => s.split("-").reverse().join("/");
const today = () => dayIn(new Date(), DEFAULT_TIME_ZONE);
const money = (v: Prisma.Decimal | number) => `${new Prisma.Decimal(v).toFixed(2).replace(".", ",")} €`;
const clean = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);
const isUniqueViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
const isForeignKeyViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003";
const periodLabel = (p: { start: string; end: string }) => `${ptDay(p.start)}–${ptDay(p.end)}`;

const HAS_CLOSED_PERIODS = "O contrato tem períodos fechados: termina-o (data de fim) em vez de o apagar";

/** Estado de um período na lista: em curso, por fechar, com leituras em falta, fechado ou faturado. */
export type PeriodStatus = "CURRENT" | "OPEN" | "MISSING" | "CLOSED" | "INVOICED";

/**
 * Contratos de impressão gerida (Fase 9b, docs/plano-fase-9-extras.md): equipamentos cobertos, renda e páginas incluídas
 * por período (do contrato todo), preço das páginas a mais. Os períodos calculam-se pelas leituras dos contadores; um
 * período fechado é uma fotografia que já não muda (as leituras usadas ficam presas) e marca-se como faturado à mão.
 */
@Injectable()
export class ContractsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly automations: AutomationsService,
    private readonly modules: ModulesService,
  ) {}

  private equipmentView(e: EquipmentLite) {
    return { id: e.id, code: equipmentCode(e.number), name: e.name, brand: e.brand, model: e.model, serialNumber: e.serialNumber, active: e.active };
  }

  private listView(row: ListRow, onDay = today()) {
    const { _count, startDate, endDate, fee, priceMono, priceColor, ...rest } = row;
    const start = day(startDate);
    const end = dayOrNull(endDate);
    return {
      ...rest,
      code: contractCode(row.number),
      startDate: start,
      endDate: end,
      state: contractState(start, end, onDay),
      fee: Number(fee),
      priceMono: Number(priceMono),
      priceColor: Number(priceColor),
      equipmentCount: _count.equipment,
    };
  }

  async findPage(query: QueryContractsDto) {
    const where: Prisma.ContractWhereInput = {};
    const term = query.search?.trim();
    if (term) {
      const folded = foldSearch(term);
      const number = /^(?:ct-?)?0*(\d{1,9})$/i.exec(term);
      where.OR = [
        ...(number ? [{ number: Number(number[1]) }] : []),
        { searchText: { contains: folded } },
        { company: { searchText: { contains: folded } } },
        { contact: { searchText: { contains: folded } } },
      ];
    }
    if (query.companyId) where.companyId = query.companyId;
    if (query.contactId) where.contactId = query.contactId;
    if (query.equipmentId) where.equipment = { some: { equipmentId: query.equipmentId } };
    const onDay = today();
    const now = toDay(onDay);
    if (query.state === "future") where.startDate = { gt: now };
    if (query.state === "active") where.AND = [{ startDate: { lte: now } }, { OR: [{ endDate: null }, { endDate: { gte: now } }] }];
    if (query.state === "ended") where.endDate = { lt: now };
    const page = await readPage(LIST_KEY, query, (after, take) =>
      this.prisma.contract.findMany({ where: after ? { AND: [where, after] } : where, orderBy: orderByKey(LIST_KEY), take, include: LIST_INCLUDE }),
    );
    return { ...page, items: page.items.map((row) => this.listView(row, onDay)) };
  }

  async findOne(id: string) {
    const row = await this.prisma.contract.findUnique({ where: { id }, include: ONE_INCLUDE });
    if (!row) throw new NotFoundException("Contrato não encontrado");
    const { equipment, ...rest } = row;
    const lastClosed = await this.prisma.contractPeriod.findFirst({ where: { contractId: id }, orderBy: { periodStart: "desc" }, select: { periodStart: true, periodEnd: true } });
    return {
      ...this.listView(rest as ListRow),
      createdBy: row.createdBy,
      equipment: equipment.map((link) => this.equipmentView(link.equipment)),
      lastClosedEnd: lastClosed ? day(lastClosed.periodEnd) : null,
    };
  }

  /** Nota na timeline do contrato. */
  private note(tx: Tx | PrismaService, contractId: string, description: string, userId: string) {
    return tx.timelineEvent.create({ data: { entityType: "CONTRACT", entityId: contractId, type: "SYSTEM", description, userId, createdAt: monotonicNow() } });
  }

  private equipmentNote(tx: Tx, equipmentId: string, description: string, userId: string) {
    return tx.timelineEvent.create({ data: { entityType: "EQUIPMENT", entityId: equipmentId, type: "SYSTEM", description, userId, createdAt: monotonicNow() } });
  }

  /** Tranca o contrato até ao fim da transação: fechos, mudanças de datas e equipamentos não se cruzam. */
  private async lockContract(tx: Tx, id: string) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Contract" WHERE "id" = ${id} FOR UPDATE`;
    if (rows.length === 0) throw new NotFoundException("Contrato não encontrado");
  }

  // ---- Validações ----

  /** Cliente válido: pelo menos um; existe; o contacto, se tiver empresa, é dessa empresa. */
  private async assertCustomer(companyId: string | null, contactId: string | null) {
    if (!companyId && !contactId) throw new BadRequestException("Indica o cliente (empresa ou contacto)");
    if (companyId && !(await this.prisma.company.count({ where: { id: companyId } }))) throw new BadRequestException("Empresa não encontrada");
    if (contactId) {
      const contact = await this.prisma.contact.findUnique({ where: { id: contactId }, select: { companyId: true } });
      if (!contact) throw new BadRequestException("Contacto não encontrado");
      if (companyId && contact.companyId && contact.companyId !== companyId) throw new BadRequestException("Esse contacto é de outra empresa");
    }
  }

  private async assertAssignee(assigneeId: string) {
    if (!(await this.prisma.user.count({ where: { id: assigneeId, active: true } }))) throw new BadRequestException("Responsável não encontrado ou inativo");
  }

  /**
   * A política de SLA (Fase 9c) existe e está ativa; fica trancada (partilhada) até ao fim da transação, para não ser
   * apagada entretanto.
   */
  private async assertSlaPolicy(tx: Tx, slaPolicyId: string) {
    if (!this.modules.isEnabled("sla")) throw new BadRequestException("O SLA das assistências está desligado");
    const [policy] = await tx.$queryRaw<Array<{ active: boolean }>>`SELECT "active" FROM "SlaPolicy" WHERE "id" = ${slaPolicyId} FOR SHARE`;
    if (!policy?.active) throw new BadRequestException("Política de SLA não encontrada ou desativada");
  }

  private assertDates(startDate: string, endDate: string | null) {
    if (endDate && endDate < startDate) throw new BadRequestException("O fim do contrato não pode ser antes do início");
  }

  /** Os equipamentos não podem estar noutro contrato com datas sobrepostas (equipamentos já trancados). */
  private async assertNoOverlap(tx: Tx, contractId: string, equipmentIds: string[], startDate: string, endDate: string | null) {
    if (equipmentIds.length === 0) return;
    const others = await tx.contractEquipment.findMany({
      where: { equipmentId: { in: equipmentIds }, contractId: { not: contractId } },
      select: { equipment: { select: { number: true } }, contract: { select: { number: true, startDate: true, endDate: true } } },
      orderBy: { createdAt: "asc" },
    });
    const clash = others.find((o) => rangesOverlap(startDate, endDate, day(o.contract.startDate), dayOrNull(o.contract.endDate)));
    if (clash) {
      throw new ConflictException(`O equipamento ${equipmentCode(clash.equipment.number)} já está no contrato ${contractCode(clash.contract.number)} nessas datas`);
    }
  }

  // ---- Ficha ----

  async create(dto: CreateContractDto, userId: string) {
    const companyId = dto.companyId || null;
    const contactId = dto.contactId || null;
    await this.assertCustomer(companyId, contactId);
    if (dto.assigneeId) await this.assertAssignee(dto.assigneeId);
    this.assertDates(dto.startDate, dto.endDate ?? null);
    const created = await this.prisma.$transaction(async (tx) => {
      if (dto.slaPolicyId) await this.assertSlaPolicy(tx, dto.slaPolicyId);
      const c = await tx.contract.create({
        data: {
          companyId,
          contactId,
          title: dto.title.trim(),
          assigneeId: dto.assigneeId || null,
          startDate: toDay(dto.startDate),
          endDate: dto.endDate ? toDay(dto.endDate) : null,
          billingPeriod: dto.billingPeriod,
          fee: dto.fee,
          includedMono: dto.includedMono,
          includedColor: dto.includedColor,
          priceMono: dto.priceMono,
          priceColor: dto.priceColor,
          slaPolicyId: dto.slaPolicyId || null,
          notes: clean(dto.notes),
          createdById: userId,
        },
      });
      await this.note(tx, c.id, `Contrato ${contractCode(c.number)} criado`, userId);
      return c;
    });
    await this.automations.dispatch({ entityType: "CONTRACT", entityId: created.id, trigger: "CREATED", actorId: userId });
    return this.findOne(created.id);
  }

  async update(id: string, dto: UpdateContractDto, userId: string) {
    const existing = await this.prisma.contract.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException("Contrato não encontrado");
    const companyId = dto.companyId === undefined ? existing.companyId : dto.companyId;
    const contactId = dto.contactId === undefined ? existing.contactId : dto.contactId;
    const customerChanged = companyId !== existing.companyId || contactId !== existing.contactId;
    if (customerChanged) await this.assertCustomer(companyId, contactId);
    if (dto.assigneeId) await this.assertAssignee(dto.assigneeId);
    const startDate = dto.startDate ?? day(existing.startDate);
    const endDate = dto.endDate === undefined ? dayOrNull(existing.endDate) : dto.endDate;
    this.assertDates(startDate, endDate);
    const datesChanged = startDate !== day(existing.startDate) || endDate !== dayOrNull(existing.endDate);
    const periodChanged = dto.billingPeriod !== undefined && dto.billingPeriod !== existing.billingPeriod;

    await this.prisma.$transaction(async (tx) => {
      await this.lockContract(tx, id);
      const links = await tx.contractEquipment.findMany({ where: { contractId: id }, select: { equipmentId: true } });
      if (customerChanged && links.length > 0) throw new ConflictException("Tira os equipamentos do contrato antes de mudar o cliente");
      const lastClosed = await tx.contractPeriod.findFirst({ where: { contractId: id }, orderBy: { periodStart: "desc" }, select: { periodEnd: true } });
      if (lastClosed && (startDate !== day(existing.startDate) || periodChanged)) {
        throw new ConflictException("O contrato tem períodos fechados: o início e a periodicidade já não mudam");
      }
      if (lastClosed && endDate && endDate < day(lastClosed.periodEnd)) {
        throw new ConflictException(`O fim não pode ficar antes do fim do último período fechado (${ptDay(day(lastClosed.periodEnd))})`);
      }
      if (dto.slaPolicyId && dto.slaPolicyId !== existing.slaPolicyId) await this.assertSlaPolicy(tx, dto.slaPolicyId);
      if (datesChanged) {
        const ids = links.map((l) => l.equipmentId);
        await MeterReadingsService.lockEquipment(tx, ids);
        await this.assertNoOverlap(tx, id, ids, startDate, endDate);
      }
      const updated = await tx.contract.update({
        where: { id },
        data: {
          companyId: dto.companyId,
          contactId: dto.contactId,
          title: dto.title?.trim(),
          assigneeId: dto.assigneeId,
          startDate: dto.startDate === undefined ? undefined : toDay(startDate),
          endDate: dto.endDate === undefined ? undefined : endDate ? toDay(endDate) : null,
          billingPeriod: dto.billingPeriod,
          fee: dto.fee,
          includedMono: dto.includedMono,
          includedColor: dto.includedColor,
          priceMono: dto.priceMono,
          priceColor: dto.priceColor,
          slaPolicyId: dto.slaPolicyId,
          notes: clean(dto.notes),
        },
        include: { company: { select: { name: true } }, contact: { select: { name: true } }, assignee: { select: { name: true } }, slaPolicy: { select: { name: true } } },
      });
      const notes: string[] = [];
      if (customerChanged) notes.push(`Cliente alterado: ${[updated.company?.name, updated.contact?.name].filter(Boolean).join(" · ")}`);
      if (datesChanged) notes.push(`Datas: ${ptDay(startDate)} a ${endDate ? ptDay(endDate) : "sem fim"}`);
      const termsChanged =
        periodChanged ||
        !updated.fee.equals(existing.fee) ||
        updated.includedMono !== existing.includedMono ||
        updated.includedColor !== existing.includedColor ||
        !updated.priceMono.equals(existing.priceMono) ||
        !updated.priceColor.equals(existing.priceColor);
      if (termsChanged) notes.push("Condições alteradas (contam para os períodos por fechar)");
      if (updated.assigneeId !== existing.assigneeId) notes.push(updated.assignee ? `Responsável: ${updated.assignee.name}` : "Sem responsável");
      if (updated.slaPolicyId !== existing.slaPolicyId) notes.push(updated.slaPolicy ? `Política de SLA: ${updated.slaPolicy.name} (vale para as assistências novas)` : "Sem política de SLA");
      for (const description of notes) await this.note(tx, id, description, userId);
    });
    return this.findOne(id);
  }

  /** Só sem períodos fechados (senão, termina-se). Os equipamentos saem e os campos personalizados vão juntamente. */
  async remove(id: string) {
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.lockContract(tx, id);
        if (await tx.contractPeriod.count({ where: { contractId: id } })) throw new ConflictException(HAS_CLOSED_PERIODS);
        await tx.customFieldValue.deleteMany({ where: { entityType: "CONTRACT", entityId: id } });
        await tx.contract.delete({ where: { id } });
      });
    } catch (err) {
      if (isForeignKeyViolation(err)) throw new ConflictException(HAS_CLOSED_PERIODS);
      throw err;
    }
  }

  // ---- Equipamentos do contrato ----

  async addEquipment(id: string, equipmentId: string, userId: string) {
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.lockContract(tx, id);
        const contract = await tx.contract.findUniqueOrThrow({ where: { id } });
        await MeterReadingsService.lockEquipment(tx, [equipmentId]);
        const equipment = await tx.equipment.findUnique({ where: { id: equipmentId }, select: EQUIPMENT_SELECT });
        if (!equipment) throw new BadRequestException("Equipamento não encontrado");
        const code = equipmentCode(equipment.number);
        if (!equipment.active) throw new BadRequestException(`O equipamento ${code} está retirado`);
        const contactCompanyId = contract.contactId
          ? ((await tx.contact.findUnique({ where: { id: contract.contactId }, select: { companyId: true } }))?.companyId ?? null)
          : null;
        if (!sameOwner(equipment, { companyId: contract.companyId, contactId: contract.contactId, contactCompanyId })) {
          throw new BadRequestException(`O equipamento ${code} é de outro cliente`);
        }
        if (await tx.contractEquipment.count({ where: { contractId: id, equipmentId } })) throw new ConflictException(`O equipamento ${code} já está no contrato`);
        await this.assertNoOverlap(tx, id, [equipmentId], day(contract.startDate), dayOrNull(contract.endDate));
        await tx.contractEquipment.create({ data: { contractId: id, equipmentId } });
        await this.note(tx, id, `Equipamento ${code} junto ao contrato`, userId);
        await this.equipmentNote(tx, equipmentId, `Junto ao contrato ${contractCode(contract.number)}`, userId);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException("O equipamento já está no contrato");
      throw err;
    }
    return this.findOne(id);
  }

  async removeEquipment(id: string, equipmentId: string, userId: string) {
    await this.prisma.$transaction(async (tx) => {
      await this.lockContract(tx, id);
      const link = await tx.contractEquipment.findUnique({
        where: { contractId_equipmentId: { contractId: id, equipmentId } },
        select: { id: true, contract: { select: { number: true } }, equipment: { select: { number: true } } },
      });
      if (!link) throw new NotFoundException("O equipamento não está no contrato");
      await tx.contractEquipment.delete({ where: { id: link.id } });
      await this.note(tx, id, `Equipamento ${equipmentCode(link.equipment.number)} tirado do contrato`, userId);
      await this.equipmentNote(tx, equipmentId, `Tirado do contrato ${contractCode(link.contract.number)}`, userId);
    });
    return this.findOne(id);
  }

  // ---- Períodos ----

  private closedView(row: ClosedRow) {
    return {
      id: row.id,
      status: row.status as PeriodStatus,
      fee: Number(row.fee),
      includedMono: row.includedMono,
      includedColor: row.includedColor,
      priceMono: Number(row.priceMono),
      priceColor: Number(row.priceColor),
      monoPages: row.monoPages,
      colorPages: row.colorPages,
      excessMono: row.excessMono,
      excessColor: row.excessColor,
      excessAmount: Number(row.excessAmount),
      total: Number(row.total),
      closedAt: row.closedAt,
      closedBy: row.closedBy,
      invoicedAt: row.invoicedAt,
      invoicedBy: row.invoicedBy,
      documentNumber: row.documentNumber,
      lines: [...row.lines]
        .sort((a, b) => a.equipment.number - b.equipment.number)
        .map((line) => ({
          equipment: this.equipmentView(line.equipment),
          state: "OK" as const,
          start: { day: day(line.startReading.readingDate), mono: line.startMono, color: line.startColor },
          end: { day: day(line.endReading.readingDate), mono: line.endMono, color: line.endColor },
          monoPages: line.monoPages,
          colorPages: line.colorPages,
        })),
    };
  }

  /** Períodos do contrato, mais recentes primeiro: os fechados como ficaram, os outros calculados agora. */
  async periods(id: string, query: QueryPeriodsDto) {
    const contract = await this.prisma.contract.findUnique({ where: { id }, include: ONE_INCLUDE });
    if (!contract) throw new NotFoundException("Contrato não encontrado");
    const spec = specOf(contract);
    const onDay = today();
    const last = lastStartedIndex(spec, onDay);
    const from = query.cursor !== undefined ? Math.min(Number(query.cursor), last) : last;
    const limit = query.limit ?? PERIODS_PAGE;
    const periods: Period[] = [];
    for (let index = from; index >= 0 && periods.length < limit; index--) periods.push(periodAt(spec, index)!);
    const lowest = periods[periods.length - 1]?.index ?? 0;
    const nextCursor = periods.length > 0 && lowest > 0 ? String(lowest - 1) : null;

    const [closedRows, lastClosed] = await Promise.all([
      this.prisma.contractPeriod.findMany({ where: { contractId: id, periodStart: { in: periods.map((p) => toDay(p.start)) } }, include: PERIOD_INCLUDE }),
      this.prisma.contractPeriod.findFirst({ where: { contractId: id }, orderBy: { periodStart: "desc" }, select: { periodStart: true } }),
    ]);
    const closedByStart = new Map(closedRows.map((row) => [day(row.periodStart), row]));
    const lastClosedStart = lastClosed ? day(lastClosed.periodStart) : null;
    const equipment = contract.equipment.map((link) => link.equipment);
    const open = periods.filter((p) => !closedByStart.has(p.start));
    const usage = await computeUsage(this.prisma, contract, open, equipment.map((e) => e.id));

    const items = periods.map((period) => {
      const closed = closedByStart.get(period.start);
      if (closed) {
        return { index: period.index, start: period.start, end: period.end, closable: false, reopenable: closed.status === "CLOSED" && period.start === lastClosedStart, ...this.closedView(closed) };
      }
      const perEquipment = usage.get(period.index)!;
      const lines = equipment.map((e) => {
        const u = perEquipment.get(e.id)!;
        return { equipment: this.equipmentView(e), state: u.state, start: this.pointView(u.start), end: this.pointView(u.end), monoPages: u.monoPages, colorPages: u.colorPages };
      });
      const totals = periodTotals(contract, lines);
      const missing = lines.some((l) => l.state === "MISSING");
      const status: PeriodStatus = period.end >= onDay ? "CURRENT" : missing ? "MISSING" : "OPEN";
      return {
        index: period.index,
        start: period.start,
        end: period.end,
        id: null,
        status,
        closable: status === "OPEN" && (!lastClosedStart || period.start > lastClosedStart),
        reopenable: false,
        fee: Number(contract.fee),
        includedMono: contract.includedMono,
        includedColor: contract.includedColor,
        priceMono: Number(contract.priceMono),
        priceColor: Number(contract.priceColor),
        monoPages: totals.monoPages,
        colorPages: totals.colorPages,
        excessMono: totals.excessMono,
        excessColor: totals.excessColor,
        excessAmount: Number(totals.excessAmount),
        total: Number(totals.total),
        closedAt: null,
        closedBy: null,
        invoicedAt: null,
        invoicedBy: null,
        documentNumber: null,
        lines,
      };
    });
    return { items, nextCursor };
  }

  private pointView(p: Usage["start"]) {
    return p ? { day: p.day, mono: p.mono, color: p.color } : null;
  }

  /**
   * Fechar um período: depois de acabar, sem leituras em falta, sempre para a frente. Tranca o contrato e os
   * equipamentos (as leituras não mudam a meio) e guarda a fotografia; as leituras usadas deixam de se poder alterar.
   */
  async closePeriod(id: string, dto: ClosePeriodDto, userId: string) {
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.lockContract(tx, id);
        const contract = await tx.contract.findUniqueOrThrow({ where: { id }, include: { equipment: { select: { equipmentId: true } } } });
        const spec = specOf(contract);
        const index = periodIndexOn(spec, dto.start);
        const period = periodAt(spec, index);
        if (!period || period.start !== dto.start) throw new BadRequestException("Essa data não é o início de um período do contrato");
        if (period.end >= today()) throw new BadRequestException(`O período ${periodLabel(period)} ainda não acabou`);
        const lastClosed = await tx.contractPeriod.findFirst({ where: { contractId: id }, orderBy: { periodStart: "desc" }, select: { periodStart: true } });
        if (lastClosed && day(lastClosed.periodStart) === period.start) throw new ConflictException("Esse período já está fechado");
        if (lastClosed && day(lastClosed.periodStart) > period.start) throw new ConflictException("Já há um período fechado depois deste: os períodos fecham-se por ordem");
        const ids = contract.equipment.map((l) => l.equipmentId);
        await MeterReadingsService.lockEquipment(tx, ids);
        const perEquipment = (await computeUsage(tx, contract, [period], ids)).get(period.index)!;
        const missing = ids.filter((e) => perEquipment.get(e)!.state === "MISSING");
        if (missing.length) {
          const numbers = await tx.equipment.findMany({ where: { id: { in: missing } }, select: { number: true }, orderBy: { number: "asc" } });
          throw new BadRequestException(`Faltam leituras no período: ${numbers.map((n) => equipmentCode(n.number)).join(", ")}`);
        }
        const usages = ids.map((e) => ({ equipmentId: e, ...perEquipment.get(e)! }));
        const totals = periodTotals(contract, usages);
        await tx.contractPeriod.create({
          data: {
            contractId: id,
            periodStart: toDay(period.start),
            periodEnd: toDay(period.end),
            fee: contract.fee,
            includedMono: contract.includedMono,
            includedColor: contract.includedColor,
            priceMono: contract.priceMono,
            priceColor: contract.priceColor,
            ...totals,
            closedById: userId,
            lines: {
              create: usages.map((u) => ({
                equipmentId: u.equipmentId,
                startReadingId: u.start!.id,
                endReadingId: u.end!.id,
                startMono: u.start!.mono,
                endMono: u.end!.mono,
                startColor: u.start!.color,
                endColor: u.end!.color,
                monoPages: u.monoPages,
                colorPages: u.colorPages,
              })),
            },
          },
        });
        const excess = totals.excessMono || totals.excessColor ? ` (a mais: ${totals.excessMono} a preto, ${totals.excessColor} a cores)` : "";
        await this.note(tx, id, `Período ${periodLabel(period)} fechado: ${totals.monoPages} páginas a preto e ${totals.colorPages} a cores${excess}; total ${money(totals.total)}`, userId);
      });
    } catch (err) {
      // Dois fechos do mesmo período ao mesmo tempo: o segundo espera pelo trinco e vê o primeiro; esta é a segunda guarda.
      if (isUniqueViolation(err)) throw new ConflictException("Esse período já está fechado");
      throw err;
    }
    return this.periodById(id, dto.start);
  }

  private async periodById(contractId: string, start: string) {
    const row = await this.prisma.contractPeriod.findUnique({ where: { contractId_periodStart: { contractId, periodStart: toDay(start) } }, include: PERIOD_INCLUDE });
    if (!row) throw new NotFoundException("Período não encontrado");
    return { start: day(row.periodStart), end: day(row.periodEnd), ...this.closedView(row) };
  }

  /** Reabrir: só o último fechado e só se não estiver faturado (as leituras voltam a poder corrigir-se). */
  async reopenPeriod(id: string, periodId: string, userId: string) {
    await this.prisma.$transaction(async (tx) => {
      await this.lockContract(tx, id);
      const period = await tx.contractPeriod.findFirst({ where: { id: periodId, contractId: id } });
      if (!period) throw new NotFoundException("Período não encontrado");
      if (period.status !== "CLOSED") throw new ConflictException("O período está faturado: desmarca-o primeiro");
      const later = await tx.contractPeriod.count({ where: { contractId: id, periodStart: { gt: period.periodStart } } });
      if (later) throw new ConflictException("Só se reabre o último período fechado");
      await tx.contractPeriod.delete({ where: { id: periodId } });
      await this.note(tx, id, `Período ${periodLabel({ start: day(period.periodStart), end: day(period.periodEnd) })} reaberto`, userId);
    });
  }

  async invoicePeriod(id: string, periodId: string, dto: InvoicePeriodDto, userId: string) {
    const documentNumber = dto.documentNumber?.trim() || null;
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.contractPeriod.updateMany({
        where: { id: periodId, contractId: id, status: "CLOSED" },
        data: { status: "INVOICED", invoicedAt: new Date(), invoicedById: userId, documentNumber },
      });
      const period = await tx.contractPeriod.findFirst({ where: { id: periodId, contractId: id } });
      if (!period) throw new NotFoundException("Período não encontrado");
      if (count === 0) throw new ConflictException("O período já está faturado");
      const label = periodLabel({ start: day(period.periodStart), end: day(period.periodEnd) });
      await this.note(tx, id, `Período ${label} faturado${documentNumber ? `: ${documentNumber}` : ""}`, userId);
    });
    return this.periodByIdOnly(periodId);
  }

  async uninvoicePeriod(id: string, periodId: string, userId: string) {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.contractPeriod.updateMany({
        where: { id: periodId, contractId: id, status: "INVOICED" },
        data: { status: "CLOSED", invoicedAt: null, invoicedById: null, documentNumber: null },
      });
      const period = await tx.contractPeriod.findFirst({ where: { id: periodId, contractId: id } });
      if (!period) throw new NotFoundException("Período não encontrado");
      if (count === 0) throw new ConflictException("O período não está faturado");
      await this.note(tx, id, `Período ${periodLabel({ start: day(period.periodStart), end: day(period.periodEnd) })} desmarcado como faturado`, userId);
    });
    return this.periodByIdOnly(periodId);
  }

  private async periodByIdOnly(periodId: string) {
    const row = await this.prisma.contractPeriod.findUniqueOrThrow({ where: { id: periodId }, include: PERIOD_INCLUDE });
    return { start: day(row.periodStart), end: day(row.periodEnd), ...this.closedView(row) };
  }

  /** Períodos fechados de todos os contratos: por faturar (os mais antigos primeiro) ou faturados (os mais recentes). */
  async billingPeriods(query: QueryBillingPeriodsDto) {
    const status = query.status ?? "CLOSED";
    const key = status === "CLOSED" ? TO_INVOICE_KEY : INVOICED_KEY;
    const where: Prisma.ContractPeriodWhereInput = { status };
    const page = await readPage(key, query, (after, take) =>
      this.prisma.contractPeriod.findMany({
        where: after ? { AND: [where, after] } : where,
        orderBy: orderByKey(key),
        take,
        include: {
          invoicedBy: { select: { id: true, name: true } },
          contract: { select: { id: true, number: true, title: true, company: { select: { id: true, name: true } }, contact: { select: { id: true, name: true } } } },
        },
      }),
    );
    return {
      ...page,
      items: page.items.map((row) => ({
        id: row.id,
        status: row.status,
        start: day(row.periodStart),
        end: day(row.periodEnd),
        contract: { id: row.contract.id, code: contractCode(row.contract.number), title: row.contract.title, company: row.contract.company, contact: row.contract.contact },
        monoPages: row.monoPages,
        colorPages: row.colorPages,
        excessMono: row.excessMono,
        excessColor: row.excessColor,
        fee: Number(row.fee),
        excessAmount: Number(row.excessAmount),
        total: Number(row.total),
        closedAt: row.closedAt,
        invoicedAt: row.invoicedAt,
        invoicedBy: row.invoicedBy,
        documentNumber: row.documentNumber,
      })),
    };
  }
}
