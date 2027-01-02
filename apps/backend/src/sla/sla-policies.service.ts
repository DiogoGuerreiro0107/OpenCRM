import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, WorkItemPriority } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { foldSearch } from "../common/search-text";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { lockedTransaction } from "../common/locked-transaction";
import { CreateSlaPolicyDto, QuerySlaPoliciesDto, SlaTargetDto, UpdateSlaPolicyDto } from "./dto/sla-policy.dto";

/** As prioridades, da mais baixa para a mais alta (a ordem das linhas na política). */
export const SLA_PRIORITIES: WorkItemPriority[] = ["BAIXA", "NORMAL", "ALTA", "URGENTE"];

const INCLUDE = { targets: true } satisfies Prisma.SlaPolicyInclude;
type PolicyRow = Prisma.SlaPolicyGetPayload<{ include: typeof INCLUDE }>;

/** Pelo nome. */
const LIST_KEY: KeyField[] = [
  { field: "nameKey", dir: "asc", kind: "string" },
  { field: "id", dir: "asc", kind: "string" },
];

type Tx = Prisma.TransactionClient;

/** Quem muda a política geral faz fila (trinco da transação): marcar uma tira a marca à anterior, sem corridas. */
async function lockDefault(tx: Tx) {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${"sla_policy.default"}, 0))`;
}

/** O mesmo para a política dos pedidos de atendimento (Fase 10h3). */
async function lockForRequests(tx: Tx) {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${"sla_policy.requests"}, 0))`;
}

const uniqueTarget = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002" ? String((err.meta?.target as string[] | string | undefined) ?? "") : null;

/**
 * Políticas de SLA das assistências (Fase 9c, docs/plano-fase-9-extras.md): prazos de resposta e de resolução por
 * prioridade, a contar só o horário de trabalho ou 24 horas por dia. No máximo uma é a geral, e no máximo uma é a dos
 * pedidos de atendimento (Fase 10h3).
 */
@Injectable()
export class SlaPoliciesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Sempre as quatro prioridades, por ordem; sem objetivos, vazios. */
  view(row: PolicyRow) {
    const { nameKey: _key, isDefault, forRequests, targets, ...rest } = row;
    return {
      ...rest,
      isDefault: isDefault === true,
      forRequests: forRequests === true,
      targets: SLA_PRIORITIES.map((priority) => {
        const t = targets.find((x) => x.priority === priority);
        return { priority, responseMinutes: t?.responseMinutes ?? null, resolutionMinutes: t?.resolutionMinutes ?? null };
      }),
    };
  }

  async findPage(query: QuerySlaPoliciesDto) {
    const where: Prisma.SlaPolicyWhereInput = {};
    const term = query.search?.trim();
    if (term) where.nameKey = { contains: foldSearch(term) };
    if (query.active) where.active = query.active === "true";
    const page = await readPage(LIST_KEY, query, (after, take) =>
      this.prisma.slaPolicy.findMany({ where: after ? { AND: [where, after] } : where, orderBy: orderByKey(LIST_KEY), take, include: INCLUDE }),
    );
    return { ...page, items: page.items.map((p) => this.view(p)) };
  }

  async findOne(id: string) {
    const row = await this.prisma.slaPolicy.findUnique({ where: { id }, include: INCLUDE });
    if (!row) throw new NotFoundException("Política de SLA não encontrada");
    const [contracts, serviceCases, serviceRequests] = await Promise.all([
      this.prisma.contract.count({ where: { slaPolicyId: id } }),
      this.prisma.serviceCase.count({ where: { slaPolicyId: id } }),
      this.prisma.serviceRequest.count({ where: { slaPolicyId: id } }),
    ]);
    return { ...this.view(row), usage: { contracts, serviceCases, serviceRequests } };
  }

  /** Uma linha por prioridade e, em cada uma, responder nunca depois de resolver. */
  private targetsData(targets: SlaTargetDto[]) {
    const seen = new Set<WorkItemPriority>();
    for (const t of targets) {
      if (seen.has(t.priority)) throw new BadRequestException("Cada prioridade aparece uma só vez nos prazos");
      seen.add(t.priority);
      if (t.responseMinutes && t.resolutionMinutes && t.responseMinutes > t.resolutionMinutes) {
        throw new BadRequestException("O prazo de resposta não pode ser maior do que o de resolução");
      }
    }
    return targets
      .filter((t) => t.responseMinutes || t.resolutionMinutes)
      .map((t) => ({ priority: t.priority, responseMinutes: t.responseMinutes ?? null, resolutionMinutes: t.resolutionMinutes ?? null }));
  }

  private conflict(err: unknown): never {
    const target = uniqueTarget(err);
    if (target?.includes("isDefault")) throw new ConflictException("Outra política passou a ser a geral ao mesmo tempo: tenta de novo");
    if (target?.includes("forRequests")) throw new ConflictException("Outra política passou a ser a dos pedidos ao mesmo tempo: tenta de novo");
    if (target !== null) throw new ConflictException("Já existe uma política com este nome");
    throw err;
  }

  async create(dto: CreateSlaPolicyDto) {
    const active = dto.active ?? true;
    if (dto.isDefault && !active) throw new BadRequestException("A política geral tem de estar ativa");
    if (dto.forRequests && !active) throw new BadRequestException("A política dos pedidos de atendimento tem de estar ativa");
    const targets = this.targetsData(dto.targets ?? []);
    try {
      const row = await lockedTransaction(this.prisma, async (tx) => {
        if (dto.isDefault) {
          await lockDefault(tx);
          await tx.slaPolicy.updateMany({ where: { isDefault: true }, data: { isDefault: null } });
        }
        if (dto.forRequests) {
          await lockForRequests(tx);
          await tx.slaPolicy.updateMany({ where: { forRequests: true }, data: { forRequests: null } });
        }
        return tx.slaPolicy.create({
          data: {
            name: dto.name.trim(),
            businessHours: dto.businessHours ?? true,
            isDefault: dto.isDefault ? true : null,
            forRequests: dto.forRequests ? true : null,
            active,
            targets: { create: targets },
          },
          include: INCLUDE,
        });
      });
      return this.view(row);
    } catch (err) {
      this.conflict(err);
    }
  }

  async update(id: string, dto: UpdateSlaPolicyDto) {
    const existing = await this.prisma.slaPolicy.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException("Política de SLA não encontrada");
    const isDefault = dto.isDefault ?? existing.isDefault === true;
    const forRequests = dto.forRequests ?? existing.forRequests === true;
    const active = dto.active ?? existing.active;
    if (isDefault && !active) {
      throw new BadRequestException(dto.isDefault ? "A política geral tem de estar ativa" : "Esta é a política geral: escolhe outra geral (ou tira-lhe o «geral») antes de a desativar");
    }
    if (forRequests && !active) {
      throw new BadRequestException(
        dto.forRequests ? "A política dos pedidos de atendimento tem de estar ativa" : "Esta é a política dos pedidos de atendimento: tira-lhe essa marca antes de a desativar",
      );
    }
    const targets = dto.targets ? this.targetsData(dto.targets) : null;
    try {
      const row = await lockedTransaction(this.prisma, async (tx) => {
        if (dto.isDefault && existing.isDefault !== true) {
          await lockDefault(tx);
          await tx.slaPolicy.updateMany({ where: { isDefault: true }, data: { isDefault: null } });
        }
        if (dto.forRequests && existing.forRequests !== true) {
          await lockForRequests(tx);
          await tx.slaPolicy.updateMany({ where: { forRequests: true }, data: { forRequests: null } });
        }
        if (targets) await tx.slaTarget.deleteMany({ where: { policyId: id } });
        return tx.slaPolicy.update({
          where: { id },
          data: {
            name: dto.name?.trim(),
            businessHours: dto.businessHours,
            isDefault: dto.isDefault === undefined ? undefined : dto.isDefault ? true : null,
            forRequests: dto.forRequests === undefined ? undefined : dto.forRequests ? true : null,
            active: dto.active,
            ...(targets ? { targets: { create: targets } } : {}),
          },
          include: INCLUDE,
        });
      });
      return this.view(row);
    } catch (err) {
      this.conflict(err);
    }
  }

  /** Só se nenhuma assistência nem contrato a usar (a base confirma); senão desativa-se. */
  async remove(id: string) {
    const policy = await this.findOne(id);
    const { contracts, serviceCases, serviceRequests } = policy.usage;
    if (contracts > 0 || serviceCases > 0 || serviceRequests > 0) {
      const uses = [
        `${serviceCases} ${serviceCases === 1 ? "assistência" : "assistências"}`,
        `${contracts} ${contracts === 1 ? "contrato" : "contratos"}`,
        ...(serviceRequests > 0 ? [`${serviceRequests} ${serviceRequests === 1 ? "pedido de atendimento" : "pedidos de atendimento"}`] : []),
      ];
      throw new ConflictException(`A política está em uso (${uses.join(", ")}): desativa-a em vez de a apagar`);
    }
    try {
      await this.prisma.slaPolicy.delete({ where: { id } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") throw new ConflictException("A política passou a estar em uso: desativa-a em vez de a apagar");
      throw err;
    }
  }
}
