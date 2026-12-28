import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, ProposalLineBilling, ProposalStatus, Role } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { PermissionsService } from "../auth/permissions.service";
import { AutomationsService } from "../automations/automations.service";
import { WebhooksService } from "../webhooks/webhooks.service";
import { foldSearch } from "../common/search-text";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { lockedTransaction } from "../common/locked-transaction";
import { monotonicNow } from "../common/monotonic-clock";
import { dayIn } from "../common/time-zone";
import { DEFAULT_TIME_ZONE } from "../time-entries/time-entry-rules";
import { computeLine, computeTotals, contractTotals, margin, proposalCode } from "./proposal-math";
import { CreateProposalDto, CreateProposalLineDto, QueryProposalsDto, RejectProposalDto, UpdateProposalDto, UpdateProposalLineDto } from "./dto/proposal.dto";
import { ApprovalEvents, ApprovalsService } from "../approvals/approvals.service";
import { PriceListsService } from "../price-lists/price-lists.service";
import { ScopesService } from "../auth/scopes.service";
import { Viewer } from "../auth/read-scopes";

/** No máximo isto por proposta: as linhas vêm sempre todas com a proposta. */
export const MAX_LINES_PER_PROPOSAL = 200;
/** Validade por omissão (o que o globaltoner-orcamentos escreve nas propostas). */
export const DEFAULT_VALIDITY_DAYS = 30;
/** Filtro «validade a terminar» da lista: os próximos dias (Fase 8c). */
export const ENDING_SOON_DAYS = 7;
/** O maior valor que cabe nas colunas dos totais (DECIMAL(14,2)). */
const MAX_TOTAL = new Prisma.Decimal("999999999999.99");

const STATUS_LABEL: Record<ProposalStatus, string> = {
  DRAFT: "em rascunho",
  READY: "preparada",
  SENT: "enviada",
  ACCEPTED: "aceite",
  REJECTED: "rejeitada",
};
const BILLING_LABEL: Record<ProposalLineBilling, string> = { ONE_OFF: "pagamento único", MONTHLY: "mensal" };

/** Transições permitidas: de → para (rejeitar tem o seu método, com motivo). */
/** Estados que fecham a proposta (gatilho «fechado» das automações). */
const CLOSED_STATUSES: ProposalStatus[] = ["ACCEPTED", "REJECTED"];

const NEXT = {
  prepare: { from: "DRAFT", to: "READY" },
  reopen: { from: "READY", to: "DRAFT" },
  send: { from: "READY", to: "SENT" },
  accept: { from: "SENT", to: "ACCEPTED" },
  reject: { from: "SENT", to: "REJECTED" },
} as const satisfies Record<string, { from: ProposalStatus; to: ProposalStatus }>;

const PARTY = {
  company: { select: { id: true, name: true, taxId: true } },
  contact: { select: { id: true, name: true, email: true } },
  deal: { select: { id: true, title: true } },
  assignee: { select: { id: true, name: true } },
} as const;
const LINE_ORDER: Prisma.ProposalLineOrderByWithRelationInput[] = [{ position: "asc" }, { id: "asc" }];
const DETAIL = { ...PARTY, createdBy: { select: { id: true, name: true } }, lines: { orderBy: LINE_ORDER } } satisfies Prisma.ProposalInclude;
const LIST = { ...PARTY, _count: { select: { lines: true } } } satisfies Prisma.ProposalInclude;

type DetailRow = Prisma.ProposalGetPayload<{ include: typeof DETAIL }>;
type ListRow = Prisma.ProposalGetPayload<{ include: typeof LIST }>;
type LineRow = DetailRow["lines"][number];
type Tx = Prisma.TransactionClient;

/** Mais recentes primeiro. */
const LIST_KEY: KeyField[] = [
  { field: "createdAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const toDay = (s: string) => new Date(`${s}T00:00:00Z`);
const ptDay = (s: string) => s.split("-").reverse().join("/");
const pt = (n: number, digits = 2) => n.toLocaleString("pt-PT", { minimumFractionDigits: 0, maximumFractionDigits: digits });
const euros = (n: number) => `${n.toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

/**
 * Propostas internas (Fase 8a, docs/plano-fase-8-propostas.md). Documento interno: o CRM não emite a proposta (D2),
 * guarda a versão da equipa — linhas únicas e mensais, custos, margem e estado — e a referência do documento emitido
 * noutro programa. Estados fixos em código; as linhas só mudam em rascunho, com a proposta bloqueada para os totais
 * (recalculados pelo servidor) não se pisarem. Custos e margens só para quem tem a área «Propostas» ou «Catálogo».
 */
@Injectable()
export class ProposalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly permissions: PermissionsService,
    private readonly automations: AutomationsService,
    private readonly webhooks: WebhooksService,
    private readonly approvals: ApprovalsService,
    private readonly priceLists: PriceListsService,
    private readonly scopes: ScopesService,
  ) {}

  /**
   * Quem vê custos e margens: a área «Propostas» ou a «Catálogo de produtos». Escrever (custos incluídos) exige a área
   * «Propostas» (guarda da rota), que já os mostra: não há quem escreva propostas sem ver os custos.
   */
  seesCosts(role: Role | undefined) {
    return this.permissions.canWrite(role, "proposals") || this.permissions.canWrite(role, "catalog");
  }

  // ---- Vistas ----

  private lineView(line: LineRow, seesCosts: boolean) {
    const { vat } = computeLine(line);
    const { unitCost, lineCost, ...rest } = line;
    return {
      ...rest,
      quantity: Number(line.quantity),
      unitPrice: Number(line.unitPrice),
      discountPct: Number(line.discountPct),
      vatRate: Number(line.vatRate),
      lineTotal: Number(line.lineTotal),
      vatAmount: Number(vat),
      ...(seesCosts ? { unitCost: Number(unitCost), lineCost: Number(lineCost), ...margin(line.lineTotal, lineCost) } : {}),
    };
  }

  /** Cabeçalho com os totais (os custos e as margens só para quem os vê). */
  private headView<T extends Omit<ListRow, "_count">>(p: T, seesCosts: boolean) {
    const { oneOffSubtotal, oneOffVat, oneOffTotal, oneOffCost, monthlySubtotal, monthlyVat, monthlyTotal, monthlyCost, validUntil, ...rest } = p;
    const contract = contractTotals(p, p.termMonths);
    return {
      ...rest,
      code: proposalCode(p.number),
      validUntil: day(validUntil),
      oneOff: {
        subtotal: Number(oneOffSubtotal),
        vatTotal: Number(oneOffVat),
        total: Number(oneOffTotal),
        ...(seesCosts ? { cost: Number(oneOffCost), ...margin(oneOffSubtotal, oneOffCost) } : {}),
      },
      monthly: {
        subtotal: Number(monthlySubtotal),
        vatTotal: Number(monthlyVat),
        total: Number(monthlyTotal),
        ...(seesCosts ? { cost: Number(monthlyCost), ...margin(monthlySubtotal, monthlyCost) } : {}),
      },
      contract: contract ? { termMonths: p.termMonths, subtotal: contract.subtotal, ...(seesCosts ? { cost: contract.cost, margin: contract.margin, marginPct: contract.marginPct } : {}) } : null,
      seesCosts,
    };
  }

  async findPage(query: QueryProposalsDto, role?: Role) {
    const where: Prisma.ProposalWhereInput = {};
    const term = query.search?.trim();
    if (term) {
      const folded = foldSearch(term);
      const number = /^(?:pi-?)?0*(\d{1,9})$/i.exec(term);
      where.OR = [
        ...(number ? [{ number: Number(number[1]) }] : []),
        { searchText: { contains: folded } },
        { company: { searchText: { contains: folded } } },
        { contact: { searchText: { contains: folded } } },
      ];
    }
    if (query.status) where.status = query.status;
    if (query.companyId) where.companyId = query.companyId;
    if (query.contactId) where.contactId = query.contactId;
    if (query.dealId) where.dealId = query.dealId;
    if (query.assigneeId) where.assigneeId = query.assigneeId;
    if (query.validity) {
      // Só as enviadas (as que esperam resposta do cliente); «hoje» no fuso da empresa.
      const today = toDay(dayIn(new Date(), DEFAULT_TIME_ZONE));
      where.AND = [
        { status: "SENT" },
        query.validity === "expired"
          ? { validUntil: { lt: today } }
          : { validUntil: { gte: today, lte: new Date(today.getTime() + ENDING_SOON_DAYS * 86_400_000) } },
      ];
    }
    const page = await readPage(LIST_KEY, query, (after, take) =>
      this.prisma.proposal.findMany({ where: after ? { AND: [where, after] } : where, orderBy: orderByKey(LIST_KEY), take, include: LIST }),
    );
    const seesCosts = this.seesCosts(role);
    return {
      ...page,
      items: page.items.map(({ _count, ...p }) => ({ ...this.headView(p, seesCosts), lineCount: _count.lines })),
    };
  }

  async findOne(id: string, role?: Role) {
    const p = await this.load(id);
    const seesCosts = this.seesCosts(role);
    const { lines, createdBy, ...head } = p;
    return { ...this.headView(head, seesCosts), createdBy, lines: lines.map((l) => this.lineView(l, seesCosts)) };
  }

  private async load(id: string, tx: Tx | PrismaService = this.prisma) {
    const proposal = await tx.proposal.findUnique({ where: { id }, include: DETAIL });
    if (!proposal) throw new NotFoundException("Proposta não encontrada");
    return proposal;
  }

  /** Bloqueia a proposta até ao fim da transação e devolve o essencial. */
  private async lock(tx: Tx, id: string) {
    const [row] = await tx.$queryRaw<Array<{ id: string; number: number; status: ProposalStatus; title: string; dealId: string | null }>>`
      SELECT "id", "number", "status", "title", "dealId" FROM "Proposal" WHERE "id" = ${id} FOR UPDATE`;
    if (!row) throw new NotFoundException("Proposta não encontrada");
    return row;
  }

  /** Nota na timeline da proposta. */
  private note(tx: Tx | PrismaService, proposalId: string, description: string, userId: string) {
    return tx.timelineEvent.create({ data: { entityType: "PROPOSAL", entityId: proposalId, type: "SYSTEM", description, userId, createdAt: monotonicNow() } });
  }

  /** Nota na timeline do negócio da proposta (se tiver): «Proposta PI-0001 «título» enviada». */
  private dealNote(tx: Tx | PrismaService, p: { number: number; title: string; dealId: string | null }, what: string, userId: string) {
    if (!p.dealId) return;
    return tx.timelineEvent.create({
      data: { entityType: "DEAL", entityId: p.dealId, type: "SYSTEM", description: `Proposta ${proposalCode(p.number)} «${p.title}» ${what}`, userId, createdAt: monotonicNow() },
    });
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

  /**
   * O negócio existe (com o módulo ligado) e é do mesmo cliente: se tiver empresa ou contacto, pelo menos um tem de
   * coincidir com os da proposta. Um negócio sem cliente aceita-se.
   */
  private async assertDeal(dealId: string, companyId: string | null, contactId: string | null, viewer?: Viewer) {
    if (!this.modules.isEnabled("deals")) throw new BadRequestException("O módulo «Funis e negócios» está desligado");
    const deal = await this.prisma.deal.findUnique({ where: { id: dealId }, select: { companyId: true, contactId: true } });
    // Um negócio fora do âmbito de quem liga (Fase 10b1) é como se não existisse.
    if (!deal || !(await this.scopes.canSee(viewer, "DEAL", dealId))) throw new BadRequestException("Negócio não encontrado");
    if (!deal.companyId && !deal.contactId) return;
    const same = (!!deal.companyId && deal.companyId === companyId) || (!!deal.contactId && deal.contactId === contactId);
    if (!same) throw new BadRequestException("Esse negócio é de outro cliente");
  }

  private async assertAssignee(assigneeId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: assigneeId }, select: { active: true } });
    if (!user) throw new BadRequestException("Responsável não encontrado");
    if (!user.active) throw new BadRequestException("Esse utilizador está desativado");
  }

  /** Para os webhooks (Fase 8c): a proposta sem custos nem margens (os webhooks não têm papéis). */
  private async eventBase(id: string) {
    const p = await this.prisma.proposal.findUnique({ where: { id } });
    if (!p) return null;
    return {
      proposalId: p.id,
      number: proposalCode(p.number),
      title: p.title,
      status: p.status,
      companyId: p.companyId,
      contactId: p.contactId,
      dealId: p.dealId,
      assigneeId: p.assigneeId,
      externalReference: p.externalReference,
      validUntil: day(p.validUntil),
      termMonths: p.termMonths,
      oneOffSubtotal: Number(p.oneOffSubtotal),
      monthlySubtotal: Number(p.monthlySubtotal),
    };
  }

  // ---- Proposta ----

  async create(dto: CreateProposalDto, userId: string, role?: Role) {
    const companyId = dto.companyId || null;
    const contactId = dto.contactId || null;
    const dealId = dto.dealId || null;
    await this.assertCustomer(companyId, contactId);
    if (dealId) await this.assertDeal(dealId, companyId, contactId, role ? { userId, role } : undefined);
    if (dto.assigneeId) await this.assertAssignee(dto.assigneeId);
    const validUntil = dto.validUntil ? toDay(dto.validUntil) : toDay(new Date(Date.now() + DEFAULT_VALIDITY_DAYS * 86_400_000).toISOString().slice(0, 10));
    const created = await lockedTransaction(this.prisma, async (tx) => {
      const p = await tx.proposal.create({
        data: {
          title: dto.title.trim(),
          companyId,
          contactId,
          dealId,
          assigneeId: dto.assigneeId || null,
          validUntil,
          termMonths: dto.termMonths ?? null,
          externalReference: dto.externalReference?.trim() || null,
          notes: dto.notes?.trim() || null,
          createdById: userId,
        },
      });
      await this.note(tx, p.id, `Proposta ${proposalCode(p.number)} criada`, userId);
      await this.dealNote(tx, p, "criada", userId);
      return p;
    });
    // Depois de gravar (Fase 8c): automações e webhook. Nunca falham a operação.
    await this.automations.dispatch({ entityType: "PROPOSAL", entityId: created.id, trigger: "CREATED", actorId: userId });
    const event = await this.eventBase(created.id);
    if (event) this.webhooks.trigger("proposal.created", event);
    return this.findOne(created.id, role);
  }

  async update(id: string, dto: UpdateProposalDto, userId: string, role?: Role) {
    const assigneeChanged = await lockedTransaction(this.prisma, async (tx) => {
      const locked = await this.lock(tx, id);
      const existing = await tx.proposal.findUniqueOrThrow({ where: { id } });
      if (existing.status === "ACCEPTED" || existing.status === "REJECTED") {
        throw new ConflictException(`A proposta está ${STATUS_LABEL[existing.status]}: já não se altera`);
      }
      const companyId = dto.companyId === undefined ? existing.companyId : dto.companyId;
      const contactId = dto.contactId === undefined ? existing.contactId : dto.contactId;
      const dealId = dto.dealId === undefined ? existing.dealId : dto.dealId;
      const partyChanges = dto.companyId !== undefined || dto.contactId !== undefined || dto.dealId !== undefined;
      if (partyChanges) {
        if (existing.status !== "DRAFT") throw new ConflictException("O cliente e o negócio só se mudam enquanto a proposta é rascunho");
        await this.assertCustomer(companyId, contactId);
        // Só o negócio que se liga agora tem de ser visível (manter o que já estava ligado não pede nada).
        const linking = dto.dealId !== undefined && dto.dealId !== existing.dealId && role ? { userId, role } : undefined;
        if (dealId) await this.assertDeal(dealId, companyId, contactId, linking);
      }
      if (dto.assigneeId) await this.assertAssignee(dto.assigneeId);
      const text = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);
      const updated = await tx.proposal.update({
        where: { id },
        data: {
          title: dto.title?.trim(),
          companyId: dto.companyId,
          contactId: dto.contactId,
          dealId: dto.dealId,
          assigneeId: dto.assigneeId,
          validUntil: dto.validUntil === undefined ? undefined : dto.validUntil ? toDay(dto.validUntil) : null,
          termMonths: dto.termMonths,
          externalReference: text(dto.externalReference),
          notes: text(dto.notes),
        },
      });
      const notes: string[] = [];
      if (updated.title !== existing.title) notes.push(`Título: ${updated.title}`);
      if (dto.assigneeId !== undefined && dto.assigneeId !== existing.assigneeId) {
        const name = dto.assigneeId ? (await tx.user.findUnique({ where: { id: dto.assigneeId }, select: { name: true } }))?.name : null;
        notes.push(name ? `Responsável: ${name}` : "Sem responsável");
      }
      if (dto.validUntil !== undefined && (dto.validUntil ?? null) !== day(existing.validUntil)) notes.push(dto.validUntil ? `Válida até ${ptDay(dto.validUntil)}` : "Sem data de validade");
      if (dto.termMonths !== undefined && (dto.termMonths ?? null) !== existing.termMonths) notes.push(dto.termMonths ? `Duração do contrato: ${dto.termMonths} meses` : "Sem duração do contrato");
      if (updated.externalReference !== existing.externalReference) notes.push(updated.externalReference ? `Referência externa: ${updated.externalReference}` : "Sem referência externa");
      for (const n of notes) await this.note(tx, id, n, userId);
      if (dealId !== existing.dealId) {
        if (existing.dealId) await this.dealNote(tx, { ...locked, dealId: existing.dealId }, "desligada deste negócio", userId);
        await this.dealNote(tx, { ...locked, title: updated.title, dealId }, "ligada a este negócio", userId);
        await this.note(tx, id, dealId ? "Negócio mudado" : "Sem negócio", userId);
      }
      return updated.assigneeId !== existing.assigneeId;
    });
    if (assigneeChanged) await this.automations.dispatch({ entityType: "PROPOSAL", entityId: id, trigger: "FIELD_CHANGED", changedFields: ["assigneeId"], actorId: userId });
    return this.findOne(id, role);
  }

  async remove(id: string, userId: string) {
    await lockedTransaction(this.prisma, async (tx) => {
      const p = await this.lock(tx, id);
      if (p.status !== "DRAFT") throw new ConflictException("Só se apagam rascunhos");
      // Os valores dos campos personalizados não têm chave estrangeira (polimórficos): apagam-se juntamente. A nota no
      // negócio fica (a proposta existiu).
      await tx.customFieldValue.deleteMany({ where: { entityType: "PROPOSAL", entityId: id } });
      await tx.proposal.delete({ where: { id } });
      await this.dealNote(tx, p, "apagada", userId);
    });
  }

  // ---- Linhas (só em rascunho) ----

  /** Recalcula e guarda os totais a partir das linhas (dentro da transação com a proposta bloqueada). */
  private async refreshTotals(tx: Tx, proposalId: string) {
    const lines = await tx.proposalLine.findMany({ where: { proposalId }, select: { billing: true, quantity: true, unitPrice: true, discountPct: true, vatRate: true, unitCost: true } });
    const totals = computeTotals(lines);
    if (Object.values(totals).some((v) => v.greaterThan(MAX_TOTAL))) throw new BadRequestException("Os totais da proposta ficam grandes demais");
    await tx.proposal.update({ where: { id: proposalId }, data: totals });
  }

  private async draftLock(tx: Tx, proposalId: string) {
    const p = await this.lock(tx, proposalId);
    if (p.status !== "DRAFT") throw new ConflictException("As linhas só se alteram enquanto a proposta é rascunho");
    return p;
  }

  /** Valor e custo da linha, com os limites das colunas. */
  private lineAmounts(input: Parameters<typeof computeLine>[0]) {
    const { net, cost } = computeLine(input);
    if (net.greaterThan(MAX_TOTAL) || cost.greaterThan(MAX_TOTAL)) throw new BadRequestException("A linha fica grande demais");
    return { lineTotal: net, lineCost: cost };
  }

  /** Custo do produto: o do fornecedor preferido, senão o do único fornecedor, senão 0. */
  private productCost(suppliers: Array<{ preferredFor: string | null; costPrice: Prisma.Decimal | null }>) {
    const chosen = suppliers.find((s) => s.preferredFor) ?? (suppliers.length === 1 ? suppliers[0] : null);
    return chosen?.costPrice != null ? Number(chosen.costPrice) : 0;
  }

  async addLine(proposalId: string, dto: CreateProposalLineDto, userId: string, role?: Role) {
    await lockedTransaction(this.prisma, async (tx) => {
      await this.draftLock(tx, proposalId);
      const count = await tx.proposalLine.count({ where: { proposalId } });
      if (count >= MAX_LINES_PER_PROPOSAL) throw new BadRequestException(`Uma proposta tem no máximo ${MAX_LINES_PER_PROPOSAL} linhas`);

      let product: { id: string; sku: string; name: string; salePrice: Prisma.Decimal | null; categoryId: string | null; vatRate: Prisma.Decimal; cost: number } | null = null;
      if (dto.productId) {
        if (!this.modules.isEnabled("produtos")) throw new BadRequestException("O módulo «Produtos» está desligado: descreve a linha à mão");
        const found = await tx.product.findUnique({
          where: { id: dto.productId },
          select: { id: true, sku: true, name: true, salePrice: true, categoryId: true, vatRate: true, active: true, suppliers: { select: { preferredFor: true, costPrice: true } } },
        });
        if (!found) throw new BadRequestException("Produto não encontrado");
        if (!found.active) throw new BadRequestException("Esse produto está desativado");
        product = { ...found, cost: this.productCost(found.suppliers) };
      }
      const description = dto.description?.trim() || product?.name;
      if (!description) throw new BadRequestException("Descreve a linha");
      // Sem o preço no pedido, o da lista de preços do cliente (Fase 9i) ou o do catálogo.
      const customer = await tx.proposal.findUniqueOrThrow({ where: { id: proposalId }, select: { companyId: true, contactId: true } });
      const price = product
        ? await this.priceLists.linePrice(tx, product, customer, dto)
        : { unitPrice: dto.unitPrice, discountPct: dto.discountPct ?? 0, from: null };
      const unitPrice = price.unitPrice;
      if (unitPrice === undefined) throw new BadRequestException(product ? "Esse produto não tem preço: indica o preço" : "Indica o preço");
      const vatRate = dto.vatRate ?? (product ? Number(product.vatRate) : undefined);
      if (vatRate === undefined) throw new BadRequestException("Indica a taxa de IVA");
      const values = { quantity: dto.quantity, unitPrice, discountPct: price.discountPct, vatRate, unitCost: dto.unitCost ?? product?.cost ?? 0 };
      const last = await tx.proposalLine.aggregate({ where: { proposalId }, _max: { position: true } });
      const line = await tx.proposalLine.create({
        data: {
          proposalId,
          position: (last._max.position ?? -1) + 1,
          productId: product?.id ?? null,
          sku: dto.sku === undefined ? (product?.sku ?? null) : dto.sku?.trim() || null,
          description,
          billing: dto.billing ?? "ONE_OFF",
          ...values,
          ...this.lineAmounts(values),
          note: dto.note?.trim() || null,
        },
      });
      await this.refreshTotals(tx, proposalId);
      await this.note(tx, proposalId, `Linha acrescentada: ${lineText(line)}${price.from ? ` (${price.from})` : ""}`, userId);
    });
    return this.findOne(proposalId, role);
  }

  async updateLine(proposalId: string, lineId: string, dto: UpdateProposalLineDto, userId: string, role?: Role) {
    await lockedTransaction(this.prisma, async (tx) => {
      await this.draftLock(tx, proposalId);
      const existing = await tx.proposalLine.findFirst({ where: { id: lineId, proposalId } });
      if (!existing) throw new NotFoundException("Linha não encontrada");
      const values = {
        quantity: dto.quantity ?? existing.quantity,
        unitPrice: dto.unitPrice ?? existing.unitPrice,
        discountPct: dto.discountPct ?? existing.discountPct,
        vatRate: dto.vatRate ?? existing.vatRate,
        unitCost: dto.unitCost ?? existing.unitCost,
      };
      const line = await tx.proposalLine.update({
        where: { id: lineId },
        data: {
          description: dto.description?.trim(),
          sku: dto.sku === undefined ? undefined : dto.sku?.trim() || null,
          billing: dto.billing,
          ...values,
          ...this.lineAmounts(values),
          note: dto.note === undefined ? undefined : dto.note?.trim() || null,
        },
      });
      await this.refreshTotals(tx, proposalId);
      const before = lineText(existing);
      const after = lineText(line);
      if (before !== after) await this.note(tx, proposalId, `Linha alterada: ${before} → ${after}`, userId);
    });
    return this.findOne(proposalId, role);
  }

  async removeLine(proposalId: string, lineId: string, userId: string, role?: Role) {
    await lockedTransaction(this.prisma, async (tx) => {
      await this.draftLock(tx, proposalId);
      const existing = await tx.proposalLine.findFirst({ where: { id: lineId, proposalId } });
      if (!existing) throw new NotFoundException("Linha não encontrada");
      await tx.proposalLine.delete({ where: { id: lineId } });
      await this.refreshTotals(tx, proposalId);
      await this.note(tx, proposalId, `Linha retirada: ${lineText(existing)}`, userId);
    });
    return this.findOne(proposalId, role);
  }

  // ---- Estados ----

  private assertFrom(p: { status: ProposalStatus }, step: keyof typeof NEXT) {
    const t = NEXT[step];
    if (p.status !== t.from) throw new ConflictException(`A proposta está ${STATUS_LABEL[p.status]}: não pode passar a ${STATUS_LABEL[t.to]}`);
  }

  /** Muda o estado, com as datas que o acompanham, a nota na proposta e no negócio. */
  private async transition(id: string, step: keyof typeof NEXT, userId: string, role: Role | undefined, reason?: string) {
    const { from, to } = NEXT[step];
    const approvalEvents: ApprovalEvents = [];
    await lockedTransaction(this.prisma, async (tx) => {
      const p = await this.lock(tx, id);
      this.assertFrom(p, step);
      // Aprovações (Fase 9h): só se envia com a aprovação válida, quando a regra a pede.
      if (step === "send") await this.approvals.gate(tx, "PROPOSAL", id, userId, approvalEvents);
      const now = new Date();
      let data: Prisma.ProposalUpdateInput;
      let what: string;
      switch (step) {
        case "prepare": {
          const full = await tx.proposal.findUniqueOrThrow({ where: { id }, select: { companyId: true, contactId: true, _count: { select: { lines: true } } } });
          if (full._count.lines === 0) throw new BadRequestException("Acrescenta pelo menos uma linha antes de a dar como preparada");
          if (!full.companyId && !full.contactId) throw new BadRequestException("Indica o cliente antes de a dar como preparada");
          data = { status: "READY", preparedAt: now };
          what = "preparada";
          break;
        }
        case "reopen":
          data = { status: "DRAFT", preparedAt: null };
          what = "reaberta (volta a rascunho)";
          break;
        case "send":
          data = { status: "SENT", sentAt: now };
          what = "enviada ao cliente";
          break;
        case "accept":
          data = { status: "ACCEPTED", acceptedAt: now };
          what = "aceite pelo cliente";
          break;
        case "reject":
          data = { status: "REJECTED", rejectedAt: now, rejectReason: reason! };
          what = `rejeitada pelo cliente: ${reason}`;
          break;
      }
      const updated = await tx.proposal.update({ where: { id }, data, select: { externalReference: true } });
      const ref = step === "send" && updated.externalReference ? ` (referência ${updated.externalReference})` : "";
      await this.note(tx, id, `Proposta ${what}${ref}`, userId);
      await this.dealNote(tx, p, `${what}${ref}`, userId);
      // Preparada: pede a aprovação se a regra a pedir. Reaberta: o pedido pendente cancela-se (vai mudar).
      if (step === "prepare") await this.approvals.autoRequest(tx, "PROPOSAL", id, userId, approvalEvents);
      if (step === "reopen") await this.approvals.cancelPending(tx, "PROPOSAL", id, userId, "A proposta foi reaberta", approvalEvents);
    });
    await this.approvals.publish(approvalEvents);
    // Depois de gravar (Fase 8c): «campo alterado» do estado (a regra do acompanhamento olha para «enviada»), «fechado»
    // ao aceitar ou rejeitar, e o webhook.
    await this.automations.dispatch({ entityType: "PROPOSAL", entityId: id, trigger: "FIELD_CHANGED", changedFields: ["status"], actorId: userId });
    if (CLOSED_STATUSES.includes(to)) await this.automations.dispatch({ entityType: "PROPOSAL", entityId: id, trigger: "CLOSED", actorId: userId });
    const event = await this.eventBase(id);
    if (event) this.webhooks.trigger("proposal.status_changed", { ...event, from, to, ...(reason ? { reason } : {}) });
    return this.findOne(id, role);
  }

  prepare(id: string, userId: string, role?: Role) {
    return this.transition(id, "prepare", userId, role);
  }

  reopen(id: string, userId: string, role?: Role) {
    return this.transition(id, "reopen", userId, role);
  }

  send(id: string, userId: string, role?: Role) {
    return this.transition(id, "send", userId, role);
  }

  accept(id: string, userId: string, role?: Role) {
    return this.transition(id, "accept", userId, role);
  }

  reject(id: string, dto: RejectProposalDto, userId: string, role?: Role) {
    return this.transition(id, "reject", userId, role, dto.reason.trim());
  }
}

/** «2 × Toner (TN-2420) a 45,90 € −10% (mensal)»: para a timeline (sem o custo, que nem todos veem). */
export function lineText(line: { quantity: Prisma.Decimal | number; description: string; sku: string | null; unitPrice: Prisma.Decimal | number; discountPct: Prisma.Decimal | number; billing: ProposalLineBilling }) {
  const discount = Number(line.discountPct);
  return `${pt(Number(line.quantity))} × ${line.description}${line.sku ? ` (${line.sku})` : ""} a ${euros(Number(line.unitPrice))}${discount ? ` −${pt(discount)}%` : ""}${line.billing === "MONTHLY" ? ` (${BILLING_LABEL.MONTHLY})` : ""}`;
}
