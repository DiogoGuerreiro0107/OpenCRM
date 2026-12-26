import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { FormulaFunction, Prisma } from "@prisma/client";
import {
  FormulaError,
  FunctionDef,
  MAX_USER_FUNCTIONS,
  UserFunctionSource,
  buildUserFunctions,
  clockNow,
  compile,
  dependencies,
  evaluate,
  normalizeUserFunction,
  parse,
  toText,
  typeOfValue,
  userFunctionShapeError,
} from "@opencrm/formulas";
import { PrismaService } from "../prisma/prisma.service";
import { CUSTOM_FIELD_ENTITIES } from "../custom-fields/entity-registry";
import { customFieldRules } from "../custom-fields/custom-field-values";
import { FieldRulesService, StoredFormulas } from "../field-rules/field-rules.service";
import { FormulaUse } from "../field-rules/field-rules";
import { FormulaRegistryService, sourceOf } from "./formula-registry.service";
import { formulaFunctions } from "./function-registry";
import { CreateFormulaFunctionDto, TryFormulaFunctionDto, UpdateFormulaFunctionDto } from "./dto/formula-functions.dto";

/** Onde se usa uma função: numa fórmula de um campo, ou no corpo de outra função do utilizador. */
export type FunctionUsage =
  | { kind: "field"; entityType: string; entityLabel: string; field: string; label: string; scopeId: string; uses: FormulaUse[] }
  | { kind: "function"; name: string };

/** Quantos problemas se mostram ao recusar uma mudança (os outros resumem-se). */
const MAX_LISTED = 5;

const fieldName = (s: StoredFormulas) => `${CUSTOM_FIELD_ENTITIES[s.entityType].label} › ${s.label}`;
const USE_LABELS: Record<FormulaUse, string> = { transform: "transformar", default: "valor por omissão", compute: "calcular", validate: "validar" };

function listed(items: string[]): string {
  const shown = items.slice(0, MAX_LISTED).join("; ");
  return items.length > MAX_LISTED ? `${shown}; e mais ${items.length - MAX_LISTED}` : shown;
}

/**
 * Funções do utilizador nas fórmulas (Fase F3a, docs/plano-fase-f-campos-formulas.md). Só o Administrador. Cada
 * gravação verifica a função com as outras (ciclos, tipos); mudar uma função volta a verificar as fórmulas que a usam,
 * direta ou indiretamente, e recusa se alguma deixar de servir; apagar recusa se estiver em uso.
 */
@Injectable()
export class FormulaFunctionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: FormulaRegistryService,
    private readonly fieldRules: FieldRulesService,
  ) {}

  private view(row: FormulaFunction) {
    return {
      id: row.id,
      name: row.name,
      params: sourceOf(row).params,
      returns: row.returns,
      description: row.description,
      example: row.example,
      body: row.body,
      updatedAt: row.updatedAt.toISOString(),
      error: this.registry.errorOf(row.name)?.message ?? unavailableMessage(this.registry.unavailableOf(row.name)),
    };
  }

  /** As funções do utilizador (lista de configuração, até 200: vem completa) e as das extensões ligadas (F3b). */
  async list() {
    const rows = await this.prisma.formulaFunction.findMany({ orderBy: { name: "asc" } });
    return { items: rows.map((r) => this.view(r)), code: this.registry.codeSignatures() };
  }

  private async rows() {
    return this.prisma.formulaFunction.findMany({ orderBy: { name: "asc" } });
  }

  /** Onde se usa cada função (pré-definida ou do utilizador): só as chamadas diretas. */
  async usage(): Promise<Record<string, FunctionUsage[]>> {
    const out: Record<string, FunctionUsage[]> = {};
    const add = (name: string, usage: FunctionUsage) => (out[name] ??= []).push(usage);
    for (const s of await this.fieldRules.storedFormulas()) {
      const byName = new Map<string, FormulaUse[]>();
      for (const call of s.calls) for (const name of call.functions) byName.set(name, [...(byName.get(name) ?? []), call.use]);
      for (const [name, uses] of byName) {
        add(name, { kind: "field", entityType: s.entityType, entityLabel: CUSTOM_FIELD_ENTITIES[s.entityType].label, field: s.key, label: s.label, scopeId: s.scopeId, uses });
      }
    }
    // Os corpos analisam-se um a um: uma função com erro também conta como estando a usar as que chama.
    for (const row of await this.rows()) {
      for (const name of bodyCalls(sourceOf(row))) add(name, { kind: "function", name: row.name });
    }
    return out;
  }

  /**
   * Junta `candidate` às funções gravadas (no lugar da com o mesmo id) e verifica: a própria, e as outras que estavam
   * bem e passariam a ter erro. Devolve o catálogo novo.
   */
  private async build(candidate: UserFunctionSource, replacing?: string) {
    const rows = await this.rows();
    const others = rows.filter((r) => r.id !== replacing);
    const base = this.registry.baseFunctions();
    const shape = userFunctionShapeError(candidate, base);
    if (shape) throw new BadRequestException(shape);
    if (others.some((r) => r.name === candidate.name)) throw new ConflictException(`Já existe uma função ${candidate.name}`);
    // As outras podem chamar funções de extensões desligadas (só falham ao correr); a que se grava não.
    const built = buildUserFunctions([...others.map(sourceOf), candidate], base, { allowMissing: true });
    const own = built.errors.get(candidate.name);
    if (own) throw new BadRequestException(own.start === undefined ? own.message : `Fórmula da função: ${own.message} (na posição ${own.start + 1})`);
    const missing = unavailableMessage(built.unavailable.get(candidate.name) ?? []);
    if (missing) throw new BadRequestException(missing);
    const before = buildUserFunctions(rows.map(sourceOf), base, { allowMissing: true });
    const broken = others.filter((r) => built.errors.has(r.name) && !before.errors.has(r.name));
    if (broken.length > 0) {
      throw new BadRequestException(`A mudança partia outras funções: ${listed(broken.map((r) => `${r.name} (${built.errors.get(r.name)!.message})`))}`);
    }
    return built.functions;
  }

  /** As funções que, com o catálogo `functions`, dependem de `name` (ela própria e as que a chamam, mesmo através de outras). */
  private dependents(name: string, functions: ReadonlyMap<string, FunctionDef>): Set<string> {
    const out = new Set([name]);
    for (const def of functions.values()) if (def.uses?.has(name)) out.add(def.name);
    return out;
  }

  async create(dto: CreateFormulaFunctionDto, userId: string) {
    if ((await this.prisma.formulaFunction.count()) >= MAX_USER_FUNCTIONS) throw new BadRequestException(`Há um limite de ${MAX_USER_FUNCTIONS} funções`);
    const src = normalizeUserFunction(dto as unknown as UserFunctionSource);
    await this.build(src);
    let row: FormulaFunction;
    try {
      row = await this.prisma.formulaFunction.create({ data: { ...this.data(src), name: src.name, updatedById: userId } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw new ConflictException(`Já existe uma função ${src.name}`);
      throw err;
    }
    await this.changed();
    return this.view(row);
  }

  private data(src: UserFunctionSource) {
    return {
      params: src.params as unknown as Prisma.InputJsonValue,
      returns: src.returns,
      description: src.description,
      example: src.example ?? null,
      body: src.body,
    };
  }

  /**
   * Muda uma função (o nome não muda). Volta a verificar as fórmulas dos campos que a usam, direta ou indiretamente; se
   * alguma deixar de servir, recusa. Responde com os campos calculados que a usam (a interface oferece recalculá-los).
   */
  async update(id: string, dto: UpdateFormulaFunctionDto, userId: string) {
    const row = await this.prisma.formulaFunction.findUnique({ where: { id } });
    if (!row) throw new NotFoundException("Função não encontrada");
    if (dto.name !== undefined && dto.name.trim().toUpperCase() !== row.name) {
      throw new BadRequestException("O nome de uma função não muda (partia as fórmulas que a usam): para outro nome, cria outra função");
    }
    const current = sourceOf(row);
    const src = normalizeUserFunction({
      name: row.name,
      params: (dto.params as UserFunctionSource["params"] | undefined) ?? current.params,
      returns: (dto.returns as UserFunctionSource["returns"] | undefined) ?? current.returns,
      description: dto.description ?? current.description,
      example: dto.example === undefined ? current.example : dto.example,
      body: dto.body ?? current.body,
    });
    const functions = await this.build(src, id);
    const affected = this.dependents(row.name, functions);
    const stored = (await this.fieldRules.storedFormulas()).filter((s) => s.calls.some((c) => [...c.functions].some((f) => affected.has(f))));
    const problems: string[] = [];
    for (const s of stored) {
      const problem = await this.fieldRules.recheck(s, functions);
      if (problem) problems.push(`${fieldName(s)}: ${problem}`);
    }
    if (problems.length > 0) throw new BadRequestException(`A mudança partia fórmulas que usam ${row.name}: ${listed(problems)}`);
    const updated = await this.prisma.formulaFunction.update({ where: { id }, data: { ...this.data(src), updatedById: userId } });
    await this.changed();
    return { ...this.view(updated), computedFields: this.computedFields(stored, affected) };
  }

  /** Os campos calculados cujas fórmulas de calcular usam alguma destas funções. */
  private computedFields(stored: StoredFormulas[], names: Set<string>) {
    return stored
      .filter((s) => s.custom && s.calls.some((c) => c.use === "compute" && [...c.functions].some((f) => names.has(f))))
      .map((s) => ({ entityType: s.entityType, entityLabel: CUSTOM_FIELD_ENTITIES[s.entityType].label, field: s.key, label: s.label }));
  }

  async remove(id: string) {
    const row = await this.prisma.formulaFunction.findUnique({ where: { id } });
    if (!row) throw new NotFoundException("Função não encontrada");
    const usage = (await this.usage())[row.name] ?? [];
    if (usage.length > 0) {
      const where = usage.map((u) => (u.kind === "function" ? `função ${u.name}` : `${u.entityLabel} › ${u.label} (${u.uses.map((x) => USE_LABELS[x]).join(", ")})`));
      throw new ConflictException(`A função ${row.name} está em uso: ${listed(where)}`);
    }
    await this.prisma.formulaFunction.delete({ where: { id } });
    await this.changed();
    return { id };
  }

  /** Recalcula os campos calculados que usam a função (direta ou indiretamente). */
  async recompute(id: string, userId: string) {
    const row = await this.prisma.formulaFunction.findUnique({ where: { id } });
    if (!row) throw new NotFoundException("Função não encontrada");
    const affected = this.dependents(row.name, formulaFunctions());
    const fields = this.computedFields(await this.fieldRules.storedFormulas(), affected);
    let started = 0;
    for (const f of fields) {
      const field = await this.prisma.customField.findUnique({ where: { id: f.field.slice("custom:".length) } });
      if (!field || !customFieldRules(field).computeFormula) continue;
      // Um campo que já se está a recalcular continua (com o catálogo novo nos lotes seguintes).
      if (await this.fieldRules.startRecompute(field, userId, true)) started++;
    }
    return { fields: fields.length, started };
  }

  /** Avalia uma fórmula sem campos, com as funções gravadas e a função em edição (ainda por gravar). */
  async try(dto: TryFormulaFunctionDto) {
    let functions: ReadonlyMap<string, FunctionDef>;
    if (dto.draft) {
      const src = normalizeUserFunction(dto.draft as unknown as UserFunctionSource);
      functions = await this.build(src, dto.id);
    } else {
      functions = formulaFunctions();
    }
    try {
      const c = compile(dto.formula, { functions, fields: new Map(), valueKind: null });
      const value = evaluate(c, { now: clockNow(), functions });
      return { ok: true as const, value: toText(value), type: typeOfValue(value) };
    } catch (err) {
      if (err instanceof FormulaError) return { ok: false as const, error: err.message, start: err.start, end: err.end };
      throw err;
    }
  }

  /** Uma função mudou: o catálogo em uso (que relê as regras de base e os calculados: o «volátil» pode ter mudado). */
  private async changed() {
    await this.registry.reload();
  }
}

/** O aviso de uma função do utilizador que chama funções de extensões que não estão disponíveis. */
function unavailableMessage(names: string[]): string | null {
  if (names.length === 0) return null;
  return `Usa ${names.join(", ")}, que não está disponível (a extensão que a dá está desligada ou já não a tem)`;
}

/** As funções que o corpo de uma função do utilizador chama diretamente (só a sintaxe). */
function bodyCalls(src: UserFunctionSource): Set<string> {
  try {
    return dependencies(parse(src.body, { params: src.params.map((p) => p.name) })).functions;
  } catch {
    return new Set();
  }
}
