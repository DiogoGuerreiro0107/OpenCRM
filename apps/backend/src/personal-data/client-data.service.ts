import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { MinioService } from "../email/minio.service";
import { ComputedFieldsService, execOf } from "../field-rules/computed-fields.service";
import { fromValueColumns } from "../custom-fields/custom-field-values";
import { delegateOf } from "./user-references";
import { CLIENT_LINKS, titleOf } from "./client-references";
import { redactedEmailData } from "./anonymized";
import { anonymizeRequestCustomers } from "../service-requests/anonymize";

type Db = Prisma.TransactionClient | PrismaService;
type Finder = { findMany(args: { where: unknown; select: unknown; orderBy?: unknown }): Promise<Array<Record<string, unknown>>> };

/** O que a limpeza de emails apagou (os ficheiros apagam-se do MinIO depois da transação). */
export interface RedactedEmails {
  count: number;
  storageKeys: string[];
}

/** O que a anonimização de uma lead mudou (para somar na do contacto e na conservação). */
interface LeadCounts {
  emails: number;
  timeline: number;
  notifications: number;
  customValues: number;
  storageKeys: string[];
}

/**
 * Limpa o conteúdo dos emails (Fase 10c2): sem remetente, destinatários, assunto, corpo nem anexos. A linha fica (com
 * o messageId, para a sincronização não o voltar a trazer). Os já limpos não contam.
 */
export async function redactEmails(db: Db, where: Prisma.EmailMessageWhereInput, now: Date, take?: number): Promise<RedactedEmails> {
  const rows = await db.emailMessage.findMany({
    where: { AND: [where, { redactedAt: null }] },
    select: { id: true, attachments: { select: { storageKey: true } } },
    orderBy: { id: "asc" },
    ...(take ? { take } : {}),
  });
  if (rows.length === 0) return { count: 0, storageKeys: [] };
  const ids = rows.map((r) => r.id);
  await db.attachment.deleteMany({ where: { messageId: { in: ids } } });
  await db.emailMessage.updateMany({ where: { id: { in: ids } }, data: redactedEmailData(now) });
  return { count: ids.length, storageKeys: rows.flatMap((r) => r.attachments.map((a) => a.storageKey)) };
}

/**
 * Dados pessoais dos clientes (Fase 10c2): exportar e anonimizar um contacto ou uma lead. As ligações a outros
 * registos estão em client-references.ts.
 */
@Injectable()
export class ClientDataService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly minio: MinioService,
    private readonly computed: ComputedFieldsService,
  ) {}

  // ---------- Exportar ----------

  async exportContact(actorId: string, id: string) {
    const row = await this.prisma.contact.findUnique({
      where: { id },
      include: { company: { select: { id: true, name: true } }, owner: { select: { id: true, name: true } } },
    });
    if (!row) throw new NotFoundException("Contacto não encontrado");
    const data = {
      exportedAt: new Date().toISOString(),
      // O searchText do contacto já fica de fora (omit no PrismaService).
      contact: row,
      customFields: await this.customValues("CONTACT", id),
      leads: await this.prisma.lead.findMany({ where: { contactId: id }, select: { id: true, name: true, status: true, createdAt: true, anonymizedAt: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
      emails: await this.emails({ contactId: id }),
      // Fase 10h2: as mensagens com texto dos pedidos de atendimento do contacto (WhatsApp, formulário, chamadas, à mão).
      serviceRequestMessages: await this.prisma.serviceRequestMessage.findMany({
        where: { request: { workItem: { contactId: id } }, kind: { not: "NOTE" }, emailMessageId: null },
        select: { id: true, kind: true, channel: true, body: true, redactedAt: true, createdAt: true, request: { select: { number: true } } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      calls: await this.prisma.callRecord.findMany({
        where: { contactId: id },
        select: { id: true, direction: true, fromNumber: true, toNumber: true, startedAt: true, duration: true, disposition: true, recordingUrl: true },
        orderBy: [{ startedAt: "asc" }, { id: "asc" }],
      }),
      timeline: await this.timeline("CONTACT", id),
      linked: await this.linked("Contact", id),
    };
    await this.audit.record({ action: "contact.personal_data_exported", actorId, targetType: "contact", targetId: id });
    return data;
  }

  async exportLead(actorId: string, id: string) {
    const row = await this.prisma.lead.findUnique({
      where: { id },
      include: { company: { select: { id: true, name: true } }, contact: { select: { id: true, name: true } }, responsavel: { select: { id: true, name: true } } },
    });
    if (!row) throw new NotFoundException("Lead não encontrado");
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { searchText, nextActionSort, ...lead } = row;
    const data = {
      exportedAt: new Date().toISOString(),
      lead,
      customFields: await this.customValues("LEAD", id),
      emails: await this.emails({ intake: { leadId: id } }),
      timeline: await this.timeline("LEAD", id),
      linked: await this.linked("Lead", id),
    };
    await this.audit.record({ action: "lead.personal_data_exported", actorId, targetType: "lead", targetId: id });
    return data;
  }

  private async customValues(entityType: "CONTACT" | "LEAD", entityId: string) {
    const rows = await this.prisma.customFieldValue.findMany({
      where: { entityType, entityId },
      include: { customField: { select: { fieldLabel: true, fieldType: true, sortOrder: true } } },
    });
    return rows
      .sort((a, b) => a.customField.sortOrder - b.customField.sortOrder || a.customField.fieldLabel.localeCompare(b.customField.fieldLabel, "pt"))
      .map((v) => ({ label: v.customField.fieldLabel, value: fromValueColumns(v.customField.fieldType, v) }));
  }

  private emails(where: Prisma.EmailMessageWhereInput) {
    return this.prisma.emailMessage.findMany({
      where,
      select: {
        id: true,
        direction: true,
        fromAddress: true,
        fromName: true,
        toAddresses: true,
        subject: true,
        sentAt: true,
        textBody: true,
        redactedAt: true,
        attachments: { select: { filename: true, mimeType: true, size: true } },
      },
      orderBy: [{ sentAt: "asc" }, { id: "asc" }],
    });
  }

  private async timeline(entityType: "CONTACT" | "LEAD", entityId: string) {
    const rows = await this.prisma.timelineEvent.findMany({
      where: { entityType, entityId },
      select: { type: true, title: true, description: true, createdAt: true, user: { select: { name: true } } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return rows.map(({ user, ...e }) => ({ ...e, by: user.name }));
  }

  private async linked(owner: "Contact" | "Lead", id: string) {
    const out: Record<string, Array<{ id: string; title: string }>> = {};
    for (const link of CLIENT_LINKS.filter((l) => l.owner === owner)) {
      const finder = (this.prisma as unknown as Record<string, Finder>)[delegateOf(link.model)];
      const key = link.idField ?? "id";
      const rows = await finder.findMany({
        where: { [link.field]: id },
        select: Object.fromEntries([[key, true], ...link.titleFields.map((f) => [f, true])]),
        orderBy: { [key]: "asc" },
      });
      if (rows.length) out[link.label] = rows.map((r) => ({ id: r[key] as string, title: titleOf(link, r) }));
    }
    return out;
  }

  // ---------- Anonimizar ----------

  /** Anonimiza um contacto e as leads ligadas a ele. Irreversível. */
  async anonymizeContact(actorId: string, id: string) {
    const now = new Date();
    const outcome = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Contact" WHERE id = ${id} FOR UPDATE`;
      const contact = await tx.contact.findUnique({ where: { id }, select: { id: true, anonymizedAt: true } });
      if (!contact) throw new NotFoundException("Contacto não encontrado");
      if (contact.anonymizedAt) throw new BadRequestException("Este contacto já foi anonimizado");

      const number = (await tx.contact.count({ where: { anonymizedAt: { not: null } } })) + 1;
      const updated = await tx.contact.update({
        where: { id },
        data: {
          name: `Contacto anonimizado ${number}`,
          email: null,
          phone: null,
          mobilePhone: null,
          jobTitle: null,
          department: null,
          notes: null,
          preferredChannel: null,
          isDecisionMaker: false,
          marketingConsent: false,
          anonymizedAt: now,
        },
        select: { id: true, name: true, anonymizedAt: true },
      });
      const customValues = (await tx.customFieldValue.deleteMany({ where: { entityType: "CONTACT", entityId: id } })).count;
      // Os emails do contacto e os das conversas dos pedidos de atendimento dele (Fase 10h1: o pedido pode ter sido
      // ligado ao contacto depois de os emails chegarem), e o nome, o endereço e o telefone do cliente nesses pedidos,
      // com o texto das mensagens de WhatsApp, do formulário e das chamadas (10h2).
      const emails = await redactEmails(tx, { OR: [{ contactId: id }, { serviceRequestMessage: { request: { workItem: { contactId: id } } } }] }, now);
      await anonymizeRequestCustomers(tx, id, now);
      const calls = (await tx.callRecord.updateMany({ where: { contactId: id }, data: { fromNumber: "", toNumber: "", recordingUrl: null } })).count;
      const timeline = (await tx.timelineEvent.deleteMany({ where: { entityType: "CONTACT", entityId: id } })).count;
      const notifications = (await tx.notification.deleteMany({ where: { entityId: id } })).count;

      // As leads do contacto vão com ele (têm os mesmos dados da pessoa).
      const leads = await tx.lead.findMany({ where: { contactId: id, anonymizedAt: null }, select: { id: true, kind: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
      const storageKeys = [...emails.storageKeys];
      const fromLeads = { emails: 0, timeline: 0, notifications: 0, customValues: 0 };
      for (const lead of leads) {
        const c = await this.anonymizeLeadIn(tx, lead, now);
        fromLeads.emails += c.emails;
        fromLeads.timeline += c.timeline;
        fromLeads.notifications += c.notifications;
        fromLeads.customValues += c.customValues;
        storageKeys.push(...c.storageKeys);
      }
      if (this.computed.has("CONTACT")) await this.computed.recompute("CONTACT", [id], "all", execOf(tx));
      return {
        updated,
        storageKeys,
        counts: {
          leads: leads.length,
          customValues: customValues + fromLeads.customValues,
          emails: emails.count + fromLeads.emails,
          calls,
          timeline: timeline + fromLeads.timeline,
          notifications: notifications + fromLeads.notifications,
        },
      };
    });
    const filesNotRemoved = await this.minio.remove(outcome.storageKeys);
    const counts = { ...outcome.counts, files: outcome.storageKeys.length - filesNotRemoved, filesNotRemoved };
    await this.audit.record({ action: "contact.anonymized", actorId, targetType: "contact", targetId: id, metadata: counts });
    return { ...outcome.updated, counts };
  }

  /** Anonimiza uma lead. Uma lead convertida vai com o contacto em que se converteu. Irreversível. */
  async anonymizeLead(actorId: string | null, id: string) {
    const now = new Date();
    const outcome = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Lead" WHERE id = ${id} FOR UPDATE`;
      const lead = await tx.lead.findUnique({ where: { id }, select: { id: true, kind: true, status: true, anonymizedAt: true, contact: { select: { name: true, anonymizedAt: true } } } });
      if (!lead) throw new NotFoundException("Lead não encontrado");
      if (lead.anonymizedAt) throw new BadRequestException("Esta lead já foi anonimizada");
      if (lead.status === "CONVERTIDO" && lead.contact && !lead.contact.anonymizedAt) {
        throw new BadRequestException(`Esta lead foi convertida no contacto «${lead.contact.name}»: anonimiza o contacto (a lead vai com ele)`);
      }
      const counts = await this.anonymizeLeadIn(tx, lead, now);
      const updated = await tx.lead.findUniqueOrThrow({ where: { id }, select: { id: true, name: true, anonymizedAt: true } });
      return { updated, counts };
    });
    const { storageKeys, ...rest } = outcome.counts;
    const filesNotRemoved = await this.minio.remove(storageKeys);
    const counts = { ...rest, files: storageKeys.length - filesNotRemoved, filesNotRemoved };
    await this.audit.record({ action: "lead.anonymized", actorId, targetType: "lead", targetId: id, metadata: counts });
    return { ...outcome.updated, counts };
  }

  /** O trabalho da anonimização de uma lead, dentro de uma transação (também a do contacto e a da conservação). */
  private async anonymizeLeadIn(tx: Prisma.TransactionClient, lead: { id: string; kind: string }, now: Date): Promise<LeadCounts> {
    const number = (await tx.lead.count({ where: { anonymizedAt: { not: null } } })) + 1;
    await tx.lead.update({
      where: { id: lead.id },
      data: {
        name: `Lead anonimizada ${number}`,
        email: null,
        phone: null,
        jobTitle: null,
        notes: null,
        // O NIF de uma pessoa é dela; o de uma empresa não é dado pessoal.
        ...(lead.kind === "PERSON" ? { taxId: null } : {}),
        anonymizedAt: now,
      },
    });
    const customValues = (await tx.customFieldValue.deleteMany({ where: { entityType: "LEAD", entityId: lead.id } })).count;
    const emails = await redactEmails(tx, { intake: { leadId: lead.id } }, now);
    const timeline = (await tx.timelineEvent.deleteMany({ where: { entityType: "LEAD", entityId: lead.id } })).count;
    const notifications = (await tx.notification.deleteMany({ where: { entityId: lead.id } })).count;
    if (this.computed.has("LEAD")) await this.computed.recompute("LEAD", [lead.id], "all", execOf(tx));
    return { emails: emails.count, timeline, notifications, customValues, storageKeys: emails.storageKeys };
  }
}
