import { Injectable, Logger, NotFoundException, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { RealtimeService } from "../realtime/realtime.service";
import { EmailService } from "../email/email.service";
import { JobsService } from "../jobs/jobs.service";
import { PermissionsService } from "../auth/permissions.service";
import { KeyField, PageQueryDto, readPage } from "../common/pagination";
import { NOTIFICATION_TYPES, NOTIFICATION_TYPE_IDS, NotificationType, entityLink } from "./notification-types";

export interface NotifyInput {
  userIds: string[];
  type: NotificationType;
  title: string;
  body?: string | null;
  link?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  /** Quem fez a ação: não se notifica a si próprio. */
  actorId?: string | null;
}

/** Lembretes e emails por passagem (o resto fica para a seguinte, de minuto a minuto). */
const REMINDER_BATCH = 500;
const EMAIL_BATCH = 50;
const DAY = 24 * 60 * 60 * 1000;
/** Conservação: as lidas 90 dias, todas um ano. */
export const KEEP_READ_DAYS = 90;
export const KEEP_ALL_DAYS = 365;
const MAX_TEXT = 500;

const KEY: KeyField[] = [
  { field: "createdAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];
const VIEW = { id: true, type: true, title: true, body: true, link: true, entityType: true, entityId: true, readAt: true, createdAt: true } as const;

const clip = (text: string | null | undefined) => (text ? (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text) : null);

/**
 * Notificações (Fase 10a, docs/plano-fase-10-modulos-adicionais.md): avisos pessoais, na aplicação (o sino) e por email,
 * conforme as preferências de cada pessoa. Só a própria pessoa as vê. O tempo real só diz à sala do utilizador que há
 * novidades (sem dados), como o resto da aplicação.
 */
@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly email: EmailService,
    private readonly jobs: JobsService,
    private readonly permissions: PermissionsService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit() {
    this.jobs.handle("notifications.deliver", () => this.deliver());
    this.jobs.handle("notifications.purge", () => this.purge());
  }

  // ------------------------------------------------------------------------------------------------------ criar

  /** Cria as notificações (pelas preferências de cada um) e avisa os browsers. Devolve quantas pessoas recebem. */
  async notify(input: NotifyInput): Promise<number> {
    const ids = [...new Set(input.userIds)].filter((id) => id && id !== input.actorId);
    if (!ids.length) return 0;
    const [users, settings] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: ids }, active: true }, select: { id: true } }),
      this.prisma.notificationSetting.findMany({ where: { userId: { in: ids }, type: input.type } }),
    ]);
    const def = NOTIFICATION_TYPES[input.type];
    const pref = new Map(settings.map((s) => [s.userId, s]));
    const rows = users
      .map((u) => ({ userId: u.id, inApp: pref.get(u.id)?.inApp ?? def.inApp, email: pref.get(u.id)?.email ?? def.email }))
      .filter((r) => r.inApp || r.email);
    if (!rows.length) return 0;
    await this.prisma.notification.createMany({
      data: rows.map((r) => ({
        userId: r.userId,
        type: input.type,
        title: clip(input.title)!,
        body: clip(input.body),
        link: input.link ?? null,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        inApp: r.inApp,
        emailState: r.email ? "PENDING" : null,
      })),
    });
    for (const r of rows) if (r.inApp) this.realtime.emitTo(r.userId, "notifications", "NEW");
    return rows.length;
  }

  /** Quem pode decidir aprovações (área «Aprovações»). Os desativados ficam de fora no `notify`. */
  async approvers(): Promise<string[]> {
    const roles = this.permissions.rolesFor("approvals");
    const users = await this.prisma.user.findMany({ where: { role: { in: roles } }, select: { id: true } });
    return users.map((u) => u.id);
  }

  /** A ligação de uma tarefa: a ficha da assistência, o pedido no atendimento ou a lista das tarefas com ela aberta. */
  async taskLink(taskId: string) {
    const [isCase, isRequest] = await Promise.all([
      this.prisma.serviceCase.count({ where: { workItemId: taskId } }).then((n) => n > 0),
      this.prisma.serviceRequest.count({ where: { workItemId: taskId } }).then((n) => n > 0),
    ]);
    return { link: entityLink("WORK_ITEM", taskId, { serviceCase: isCase, serviceRequest: isRequest }), isCase, isRequest };
  }

  /**
   * «Tarefa atribuída»: ao responsável, quando não foi ele próprio (salvo `always`: a entrada por email). A tarefa já
   * está gravada: um aviso que falhe não muda a resposta (fica no registo do servidor).
   */
  async taskAssigned(taskId: string, actorId: string | null, opts: { always?: boolean } = {}) {
    return this.assigned(taskId, actorId, opts).catch((err: Error) => {
      this.logger.warn(`Notificação da tarefa ${taskId} falhou: ${err.message}`);
      return 0;
    });
  }

  private async assigned(taskId: string, actorId: string | null, opts: { always?: boolean }) {
    const task = await this.prisma.workItem.findUnique({ where: { id: taskId }, select: { title: true, assigneeId: true } });
    if (!task?.assigneeId) return 0;
    const { link, isCase, isRequest } = await this.taskLink(taskId);
    const actor = actorId && actorId !== task.assigneeId ? await this.prisma.user.findUnique({ where: { id: actorId }, select: { name: true } }) : null;
    return this.notify({
      userIds: [task.assigneeId],
      type: "TASK_ASSIGNED",
      title: `${isCase ? "Assistência atribuída" : isRequest ? "Pedido de atendimento atribuído" : "Tarefa atribuída"}: «${task.title}»`,
      body: opts.always ? "Chegou pela entrada por email." : actor ? `Por ${actor.name}.` : null,
      link,
      entityType: "WORK_ITEM",
      entityId: taskId,
      actorId: opts.always ? null : actorId,
    });
  }

  // ------------------------------------------------------------------------------------------------------ ler

  list(userId: string, query: PageQueryDto & { unread?: boolean }) {
    const where: Prisma.NotificationWhereInput = { userId, inApp: true, ...(query.unread ? { readAt: null } : {}) };
    return readPage(KEY, query, (after, take) =>
      this.prisma.notification.findMany({ where: after ? { AND: [where, after] } : where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take, select: VIEW }),
    );
  }

  async unreadCount(userId: string) {
    return { count: await this.prisma.notification.count({ where: { userId, inApp: true, readAt: null } }) };
  }

  async markRead(userId: string, id: string) {
    const r = await this.prisma.notification.updateMany({ where: { id, userId, inApp: true, readAt: null }, data: { readAt: new Date() } });
    if (r.count === 0 && !(await this.prisma.notification.count({ where: { id, userId, inApp: true } }))) throw new NotFoundException("Notificação não encontrada");
    if (r.count) this.realtime.emitTo(userId, "notifications", "READ");
    return this.unreadCount(userId);
  }

  /**
   * Marca como lidas as notificações de um registo (Fase 10f2: ler a conversa do chat até ao fim marca as menções e o
   * aviso da direta). Devolve quantas.
   */
  async markReadFor(userId: string, entityType: string, entityId: string, types: NotificationType[]) {
    const r = await this.prisma.notification.updateMany({ where: { userId, entityType, entityId, type: { in: types }, inApp: true, readAt: null }, data: { readAt: new Date() } });
    if (r.count) this.realtime.emitTo(userId, "notifications", "READ");
    return r.count;
  }

  async markAllRead(userId: string) {
    const r = await this.prisma.notification.updateMany({ where: { userId, inApp: true, readAt: null }, data: { readAt: new Date() } });
    if (r.count) this.realtime.emitTo(userId, "notifications", "READ");
    return { marked: r.count };
  }

  async preferences(userId: string) {
    const rows = await this.prisma.notificationSetting.findMany({ where: { userId } });
    const mine = new Map(rows.map((r) => [r.type, r]));
    return NOTIFICATION_TYPE_IDS.map((type) => {
      const def = NOTIFICATION_TYPES[type];
      return { type, label: def.label, description: def.description, inApp: mine.get(type)?.inApp ?? def.inApp, email: mine.get(type)?.email ?? def.email };
    });
  }

  async savePreferences(userId: string, items: Array<{ type: NotificationType; inApp: boolean; email: boolean }>) {
    await this.prisma.$transaction(
      items.map((i) =>
        this.prisma.notificationSetting.upsert({
          where: { userId_type: { userId, type: i.type } },
          create: { userId, type: i.type, inApp: i.inApp, email: i.email },
          update: { inApp: i.inApp, email: i.email },
        }),
      ),
    );
    return this.preferences(userId);
  }

  // ------------------------------------------------------------------------------------------------------ entregar

  /** Tarefa agendada de minuto a minuto: os lembretes vencidos e os emails por enviar. */
  async deliver() {
    const reminders = await this.deliverReminders();
    const emails = await this.sendEmails();
    const parts = [reminders && `${reminders} ${reminders === 1 ? "lembrete" : "lembretes"}`, emails.sent && `${emails.sent} ${emails.sent === 1 ? "email" : "emails"}`, emails.failed && `${emails.failed} ${emails.failed === 1 ? "email falhado" : "emails falhados"}`].filter(Boolean);
    return { idle: parts.length === 0, summary: parts.length ? parts.join(", ") : undefined };
  }

  /** Os lembretes vencidos: notifica o responsável se a tarefa estiver aberta; marca-os como tratados. */
  private async deliverReminders() {
    const due = await this.prisma.reminder.findMany({
      where: { sentAt: null, remindAt: { lte: new Date() } },
      orderBy: { remindAt: "asc" },
      take: REMINDER_BATCH,
      select: { id: true, message: true, remindAt: true, workItem: { select: { id: true, title: true, assigneeId: true, status: true } } },
    });
    let sent = 0;
    for (const r of due) {
      // Marca primeiro (só quem o marca notifica): nunca chega duas vezes, mesmo com duas passagens ao mesmo tempo.
      const claimed = await this.prisma.reminder.updateMany({ where: { id: r.id, sentAt: null }, data: { sentAt: new Date() } });
      if (!claimed.count) continue;
      const t = r.workItem;
      if (t.status === "DONE" || t.status === "CANCELLED" || !t.assigneeId) continue;
      const { link } = await this.taskLink(t.id);
      sent += await this.notify({ userIds: [t.assigneeId], type: "TASK_REMINDER", title: `Lembrete: «${t.title}»`, body: r.message, link, entityType: "WORK_ITEM", entityId: t.id });
    }
    return sent;
  }

  /** Os emails por enviar, pela conta de email do CRM. Sem conta (ou com erro), fica o erro e não se repete. */
  private async sendEmails() {
    const pending = await this.prisma.notification.findMany({
      where: { emailState: "PENDING" },
      orderBy: { createdAt: "asc" },
      take: EMAIL_BATCH,
      select: { id: true, title: true, body: true, link: true, user: { select: { email: true, name: true, active: true } } },
    });
    const base = (this.config.get<string>("FRONTEND_URL") ?? "http://localhost:5173").replace(/\/+$/, "");
    let sent = 0;
    let failed = 0;
    for (const n of pending) {
      if (!n.user.active) {
        await this.prisma.notification.update({ where: { id: n.id }, data: { emailState: "FAILED", emailError: "Utilizador desativado" } });
        failed++;
        continue;
      }
      const text = [
        `Olá ${n.user.name},`,
        "",
        n.title,
        ...(n.body ? ["", n.body] : []),
        ...(n.link ? ["", `${base}${n.link}`] : []),
        "",
        `Para escolher que avisos recebes por email: ${base}/notificacoes`,
      ].join("\n");
      try {
        await this.email.sendRaw(n.user.email, `OpenCRM: ${n.title}`, text);
        await this.prisma.notification.update({ where: { id: n.id }, data: { emailState: "SENT", emailedAt: new Date(), emailError: null } });
        sent++;
      } catch (err) {
        await this.prisma.notification.update({ where: { id: n.id }, data: { emailState: "FAILED", emailError: clip((err as Error).message) } });
        failed++;
      }
    }
    if (failed) this.logger.warn(`${failed} email(s) de notificação falharam`);
    return { sent, failed };
  }

  /** Conservação: apaga as lidas com mais de 90 dias e todas com mais de um ano. */
  async purge() {
    const now = Date.now();
    const r = await this.prisma.notification.deleteMany({
      where: { OR: [{ readAt: { lt: new Date(now - KEEP_READ_DAYS * DAY) } }, { createdAt: { lt: new Date(now - KEEP_ALL_DAYS * DAY) } }] },
    });
    return { idle: r.count === 0, summary: r.count ? `${r.count} ${r.count === 1 ? "notificação apagada" : "notificações apagadas"}` : undefined };
  }
}
