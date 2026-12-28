import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnApplicationBootstrap } from "@nestjs/common";
import { SERVICE_CASE_TYPE } from "../work-item-types/system-types";
import { Prisma, WorkflowStepCategory } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { TasksService } from "../tasks/tasks.service";
import { WorkItemTypesService } from "../work-item-types/work-item-types.service";
import { AutomationsService } from "../automations/automations.service";
import { OPEN_WORK_ITEM_STATUSES } from "../tasks/work-item-status";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { monotonicNow } from "../common/monotonic-clock";
import { dayIn } from "../common/time-zone";
import { DEFAULT_TIME_ZONE } from "../time-entries/time-entry-rules";
import { EquipmentService } from "../equipment/equipment.service";
import { SlaService, slaOpenFilter } from "../sla/sla.service";
import { equipmentCode, warrantyState } from "../equipment/equipment-rules";
import { CreateServiceCaseDto, QueryServiceCasesDto, UpdateServiceCaseDto } from "./dto/service-case.dto";
import { ScopesService } from "../auth/scopes.service";
import { Viewer } from "../auth/read-scopes";

/** Tipo de tarefa das assistências (tipo do sistema desde a Fase 2a). */
export const SERVICE_TYPE = SERVICE_CASE_TYPE;

/** Passos com que o tipo «Assistência» fica quando ainda não tem passos (os do administrador nunca se pisam). */
export const SERVICE_STEPS: Array<{ name: string; category: WorkflowStepCategory }> = [
  { name: "Recebida", category: "OPEN" },
  { name: "Diagnóstico", category: "IN_PROGRESS" },
  { name: "À espera de peças", category: "IN_PROGRESS" },
  { name: "Em reparação", category: "IN_PROGRESS" },
  { name: "Resolvida", category: "DONE" },
  { name: "Sem reparação", category: "CANCELLED" },
];

/** Código legível: AS-0001. */
export const serviceCode = (n: number) => `AS-${String(n).padStart(4, "0")}`;

const INCLUDE = {
  workItem: {
    select: {
      id: true, title: true, status: true, priority: true, dueDate: true, scheduledStart: true, scheduledEnd: true, typeId: true, stepId: true, closedAt: true,
      step: { select: { id: true, name: true, category: true } },
      assignee: { select: { id: true, name: true } },
      company: { select: { id: true, name: true } },
      contact: { select: { id: true, name: true } },
    },
  },
  equipment: { select: { id: true, number: true, name: true, brand: true, model: true, serialNumber: true, warrantyUntil: true, active: true } },
  slaPolicy: { select: { id: true, name: true } },
} as const;

type CaseRow = Prisma.ServiceCaseGetPayload<{ include: typeof INCLUDE }>;

/** Mais recentes primeiro. */
const LIST_KEY: KeyField[] = [
  { field: "createdAt", dir: "desc", kind: "date" },
  { field: "workItemId", dir: "desc", kind: "string" },
];

const TEXT_FIELDS = ["diagnosis", "resolution"] as const;
const TEXT_LABELS: Record<(typeof TEXT_FIELDS)[number], { updated: string; cleared: string }> = {
  diagnosis: { updated: "Diagnóstico atualizado", cleared: "Diagnóstico apagado." },
  resolution: { updated: "Resolução atualizada", cleared: "Resolução apagada." },
};

/**
 * Assistências (Fase 4a, docs/plano-fase-4-assistencias.md): dados próprios dos itens de trabalho do tipo
 * «Assistência». A tarefa é criada pelo serviço das tarefas (passo, automações, timeline); aqui ficam o equipamento, o
 * problema, o diagnóstico e a resolução.
 */
@Injectable()
export class ServiceCasesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ServiceCasesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly tasks: TasksService,
    private readonly types: WorkItemTypesService,
    private readonly automations: AutomationsService,
    private readonly equipment: EquipmentService,
    private readonly sla: SlaService,
    private readonly scopes: ScopesService,
  ) {}

  async onApplicationBootstrap() {
    await this.ensureSteps().catch((err: Error) => this.logger.warn(`Passos das assistências: ${err.message}`));
  }

  /** Com o módulo ligado, o tipo «Assistência» sem passos recebe os passos por omissão. */
  async ensureSteps() {
    if (!this.modules.isEnabled("assistencias")) return;
    const type = await this.prisma.workItemType.findUnique({ where: { id: SERVICE_TYPE }, select: { workflowId: true } });
    if (!type || type.workflowId) return;
    await this.types.addWorkflow(SERVICE_TYPE, SERVICE_STEPS).catch((err: { status?: number }) => {
      if (err.status !== 409) throw err; // outro pedido deu-lhe passos entretanto
    });
  }

  private view(row: CaseRow, now = new Date()) {
    // Os prazos do SLA (Fase 9c) saem no bloco `sla` (vazio com o módulo desligado), não soltos.
    const { slaPolicy, responseDueAt, responseRiskAt, resolutionDueAt, resolutionRiskAt, respondedAt, slaPolicyId: _policyId, ...serviceCase } = row;
    const { equipment } = serviceCase;
    return {
      ...serviceCase,
      sla: this.sla.view({ slaPolicy, responseDueAt, responseRiskAt, resolutionDueAt, resolutionRiskAt, respondedAt, closedAt: row.workItem.closedAt }, now),
      code: serviceCode(serviceCase.number),
      // O equipamento ligado (Fase 9a), com a garantia de hoje.
      equipment: equipment
        ? {
            ...equipment,
            code: equipmentCode(equipment.number),
            warrantyUntil: equipment.warrantyUntil?.toISOString().slice(0, 10) ?? null,
            warranty: warrantyState(equipment.warrantyUntil, dayIn(new Date(), DEFAULT_TIME_ZONE)),
          }
        : null,
    };
  }

  /** Notas da ligação (Fase 9a): na timeline do equipamento e na da assistência. */
  private async linkNotes(caseId: string, caseNumber: number, eq: { id: string; number: number }, linked: boolean, actorId: string) {
    const what = linked ? "ligada" : "desligada";
    await this.prisma.timelineEvent.createMany({
      data: [
        { entityType: "EQUIPMENT", entityId: eq.id, type: "SYSTEM", description: `Assistência ${serviceCode(caseNumber)} ${what}`, userId: actorId, createdAt: monotonicNow() },
        { entityType: "TASK", entityId: caseId, type: "SYSTEM", description: `Equipamento ${equipmentCode(eq.number)} ${linked ? "ligado" : "desligado"}`, userId: actorId, createdAt: monotonicNow() },
      ],
    });
  }

  async findOne(id: string) {
    const serviceCase = await this.prisma.serviceCase.findUnique({ where: { workItemId: id }, include: INCLUDE });
    if (!serviceCase) throw new NotFoundException("Assistência não encontrada");
    return this.view(serviceCase);
  }

  async findPage(query: QueryServiceCasesDto, viewer?: Viewer) {
    const workItem: Prisma.WorkItemWhereInput = {};
    if (query.state === "open") workItem.status = { in: OPEN_WORK_ITEM_STATUSES };
    if (query.state === "closed") workItem.status = { notIn: OPEN_WORK_ITEM_STATUSES };
    if (query.stepId) workItem.stepId = query.stepId;
    if (query.assigneeId) workItem.assigneeId = query.assigneeId;
    if (query.companyId) workItem.companyId = query.companyId;
    if (query.contactId) workItem.contactId = query.contactId;
    const where: Prisma.ServiceCaseWhereInput = { workItem };
    if (query.equipmentId) where.equipmentId = query.equipmentId;
    // SLA (Fase 9c): em aberto, com algum prazo falhado / em risco (e nenhum falhado). Só com o módulo ligado.
    const now = new Date();
    if (query.sla && this.sla.enabled()) {
      workItem.status = { in: OPEN_WORK_ITEM_STATUSES };
      where.AND = slaOpenFilter(query.sla, now);
    }

    const term = query.search?.trim();
    if (term) {
      const contains = { contains: term, mode: "insensitive" as const };
      const number = /^(?:as-?)?0*(\d{1,9})$/i.exec(term);
      where.OR = [
        ...(number ? [{ number: Number(number[1]) }] : []),
        { brand: contains },
        { model: contains },
        { serialNumber: contains },
        { reportedProblem: contains },
        { workItem: { title: contains } },
        { workItem: { company: { name: contains } } },
        { workItem: { contact: { name: contains } } },
      ];
    }
    // Âmbito de leitura e «As minhas» / «Da minha equipa» (Fase 10b2), pela tarefa da assistência.
    const scoped: Prisma.ServiceCaseWhereInput = { AND: [where, { workItem: await this.scopes.workItemWhere(viewer, query.assignedTo) }] };
    const page = await readPage(LIST_KEY, query, (after, take) =>
      this.prisma.serviceCase.findMany({ where: after ? { AND: [scoped, after] } : scoped, orderBy: orderByKey(LIST_KEY), take, include: INCLUDE }),
    );
    return { ...page, items: page.items.map((c) => this.view(c, now)) };
  }

  /**
   * Cria a tarefa (tipo «Assistência») e os dados próprios; as automações do «criado» já os veem. Com equipamento (Fase
   * 9a), a marca, o modelo e a série vêm dele, a garantia da data (se o pedido não a disser) e, sem cliente no pedido,
   * o cliente também.
   */
  async create(dto: CreateServiceCaseDto, actorId: string, opts: { notify?: "always" } = {}) {
    await this.ensureSteps();
    const problem = dto.reportedProblem.trim();
    const title = dto.title?.trim() || (problem.length > 80 ? `${problem.slice(0, 77)}...` : problem);
    const link = dto.equipmentId ? await this.equipment.linkForServiceCase(dto.equipmentId, { companyId: dto.companyId || null, contactId: dto.contactId || null }) : null;
    const companyId = link ? link.companyId ?? undefined : dto.companyId;
    const contactId = link ? link.contactId ?? undefined : dto.contactId;
    const task = await this.tasks.create(
      { title, typeId: SERVICE_TYPE, companyId, contactId, assigneeId: dto.assigneeId, dueDate: dto.dueDate, priority: dto.priority, notify: opts.notify },
      actorId,
      undefined,
      async (workItemId) => {
        const created = await this.prisma.serviceCase.create({
          data: {
            workItemId,
            reportedProblem: problem,
            brand: link?.equipment.brand ?? (dto.brand?.trim() || null),
            model: link?.equipment.model ?? (dto.model?.trim() || null),
            serialNumber: link?.equipment.serialNumber ?? (dto.serialNumber?.trim() || null),
            underWarranty: dto.underWarranty ?? link?.underWarranty ?? undefined,
            equipmentId: link?.equipment.id ?? null,
          },
        });
        if (link) {
          await this.prisma.timelineEvent.create({
            data: { entityType: "EQUIPMENT", entityId: link.equipment.id, type: "SYSTEM", description: `Assistência ${serviceCode(created.number)} ligada`, userId: actorId, createdAt: monotonicNow() },
          });
        }
      },
    );
    return this.findOne(task.id);
  }

  /**
   * Dados próprios. Diagnóstico e resolução ficam na timeline; garantia e marca avisam as automações. Ligar a um
   * equipamento (Fase 9a) copia os dados dele, como na criação; desligar (`null`) deixa os dados copiados.
   */
  async update(id: string, dto: UpdateServiceCaseDto, actorId: string) {
    const existing = await this.prisma.serviceCase.findUnique({ where: { workItemId: id }, include: { workItem: { select: { companyId: true, contactId: true } } } });
    if (!existing) throw new NotFoundException("Assistência não encontrada");
    const clean = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);
    const data = {
      brand: clean(dto.brand),
      model: clean(dto.model),
      serialNumber: clean(dto.serialNumber),
      underWarranty: dto.underWarranty,
      reportedProblem: dto.reportedProblem?.trim(),
      diagnosis: clean(dto.diagnosis),
      resolution: clean(dto.resolution),
      equipmentId: undefined as string | null | undefined,
    };
    if (data.reportedProblem === "") throw new BadRequestException("O problema reportado não pode ficar vazio");

    const relink = dto.equipmentId !== undefined && dto.equipmentId !== existing.equipmentId;
    const link = relink && dto.equipmentId ? await this.equipment.linkForServiceCase(dto.equipmentId, existing.workItem) : null;
    if (relink) data.equipmentId = dto.equipmentId;
    if (link) {
      // Os dados do equipamento por cima (os que ele tiver); a garantia pela data, se o pedido não a disser e houver data.
      data.brand = link.equipment.brand ?? data.brand;
      data.model = link.equipment.model ?? data.model;
      data.serialNumber = link.equipment.serialNumber ?? data.serialNumber;
      data.underWarranty = dto.underWarranty ?? link.underWarranty ?? undefined;
      // Assistência sem cliente: fica com o do equipamento (pelas tarefas: timeline e automações como sempre).
      if (!existing.workItem.companyId && !existing.workItem.contactId) {
        await this.tasks.update(id, { companyId: link.companyId ?? undefined, contactId: link.contactId ?? undefined }, actorId);
      }
    }
    const updated = await this.prisma.serviceCase.update({ where: { workItemId: id }, data });
    if (relink && existing.equipmentId) {
      const previous = await this.prisma.equipment.findUnique({ where: { id: existing.equipmentId }, select: { id: true, number: true } });
      if (previous) await this.linkNotes(id, existing.number, previous, false, actorId);
    }
    if (link) await this.linkNotes(id, existing.number, link.equipment, true, actorId);

    const notes = TEXT_FIELDS.filter((f) => data[f] !== undefined && data[f] !== existing[f]).map((f) =>
      updated[f] ? `${TEXT_LABELS[f].updated}: ${updated[f]}` : TEXT_LABELS[f].cleared,
    );
    if (notes.length > 0) {
      await this.prisma.timelineEvent.createMany({ data: notes.map((description) => ({ entityType: "TASK", entityId: id, type: "SYSTEM", description, userId: actorId })) });
    }
    const changedFields = (["underWarranty", "brand"] as const).filter((f) => updated[f] !== existing[f]);
    if (changedFields.length > 0) await this.automations.dispatch({ entityType: "WORK_ITEM", entityId: id, trigger: "FIELD_CHANGED", changedFields: [...changedFields], actorId });
    return this.findOne(id);
  }

  /**
   * «Criar ficha do equipamento» (Fase 9a): numa assistência sem equipamento, cria a ficha com a marca, o modelo, a
   * série e o cliente dela (ou usa a do mesmo cliente com essa série) e liga-a. A garantia da assistência fica como está.
   */
  async createEquipment(id: string, actorId: string) {
    const existing = await this.prisma.serviceCase.findUnique({ where: { workItemId: id }, include: { workItem: { select: { companyId: true, contactId: true } } } });
    if (!existing) throw new NotFoundException("Assistência não encontrada");
    if (existing.equipmentId) throw new ConflictException("A assistência já tem equipamento");
    const { equipment } = await this.equipment.fromServiceCase({ ...existing, code: serviceCode(existing.number) }, existing.workItem, actorId);
    // Só liga se ainda estiver sem equipamento (dois pedidos ao mesmo tempo: o segundo recebe 409).
    const { count } = await this.prisma.serviceCase.updateMany({ where: { workItemId: id, equipmentId: null }, data: { equipmentId: equipment.id } });
    if (count === 0) throw new ConflictException("A assistência já tem equipamento");
    await this.linkNotes(id, existing.number, equipment, true, actorId);
    return this.findOne(id);
  }
}
