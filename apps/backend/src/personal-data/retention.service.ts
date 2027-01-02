import { BadRequestException, Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { JobsService } from "../jobs/jobs.service";
import { JobOutcome } from "../jobs/job-catalog";
import { MinioService } from "../email/minio.service";
import { ModulesService } from "../modules/modules.service";
import { RealtimeService } from "../realtime/realtime.service";
import { ClientDataService, redactEmails } from "./client-data.service";
import { redactRequestMessages } from "../service-requests/anonymize";

/** As categorias dos prazos de conservação (Fase 10c2). Por omissão nada se apaga. */
export const RETENTION_CATEGORIES = {
  AUDIT: {
    label: "Registo de auditoria",
    description: "Os eventos da auditoria mais antigos do que o prazo apagam-se.",
    minDays: 365,
  },
  EMAILS: {
    label: "Emails",
    description: "Os emails mais antigos do que o prazo ficam sem conteúdo (remetente, destinatários, assunto, texto e anexos); fica a data.",
    minDays: 90,
  },
  CALL_RECORDINGS: {
    label: "Gravações das chamadas",
    description: "As chamadas mais antigas do que o prazo perdem o link da gravação (a gravação em si está na Zadarma).",
    minDays: 30,
  },
  LOST_LEADS: {
    label: "Leads perdidas",
    description: "As leads perdidas sem alterações há mais do que o prazo são anonimizadas.",
    minDays: 30,
  },
  // Fase 10f3. Só aparece na página com o módulo do chat ligado; um prazo já definido aplica-se sempre.
  CHAT_MESSAGES: {
    label: "Mensagens do chat",
    description: "As mensagens mais antigas do que o prazo apagam-se de vez, com os anexos e as menções; as conversas ficam.",
    minDays: 30,
  },
  // Fase 10h2. Só aparece na página com o módulo do atendimento ligado.
  SERVICE_MESSAGES: {
    label: "Mensagens do atendimento",
    description:
      "As mensagens de WhatsApp, do formulário, das chamadas perdidas e dos pedidos à mão mais antigas do que o prazo ficam sem texto; fica a data. Os emails seguem o prazo dos emails, e as notas internas ficam.",
    minDays: 90,
  },
} as const;

/** As categorias que só aparecem na página com um módulo ligado. */
const CATEGORY_MODULE: Partial<Record<keyof typeof RETENTION_CATEGORIES, string>> = { CHAT_MESSAGES: "chat", SERVICE_MESSAGES: "atendimento" };

export type RetentionCategory = keyof typeof RETENTION_CATEGORIES;
export const RETENTION_CATEGORY_IDS = Object.keys(RETENTION_CATEGORIES) as RetentionCategory[];
export const MAX_RETENTION_DAYS = 36500;

/** Quantos de cada categoria por passagem (o resto fica para o dia seguinte). */
export const RETENTION_BATCH = 500;
export const RETENTION_MAX_PER_RUN = 5000;

const DAY = 24 * 60 * 60 * 1000;

/** Valida os prazos pedidos: categoria conhecida, vazio ou um inteiro entre o mínimo e o máximo. */
export function validateRetention(settings: Array<{ category: string; days: number | null }>) {
  const seen = new Set<string>();
  for (const s of settings) {
    if (!(s.category in RETENTION_CATEGORIES)) throw new BadRequestException(`Categoria desconhecida: ${s.category}`);
    if (seen.has(s.category)) throw new BadRequestException(`A categoria ${s.category} aparece mais de uma vez`);
    seen.add(s.category);
    if (s.days === null) continue;
    const def = RETENTION_CATEGORIES[s.category as RetentionCategory];
    if (!Number.isInteger(s.days) || s.days < def.minDays || s.days > MAX_RETENTION_DAYS) {
      throw new BadRequestException(`«${def.label}»: o prazo tem de ser um número inteiro de dias entre ${def.minDays} e ${MAX_RETENTION_DAYS}`);
    }
  }
}

/** Prazos de conservação (Fase 10c2): a configuração e a tarefa agendada que os aplica. */
@Injectable()
export class RetentionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly minio: MinioService,
    private readonly clientData: ClientDataService,
    private readonly modules: ModulesService,
    private readonly realtime: RealtimeService,
    jobs: JobsService,
  ) {
    jobs.handle("privacy.retention", () => this.run());
  }

  private async current(): Promise<Record<RetentionCategory, number | null>> {
    const rows = await this.prisma.retentionSetting.findMany();
    const byId = new Map(rows.map((r) => [r.category, r.days]));
    return Object.fromEntries(RETENTION_CATEGORY_IDS.map((c) => [c, byId.get(c) ?? null])) as Record<RetentionCategory, number | null>;
  }

  async list() {
    const days = await this.current();
    return RETENTION_CATEGORY_IDS.filter((category) => {
      const module = CATEGORY_MODULE[category];
      return !module || this.modules.isEnabled(module);
    }).map((category) => ({ category, ...RETENTION_CATEGORIES[category], days: days[category] }));
  }

  async update(actorId: string, settings: Array<{ category: string; days: number | null }>) {
    validateRetention(settings);
    const before = await this.current();
    await this.prisma.$transaction(
      settings.map((s) =>
        this.prisma.retentionSetting.upsert({ where: { category: s.category }, create: { category: s.category, days: s.days }, update: { days: s.days } }),
      ),
    );
    const after = await this.current();
    const changed = RETENTION_CATEGORY_IDS.filter((c) => before[c] !== after[c]);
    if (changed.length) {
      await this.audit.record({
        action: "retention.updated",
        actorId,
        targetType: "retention",
        metadata: { changes: changed.map((category) => ({ category, before: before[category], after: after[category] })) },
      });
    }
    return this.list();
  }

  /** A passagem da tarefa agendada: aplica cada prazo definido, por lotes. */
  async run(now = new Date()): Promise<JobOutcome> {
    const days = await this.current();
    const active = RETENTION_CATEGORY_IDS.filter((c) => days[c] !== null);
    if (active.length === 0) return { idle: true, summary: "Sem prazos definidos" };
    const limit = (c: RetentionCategory) => new Date(now.getTime() - days[c]! * DAY);
    const done: Partial<Record<RetentionCategory, number>> = {};
    let filesNotRemoved = 0;

    if (days.AUDIT !== null) {
      // A auditoria é só de acrescentar (trigger): o DELETE só passa nesta transação, com o limite declarado, e nunca
      // em linhas com menos de 365 dias (o trigger confere-o também).
      const before = limit("AUDIT");
      done.AUDIT = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('opencrm.audit_purge_before', ${before.toISOString()}, true)`;
        return (await tx.auditEvent.deleteMany({ where: { createdAt: { lt: before } } })).count;
      });
    }

    if (days.EMAILS !== null) {
      let count = 0;
      while (count < RETENTION_MAX_PER_RUN) {
        const batch = await this.prisma.$transaction((tx) => redactEmails(tx, { sentAt: { lt: limit("EMAILS") } }, now, RETENTION_BATCH));
        filesNotRemoved += await this.minio.remove(batch.storageKeys);
        count += batch.count;
        if (batch.count < RETENTION_BATCH) break;
      }
      done.EMAILS = count;
    }

    if (days.CALL_RECORDINGS !== null) {
      done.CALL_RECORDINGS = (
        await this.prisma.callRecord.updateMany({ where: { startedAt: { lt: limit("CALL_RECORDINGS") }, recordingUrl: { not: null } }, data: { recordingUrl: null } })
      ).count;
    }

    if (days.LOST_LEADS !== null) {
      const leads = await this.prisma.lead.findMany({
        where: { status: "PERDIDO", anonymizedAt: null, updatedAt: { lt: limit("LOST_LEADS") } },
        select: { id: true },
        orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
        take: RETENTION_MAX_PER_RUN,
      });
      let count = 0;
      for (const lead of leads) {
        const r = await this.clientData.anonymizeLead(null, lead.id);
        filesNotRemoved += r.counts.filesNotRemoved;
        count++;
      }
      done.LOST_LEADS = count;
    }

    if (days.CHAT_MESSAGES !== null) {
      // Apagam-se de vez; os anexos e as menções vão com elas (cascata) e os ficheiros saem do MinIO.
      let count = 0;
      while (count < RETENTION_MAX_PER_RUN) {
        const rows = await this.prisma.chatMessage.findMany({
          where: { createdAt: { lt: limit("CHAT_MESSAGES") } },
          select: { id: true, attachments: { select: { storageKey: true } } },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          take: RETENTION_BATCH,
        });
        if (rows.length === 0) break;
        count += (await this.prisma.chatMessage.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } })).count;
        filesNotRemoved += await this.minio.remove(rows.flatMap((r) => r.attachments.map((a) => a.storageKey)));
        if (rows.length < RETENTION_BATCH) break;
      }
      done.CHAT_MESSAGES = count;
      // Sem conteúdo, como sempre: os browsers abertos voltam a pedir as conversas.
      if (count) this.realtime.emit("chat", "purged");
    }

    if (days.SERVICE_MESSAGES !== null) {
      const before = limit("SERVICE_MESSAGES");
      done.SERVICE_MESSAGES = await this.prisma.$transaction((tx) => redactRequestMessages(tx, { createdAt: { lt: before } }, now));
      if (done.SERVICE_MESSAGES) this.realtime.emit("service-requests", "purged");
    }

    const total = Object.values(done).reduce((s, n) => s + (n ?? 0), 0);
    const summary = active.map((c) => `${RETENTION_CATEGORIES[c].label}: ${done[c] ?? 0}`).join("; ") + (filesNotRemoved ? `; ${filesNotRemoved} ficheiros por apagar no MinIO` : "");
    if (total === 0) return { idle: true, summary };
    await this.audit.record({ action: "retention.purged", actorId: null, targetType: "retention", metadata: { ...done, filesNotRemoved } });
    return { summary };
  }
}
