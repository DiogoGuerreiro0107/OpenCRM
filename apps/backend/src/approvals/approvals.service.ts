import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { ApprovalEntity, ApprovalStatus, Prisma, Role } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { PermissionsService } from "../auth/permissions.service";
import { WebhooksService } from "../webhooks/webhooks.service";
import { RealtimeService } from "../realtime/realtime.service";
import { lockedTransaction } from "../common/locked-transaction";
import { monotonicNow } from "../common/monotonic-clock";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { proposalCode } from "../proposals/proposal-math";
import { orderCode } from "../orders/order-code";
import { ApprovalReason, approvalReasons, fingerprint, hideMargins, PolicyLike, proposalFigures } from "./approval-rules";
import { QueryApprovalsDto, UpdateApprovalPolicyDto } from "./dto/approval.dto";
import { NotificationsService } from "../notifications/notifications.service";
import { entityLink } from "../notifications/notification-types";

type Tx = Prisma.TransactionClient;

/** O módulo das aprovações. */
export const APPROVALS_MODULE = "aprovacoes";

const ENTITY_MODULE: Record<ApprovalEntity, string> = { PROPOSAL: "propostas", ORDER: "encomendas" };
const ENTITY_AREA = { PROPOSAL: "proposals", ORDER: "orders" } as const;
const NOUN: Record<ApprovalEntity, { the: string; a: string }> = { PROPOSAL: { the: "a proposta", a: "A proposta" }, ORDER: { the: "a encomenda", a: "A encomenda" } };
/** Estados em que se pode pedir (e decidir): antes de enviar ou confirmar. */
const REQUESTABLE: Record<ApprovalEntity, string[]> = { PROPOSAL: ["DRAFT", "READY"], ORDER: ["DRAFT"] };

const PENDING_FIRST: KeyField[] = [
  { field: "requestedAt", dir: "asc", kind: "date" },
  { field: "id", dir: "asc", kind: "string" },
];
const RECENT_FIRST: KeyField[] = [
  { field: "requestedAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];

const USER = { select: { id: true, name: true } } as const;
const REQUEST_INCLUDE = {
  requestedBy: USER,
  decidedBy: USER,
  proposal: { select: { id: true, number: true, title: true, status: true, company: { select: { id: true, name: true } }, contact: { select: { id: true, name: true } } } },
  order: { select: { id: true, number: true, status: true, company: { select: { id: true, name: true } }, contact: { select: { id: true, name: true } } } },
} satisfies Prisma.ApprovalRequestInclude;
type RequestRow = Prisma.ApprovalRequestGetPayload<{ include: typeof REQUEST_INCLUDE }>;

/** O registo a aprovar: o estado, o cliente, os valores e o que se aprova (para a impressão digital). */
interface Subject {
  type: ApprovalEntity;
  id: string;
  code: string;
  title: string | null;
  status: string;
  dealId: string | null;
  amount: number;
  marginPct: number | null;
  print: string;
}

/** Os avisos de uma transação (webhooks), publicados só depois de gravar (`publish`). */
/** Eventos (webhook, dados) dos pedidos criados ou fechados na transação, com quem os causou (para as notificações). */
export type ApprovalEvents = Array<[string, Record<string, unknown>, string?]>;

export interface Evaluation {
  subject: Subject;
  policy: PolicyLike | null;
  reasons: ApprovalReason[];
}

const n = (v: Prisma.Decimal | number | null | undefined) => (v === null || v === undefined ? null : Number(v));

/**
 * Aprovações das propostas e encomendas (Fase 9h, docs/plano-fase-9-extras.md). Uma regra por tipo; um pedido vale
 * para o que foi pedido (a impressão digital): se o registo mudar, é preciso pedir outra vez. As propostas e as
 * encomendas chamam `gate` antes de enviar ou confirmar, `autoRequest` ao dar a proposta como preparada e
 * `cancelPending` ao reabrir.
 */
@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly permissions: PermissionsService,
    private readonly webhooks: WebhooksService,
    private readonly realtime: RealtimeService,
    private readonly notifications: NotificationsService,
  ) {}

  private readonly logger = new Logger(ApprovalsService.name);

  enabled() {
    return this.modules.isEnabled(APPROVALS_MODULE);
  }

  /** Quem vê margens: como nas propostas (a área «Propostas» ou a «Catálogo de produtos»). */
  private seesCosts(role: Role | undefined) {
    return this.permissions.canWrite(role, "proposals") || this.permissions.canWrite(role, "catalog");
  }

  // ------------------------------------------------------------------------------------------------------ regras

  /** A regra do tipo (o campo sim/não só se ainda for um sim/não desse tipo). */
  private async policy(tx: Tx | PrismaService, type: ApprovalEntity): Promise<PolicyLike | null> {
    const p = await tx.approvalPolicy.findUnique({ where: { entityType: type }, include: { flagField: { select: { id: true, fieldLabel: true, fieldType: true, entityType: true } } } });
    if (!p) return null;
    const flag = p.flagField && p.flagField.fieldType === "BOOLEAN" && p.flagField.entityType === type ? { id: p.flagField.id, label: p.flagField.fieldLabel } : null;
    return { amountAbove: n(p.amountAbove), marginBelow: type === "PROPOSAL" ? n(p.marginBelow) : null, flagField: flag };
  }

  async policies() {
    const rows = await this.prisma.approvalPolicy.findMany({ include: { flagField: { select: { id: true, fieldLabel: true, fieldType: true, entityType: true } } } });
    return (["PROPOSAL", "ORDER"] as ApprovalEntity[]).map((type) => {
      const p = rows.find((r) => r.entityType === type);
      const flag = p?.flagField && p.flagField.fieldType === "BOOLEAN" && p.flagField.entityType === type ? { id: p.flagField.id, label: p.flagField.fieldLabel } : null;
      return { entityType: type, amountAbove: n(p?.amountAbove), marginBelow: type === "PROPOSAL" ? n(p?.marginBelow) : null, flagField: flag, selfApproval: p?.selfApproval ?? false };
    });
  }

  async updatePolicy(type: ApprovalEntity, dto: UpdateApprovalPolicyDto) {
    if (type === "ORDER" && dto.marginBelow !== undefined && dto.marginBelow !== null) throw new BadRequestException("As encomendas não têm custos: a margem mínima é só das propostas");
    if (dto.flagFieldId) {
      const field = await this.prisma.customField.findUnique({ where: { id: dto.flagFieldId }, select: { fieldType: true, entityType: true } });
      if (!field || field.entityType !== type) throw new BadRequestException(`O campo escolhido não é ${type === "PROPOSAL" ? "das propostas" : "das encomendas"}`);
      if (field.fieldType !== "BOOLEAN") throw new BadRequestException("O campo escolhido tem de ser do tipo sim/não");
    }
    const data = {
      ...(dto.amountAbove !== undefined ? { amountAbove: dto.amountAbove } : {}),
      ...(dto.marginBelow !== undefined ? { marginBelow: dto.marginBelow } : {}),
      ...(dto.flagFieldId !== undefined ? { flagFieldId: dto.flagFieldId } : {}),
      ...(dto.selfApproval !== undefined ? { selfApproval: dto.selfApproval } : {}),
    };
    await this.prisma.approvalPolicy.upsert({ where: { entityType: type }, create: { entityType: type, ...data }, update: data });
    this.realtime.emit("approvals", "POLICY_UPDATED");
    return (await this.policies()).find((p) => p.entityType === type)!;
  }

  // ------------------------------------------------------------------------------------------------------ avaliar

  private async subject(tx: Tx | PrismaService, type: ApprovalEntity, id: string): Promise<Subject | null> {
    if (type === "PROPOSAL") {
      const p = await tx.proposal.findUnique({
        where: { id },
        select: {
          number: true, title: true, status: true, companyId: true, contactId: true, dealId: true, termMonths: true,
          oneOffSubtotal: true, oneOffCost: true, monthlySubtotal: true, monthlyCost: true,
          lines: { orderBy: [{ position: "asc" }, { id: "asc" }], select: { productId: true, sku: true, description: true, billing: true, quantity: true, unitPrice: true, discountPct: true, vatRate: true, unitCost: true } },
        },
      });
      if (!p) return null;
      const figures = proposalFigures({ oneOffSubtotal: Number(p.oneOffSubtotal), oneOffCost: Number(p.oneOffCost), monthlySubtotal: Number(p.monthlySubtotal), monthlyCost: Number(p.monthlyCost), termMonths: p.termMonths });
      const print = fingerprint({ companyId: p.companyId, contactId: p.contactId, termMonths: p.termMonths, lines: p.lines });
      return { type, id, code: proposalCode(p.number), title: p.title, status: p.status, dealId: p.dealId, ...figures, print };
    }
    const o = await tx.salesOrder.findUnique({
      where: { id },
      select: {
        number: true, status: true, companyId: true, contactId: true, subtotal: true,
        lines: { orderBy: [{ position: "asc" }, { id: "asc" }], select: { productId: true, sku: true, description: true, quantity: true, unitPrice: true, discountPct: true, vatRate: true } },
      },
    });
    if (!o) return null;
    const print = fingerprint({ companyId: o.companyId, contactId: o.contactId, lines: o.lines });
    return { type, id, code: orderCode(o.number), title: null, status: o.status, dealId: null, amount: Number(o.subtotal), marginPct: null, print };
  }

  private async flag(tx: Tx | PrismaService, policy: PolicyLike | null, entityId: string) {
    if (!policy?.flagField) return null;
    const v = await tx.customFieldValue.findUnique({ where: { customFieldId_entityId: { customFieldId: policy.flagField.id, entityId } }, select: { valueBoolean: true } });
    return v?.valueBoolean ?? null;
  }

  /**
   * O que a regra diz do registo agora (null se não existir). Com o módulo do tipo desligado, nada dispara. Quem chama
   * já verificou o módulo das aprovações (`gate`/`autoRequest`/`request`, e o guarda nas rotas).
   */
  async evaluate(tx: Tx | PrismaService, type: ApprovalEntity, id: string): Promise<Evaluation | null> {
    const subject = await this.subject(tx, type, id);
    if (!subject) return null;
    const policy = this.modules.isEnabled(ENTITY_MODULE[type]) ? await this.policy(tx, type) : null;
    const reasons = approvalReasons(policy, { amount: subject.amount, marginPct: subject.marginPct, flag: await this.flag(tx, policy, id) });
    return { subject, policy, reasons };
  }

  private where(type: ApprovalEntity, id: string): Prisma.ApprovalRequestWhereInput {
    return type === "PROPOSAL" ? { proposalId: id } : { orderId: id };
  }

  private approvedFor(tx: Tx | PrismaService, s: Subject) {
    return tx.approvalRequest.findFirst({ where: { ...this.where(s.type, s.id), status: "APPROVED", fingerprint: s.print }, select: { id: true } });
  }

  private pendingOf(tx: Tx | PrismaService, type: ApprovalEntity, id: string) {
    return tx.approvalRequest.findUnique({ where: { pendingFor: id }, select: { id: true, fingerprint: true, entityType: true } }).then((r) => (r && r.entityType === type ? r : null));
  }

  // ------------------------------------------------------------------------------------- chamados pelas propostas e encomendas

  /**
   * Antes de enviar a proposta ou confirmar a encomenda (dentro da transação, com o registo trancado): recusa sem uma
   * aprovação válida quando a regra a pede. Quando já não precisa, um pedido pendente cancela-se.
   */
  async gate(tx: Tx, type: ApprovalEntity, id: string, userId: string, out: ApprovalEvents) {
    if (!this.enabled()) return;
    const e = await this.evaluate(tx, type, id);
    if (!e) return;
    const pending = await this.pendingOf(tx, type, id);
    if (e.reasons.length === 0 || (await this.approvedFor(tx, e.subject))) {
      if (pending) await this.close(tx, pending.id, "CANCELLED", userId, "Já não precisava de aprovação", e.subject, out);
      return;
    }
    const step = type === "PROPOSAL" ? "ser enviada" : "ser confirmada";
    const state = pending
      ? pending.fingerprint === e.subject.print
        ? "o pedido está à espera de decisão"
        : `${NOUN[type].the} mudou depois do pedido: pede outra vez`
      : "pede a aprovação na ficha";
    throw new ConflictException(`${NOUN[type].a} precisa de aprovação antes de ${step} (${e.reasons.map((r) => r.text).join("; ")}): ${state}`);
  }

  /** Ao dar a proposta como preparada: se a regra pedir e não houver aprovação nem pedido para isto, pede. */
  async autoRequest(tx: Tx, type: ApprovalEntity, id: string, userId: string, out: ApprovalEvents) {
    if (!this.enabled()) return null;
    const e = await this.evaluate(tx, type, id);
    if (!e || e.reasons.length === 0 || (await this.approvedFor(tx, e.subject))) return null;
    const pending = await this.pendingOf(tx, type, id);
    if (pending?.fingerprint === e.subject.print) return null;
    if (pending) await this.close(tx, pending.id, "CANCELLED", userId, `${NOUN[type].a} mudou depois do pedido`, e.subject, out);
    return this.create(tx, e, userId, null, true, out);
  }

  /** Ao reabrir a proposta (ou cancelar a encomenda): o pedido pendente cancela-se. */
  async cancelPending(tx: Tx, type: ApprovalEntity, id: string, userId: string, why: string, out: ApprovalEvents) {
    const pending = await this.pendingOf(tx, type, id);
    if (!pending) return;
    const subject = await this.subject(tx, type, id);
    await this.close(tx, pending.id, "CANCELLED", userId, why, subject, out);
  }

  /** Depois de gravar: os webhooks, o tempo real e as notificações dos pedidos criados ou fechados na transação. */
  async publish(out: ApprovalEvents) {
    for (const [event, payload] of out) this.webhooks.trigger(event, payload);
    if (out.length) this.realtime.emit("approvals", "CHANGED");
    // Já está gravado: um aviso que falhe não muda a resposta (fica no registo do servidor).
    for (const [event, payload, actorId] of out) {
      await this.notify(event, payload, actorId ?? null).catch((err: Error) => this.logger.warn(`Notificação de ${event} falhou: ${err.message}`));
    }
  }

  /** Fase 10a: o pedido a quem pode aprovar (menos quem pediu); a decisão a quem pediu (se foi outra pessoa). */
  private async notify(event: string, p: Record<string, unknown>, actorId: string | null) {
    const type = p.entityType as ApprovalEntity;
    const what = `${type === "PROPOSAL" ? "proposta" : "encomenda"} ${p.number}`;
    if (event === "approval.requested") {
      await this.notifications.notify({
        userIds: await this.notifications.approvers(),
        type: "APPROVAL_REQUESTED",
        title: `Aprovação pedida: ${what}${p.title ? ` «${p.title}»` : ""}`,
        body: [(p.reasons as string[]).join("; "), p.note].filter(Boolean).join(" — ") || null,
        link: "/aprovacoes",
        entityType: type,
        entityId: p.entityId as string,
        actorId,
      });
    } else if (event === "approval.decided") {
      const r = await this.prisma.approvalRequest.findUnique({ where: { id: p.approvalId as string }, select: { requestedById: true } });
      if (!r?.requestedById) return;
      const how = p.status === "APPROVED" ? "Aprovada" : p.status === "REJECTED" ? "Recusada" : "Pedido de aprovação cancelado";
      await this.notifications.notify({
        userIds: [r.requestedById],
        type: "APPROVAL_DECIDED",
        title: `${how}: ${what}`,
        body: (p.note as string | null) ?? null,
        link: entityLink(type, p.entityId as string),
        entityType: type,
        entityId: p.entityId as string,
        actorId,
      });
    }
  }

  // ------------------------------------------------------------------------------------------------------ escrever

  private async create(tx: Tx, e: Evaluation, userId: string, note: string | null, auto: boolean, out: ApprovalEvents) {
    const s = e.subject;
    const r = await tx.approvalRequest.create({
      data: {
        entityType: s.type,
        ...(s.type === "PROPOSAL" ? { proposalId: s.id } : { orderId: s.id }),
        pendingFor: s.id,
        reasons: e.reasons as unknown as Prisma.InputJsonValue,
        amount: s.amount,
        marginPct: s.marginPct,
        fingerprint: s.print,
        requestNote: note,
        requestedById: userId,
      },
    });
    await this.note(tx, s, `Aprovação pedida${auto ? " (automaticamente)" : ""}: ${hideMargins(e.reasons).map((x) => x.text).join("; ")}${note ? ` — ${note}` : ""}`, userId);
    out.push(["approval.requested", { approvalId: r.id, entityType: s.type, entityId: s.id, number: s.code, title: s.title, amount: s.amount, reasons: hideMargins(e.reasons).map((x) => x.text), note, automatic: auto }, userId]);
    return r;
  }

  private async close(tx: Tx, requestId: string, status: Exclude<ApprovalStatus, "PENDING">, userId: string, note: string | null, s: Subject | null, out: ApprovalEvents) {
    await tx.approvalRequest.update({ where: { id: requestId }, data: { status, pendingFor: null, decidedAt: new Date(), decidedById: status === "CANCELLED" ? null : userId, decisionNote: note } });
    if (s) {
      const what = status === "APPROVED" ? "Aprovação concedida" : status === "REJECTED" ? "Aprovação recusada" : "Pedido de aprovação cancelado";
      await this.note(tx, s, `${what}${note ? `: ${note}` : ""}`, userId);
      out.push(["approval.decided", { approvalId: requestId, entityType: s.type, entityId: s.id, number: s.code, status, note }, userId]);
    }
  }

  private async note(tx: Tx, s: Subject, description: string, userId: string) {
    await tx.timelineEvent.create({ data: { entityType: s.type, entityId: s.id, type: "SYSTEM", description, userId, createdAt: monotonicNow() } });
    if (s.dealId) {
      await tx.timelineEvent.create({ data: { entityType: "DEAL", entityId: s.dealId, type: "SYSTEM", description: `Proposta ${s.code} «${s.title}»: ${description[0].toLowerCase()}${description.slice(1)}`, userId, createdAt: monotonicNow() } });
    }
  }

  /** Tranca o registo (como as propostas e encomendas fazem ao mudar de estado). */
  private async lock(tx: Tx, type: ApprovalEntity, id: string) {
    const rows =
      type === "PROPOSAL"
        ? await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Proposal" WHERE "id" = ${id} FOR UPDATE`
        : await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "SalesOrder" WHERE "id" = ${id} FOR UPDATE`;
    if (!rows.length) throw new NotFoundException(type === "PROPOSAL" ? "Proposta não encontrada" : "Encomenda não encontrada");
  }

  /** «Pedir aprovação»: quem escreve na área do registo, antes de enviar ou confirmar, quando a regra pede. */
  async request(type: ApprovalEntity, id: string, note: string | null, userId: string, role: Role | undefined) {
    if (!this.enabled()) throw new NotFoundException("O módulo «Aprovações» está desligado");
    if (!this.permissions.canWrite(role, ENTITY_AREA[type])) throw new ForbiddenException(`Pedir a aprovação é de quem escreve ${type === "PROPOSAL" ? "nas propostas" : "nas encomendas"}`);
    if (!this.modules.isEnabled(ENTITY_MODULE[type])) throw new BadRequestException(`O módulo ${type === "PROPOSAL" ? "«Propostas»" : "«Encomendas»"} está desligado`);
    const out: ApprovalEvents = [];
    const r = await lockedTransaction(this.prisma, async (tx) => {
        await this.lock(tx, type, id);
        const e = await this.evaluate(tx, type, id);
        if (!e) throw new NotFoundException(type === "PROPOSAL" ? "Proposta não encontrada" : "Encomenda não encontrada");
        if (!REQUESTABLE[type].includes(e.subject.status)) throw new ConflictException(`${NOUN[type].a} já não está à espera de aprovação`);
        if (e.reasons.length === 0) throw new ConflictException(`${NOUN[type].a} não precisa de aprovação`);
        if (await this.approvedFor(tx, e.subject)) throw new ConflictException(`${NOUN[type].a} já está aprovada`);
        const pending = await this.pendingOf(tx, type, id);
        if (pending?.fingerprint === e.subject.print) throw new ConflictException("Já há um pedido à espera de decisão");
        if (pending) await this.close(tx, pending.id, "CANCELLED", userId, `${NOUN[type].a} mudou depois do pedido`, e.subject, out);
        return this.create(tx, e, userId, note, false, out);
    });
    await this.publish(out);
    return this.findOne(r.id, userId, role);
  }

  /** Aprovar ou recusar: quem escreve na área «Aprovações» (o próprio só se a regra deixar), com o registo igual ao pedido. */
  async decide(id: string, decision: "APPROVED" | "REJECTED", note: string | null, userId: string, role: Role | undefined) {
    if (!this.permissions.canWrite(role, "approvals")) throw new ForbiddenException("Aprovar ou recusar é de quem escreve na área «Aprovações»");
    if (decision === "REJECTED" && !note) throw new BadRequestException("Indica o motivo da recusa");
    let stale: string | null = null;
    const out: ApprovalEvents = [];
    await lockedTransaction(this.prisma, async (tx) => {
        const r = await tx.approvalRequest.findUnique({ where: { id }, select: { entityType: true, proposalId: true, orderId: true, status: true, requestedById: true, fingerprint: true } });
        if (!r) throw new NotFoundException("Pedido de aprovação não encontrado");
        const entityId = (r.proposalId ?? r.orderId)!;
        await this.lock(tx, r.entityType, entityId);
        const current = await tx.approvalRequest.findUniqueOrThrow({ where: { id }, select: { status: true } });
        if (current.status !== "PENDING") throw new ConflictException("O pedido já foi decidido ou cancelado");
        const policy = await tx.approvalPolicy.findUnique({ where: { entityType: r.entityType }, select: { selfApproval: true } });
        if (r.requestedById === userId && !policy?.selfApproval) throw new ForbiddenException("Quem pediu não pode aprovar nem recusar o próprio pedido");
        const subject = await this.subject(tx, r.entityType, entityId);
        if (!subject || !REQUESTABLE[r.entityType].includes(subject.status)) {
          stale = `${NOUN[r.entityType].a} já não está à espera de aprovação`;
        } else if (subject.print !== r.fingerprint) {
          stale = `${NOUN[r.entityType].a} mudou depois do pedido`;
        }
        if (stale) {
          // Cancela-se (fica gravado) e responde-se com o conflito depois da transação.
          await this.close(tx, id, "CANCELLED", userId, stale, subject, out);
          return;
        }
        await this.close(tx, id, decision, userId, note, subject, out);
    });
    await this.publish(out);
    if (stale) throw new ConflictException(`${stale}: o pedido foi cancelado. Quem o fez tem de pedir outra vez.`);
    return this.findOne(id, userId, role);
  }

  /** Cancelar o pedido pendente de uma proposta ou encomenda (a partir da ficha). */
  async cancelFor(type: ApprovalEntity, id: string, userId: string, role: Role | undefined) {
    if (!this.enabled()) throw new NotFoundException("O módulo «Aprovações» está desligado");
    const pending = await this.pendingOf(this.prisma, type, id);
    if (!pending) throw new ConflictException("Não há nenhum pedido à espera de decisão");
    return this.cancel(pending.id, userId, role);
  }

  /** Cancelar o próprio pedido (ou, quem decide, qualquer um). */
  async cancel(id: string, userId: string, role: Role | undefined) {
    const out: ApprovalEvents = [];
    await lockedTransaction(this.prisma, async (tx) => {
        const r = await tx.approvalRequest.findUnique({ where: { id }, select: { entityType: true, proposalId: true, orderId: true, status: true, requestedById: true } });
        if (!r) throw new NotFoundException("Pedido de aprovação não encontrado");
        if (r.requestedById !== userId && !this.permissions.canWrite(role, "approvals")) throw new ForbiddenException("Só quem pediu (ou quem aprova) cancela o pedido");
        const entityId = (r.proposalId ?? r.orderId)!;
        await this.lock(tx, r.entityType, entityId);
        const current = await tx.approvalRequest.findUniqueOrThrow({ where: { id }, select: { status: true } });
        if (current.status !== "PENDING") throw new ConflictException("O pedido já foi decidido ou cancelado");
        await this.close(tx, id, "CANCELLED", userId, r.requestedById === userId ? "Cancelado por quem o fez" : "Cancelado por quem aprova", await this.subject(tx, r.entityType, entityId), out);
    });
    await this.publish(out);
    return this.findOne(id, userId, role);
  }

  // ------------------------------------------------------------------------------------------------------ ler

  private view(r: RequestRow, seesCosts: boolean, current: boolean | null) {
    const reasons = (Array.isArray(r.reasons) ? r.reasons : []) as unknown as ApprovalReason[];
    const entity = r.proposal
      ? { id: r.proposal.id, code: proposalCode(r.proposal.number), title: r.proposal.title, status: r.proposal.status, company: r.proposal.company, contact: r.proposal.contact }
      : r.order
        ? { id: r.order.id, code: orderCode(r.order.number), title: null, status: r.order.status, company: r.order.company, contact: r.order.contact }
        : null;
    return {
      id: r.id,
      entityType: r.entityType,
      entity,
      status: r.status,
      reasons: seesCosts ? reasons : hideMargins(reasons),
      amount: Number(r.amount),
      ...(seesCosts ? { marginPct: n(r.marginPct) } : {}),
      requestNote: r.requestNote,
      requestedBy: r.requestedBy,
      requestedAt: r.requestedAt,
      decidedBy: r.decidedBy,
      decidedAt: r.decidedAt,
      decisionNote: r.decisionNote,
      /** O registo ainda é o que foi pedido (só nos pendentes e aprovados). */
      current,
    };
  }

  private async views(rows: RequestRow[], userId: string, role: Role | undefined) {
    const seesCosts = this.seesCosts(role);
    const canDecide = this.permissions.canWrite(role, "approvals");
    const selfOk = new Map((await this.prisma.approvalPolicy.findMany({ select: { entityType: true, selfApproval: true } })).map((p) => [p.entityType, p.selfApproval]));
    const prints = new Map<string, string | null>();
    for (const r of rows) {
      if (r.status !== "PENDING" && r.status !== "APPROVED") continue;
      const entityId = (r.proposalId ?? r.orderId)!;
      if (!prints.has(entityId)) prints.set(entityId, (await this.subject(this.prisma, r.entityType, entityId))?.print ?? null);
    }
    return rows.map((r) => {
      const entityId = (r.proposalId ?? r.orderId)!;
      const current = prints.has(entityId) ? prints.get(entityId) === r.fingerprint : null;
      return {
        ...this.view(r, seesCosts, current),
        canDecide: r.status === "PENDING" && canDecide && (r.requestedById !== userId || !!selfOk.get(r.entityType)),
        canCancel: r.status === "PENDING" && (r.requestedById === userId || canDecide),
      };
    });
  }

  async findOne(id: string, userId: string, role: Role | undefined) {
    const r = await this.prisma.approvalRequest.findUnique({ where: { id }, include: REQUEST_INCLUDE });
    if (!r) throw new NotFoundException("Pedido de aprovação não encontrado");
    return (await this.views([r], userId, role))[0];
  }

  async list(query: QueryApprovalsDto, userId: string, role: Role | undefined) {
    const pending = (query.status ?? "pending") === "pending";
    const key = pending ? PENDING_FIRST : RECENT_FIRST;
    const where: Prisma.ApprovalRequestWhereInput = {
      status: pending ? "PENDING" : { not: "PENDING" },
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.mine === "true" ? { requestedById: userId } : {}),
    };
    const page = await readPage(key, query, (after, take) =>
      this.prisma.approvalRequest.findMany({ where: after ? { AND: [where, after] } : where, orderBy: orderByKey(key), take, include: REQUEST_INCLUDE }),
    );
    return { ...page, items: await this.views(page.items, userId, role) };
  }

  /** Quantos pedidos estão à espera (para o menu e a página). */
  pendingCount() {
    return this.prisma.approvalRequest.count({ where: { status: "PENDING" } });
  }

  /** Para a ficha da proposta ou encomenda: precisa? porquê? o pedido mais recente; o que este utilizador pode fazer. */
  async check(type: ApprovalEntity, id: string, userId: string, role: Role | undefined) {
    const e = await this.evaluate(this.prisma, type, id);
    if (!e) throw new NotFoundException(type === "PROPOSAL" ? "Proposta não encontrada" : "Encomenda não encontrada");
    const seesCosts = this.seesCosts(role);
    const approved = e.reasons.length > 0 && !!(await this.approvedFor(this.prisma, e.subject));
    const latest = await this.prisma.approvalRequest.findFirst({ where: this.where(type, id), orderBy: [{ requestedAt: "desc" }, { id: "desc" }], include: REQUEST_INCLUDE });
    const requestable = REQUESTABLE[type].includes(e.subject.status);
    const pending = latest?.status === "PENDING";
    return {
      enabled: this.enabled() && this.modules.isEnabled(ENTITY_MODULE[type]),
      needed: e.reasons.length > 0,
      reasons: seesCosts ? e.reasons : hideMargins(e.reasons),
      amount: e.subject.amount,
      ...(seesCosts ? { marginPct: e.subject.marginPct } : {}),
      approved,
      latest: latest ? (await this.views([latest], userId, role))[0] : null,
      canRequest:
        requestable && e.reasons.length > 0 && !approved && this.permissions.canWrite(role, ENTITY_AREA[type]) && !(pending && latest!.fingerprint === e.subject.print),
    };
  }
}
