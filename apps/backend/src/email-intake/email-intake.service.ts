import { BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException, OnModuleInit } from "@nestjs/common";
import { EmailIntakeRule, EmailIntakeStatus, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { EmailService, IngestExtras, IngestedMessage } from "../email/email.service";
import { TasksService } from "../tasks/tasks.service";
import { LeadsService } from "../leads/leads.service";
import { ServiceCasesService } from "../service-cases/service-cases.service";
import { ServiceRequestsService } from "../service-requests/service-requests.service";
import { WorkItemTypesService } from "../work-item-types/work-item-types.service";
import { DEFAULT_WORK_ITEM_TYPE, SERVICE_CASE_TYPE, SERVICE_REQUEST_TYPE } from "../work-item-types/system-types";
import { lockedTransaction } from "../common/locked-transaction";
import { monotonicNow } from "../common/monotonic-clock";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import {
  MAX_ERROR,
  TARGET_MODULE,
  clip,
  leadData,
  parentIds,
  pickRule,
  senderLabel,
  serviceCaseData,
  subjectOf,
  taskData,
} from "./intake-rules";
import { EmailIntakeRuleDto, QueryEmailIntakeLogDto, QueryEmailIntakeMessagesDto, UpdateEmailIntakeRuleDto } from "./dto/email-intake.dto";
import { ScopesService } from "../auth/scopes.service";
import { Viewer } from "../auth/read-scopes";

export const INTAKE_MODULE = "entrada-email";

const RULE_INCLUDE = {
  account: { select: { id: true, email: true } },
  taskType: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true, active: true } },
} satisfies Prisma.EmailIntakeRuleInclude;

const LOG_INCLUDE = {
  message: { select: { id: true, subject: true, fromAddress: true, fromName: true, sentAt: true } },
  rule: { select: { id: true, name: true, target: true } },
  workItem: { select: { id: true, title: true, typeId: true } },
  lead: { select: { id: true, name: true } },
  actor: { select: { id: true, name: true } },
} satisfies Prisma.EmailIntakeInclude;

/** Mais recentes primeiro (createdAt, id): cursor e ordem do registo das entradas. */
const RECENT_FIRST: KeyField[] = [
  { field: "createdAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];

/** As entradas que ligam uma mensagem a uma ficha (a que a criou e as respostas que se juntaram). */
const LINKED: EmailIntakeStatus[] = ["CREATED", "REPLY"];

type Sender = { contactId: string | null; companyId: string | null; companyName: string | null };

/**
 * Entrada por email (módulo `entrada-email`, Fase 9f, docs/plano-fase-9-extras.md): uma mensagem recebida nova cria uma
 * assistência, uma lead ou uma tarefa pela primeira regra que serve, ou junta-se à ficha da mensagem a que responde. A
 * ingestão nunca falha por causa disto: as falhas ficam registadas e o Administrador pode tentar outra vez.
 */
@Injectable()
export class EmailIntakeService implements OnModuleInit {
  private readonly logger = new Logger(EmailIntakeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly email: EmailService,
    private readonly tasks: TasksService,
    private readonly leads: LeadsService,
    private readonly serviceCases: ServiceCasesService,
    private readonly types: WorkItemTypesService,
    private readonly scopes: ScopesService,
    private readonly requests: ServiceRequestsService,
  ) {}

  onModuleInit() {
    this.email.registerIngestHook((message, extras) => this.onIngested(message, extras));
  }

  // ---------------------------------------------------------------- regras

  accounts() {
    return this.prisma.emailAccount.findMany({ orderBy: { email: "asc" }, select: { id: true, email: true } });
  }

  listRules() {
    return this.prisma.emailIntakeRule.findMany({ orderBy: [{ position: "asc" }, { id: "asc" }], include: RULE_INCLUDE });
  }

  async createRule(dto: EmailIntakeRuleDto) {
    const data = {
      name: dto.name,
      active: dto.active ?? true,
      accountId: dto.accountId ?? null,
      recipient: dto.recipient ?? null,
      subjectContains: dto.subjectContains ?? null,
      knownSendersOnly: dto.knownSendersOnly ?? false,
      target: dto.target,
      taskTypeId: dto.taskTypeId ?? null,
      assigneeId: dto.assigneeId,
    };
    await this.validateRule(data, null);
    const last = await this.prisma.emailIntakeRule.aggregate({ _max: { position: true } });
    return this.prisma.emailIntakeRule.create({ data: { ...data, position: (last._max.position ?? -1) + 1 }, include: RULE_INCLUDE });
  }

  async updateRule(id: string, dto: UpdateEmailIntakeRuleDto) {
    const existing = await this.prisma.emailIntakeRule.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException("Regra não encontrada");
    const target = dto.target ?? existing.target;
    const data = {
      name: dto.name ?? existing.name,
      active: dto.active ?? existing.active,
      accountId: dto.accountId === undefined ? existing.accountId : dto.accountId,
      recipient: dto.recipient === undefined ? existing.recipient : dto.recipient,
      subjectContains: dto.subjectContains === undefined ? existing.subjectContains : dto.subjectContains,
      knownSendersOnly: dto.knownSendersOnly ?? existing.knownSendersOnly,
      target,
      // Deixar de criar tarefas esvazia o tipo (se não vier outro no pedido).
      taskTypeId: dto.taskTypeId === undefined ? (target === "TASK" ? existing.taskTypeId : null) : dto.taskTypeId,
      assigneeId: dto.assigneeId ?? existing.assigneeId,
    };
    await this.validateRule(data, existing);
    return this.prisma.emailIntakeRule.update({ where: { id }, data, include: RULE_INCLUDE });
  }

  async removeRule(id: string) {
    const existing = await this.prisma.emailIntakeRule.findUnique({ where: { id }, select: { id: true } });
    if (!existing) throw new NotFoundException("Regra não encontrada");
    await this.prisma.emailIntakeRule.delete({ where: { id } });
    return { id };
  }

  /** Troca a regra com a vizinha (as posições renumeram-se de 0 a n-1), com as regras trancadas. */
  async moveRule(id: string, direction: "up" | "down") {
    await lockedTransaction(this.prisma, async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "EmailIntakeRule" ORDER BY position, id FOR UPDATE`;
      const ids = rows.map((r) => r.id);
      const index = ids.indexOf(id);
      if (index < 0) throw new NotFoundException("Regra não encontrada");
      const other = direction === "up" ? index - 1 : index + 1;
      if (other < 0 || other >= ids.length) return;
      [ids[index], ids[other]] = [ids[other], ids[index]];
      for (const [position, ruleId] of ids.entries()) {
        await tx.emailIntakeRule.update({ where: { id: ruleId }, data: { position } });
      }
    });
    return this.listRules();
  }

  /**
   * O que se verifica ao gravar: a caixa existe, o responsável é um utilizador ativo, o tipo serve (só nas tarefas, e
   * nunca o «Assistência», que tem destino próprio) e o módulo do destino está ligado. Numa alteração, o tipo e o
   * módulo só se verificam se mudaram (mudar o nome de uma regra não falha por o tipo ter sido desativado entretanto).
   */
  private async validateRule(
    data: { accountId: string | null; target: EmailIntakeRule["target"]; taskTypeId: string | null; assigneeId: string },
    existing: EmailIntakeRule | null,
  ) {
    if (data.accountId && data.accountId !== existing?.accountId) {
      const account = await this.prisma.emailAccount.findUnique({ where: { id: data.accountId }, select: { id: true } });
      if (!account) throw new BadRequestException("A caixa de email indicada não existe");
    }
    const assignee = await this.prisma.user.findUnique({ where: { id: data.assigneeId }, select: { active: true } });
    if (!assignee?.active) throw new BadRequestException("O responsável tem de ser um utilizador ativo");
    if (data.taskTypeId && data.target !== "TASK") throw new BadRequestException("O tipo de tarefa só se escolhe quando a regra cria tarefas");
    if (data.taskTypeId && data.taskTypeId === SERVICE_CASE_TYPE) {
      throw new BadRequestException("Para criar assistências, escolhe «Assistência» no que a regra cria");
    }
    if (data.taskTypeId && data.taskTypeId === SERVICE_REQUEST_TYPE) {
      throw new BadRequestException("Para criar pedidos de atendimento, escolhe «Pedido de atendimento» no que a regra cria");
    }
    if (data.taskTypeId) await this.types.assertUsable(data.taskTypeId, existing?.taskTypeId ?? undefined);
    const module = TARGET_MODULE[data.target];
    if (module && data.target !== existing?.target && !this.modules.isEnabled(module.id)) {
      throw new BadRequestException(`O módulo «${module.label}» está desligado`);
    }
  }

  // ---------------------------------------------------------------- registo das entradas

  findLog(query: QueryEmailIntakeLogDto) {
    const where: Prisma.EmailIntakeWhereInput = query.status ? { status: query.status } : {};
    return readPage(RECENT_FIRST, query, (after, take) =>
      this.prisma.emailIntake.findMany({
        where: after ? { AND: [where, after] } : where,
        orderBy: orderByKey(RECENT_FIRST),
        take,
        include: LOG_INCLUDE,
      }),
    );
  }

  /**
   * Tenta outra vez uma entrada que falhou, com a regra registada (a de hoje: o responsável e o tipo atuais). Passar de
   * «falhou» a «a tratar» é uma escrita condicional: dois pedidos ao mesmo tempo, só um cria.
   */
  async retry(id: string) {
    const intake = await this.prisma.emailIntake.findUnique({ where: { id }, include: { message: true, rule: true } });
    if (!intake) throw new NotFoundException("Entrada não encontrada");
    if (intake.status !== "FAILED") throw new ConflictException("Só se tenta outra vez uma entrada que falhou");
    if (!intake.rule) throw new ConflictException("A regra desta entrada foi apagada: não há o que criar");
    const claimed = await this.prisma.emailIntake.updateMany({
      where: { id, status: "FAILED" },
      data: { status: "PROCESSING", error: null, actorId: intake.rule.assigneeId },
    });
    if (claimed.count === 0) throw new ConflictException("Esta entrada já está a ser tratada");
    await this.run(id, intake.rule, intake.message, await this.sender(intake.message.fromAddress));
    return this.prisma.emailIntake.findUniqueOrThrow({ where: { id }, include: LOG_INCLUDE });
  }

  // ---------------------------------------------------------------- emails de uma ficha

  async messagesFor(query: QueryEmailIntakeMessagesDto, viewer?: Viewer) {
    if (!query.workItemId === !query.leadId) throw new BadRequestException("Indica a tarefa ou a lead");
    // Os emails de uma lead fora do âmbito de quem lê (Fase 10b1): `404`, como a ficha.
    if (query.leadId) await this.scopes.assertVisible(viewer, "LEAD", query.leadId, "Lead não encontrado");
    // E os de uma tarefa fora do âmbito (Fase 10b2).
    if (query.workItemId) await this.scopes.assertVisible(viewer, "TASK", query.workItemId, "Tarefa não encontrada");
    const rows = await this.prisma.emailIntake.findMany({
      where: { status: { in: LINKED }, ...(query.workItemId ? { workItemId: query.workItemId } : { leadId: query.leadId }) },
      orderBy: [{ message: { sentAt: "desc" } }, { id: "desc" }],
      take: 100,
      include: {
        message: {
          select: {
            id: true,
            fromAddress: true,
            fromName: true,
            toAddresses: true,
            subject: true,
            textBody: true,
            sentAt: true,
            redactedAt: true,
            attachments: { select: { id: true, filename: true, mimeType: true, size: true }, orderBy: { filename: "asc" } },
          },
        },
      },
    });
    return rows.reverse().map((row) => ({ intakeId: row.id, kind: row.status === "CREATED" ? "ORIGIN" : "REPLY", ...row.message }));
  }

  // ---------------------------------------------------------------- a mensagem recebida

  private async onIngested(message: IngestedMessage, extras: IngestExtras) {
    if (!this.modules.isEnabled(INTAKE_MODULE)) return;
    if (extras.autoReply) return;
    const own = await this.prisma.emailAccount.findFirst({ where: { email: { equals: message.fromAddress, mode: "insensitive" } }, select: { id: true } });
    if (own) return; // as mensagens das próprias caixas do CRM (evita ciclos)
    // A resposta a um pedido de atendimento (Fase 10h1) vai para a conversa, antes das outras fichas e das regras.
    if (await this.requests.joinReply(message, extras)) return;

    const parents = parentIds(extras.inReplyTo, extras.references);
    if (parents.length > 0) {
      const parent = await this.prisma.emailIntake.findFirst({
        where: { status: { in: LINKED }, message: { messageId: { in: parents } }, OR: [{ workItemId: { not: null } }, { leadId: { not: null } }] },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      if (parent) return this.joinReply(message, parent);
    }

    const sender = await this.sender(message.fromAddress);
    const rules = await this.prisma.emailIntakeRule.findMany({ where: { active: true }, orderBy: [{ position: "asc" }, { id: "asc" }] });
    const rule = pickRule(rules, {
      accountId: message.accountId,
      toAddresses: message.toAddresses,
      subject: message.subject,
      senderKnown: sender.contactId !== null,
    });
    if (!rule) return;

    let intakeId: string;
    try {
      // Grava-se antes de criar: uma mensagem só tem uma entrada (único por mensagem).
      intakeId = (await this.prisma.emailIntake.create({ data: { messageId: message.id, ruleId: rule.id, status: "PROCESSING", actorId: rule.assigneeId } })).id;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return;
      throw err;
    }
    await this.run(intakeId, rule, message, sender);
  }

  /** A resposta junta-se à ficha da mensagem original: uma nota na timeline, sem criar outra ficha. */
  private async joinReply(message: IngestedMessage, parent: { ruleId: string | null; workItemId: string | null; leadId: string | null; actorId: string }) {
    await this.prisma.$transaction([
      this.prisma.emailIntake.create({
        data: { messageId: message.id, ruleId: parent.ruleId, status: "REPLY", workItemId: parent.workItemId, leadId: parent.leadId, actorId: parent.actorId },
      }),
      this.prisma.timelineEvent.create({
        data: {
          entityType: parent.workItemId ? "TASK" : "LEAD",
          entityId: (parent.workItemId ?? parent.leadId)!,
          type: "EMAIL",
          description: `Nova mensagem de ${senderLabel(message)}: «${subjectOf(message)}»`,
          userId: parent.actorId,
          createdAt: monotonicNow(),
        },
      }),
    ]);
  }

  private async sender(fromAddress: string): Promise<Sender> {
    const contact = await this.prisma.contact.findFirst({
      where: { email: { equals: fromAddress, mode: "insensitive" } },
      orderBy: { createdAt: "asc" },
      select: { id: true, companyId: true, company: { select: { name: true } } },
    });
    return { contactId: contact?.id ?? null, companyId: contact?.companyId ?? null, companyName: contact?.company?.name ?? null };
  }

  /** Cria o que a regra diz, em nome do responsável dela; qualquer recusa fica registada na entrada como falha. */
  private async run(intakeId: string, rule: EmailIntakeRule, message: IngestedMessage, sender: Sender) {
    try {
      const module = TARGET_MODULE[rule.target];
      if (module && !this.modules.isEnabled(module.id)) throw new BadRequestException(`O módulo «${module.label}» está desligado`);
      const assignee = await this.prisma.user.findUnique({ where: { id: rule.assigneeId }, select: { active: true } });
      if (!assignee?.active) throw new BadRequestException("O responsável da regra está desativado");

      const actorId = rule.assigneeId;
      const links = { contactId: sender.contactId ?? undefined, companyId: sender.companyId ?? undefined };
      let link: { workItemId: string } | { leadId: string };
      if (rule.target === "SERVICE_CASE") {
        // O responsável da regra é quem «cria», mas a assistência é novidade para ele: avisa-se sempre (Fase 10a).
        const created = await this.serviceCases.create({ ...serviceCaseData(message), ...links, assigneeId: actorId }, actorId, { notify: "always" });
        link = { workItemId: created.workItemId };
      } else if (rule.target === "SERVICE_REQUEST") {
        // O pedido fica com o contacto e a empresa do remetente e com a caixa de onde se responde.
        link = await this.requests.createFromEmail({ ...message, contactId: sender.contactId, companyId: sender.companyId }, actorId);
      } else if (rule.target === "LEAD") {
        const data = leadData(message, this.leads.mode(), sender.companyName);
        const created = await this.leads.create({ ...data, ...links, responsavelId: actorId }, actorId);
        link = { leadId: created.id };
      } else {
        const created = await this.tasks.create({ ...taskData(message), ...links, typeId: rule.taskTypeId ?? DEFAULT_WORK_ITEM_TYPE, assigneeId: actorId, notify: "always" }, actorId);
        link = { workItemId: created.id };
      }

      await this.prisma.$transaction([
        this.prisma.emailIntake.update({ where: { id: intakeId }, data: { status: "CREATED", error: null, ...link } }),
        this.prisma.timelineEvent.create({
          data: {
            entityType: "workItemId" in link ? "TASK" : "LEAD",
            entityId: "workItemId" in link ? link.workItemId : link.leadId,
            type: "EMAIL",
            description: `Criada a partir do email de ${senderLabel(message)} («${subjectOf(message)}»)`,
            userId: actorId,
            createdAt: monotonicNow(),
          },
        }),
      ]);
    } catch (err) {
      const reason = err instanceof HttpException ? httpMessage(err) : "Erro inesperado ao criar";
      if (!(err instanceof HttpException)) this.logger.error(`Entrada ${intakeId}: ${(err as Error).message}`);
      await this.prisma.emailIntake.update({ where: { id: intakeId }, data: { status: "FAILED", error: clip(reason, MAX_ERROR) } });
    }
  }
}

function httpMessage(err: HttpException): string {
  const body = err.getResponse();
  if (typeof body === "string") return body;
  const message = (body as { message?: unknown }).message;
  if (Array.isArray(message)) return message.join("; ");
  return typeof message === "string" ? message : err.message;
}
