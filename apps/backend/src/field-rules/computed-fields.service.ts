import { BadRequestException, Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { CustomField, Prisma } from "@prisma/client";
import { Value, toEngineValue } from "@opencrm/formulas";
import { PrismaService } from "../prisma/prisma.service";
import { JobsService } from "../jobs/jobs.service";
import { JobOutcome } from "../jobs/job-catalog";
import { CUSTOM_FIELD_ENTITIES, CustomFieldEntity, CustomFieldEntityType } from "../custom-fields/entity-registry";
import { ValueColumns, computedColumns, customFieldRules, customFieldShape, fromValueColumns } from "../custom-fields/custom-field-values";
import { FIELD_DICTIONARY, baseRefs } from "./field-dictionary";
import { FieldFormulaError, FieldRules, FieldShape, computeIsVolatile, computeWithRules, formulaFields } from "./field-rules";

/**
 * Uma operação do Prisma num modelo. No middleware é o `next` (corre dentro da transação da gravação, se houver);
 * fora dele, o cliente (ou a transação) que o serviço está a usar.
 */
export type Exec = (model: Prisma.ModelName, action: string, args: Record<string, unknown>) => Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any

interface Computed {
  field: CustomField;
  shape: FieldShape;
  rules: FieldRules;
  reads: Set<string>;
  volatile: boolean;
}

interface EntityComputed {
  /** Os calculados, pela ordem das dependências (um que lê outro vem depois dele). */
  computed: Computed[];
  /** Os personalizados que as fórmulas podem ler (os que não têm o nome de um campo de base). */
  fields: CustomField[];
  /** Por modelo, as colunas de base que algum calculado lê. */
  baseColumns: Map<Prisma.ModelName, Set<string>>;
}

export interface RecomputeResult {
  /** Registos vistos. */
  records: number;
  /** Registos em que algum valor mudou (e nenhum ficou com erro). */
  changed: number;
  /** Registos com algum valor com erro. */
  errors: number;
}

const BATCH = 200;
const MAX_ERROR = 500;
const EMPTY: ValueColumns = { valueText: null, valueNumber: null, valueDate: null, valueBoolean: null, valueJson: Prisma.JsonNull };

const idColumn = (model: Prisma.ModelName) => Prisma.dmmf.datamodel.models.find((m) => m.name === model)?.fields.find((f) => f.isId)?.name ?? "id";
const delegateOf = (client: unknown, model: Prisma.ModelName) =>
  (client as Record<string, any>)[model.charAt(0).toLowerCase() + model.slice(1)]; // eslint-disable-line @typescript-eslint/no-explicit-any

/** As operações através de um cliente do Prisma (o serviço, ou o `tx` de uma transação). */
export const execOf =
  (client: unknown): Exec =>
  (model, action, args) =>
    delegateOf(client, model)[action](args);

type StoredRow = { id?: string; customFieldId: string; valueText: string | null; valueNumber: number | null; valueDate: Date | null; valueBoolean: boolean | null; valueJson: Prisma.JsonValue | null; computeError?: string | null };

/** A chave de um valor (para gravar só o que muda). */
function valueKey(row: { valueText: string | null; valueNumber: number | null; valueDate: Date | null; valueBoolean: boolean | null; valueJson: unknown; computeError?: string | null } | undefined): string {
  if (!row) return valueKey({ ...EMPTY, valueJson: null, computeError: null });
  const json = row.valueJson === Prisma.JsonNull || row.valueJson === undefined ? null : row.valueJson;
  return JSON.stringify([row.valueText, row.valueNumber, row.valueDate ? new Date(row.valueDate).getTime() : null, row.valueBoolean, json, row.computeError ?? null]);
}

/**
 * Campos calculados (Fase F2b, docs/plano-fase-f-campos-formulas.md): personalizados com `computeFormula`, guardados
 * em `CustomFieldValue` e recalculados na mesma transação da gravação que muda um campo que eles leem (o middleware das
 * regras chama `recompute` com o `next`; os valores personalizados, com o `tx`). Um erro da fórmula não impede de gravar:
 * o valor fica vazio, com o erro em `computeError`. Os calculados ficam em memória (`reload()` quando um personalizado
 * muda).
 */
@Injectable()
export class ComputedFieldsService implements OnModuleInit {
  private readonly logger = new Logger("Campos calculados");
  private cache = new Map<CustomFieldEntityType, EntityComputed>();

  constructor(
    private readonly prisma: PrismaService,
    jobs: JobsService,
  ) {
    jobs.handle("fields.recompute-today", () => this.recomputeVolatile());
  }

  async onModuleInit() {
    await this.reload();
  }

  /** Relê os calculados de todos os tipos de registo. */
  async reload() {
    const all = await this.prisma.customField.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
    const next = new Map<CustomFieldEntityType, EntityComputed>();
    for (const entityType of Object.keys(FIELD_DICTIONARY) as CustomFieldEntityType[]) {
      const refs = baseRefs(entityType);
      const fields = all.filter((f) => f.entityType === entityType && !refs.has(f.fieldName));
      const computed: Computed[] = [];
      for (const field of fields) {
        const rules = customFieldRules(field);
        if (!rules.computeFormula) continue;
        computed.push({ field, shape: customFieldShape(field), rules, reads: formulaFields(rules, "compute"), volatile: computeIsVolatile(rules) });
      }
      if (computed.length === 0) continue;
      const baseColumns = new Map<Prisma.ModelName, Set<string>>();
      const byRef = new Map(FIELD_DICTIONARY[entityType].map((f) => [f.ref, f]));
      for (const c of computed) {
        for (const ref of c.reads) {
          const f = byRef.get(ref);
          if (!f) continue;
          const set = baseColumns.get(f.model) ?? new Set<string>();
          set.add(f.column);
          baseColumns.set(f.model, set);
        }
      }
      next.set(entityType, { computed: this.ordered(computed), fields, baseColumns });
    }
    this.cache = next;
  }

  /** Ordem das dependências. Os ciclos recusam-se ao gravar a fórmula; se houver um (dados antigos), corta-se. */
  private ordered(computed: Computed[]): Computed[] {
    const byName = new Map(computed.map((c) => [c.field.fieldName, c]));
    const out: Computed[] = [];
    const state = new Map<string, "visiting" | "done">();
    const visit = (c: Computed) => {
      const s = state.get(c.field.id);
      if (s) return;
      state.set(c.field.id, "visiting");
      for (const ref of c.reads) {
        const dep = byName.get(ref);
        if (dep && dep !== c) visit(dep);
      }
      state.set(c.field.id, "done");
      out.push(c);
    };
    computed.forEach(visit);
    return out;
  }

  /** Há calculados neste tipo de registo? */
  has(entityType: CustomFieldEntityType): boolean {
    return this.cache.has(entityType);
  }

  /** As colunas de um modelo que, escritas, obrigam a recalcular (as que os calculados leem e a do âmbito). */
  watched(entityType: CustomFieldEntityType, model: Prisma.ModelName): Set<string> {
    const entry = this.cache.get(entityType);
    if (!entry) return new Set();
    const cols = new Set(entry.baseColumns.get(model) ?? []);
    const scope = (CUSTOM_FIELD_ENTITIES[entityType] as CustomFieldEntity).scopes?.column;
    if (scope && scope.model === model) cols.add(scope.column);
    return cols;
  }

  /** A coluna do âmbito, se o tipo de registo tiver (mudá-la recalcula todos). */
  scopeColumn(entityType: CustomFieldEntityType, model: Prisma.ModelName): string | null {
    const scope = (CUSTOM_FIELD_ENTITIES[entityType] as CustomFieldEntity).scopes?.column;
    return scope && scope.model === model ? scope.column : null;
  }

  /** As referências dos campos de base de um modelo, por coluna. */
  refsOfColumns(entityType: CustomFieldEntityType, model: Prisma.ModelName, columns: Iterable<string>): Set<string> {
    const cols = new Set(columns);
    return new Set(FIELD_DICTIONARY[entityType].filter((f) => f.model === model && cols.has(f.column)).map((f) => f.ref));
  }

  /** É calculado? (Para recusar escrevê-lo.) */
  isComputed(field: { rules: Prisma.JsonValue | null; fieldLabel: string; fieldType: CustomField["fieldType"]; options: Prisma.JsonValue | null }): boolean {
    return Boolean(customFieldRules(field).computeFormula);
  }

  /** Os calculados afetados quando mudam `changed` (referências): os que as leem e, em cadeia, os que leem esses. */
  private affected(entry: EntityComputed, changed: ReadonlySet<string>): Computed[] {
    const names = new Set(changed);
    const out: Computed[] = [];
    for (const c of entry.computed) {
      if ([...c.reads].some((r) => names.has(r))) {
        out.push(c);
        names.add(c.field.fieldName);
      }
    }
    return out;
  }

  /** Um calculado e os que dependem dele (para o recálculo pedido de um campo). */
  private withDependents(entry: EntityComputed, fieldIds: ReadonlySet<string>): Computed[] {
    const roots = entry.computed.filter((c) => fieldIds.has(c.field.id));
    const dependents = this.affected(entry, new Set(roots.map((c) => c.field.fieldName)));
    const ids = new Set([...roots, ...dependents].map((c) => c.field.id));
    return entry.computed.filter((c) => ids.has(c.field.id));
  }

  /**
   * Recalcula os calculados de alguns registos. `changed` = as referências que mudaram (só os afetados), ou "all"
   * (registo novo, âmbito mudado, recálculo pedido); `only` restringe a alguns campos (e aos que dependem deles).
   * Grava só os valores que mudam.
   */
  async recompute(
    entityType: CustomFieldEntityType,
    ids: string[],
    changed: ReadonlySet<string> | "all",
    exec: Exec,
    options: { only?: ReadonlySet<string>; now?: Date } = {},
  ): Promise<RecomputeResult> {
    const result: RecomputeResult = { records: 0, changed: 0, errors: 0 };
    const entry = this.cache.get(entityType);
    const unique = [...new Set(ids.filter(Boolean))];
    if (!entry || unique.length === 0) return result;
    let targets = changed === "all" ? entry.computed : this.affected(entry, changed);
    if (options.only) {
      const keep = new Set(this.withDependents(entry, options.only).map((c) => c.field.id));
      targets = targets.filter((c) => keep.has(c.field.id));
    }
    if (targets.length === 0) return result;
    const now = options.now ?? new Date();

    // O registo e o âmbito (dentro da transação, através do `exec`).
    const dictionary = FIELD_DICTIONARY[entityType];
    const mainModel = dictionary[0].model;
    const base = new Map<string, Map<string, unknown>>();
    for (const model of [...new Set(dictionary.map((f) => f.model))]) {
      const fields = dictionary.filter((f) => f.model === model);
      const idCol = idColumn(model);
      const scope = this.scopeColumn(entityType, model);
      const select = Object.fromEntries([idCol, ...fields.map((f) => f.column), ...(scope ? [scope] : [])].map((c) => [c, true]));
      const rows: Record<string, unknown>[] = await exec(model, "findMany", { where: { [idCol]: { in: unique } }, select });
      for (const row of rows) {
        const id = row[idCol] as string;
        if (model !== mainModel && !base.has(id)) continue;
        const values = base.get(id) ?? new Map<string, unknown>();
        for (const f of fields) values.set(f.ref, row[f.column] ?? null);
        if (scope) values.set("\u0000scope", row[scope] ?? "");
        base.set(id, values);
      }
    }
    const stored: StoredRow[] = await exec("CustomFieldValue", "findMany", { where: { entityId: { in: unique }, customFieldId: { in: entry.fields.map((f) => f.id) } } });
    const storedBy = new Map(stored.map((v) => [`${(v as StoredRow & { entityId: string }).entityId}|${v.customFieldId}`, v]));

    for (const id of unique) {
      const values = base.get(id);
      if (!values) continue; // O registo não existe (ex.: apagado entretanto).
      result.records++;
      const scope = (values.get("\u0000scope") as string | undefined) ?? "";
      const applies = (f: CustomField) => f.scopeId === "" || f.scopeId === scope;
      const record = new Map<string, Value>();
      for (const f of dictionary) record.set(f.ref, toEngineValue(f.kind, values.get(f.ref)));
      for (const f of entry.fields) {
        if (!applies(f)) continue;
        const row = storedBy.get(`${id}|${f.id}`);
        record.set(f.fieldName, toEngineValue(f.fieldType, row ? fromValueColumns(f.fieldType, row) : null));
      }
      let wrote = false;
      let failed = false;
      for (const c of targets) {
        if (!applies(c.field)) continue;
        let columns: ValueColumns = EMPTY;
        let error: string | null = null;
        try {
          columns = computedColumns(c.field, computeWithRules(c.shape, c.rules, record, now));
        } catch (err) {
          if (!(err instanceof FieldFormulaError) && !(err instanceof BadRequestException)) throw err;
          error = (err.message || "Erro").slice(0, MAX_ERROR);
          columns = EMPTY;
        }
        const asRow = { ...columns, valueJson: columns.valueJson === Prisma.JsonNull ? null : (columns.valueJson as Prisma.JsonValue) };
        // Os calculados seguintes leem este valor (vazio se deu erro).
        record.set(c.field.fieldName, toEngineValue(c.field.fieldType, error ? null : fromValueColumns(c.field.fieldType, asRow)));
        if (error) failed = true;
        const before = storedBy.get(`${id}|${c.field.id}`);
        if (valueKey(before) === valueKey({ ...asRow, computeError: error })) continue;
        await exec("CustomFieldValue", "upsert", {
          where: { customFieldId_entityId: { customFieldId: c.field.id, entityId: id } },
          create: { customFieldId: c.field.id, entityType, entityId: id, ...columns, computeError: error },
          update: { ...columns, computeError: error },
        });
        wrote = true;
      }
      if (failed) result.errors++;
      else if (wrote) result.changed++;
    }
    return result;
  }

  /**
   * Recalcula alguns calculados (e os que dependem deles) em todos os registos do tipo, aos lotes, fora de qualquer
   * transação. `progress` recebe os totais depois de cada lote.
   */
  async recomputeAll(entityType: CustomFieldEntityType, fieldIds: ReadonlySet<string>, progress?: (r: RecomputeResult) => Promise<unknown>): Promise<RecomputeResult> {
    const total: RecomputeResult = { records: 0, changed: 0, errors: 0 };
    if (!this.cache.has(entityType)) return total;
    const model = FIELD_DICTIONARY[entityType][0].model;
    const idCol = idColumn(model);
    const exec = execOf(this.prisma);
    const now = new Date();
    let after = "";
    for (;;) {
      const rows: Record<string, string>[] = await delegateOf(this.prisma, model).findMany({
        where: { [idCol]: { gt: after } },
        select: { [idCol]: true },
        orderBy: { [idCol]: "asc" },
        take: BATCH,
      });
      if (rows.length === 0) break;
      after = rows[rows.length - 1][idCol];
      const r = await this.recompute(entityType, rows.map((row) => row[idCol]), "all", exec, { only: fieldIds, now });
      total.records += r.records;
      total.changed += r.changed;
      total.errors += r.errors;
      if (progress) await progress(total);
    }
    return total;
  }

  /** Quantos registos podem ter o campo (para o total do recálculo). */
  count(entityType: CustomFieldEntityType): Promise<number> {
    return delegateOf(this.prisma, FIELD_DICTIONARY[entityType][0].model).count();
  }

  /** Tarefa noturna: os calculados com HOJE() ou AGORA() (e os que dependem deles), em todos os registos. */
  async recomputeVolatile(): Promise<JobOutcome> {
    const parts: string[] = [];
    for (const [entityType, entry] of this.cache) {
      const volatile = new Set(entry.computed.filter((c) => c.volatile).map((c) => c.field.id));
      if (volatile.size === 0) continue;
      const r = await this.recomputeAll(entityType, volatile);
      parts.push(`${CUSTOM_FIELD_ENTITIES[entityType].label}: ${r.records} registo(s), ${r.changed} mudaram${r.errors ? `, ${r.errors} com erro` : ""}`);
    }
    if (parts.length === 0) return { idle: true };
    this.logger.log(`Recalculados os campos com a data de hoje — ${parts.join("; ")}`);
    return { summary: parts.join("; ") };
  }
}
