import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { lockedTransaction } from "../common/locked-transaction";
import { PrismaService } from "../prisma/prisma.service";
import { MODULE_MANIFESTS, ModuleId, isModuleId, manifestOf } from "./module-manifest";
import { activeDependents, missingDependencies } from "./module-rules";

export interface ModuleView {
  id: ModuleId;
  label: string;
  description: string;
  enabled: boolean;
  dependsOn: ModuleId[];
  /** Módulos ATIVOS que dependem deste (se houver, não pode ser desligado). */
  activeDependents: ModuleId[];
}

const labelOf = (id: ModuleId) => manifestOf(id).label;

/**
 * Estado dos módulos opcionais. Mantido numa cache em memória (há uma só instância do backend) que se atualiza
 * em cada escrita, para que o `ModuleGuard` — que corre em quase todos os pedidos — não consulte a base de dados.
 */
@Injectable()
export class ModulesService implements OnModuleInit {
  private enabled = new Map<ModuleId, boolean>(MODULE_MANIFESTS.map((m) => [m.id, m.defaultEnabled]));
  /** A última mudança do estado de cada módulo neste processo (as seguintes esperam por ela; ver `updateState`). */
  private readonly stateQueue = new Map<ModuleId, Promise<unknown>>();
  /** Opções de cada módulo (coluna `options`), também em cache. Sem linha = {} (cada módulo define as predefinições). */
  private options = new Map<ModuleId, Record<string, unknown>>();

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    await this.reload();
  }

  /** (Re)lê as definições guardadas. Módulos sem linha ficam com o valor por omissão do manifesto. */
  async reload() {
    const rows = await this.prisma.moduleSetting.findMany();
    const saved = new Map(rows.map((row) => [row.moduleId, row.enabled]));
    this.enabled = new Map(MODULE_MANIFESTS.map((m) => [m.id, saved.get(m.id) ?? m.defaultEnabled]));
    this.options = new Map(
      rows.filter((row) => isModuleId(row.moduleId)).map((row) => [row.moduleId as ModuleId, (row.options ?? {}) as Record<string, unknown>]),
    );
  }

  /** Módulo desconhecido conta como desligado (nunca se abre uma porta por engano). */
  isEnabled(id: string): boolean {
    return isModuleId(id) && this.enabled.get(id) === true;
  }

  enabledIds(): ModuleId[] {
    return MODULE_MANIFESTS.filter((m) => this.enabled.get(m.id)).map((m) => m.id);
  }

  list(): ModuleView[] {
    const enabledSet = new Set(this.enabledIds());
    return MODULE_MANIFESTS.map((m) => ({
      id: m.id,
      label: m.label,
      description: m.description,
      enabled: enabledSet.has(m.id),
      dependsOn: m.dependsOn,
      activeDependents: activeDependents(m.id, enabledSet),
    }));
  }

  async setEnabled(id: string, enabled: boolean): Promise<ModuleView[]> {
    if (!isModuleId(id)) throw new NotFoundException("Módulo não encontrado");
    const enabledSet = new Set(this.enabledIds());

    if (enabled) {
      const missing = missingDependencies(id, enabledSet);
      if (missing.length > 0) {
        throw new BadRequestException(
          `Para ligar "${labelOf(id)}" liga primeiro: ${missing.map(labelOf).join(", ")}.`,
        );
      }
    } else {
      const dependents = activeDependents(id, enabledSet);
      if (dependents.length > 0) {
        throw new BadRequestException(
          `Não é possível desligar "${labelOf(id)}": ${dependents.map(labelOf).join(", ")} depende${dependents.length > 1 ? "m" : ""} dele. Desliga primeiro.`,
        );
      }
    }

    await this.prisma.moduleSetting.upsert({
      where: { moduleId: id },
      update: { enabled },
      create: { moduleId: id, enabled },
    });
    await this.reload();
    return this.list();
  }

  /** Opções guardadas de um módulo (o próprio módulo valida e aplica as predefinições). */
  getOptions(id: ModuleId): Record<string, unknown> {
    return this.options.get(id) ?? {};
  }

  /**
   * Junta `patch` às opções guardadas do módulo, sem mexer no estado ligado/desligado. Quem chama valida os valores
   * (cada módulo sabe o que as suas opções significam).
   */
  async setOptions(id: ModuleId, patch: Record<string, unknown>) {
    const merged = { ...this.getOptions(id), ...patch } as Prisma.InputJsonValue;
    await this.prisma.moduleSetting.upsert({
      where: { moduleId: id },
      update: { options: merged },
      create: { moduleId: id, enabled: this.enabled.get(id) ?? manifestOf(id).defaultEnabled, options: merged },
    });
    await this.reload();
    return this.getOptions(id);
  }

  /** Estado interno de uma extensão (coluna `state`, Fase E1.3): lido da base (não é usado em cada pedido). */
  async getState(id: ModuleId): Promise<Record<string, unknown>> {
    const row = await this.prisma.moduleSetting.findUnique({ where: { moduleId: id }, select: { state: true } });
    return (row?.state ?? {}) as Record<string, unknown>;
  }

  /** Junta `patch` ao estado interno, sem mexer no resto. */
  async setState(id: ModuleId, patch: Record<string, unknown>) {
    await this.updateState(id, () => patch);
  }

  /**
   * Lê e muda o estado interno de uma vez, com a linha trancada (`FOR UPDATE`): duas mudanças ao mesmo tempo (também
   * entre processos) ficam uma depois da outra e nenhuma se perde. `change` recebe o estado atual e devolve o que juntar
   * (ou `null` para não mudar nada); não pode esperar por nada fora da transação. No mesmo processo as mudanças de um
   * módulo fazem fila antes de abrirem a transação, para muitas ao mesmo tempo não ocuparem as ligações todas à espera
   * do trinco.
   */
  async updateState(id: ModuleId, change: (state: Record<string, unknown>) => Record<string, unknown> | null) {
    const previous = this.stateQueue.get(id) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => this.updateStateLocked(id, change));
    this.stateQueue.set(id, run);
    try {
      await run;
    } finally {
      if (this.stateQueue.get(id) === run) this.stateQueue.delete(id);
    }
  }

  private async updateStateLocked(id: ModuleId, change: (state: Record<string, unknown>) => Record<string, unknown> | null) {
    const enabled = this.enabled.get(id) ?? manifestOf(id).defaultEnabled;
    await lockedTransaction(this.prisma, async (tx) => {
      await tx.$executeRaw`INSERT INTO "ModuleSetting" ("moduleId", "enabled", "updatedAt") VALUES (${id}, ${enabled}, now()) ON CONFLICT ("moduleId") DO NOTHING`;
      const [row] = await tx.$queryRaw<Array<{ state: unknown }>>`SELECT "state" FROM "ModuleSetting" WHERE "moduleId" = ${id} FOR UPDATE`;
      const current = (row?.state ?? {}) as Record<string, unknown>;
      const patch = change(current);
      if (patch) await tx.moduleSetting.update({ where: { moduleId: id }, data: { state: { ...current, ...patch } as Prisma.InputJsonValue } });
    });
  }
}
