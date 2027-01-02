import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import * as bcrypt from "bcrypt";
import { randomBytes } from "crypto";
import { PrismaService } from "../prisma/prisma.service";
import { UsersService, assertNotAnonymized } from "../users/users.service";
import { AuditService } from "../audit/audit.service";
import { MODULE_MANIFESTS } from "../modules/module-manifest";
import { USER_REFERENCES, UserReference, delegateOf, refKey, referenceWhere } from "./user-references";
import { lisbonDay } from "../field-rules/field-rules";
import { cancelLeaveOnExit, countLeaveToCancel } from "../leave/leave-exit";
import { leaveAllConversations } from "../chat/chat-membership";

type Db = Prisma.TransactionClient | PrismaService;
type Delegate = {
  count(args: { where: unknown }): Promise<number>;
  updateMany(args: { where: unknown; data: unknown }): Promise<{ count: number }>;
  findMany(args: { where: unknown; select: unknown }): Promise<Array<Record<string, unknown>>>;
};

const OWNERS = USER_REFERENCES.filter((r) => r.kind === "OWNER");
const AUTHORS = USER_REFERENCES.filter((r) => r.kind === "AUTHOR");
const delegate = (db: Db, ref: UserReference) => (db as unknown as Record<string, Delegate>)[delegateOf(ref.model)];

export interface OwnedCount {
  key: string;
  label: string;
  count: number;
}

/**
 * Dados pessoais dos colaboradores (Fase 10c1): a saída (passar o trabalho em curso a outra pessoa e desativar), a
 * exportação e a anonimização. O que acontece a cada coluna que aponta para um utilizador está em user-references.ts.
 */
@Injectable()
export class PersonalDataService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly audit: AuditService,
  ) {}

  private async target(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true, name: true, role: true, active: true, managerId: true, anonymizedAt: true, manager: { select: { id: true, name: true } } },
    });
    if (!user) throw new NotFoundException("Utilizador não encontrado");
    return user;
  }

  /** O trabalho em curso em nome de `userId`, por tipo (o que a saída passaria a outra pessoa). */
  async openWork(userId: string, db: Db = this.prisma): Promise<OwnedCount[]> {
    const counts: OwnedCount[] = [];
    for (const ref of OWNERS) {
      counts.push({ key: refKey(ref), label: ref.label!, count: await delegate(db, ref).count({ where: referenceWhere(ref, userId, true) }) });
    }
    return counts;
  }

  /** Regras de automação e definições de módulos que referem a pessoa (em JSON: não mudam sozinhas na saída). */
  private async warnings(userId: string) {
    const pattern = `%${userId}%`;
    const automationRules = await this.prisma.$queryRaw<Array<{ id: string; name: string }>>`
      SELECT "id", "name" FROM "AutomationRule"
      WHERE "triggerConfig"::text LIKE ${pattern} OR "conditions"::text LIKE ${pattern} OR "actionConfig"::text LIKE ${pattern}
      ORDER BY "name"`;
    const settings = await this.prisma.$queryRaw<Array<{ moduleId: string }>>`
      SELECT "moduleId" FROM "ModuleSetting" WHERE "options"::text LIKE ${pattern} ORDER BY "moduleId"`;
    const modules = settings.map((s) => ({ id: s.moduleId, label: MODULE_MANIFESTS.find((m) => m.id === s.moduleId)?.label ?? s.moduleId }));
    return { automationRules, modules };
  }

  async offboardingPreview(id: string) {
    const user = await this.target(id);
    const items = await this.openWork(id);
    return {
      user: { id: user.id, name: user.name, active: user.active, anonymized: !!user.anonymizedAt },
      items,
      total: items.reduce((sum, i) => sum + i.count, 0),
      // Quem estava abaixo passa para o responsável direto de quem sai.
      reportsMoveTo: user.manager,
      // Os pedidos de ausência que ficam cancelados (Fase 10d3): os pendentes e os aprovados que ainda não começaram.
      leaveToCancel: await countLeaveToCancel(this.prisma, id, lisbonDay(new Date())),
      warnings: await this.warnings(id),
    };
  }

  /**
   * Saída do colaborador: numa transação, o trabalho em curso passa para `reassignToId`, quem estava abaixo passa para
   * o responsável direto de quem sai, e a conta fica desativada (se ainda estava ativa). Sem notificações nem timeline
   * por registo: a auditoria guarda as contagens.
   */
  async offboard(actingUserId: string, id: string, reassignToId: string) {
    const user = await this.target(id);
    assertNotAnonymized(user);
    if (reassignToId === id) throw new BadRequestException("Escolhe outra pessoa para ficar com o trabalho");
    const to = await this.prisma.user.findUnique({ where: { id: reassignToId }, select: { active: true } });
    if (!to?.active) throw new BadRequestException("A pessoa que fica com o trabalho não existe ou está desativada");
    await this.users.assertCanLoseRights(actingUserId, user, user.active);

    const moved = await this.prisma.$transaction(async (tx) => {
      const result: OwnedCount[] = [];
      for (const ref of OWNERS) {
        const data = { [ref.field]: ref.model === "User" ? user.managerId : reassignToId };
        const { count } = await delegate(tx, ref).updateMany({ where: referenceWhere(ref, id, true), data });
        result.push({ key: refKey(ref), label: ref.label!, count });
      }
      if (user.active) await tx.user.update({ where: { id }, data: { active: false, refreshToken: null } });
      return { result, leaveCancelled: await cancelLeaveOnExit(tx, id, actingUserId, lisbonDay(new Date())) };
    });
    if (user.active) await this.users.afterDeactivate(id);

    // Em lista (não como chaves): a auditoria apaga chaves com nome de segredo, e «ApiKey.createdById» parece um.
    const metadata = {
      reassignToId,
      deactivated: user.active,
      moved: moved.result.filter((m) => m.count).map((m) => ({ ref: m.key, count: m.count })),
      leaveCancelled: moved.leaveCancelled,
    };
    await this.audit.record({ action: "user.offboarded", actorId: actingUserId, targetType: "user", targetId: id, metadata });
    return { moved: moved.result, deactivated: user.active, leaveCancelled: moved.leaveCancelled };
  }

  /** Tudo o que o CRM guarda sobre um colaborador, para lhe entregar (direito de acesso). */
  async exportUser(actingUserId: string, id: string) {
    await this.target(id);
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id },
      select: { id: true, name: true, email: true, role: true, active: true, createdAt: true, updatedAt: true, anonymizedAt: true, hiredOn: true, manager: { select: { id: true, name: true } } },
    });

    const responsibleFor: Record<string, Array<{ id: string; title: string }>> = {};
    for (const ref of OWNERS) {
      const rows = await delegate(this.prisma, ref).findMany({ where: referenceWhere(ref, id, false), select: { id: true, [ref.titleField!]: true } });
      if (rows.length) responsibleFor[ref.subject!] = rows.map((r) => ({ id: String(r.id), title: String(r[ref.titleField!] ?? "") }));
    }
    const authored: Record<string, number> = {};
    for (const ref of AUTHORS) {
      const count = await delegate(this.prisma, ref).count({ where: referenceWhere(ref, id, false) });
      if (count) authored[refKey(ref)] = count;
    }

    const data = {
      exportedAt: new Date().toISOString(),
      user,
      responsibleFor,
      authored,
      notificationSettings: await this.prisma.notificationSetting.findMany({ where: { userId: id }, select: { type: true, inApp: true, email: true }, orderBy: { type: "asc" } }),
      notifications: await this.prisma.notification.findMany({
        where: { userId: id },
        select: { type: true, title: true, body: true, link: true, createdAt: true, readAt: true },
        orderBy: { createdAt: "desc" },
      }),
      timeEntries: await this.prisma.timeEntry.findMany({
        where: { userId: id },
        select: { startedAt: true, endedAt: true, note: true, workItem: { select: { id: true, title: true } } },
        orderBy: { startedAt: "desc" },
      }),
      // Férias e ausências (Fase 10d1), também com o módulo desligado: são dados da pessoa.
      leave: {
        requests: await this.prisma.leaveRequest.findMany({
          where: { userId: id },
          select: { startDate: true, endDate: true, startHalf: true, endHalf: true, days: true, status: true, note: true, decisionNote: true, decidedAt: true, cancelledAt: true, createdAt: true, type: { select: { name: true } } },
          orderBy: { startDate: "desc" },
        }),
        ledger: await this.prisma.leaveLedgerEntry.findMany({
          where: { userId: id },
          select: { year: true, kind: true, days: true, note: true, createdAt: true },
          orderBy: [{ year: "desc" }, { createdAt: "asc" }],
        }),
      },
      // Ponto (Fase 10e1), também com o módulo desligado: os registos (com os substituídos) e as correções.
      timeclock: {
        entries: await this.prisma.timeClockEntry.findMany({
          where: { userId: id },
          select: { id: true, kind: true, at: true, source: true, createdAt: true, kiosk: { select: { name: true } } },
          orderBy: [{ at: "desc" }, { id: "asc" }],
        }),
        corrections: await this.prisma.timeClockCorrection.findMany({
          where: { userId: id },
          select: { replacesEntryId: true, newKind: true, newAt: true, reason: true, status: true, decisionNote: true, decidedAt: true, cancelledAt: true, createdAt: true },
          orderBy: { createdAt: "desc" },
        }),
        // Fase 10e2: os horários e desde quando.
        schedules: await this.prisma.timeClockScheduleAssignment.findMany({
          where: { userId: id },
          select: { startsOn: true, createdAt: true, schedule: { select: { name: true, kind: true } } },
          orderBy: { startsOn: "desc" },
        }),
        // Fase 10e3: se tem PIN do quiosque e o estado (nunca o resumo), e os quiosques onde está.
        pin: await this.prisma.timeClockPin.findUnique({ where: { userId: id }, select: { setAt: true, failedAttempts: true, lockedUntil: true, blockedAt: true } }),
        kiosks: (await this.prisma.timeClockKioskMember.findMany({ where: { userId: id }, select: { kiosk: { select: { name: true } } } })).map((m) => m.kiosk.name).sort(),
      },
      // Chat (Fase 10f1), também com o módulo desligado: as conversas onde está e as mensagens que escreveu (as dos
      // outros não: são dados de outras pessoas). Nas diretas, o nome da conversa são as outras pessoas.
      chat: await this.chatExport(id),
      // Atendimento (Fase 10h3): se está na equipa, desde quando, e o último pedido que a rotativa lhe deu.
      serviceTeam: await this.prisma.serviceAgent.findUnique({ where: { userId: id }, select: { createdAt: true, lastAssignedAt: true } }),
      audit: {
        byUser: await this.prisma.auditEvent.findMany({
          where: { actorId: id },
          select: { createdAt: true, action: true, targetType: true, targetId: true, ip: true },
          orderBy: { createdAt: "desc" },
        }),
        aboutUser: await this.prisma.auditEvent.findMany({
          where: { targetType: "user", targetId: id },
          select: { createdAt: true, action: true, actorName: true, metadata: true },
          orderBy: { createdAt: "desc" },
        }),
      },
    };
    await this.audit.record({ action: "user.personal_data_exported", actorId: actingUserId, targetType: "user", targetId: id });
    return data;
  }

  private async chatExport(userId: string) {
    const conversationName = (c: { kind: string; name: string | null; members: Array<{ userId: string; user: { name: string } }> }) =>
      c.name ??
      c.members
        .filter((m) => m.userId !== userId)
        .map((m) => m.user.name)
        .sort((a, b) => a.localeCompare(b, "pt"))
        .join(", ");
    const channelSelect = { kind: true, name: true, members: { select: { userId: true, user: { select: { name: true } } } } } as const;
    const memberships = await this.prisma.chatMember.findMany({
      where: { userId },
      select: { role: true, joinedAt: true, channel: { select: channelSelect } },
      orderBy: { joinedAt: "asc" },
    });
    const messages = await this.prisma.chatMessage.findMany({
      where: { authorId: userId },
      select: { body: true, createdAt: true, editedAt: true, deletedAt: true, channel: { select: channelSelect } },
      orderBy: { seq: "asc" },
    });
    // Fase 10f2: os anexos enviados (nome, tipo, tamanho e data; o conteúdo fica no MinIO).
    const attachments = await this.prisma.chatAttachment.findMany({
      where: { uploaderId: userId, messageId: { not: null } },
      select: { filename: true, mimeType: true, size: true, createdAt: true, channel: { select: channelSelect } },
      orderBy: { createdAt: "asc" },
    });
    return {
      conversations: memberships.map((m) => ({ kind: m.channel.kind, name: conversationName(m.channel), role: m.role, joinedAt: m.joinedAt })),
      messages: messages.map((m) => ({ conversation: conversationName(m.channel), kind: m.channel.kind, at: m.createdAt, editedAt: m.editedAt, deleted: !!m.deletedAt, body: m.deletedAt ? null : m.body })),
      attachments: attachments.map((a) => ({ conversation: conversationName(a.channel), kind: a.channel.kind, at: a.createdAt, filename: a.filename, mimeType: a.mimeType, size: a.size })),
    };
  }

  /**
   * Anonimização (irreversível): só de uma conta desativada e sem trabalho em curso em seu nome. Nome e email
   * substituídos, password impossível, sessões e pedidos de recuperação apagados, notificações e preferências apagadas.
   * O rasto (autor, auditoria) fica a apontar para a mesma conta, agora com o nome anónimo.
   */
  async anonymize(actingUserId: string, id: string) {
    const user = await this.target(id);
    assertNotAnonymized(user);
    if (user.active) throw new BadRequestException("Desativa primeiro a conta (saída do colaborador)");
    const open = (await this.openWork(id)).filter((i) => i.count > 0);
    if (open.length) {
      throw new BadRequestException(`Ainda há trabalho em nome desta pessoa (${open.map((i) => `${i.label}: ${i.count}`).join("; ")}): faz primeiro a saída do colaborador`);
    }

    const passwordHash = await bcrypt.hash(randomBytes(32).toString("hex"), 10);
    const anonymized = await this.prisma.$transaction(async (tx) => {
      const number = (await tx.user.count({ where: { anonymizedAt: { not: null } } })) + 1;
      const updated = await tx.user.update({
        where: { id },
        data: {
          name: `Antigo colaborador ${number}`,
          email: `anonimo-${id}@anonimizado.invalid`,
          passwordHash,
          refreshToken: null,
          resetTokenHash: null,
          resetTokenExpiresAt: null,
          managerId: null,
          anonymizedAt: new Date(),
        },
        select: { id: true, name: true, email: true, active: true, anonymizedAt: true },
      });
      await tx.notification.deleteMany({ where: { userId: id } });
      await tx.notificationSetting.deleteMany({ where: { userId: id } });
      // Fase 10e3: o PIN do quiosque apaga-se e a pessoa sai dos quiosques (os registos ficam, com o quiosque).
      await tx.timeClockPin.deleteMany({ where: { userId: id } });
      await tx.timeClockKioskMember.deleteMany({ where: { userId: id } });
      // Fase 10f1: sai das conversas (as mensagens ficam, com o nome anónimo).
      await leaveAllConversations(tx, id);
      // Fase 10f2: as menções da pessoa (o texto dos outros fica como está).
      await tx.chatMention.deleteMany({ where: { userId: id } });
      // Fase 10h3: sai da equipa do atendimento.
      await tx.serviceAgent.deleteMany({ where: { userId: id } });
      return updated;
    });
    await this.audit.record({ action: "user.anonymized", actorId: actingUserId, targetType: "user", targetId: id });
    return anonymized;
  }
}
