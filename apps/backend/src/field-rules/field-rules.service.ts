import { AsyncLocalStorage } from "node:async_hooks";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from "@nestjs/common";
import { CustomField, Prisma, Role } from "@prisma/client";
import { FunctionDef, Value, isEmpty, toEngineValue } from "@opencrm/formulas";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { ADMIN_ONLY } from "../auth/permissions";
import { CUSTOM_FIELD_ENTITIES, CustomFieldEntity, CustomFieldEntityType } from "../custom-fields/entity-registry";
import { computedColumns, customFieldRules, customFieldShape, fromValueColumns } from "../custom-fields/custom-field-values";
import { BaseField, ENTITY_OF_MODEL, FIELD_DICTIONARY, baseField, baseRefs, sameModelFields } from "./field-dictionary";
import {
  FieldFormulaError,
  FieldRules,
  FieldShape,
  FormulaUse,
  RulesError,
  RulesFormulaContext,
  computeWithRules,
  defaultWithRules,
  formulaCalls,
  formulaFields,
  hasTransforms,
  parseRules,
  sameValue,
  transformWithRules,
  validateValue,
  validateWithFormula,
} from "./field-rules";
import { TryFieldRulesDto } from "./dto/field-rules.dto";
import { ComputedFieldsService, Exec, execOf } from "./computed-fields.service";
import { FormulaRegistryService } from "../formulas/formula-registry.service";

const WRITE_ACTIONS = new Set<Prisma.PrismaAction>(["create", "createMany", "update", "updateMany", "upsert"]);
const BATCH = 500;
const MAX_EXAMPLES = 10;
const MAX_ERROR = 500;
const MAX_RECORDS = 20;
const CUSTOM_PREFIX = "custom:";

type Ruled = { f: BaseField; rules: FieldRules };
/** Uma validação que falhou: a mensagem e as colunas que, se forem iguais às guardadas, a dispensam («só quando muda»). */
type Failure = { message: string; cols: string[] };
type Row = { id: string; value: unknown; record: Record<string, unknown> | null; entityId?: string };
type Columns = Record<string, unknown>;
type Next = (params: Prisma.MiddlewareParams) => Promise<unknown>;

/** O campo a que se aplicam as regras: de base (dicionário) ou personalizado. */
type Target =
  | { kind: "base"; entityType: CustomFieldEntityType; key: string; shape: BaseField; rules: FieldRules }
  | { kind: "custom"; entityType: CustomFieldEntityType; key: string; shape: FieldShape; rules: FieldRules; field: CustomField };

/**
 * Um campo com fórmulas gravadas e as funções que cada uma chama (Fase F3a: onde se usa cada função e o que verificar
 * quando uma muda). `key` = chave de base ou `custom:<id>`.
 */
export interface StoredFormulas {
  entityType: CustomFieldEntityType;
  key: string;
  label: string;
  scopeId: string;
  calls: { use: FormulaUse; functions: Set<string> }[];
  base?: { field: BaseField; rules: unknown };
  custom?: CustomField;
}

/** Um campo que uma fórmula pode ler (o editor mostra-os no autocompletar). */
export interface FormulaFieldInfo {
  ref: string;
  label: string;
  kind: FieldShape["kind"];
  source: "base" | "custom";
}

const delegateOf = (prisma: PrismaService, model: Prisma.ModelName) =>
  (prisma as unknown as Record<string, any>)[model.charAt(0).toLowerCase() + model.slice(1)]; // eslint-disable-line @typescript-eslint/no-explicit-any

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !(v instanceof Date) && !Prisma.Decimal.isDecimal(v) && !Array.isArray(v);

const has = (data: Columns, col: string) => Object.prototype.hasOwnProperty.call(data, col);
/** O valor escrito numa coluna (`{ set: x }` → x); `undefined` se for uma operação (incremento…) ou não vier. */
function written(data: Columns, col: string): unknown {
  if (!has(data, col)) return undefined;
  const raw = data[col];
  const value = isPlainObject(raw) && Object.keys(raw).length === 1 && "set" in raw ? raw.set : raw;
  return isPlainObject(value) ? undefined : value;
}

/** As colunas que uma escrita mexe: as escalares e as chaves estrangeiras das relações (`type: { connect }` → typeId). */
function writtenColumns(model: Prisma.ModelName, data: unknown): Set<string> {
  const out = new Set<string>();
  if (!isPlainObject(data)) return out;
  const fields = Prisma.dmmf.datamodel.models.find((m) => m.name === model)?.fields ?? [];
  for (const key of Object.keys(data)) {
    const f = fields.find((x) => x.name === key);
    if (!f) continue;
    if (f.kind === "object") (f.relationFromFields ?? []).forEach((c) => out.add(c));
    else out.add(key);
  }
  return out;
}

/** Valor para mostrar (pré-visualização e «experimentar»). */
function display(value: unknown): unknown {
  if (Prisma.Decimal.isDecimal(value)) return (value as Prisma.Decimal).toString();
  if (value instanceof Date) return value.toISOString();
  return value ?? null;
}

/** Coluna de `CustomFieldValue` onde fica o valor de cada tipo. */
const customColumn = (field: CustomField): "valueText" | "valueNumber" | "valueDate" | "valueJson" | "valueBoolean" =>
  field.fieldType === "NUMBER" || field.fieldType === "CURRENCY" ? "valueNumber" :
  field.fieldType === "DATE" ? "valueDate" :
  field.fieldType === "BOOLEAN" ? "valueBoolean" :
  field.fieldType === "MULTISELECT" ? "valueJson" : "valueText";

const idColumn = (model: Prisma.ModelName) => Prisma.dmmf.datamodel.models.find((m) => m.name === model)?.fields.find((f) => f.isId)?.name ?? "id";

/**
 * Como se encontra e se mostra um registo de cada tipo (seletor do «experimentar»): as colunas de texto pesquisadas e
 * o número, se houver.
 */
const RECORD_LABEL: Record<CustomFieldEntityType, { model: Prisma.ModelName; text: string[]; number?: string; prefix?: string }> = {
  COMPANY: { model: "Company", text: ["name", "legalName", "taxId"] },
  CONTACT: { model: "Contact", text: ["name", "email"] },
  LEAD: { model: "Lead", text: ["name", "companyName"] },
  DEAL: { model: "Deal", text: ["title"] },
  WORK_ITEM: { model: "WorkItem", text: ["title"] },
  PRODUCT: { model: "Product", text: ["name", "sku"] },
  ORDER: { model: "SalesOrder", text: ["customerReference"], number: "number", prefix: "Encomenda" },
  PROPOSAL: { model: "Proposal", text: ["title"], number: "number", prefix: "Proposta" },
  EQUIPMENT: { model: "Equipment", text: ["name", "serialNumber"], number: "number", prefix: "EQ" },
  CONTRACT: { model: "Contract", text: ["title"], number: "number", prefix: "Contrato" },
  RECEIVABLE: { model: "Receivable", text: ["documentNumber", "customerName"] },
  CUSTOMER_RETURN: { model: "CustomerReturn", text: ["reason"], number: "number", prefix: "DV" },
  SUPPLIER_RETURN: { model: "SupplierReturn", text: ["reason"], number: "number", prefix: "DF" },
  LEAVE_REQUEST: { model: "LeaveRequest", text: ["note"] },
  TIMECLOCK_CORRECTION: { model: "TimeClockCorrection", text: ["reason"] },
  CHAT_CHANNEL: { model: "ChatChannel", text: ["name"] },
};

/**
 * Regras e fórmulas dos campos (Fases F1 e F2a, docs/plano-fase-f-campos-formulas.md).
 *
 * Campos de base: um middleware do Prisma nas escritas dos modelos do dicionário aplica as regras venha a gravação de
 * onde vier (serviços, conversões, automações, importações, API), também dentro de transações. As regras ficam em
 * memória (`reload()` quando mudam). Ordem: transformar (modo fácil ou fórmula), valor por omissão (ao criar), validar
 * (modo fácil, depois a fórmula). As fórmulas leem os campos da mesma tabela: os que vêm na escrita e, ao alterar, os
 * guardados (só se forem precisos). Validar só conta quando muda o campo ou um campo que a fórmula lê.
 * Campos personalizados: em `toValueColumns` (custom-field-values.ts), com os valores do registo (`recordFor`).
 */
@Injectable()
export class FieldRulesService implements OnModuleInit {
  private readonly logger = new Logger("Regras dos campos");
  private rules = new Map<string, FieldRules>();
  private registered = false;
  /** Escritas do «aplicar aos registos existentes»: já levam o valor final (a fórmula não se aplica duas vezes). */
  private readonly bypass = new AsyncLocalStorage<boolean>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly computed: ComputedFieldsService,
    private readonly registry: FormulaRegistryService,
  ) {}

  async onModuleInit() {
    await this.reload();
    // O catálogo das funções mudou (uma função do utilizador, uma extensão ligada ou desligada): o «volátil» dos
    // calculados e as regras de base releem-se.
    this.registry.onChanged(async () => {
      await this.reload();
      await this.computed.reload();
    });
    if (!this.registered) {
      this.prisma.$use((params, next) => this.middleware(params, next));
      this.registered = true;
    }
    const interrupted = await this.prisma.fieldRuleRun.updateMany({
      where: { status: "RUNNING" },
      data: { status: "INTERRUPTED", error: "O servidor reiniciou a meio", finishedAt: new Date() },
    });
    if (interrupted.count > 0) this.logger.warn(`${interrupted.count} aplicação(ões) de regras interrompida(s) pelo reinício`);
  }

  /** Relê as regras dos campos de base. Regras gravadas que já não servem (o dicionário mudou) ignoram-se, com aviso. */
  async reload() {
    const rows = await this.prisma.fieldSetting.findMany();
    const next = new Map<string, FieldRules>();
    for (const row of rows) {
      const field = row.entityType in FIELD_DICTIONARY ? baseField(row.entityType as CustomFieldEntityType, row.field) : undefined;
      if (!field) {
        this.logger.warn(`Regras de um campo que não está no dicionário: ${row.entityType}.${row.field}`);
        continue;
      }
      try {
        const rules = parseRules(field, row.rules, { ...this.baseContext(row.entityType as CustomFieldEntityType, field), allowMissing: true });
        if (Object.keys(rules).length > 0) next.set(`${row.entityType}|${row.field}`, rules);
      } catch (err) {
        this.logger.warn(`Regras de ${row.entityType}.${row.field} ignoradas: ${(err as Error).message}`);
      }
    }
    this.rules = next;
  }

  /** O que as fórmulas de um campo de base podem ler: os outros campos de base da mesma tabela. */
  private baseContext(entityType: CustomFieldEntityType, f: BaseField): RulesFormulaContext {
    return { fields: new Map(sameModelFields(entityType, f.model).filter((x) => x.key !== f.key).map((x) => [x.ref, x.kind])), self: f.ref };
  }

  /**
   * Escritas de dados em que o CRM não manda (Fase 9g: os documentos que vêm do programa de faturação): não passam
   * pelas regras dos campos — uma regra (p. ex. «observações obrigatórias») não pode impedir a atualização de todos os
   * documentos. O pedido do Prisma tem de correr (ser esperado) dentro de `work`. Quem chama recalcula os calculados
   * dos registos que criar.
   */
  withoutRules<T>(work: () => Promise<T>): Promise<T> {
    return this.bypass.run(true, work);
  }

  // -------------------------------------------------------------------------------------------------------------
  // Middleware

  private async middleware(params: Prisma.MiddlewareParams, next: (params: Prisma.MiddlewareParams) => Promise<unknown>) {
    const model = params.model as Prisma.ModelName | undefined;
    if (!model || !WRITE_ACTIONS.has(params.action) || this.bypass.getStore()) return next(params);
    const entityType = ENTITY_OF_MODEL[model];
    if (!entityType) return next(params);
    const ruled: Ruled[] = [];
    for (const f of FIELD_DICTIONARY[entityType]) {
      const rules = f.model === model ? this.rules.get(`${entityType}|${f.key}`) : undefined;
      if (rules) ruled.push({ f, rules });
    }
    const computed = this.computed.has(entityType);
    if (ruled.length === 0 && !computed) return next(params);
    if (!computed) return this.withRules(entityType, model, ruled, params, next);
    return this.withComputed(entityType, model, ruled, params, next);
  }

  /**
   * Campos calculados (Fase F2b): a escrita (com as regras) e, a seguir, o recálculo dos calculados afetados, com o
   * mesmo `next` — as leituras e as escritas extra correm dentro da transação da gravação, se houver.
   */
  private async withComputed(entityType: CustomFieldEntityType, model: Prisma.ModelName, ruled: Ruled[], params: Prisma.MiddlewareParams, next: Next) {
    const exec: Exec = (m, action, args) => next({ ...params, model: m, action: action as Prisma.PrismaAction, args });
    const idCol = idColumn(model);
    const args = params.args ?? {};
    const write = (p: Prisma.MiddlewareParams, final: Next = next) => (ruled.length > 0 ? this.withRules(entityType, model, ruled, p, final) : final(p));
    // O id tem de vir no resultado (para saber que registo recalcular).
    const withId = () => {
      if (isPlainObject(args.select) && !args.select[idCol]) args.select = { ...args.select, [idCol]: true };
      params.args = args;
    };
    const watched = this.computed.watched(entityType, model);
    const scopeCol = this.computed.scopeColumn(entityType, model);
    const changedOf = (data: unknown): Set<string> | "all" | null => {
      const cols = writtenColumns(model, data);
      if (scopeCol && cols.has(scopeCol)) return "all";
      const hit = [...cols].filter((c) => watched.has(c));
      return hit.length > 0 ? this.computed.refsOfColumns(entityType, model, hit) : null;
    };

    switch (params.action) {
      case "create": {
        withId();
        const result = (await write(params)) as Columns | null;
        await this.computed.recompute(entityType, [result?.[idCol] as string], "all", exec);
        return result;
      }
      case "createMany": {
        // Para se saber que registos nasceram: `createManyAndReturn`, só com os ids; quem chamou recebe a contagem.
        const rows = (await write(params, (p) => next({ ...p, action: "createManyAndReturn" as Prisma.PrismaAction, args: { ...p.args, select: { [idCol]: true } } }))) as Columns[];
        await this.computed.recompute(entityType, rows.map((r) => r[idCol] as string), "all", exec);
        return { count: rows.length };
      }
      case "update": {
        const changed = changedOf(args.data);
        if (!changed) return write(params);
        withId();
        const result = (await write(params)) as Columns | null;
        const id = (result?.[idCol] as string | undefined) ?? ((await exec(model, "findUnique", { where: args.where, select: { [idCol]: true } })) as Columns | null)?.[idCol];
        await this.computed.recompute(entityType, [id as string], changed, exec);
        return result;
      }
      case "updateMany": {
        const changed = changedOf(args.data);
        if (!changed) return write(params);
        const rows = (await exec(model, "findMany", { where: args.where, select: { [idCol]: true } })) as Columns[];
        const result = await write(params);
        await this.computed.recompute(entityType, rows.map((r) => r[idCol] as string), changed, exec);
        return result;
      }
      case "upsert": {
        withId();
        const result = (await write(params)) as Columns | null;
        await this.computed.recompute(entityType, [result?.[idCol] as string], "all", exec);
        return result;
      }
      default:
        return write(params);
    }
  }

  /** As regras dos campos de base (Fases F1 e F2a) numa escrita; `next` faz a escrita. */
  private async withRules(entityType: CustomFieldEntityType, model: Prisma.ModelName, ruled: Ruled[], params: Prisma.MiddlewareParams, next: Next) {
    const args = params.args ?? {};
    const delegate = delegateOf(this.prisma, model);
    switch (params.action) {
      case "create": {
        const out = this.applyRules(entityType, model, ruled, args.data, "create", null);
        await this.assertValid(model, out.failures, out.data);
        args.data = out.data;
        break;
      }
      case "createMany": {
        const list = Array.isArray(args.data) ? args.data : [args.data];
        const done = [];
        for (const item of list) {
          const out = this.applyRules(entityType, model, ruled, item, "create", null);
          await this.assertValid(model, out.failures, out.data);
          done.push(out.data);
        }
        args.data = Array.isArray(args.data) ? done : done[0];
        break;
      }
      case "update": {
        const missing = this.missing(entityType, model, ruled, args.data);
        const current = missing.length > 0 ? await delegate.findUnique({ where: args.where, select: this.select(missing) }) : null;
        const out = this.applyRules(entityType, model, ruled, args.data, "update", current);
        // Um registo (where único): um valor que não serve passa se for o que já estava guardado.
        await this.assertValid(model, out.failures, out.data, { where: args.where });
        args.data = out.data;
        break;
      }
      case "updateMany": {
        const missing = this.missing(entityType, model, ruled, args.data);
        if (missing.length > 0) return this.updateManyPerRecord(entityType, model, ruled, params, next);
        const out = this.applyRules(entityType, model, ruled, args.data, "update", null);
        await this.assertValid(model, out.failures, out.data);
        args.data = out.data;
        break;
      }
      case "upsert": {
        const missing = this.missing(entityType, model, ruled, args.update);
        const current = missing.length > 0 ? await delegate.findUnique({ where: args.where, select: this.select(missing) }) : null;
        const create = this.applyRules(entityType, model, ruled, args.create, "create", null);
        const update = this.applyRules(entityType, model, ruled, args.update, "update", current);
        args.create = create.data;
        args.update = update.data;
        if (create.failures.length > 0 || update.failures.length > 0) {
          const exists = current ?? (await delegate.findUnique({ where: args.where, select: { [idColumn(model)]: true } }));
          if (exists) await this.assertValid(model, update.failures, update.data, { where: args.where });
          else await this.assertValid(model, create.failures, create.data);
        }
        break;
      }
    }
    params.args = args;
    return next(params);
  }

  private select(cols: string[]) {
    return Object.fromEntries(cols.map((c) => [c, true]));
  }

  /**
   * As colunas guardadas de que as fórmulas precisam e que a escrita não traz: as que a fórmula de transformar lê (se
   * o campo vier) e, na de validar (se vier o campo ou um campo que ela lê), o próprio campo e os que ela lê.
   */
  private missing(entityType: CustomFieldEntityType, model: Prisma.ModelName, ruled: Ruled[], input: unknown): string[] {
    if (!isPlainObject(input)) return [];
    const byRef = new Map(sameModelFields(entityType, model).map((f) => [f.ref, f]));
    const cols = new Set<string>();
    const colsOf = (refs: Set<string>) => [...refs].map((r) => byRef.get(r)?.column).filter((c): c is string => Boolean(c));
    for (const { f, rules } of ruled) {
      const present = written(input, f.column) !== undefined;
      if (present && rules.transformFormula) colsOf(formulaFields(rules, "transform")).forEach((c) => cols.add(c));
      if (rules.validateFormula) {
        const deps = colsOf(formulaFields(rules, "validate"));
        if (present || deps.some((c) => written(input, c) !== undefined)) [f.column, ...deps].forEach((c) => cols.add(c));
      }
    }
    return [...cols].filter((c) => written(input, c) === undefined);
  }

  /**
   * Transforma os campos com regras que vêm na escrita, põe os valores por omissão (ao criar) e diz que validações
   * falham. Uma fórmula de transformar ou de omissão que dá erro recusa a gravação (400).
   */
  private applyRules(entityType: CustomFieldEntityType, model: Prisma.ModelName, ruled: Ruled[], input: unknown, mode: "create" | "update", current: Columns | null) {
    if (!isPlainObject(input)) return { data: input as Columns, failures: [] as Failure[] };
    const data: Columns = { ...input };
    const failures: Failure[] = [];
    const now = new Date();
    const modelFields = sameModelFields(entityType, model);
    const byRef = new Map(modelFields.map((f) => [f.ref, f]));
    const valueOf = (col: string) => {
      const w = written(data, col);
      return w !== undefined ? w : (current?.[col] ?? null);
    };
    const record = (ref: string): Value => {
      const f = byRef.get(ref);
      return f ? toEngineValue(f.kind, valueOf(f.column)) : null;
    };
    const guard = <T>(fn: () => T): T => {
      try {
        return fn();
      } catch (err) {
        if (err instanceof FieldFormulaError) throw new BadRequestException(err.message);
        throw err;
      }
    };

    // 1. Transformar (na ordem do dicionário: uma fórmula vê os campos anteriores já transformados).
    for (const { f, rules } of ruled) {
      const value = written(data, f.column);
      if (value === undefined || value === null) continue;
      const out = guard(() => transformWithRules(f, rules, value, record, now));
      const raw = data[f.column];
      data[f.column] = isPlainObject(raw) && "set" in raw ? { set: out } : out;
    }
    // 2. Valor por omissão, ao criar, nos campos que não vêm.
    if (mode === "create") {
      for (const { f, rules } of ruled) {
        if (has(data, f.column)) continue;
        const value = guard(() => defaultWithRules(f, rules, record, now));
        if (value !== undefined && value !== null) data[f.column] = value;
      }
    }
    // 3. Validar: o modo fácil e a fórmula.
    for (const { f, rules } of ruled) {
      const value = written(data, f.column);
      if (value !== undefined) {
        const reason = validateValue(f, rules, value, now);
        if (reason) failures.push({ message: `«${f.label}»: ${reason}`, cols: [f.column] });
      } else if (mode === "create" && !has(data, f.column) && rules.required) {
        failures.push({ message: `«${f.label}»: é obrigatório`, cols: [f.column] });
      }
      if (rules.validateFormula) {
        const deps = [...formulaFields(rules, "validate")].map((r) => byRef.get(r)?.column).filter((c): c is string => Boolean(c));
        const touched = [f.column, ...deps].filter((c) => written(data, c) !== undefined);
        // Ao alterar, só quando muda o campo ou um que ela lê; ao criar, sempre (não há valor «que já estava»).
        if (mode === "update" && touched.length === 0) continue;
        let message: string | null;
        try {
          message = validateWithFormula(f, rules, valueOf(f.column), record, now);
        } catch (err) {
          if (!(err instanceof FieldFormulaError)) throw err;
          message = err.message;
        }
        if (message) failures.push({ message, cols: touched.length > 0 ? touched : [f.column] });
      }
    }
    return { data, failures };
  }

  /**
   * Recusa a gravação com a primeira validação que falha. Num registo que já existe (where único, ou o registo lido),
   * uma validação que falha passa se as colunas em causa ficarem iguais às guardadas.
   */
  private async assertValid(model: Prisma.ModelName, failures: Failure[], data: Columns, existing?: { where?: unknown; current?: Columns }) {
    for (const failure of failures) {
      let current = existing?.current;
      if (!current && existing?.where) current = await delegateOf(this.prisma, model).findUnique({ where: existing.where, select: this.select(failure.cols) });
      if (current && failure.cols.every((c) => sameValue(current![c], written(data, c)))) continue;
      throw new BadRequestException(failure.message);
    }
  }

  /**
   * `updateMany` cujas fórmulas leem campos que a escrita não traz: avalia-se registo a registo; os registos com o
   * mesmo resultado gravam-se juntos, com o filtro restringido aos ids (o mesmo `next`, dentro da transação).
   */
  private async updateManyPerRecord(
    entityType: CustomFieldEntityType,
    model: Prisma.ModelName,
    ruled: Ruled[],
    params: Prisma.MiddlewareParams,
    next: (params: Prisma.MiddlewareParams) => Promise<unknown>,
  ) {
    const args = params.args ?? {};
    const idCol = idColumn(model);
    const cols = sameModelFields(entityType, model).map((f) => f.column);
    const rows: Columns[] = await delegateOf(this.prisma, model).findMany({ where: args.where, select: this.select([idCol, ...cols]) });
    const groups = new Map<string, { data: Columns; ids: unknown[] }>();
    for (const row of rows) {
      const out = this.applyRules(entityType, model, ruled, args.data, "update", row);
      await this.assertValid(model, out.failures, out.data, { current: row });
      const key = JSON.stringify(out.data);
      const group = groups.get(key) ?? { data: out.data, ids: [] };
      group.ids.push(row[idCol]);
      groups.set(key, group);
    }
    // Nenhum registo: não há o que avaliar (nem o que gravar). Todos com o mesmo resultado: uma só escrita.
    if (groups.size === 0) return next(params);
    if (groups.size === 1) {
      args.data = [...groups.values()][0].data;
      params.args = args;
      return next(params);
    }
    let count = 0;
    for (const { data, ids } of groups.values()) {
      const where = args.where ? { AND: [args.where, { [idCol]: { in: ids } }] } : { [idCol]: { in: ids } };
      const result = (await next({ ...params, args: { ...args, where, data } })) as { count: number };
      count += result.count;
    }
    return { count };
  }

  // -------------------------------------------------------------------------------------------------------------
  // Valores do registo para as fórmulas

  /** Os personalizados que se aplicam a um registo (todos os do tipo, e os do âmbito dele) e que se podem ler. */
  private async customFieldsFor(entityType: CustomFieldEntityType, scopeIds: string[]) {
    const refs = baseRefs(entityType);
    const fields = await this.prisma.customField.findMany({ where: { entityType, scopeId: { in: scopeIds } }, orderBy: { sortOrder: "asc" } });
    // Um personalizado com o nome de um campo de base (anterior ao F2a) não se lê nas fórmulas: o de base ganha.
    return fields.filter((f) => !refs.has(f.fieldName));
  }

  private async scopesOf(entityType: CustomFieldEntityType, entityId: string): Promise<string[]> {
    const scopes = (CUSTOM_FIELD_ENTITIES[entityType] as CustomFieldEntity).scopes;
    if (!scopes) return [""];
    const scope = await scopes.of(this.prisma, entityId);
    return scope ? ["", scope] : [""];
  }

  /** As colunas de base de um registo, de todas as tabelas do tipo (na tarefa, também a assistência). */
  async baseColumns(entityType: CustomFieldEntityType, entityId: string): Promise<Map<string, unknown>> {
    const out = new Map<string, unknown>();
    const models = [...new Set(FIELD_DICTIONARY[entityType].map((f) => f.model))];
    for (const model of models) {
      const fields = FIELD_DICTIONARY[entityType].filter((f) => f.model === model);
      const row: Columns | null = await delegateOf(this.prisma, model).findUnique({
        where: { [idColumn(model)]: entityId },
        select: this.select(fields.map((f) => f.column)),
      });
      for (const f of fields) out.set(f.ref, row?.[f.column] ?? null);
    }
    return out;
  }

  /**
   * Os valores de um registo para as fórmulas dos personalizados (referência → valor do motor): os campos de base e os
   * personalizados que se aplicam a ele. `overrides` (por id do campo) são os valores que vêm na mesma gravação.
   */
  async recordFor(entityType: CustomFieldEntityType, entityId: string, overrides: Map<string, unknown> = new Map()): Promise<Map<string, Value>> {
    const record = new Map<string, Value>();
    const base = await this.baseColumns(entityType, entityId);
    for (const f of FIELD_DICTIONARY[entityType]) record.set(f.ref, toEngineValue(f.kind, base.get(f.ref)));
    const fields = await this.customFieldsFor(entityType, await this.scopesOf(entityType, entityId));
    const stored = await this.prisma.customFieldValue.findMany({ where: { entityId, customFieldId: { in: fields.map((f) => f.id) } } });
    const storedById = new Map(stored.map((v) => [v.customFieldId, v]));
    for (const f of fields) {
      const raw = overrides.has(f.id) ? overrides.get(f.id) : storedById.has(f.id) ? fromValueColumns(f.fieldType, storedById.get(f.id)!) : null;
      record.set(f.fieldName, toEngineValue(f.fieldType, raw));
    }
    return record;
  }

  /**
   * Os campos que as fórmulas de um campo podem ler. Campo de base: os da mesma tabela. Personalizado (ou um novo,
   * sem `field`): os de base do tipo e os outros personalizados que se aplicam aos mesmos registos.
   */
  async formulaFields(entityType: CustomFieldEntityType, field?: { id?: string; scopeId?: string } | BaseField): Promise<{ fields: FormulaFieldInfo[]; self?: string }> {
    if (field && "model" in field) {
      return {
        fields: sameModelFields(entityType, field.model)
          .filter((x) => x.key !== field.key)
          .map((x) => ({ ref: x.ref, label: x.label, kind: x.kind, source: "base" as const })),
        self: field.ref,
      };
    }
    const scopeId = field?.scopeId ?? "";
    const custom = await this.customFieldsFor(entityType, scopeId ? ["", scopeId] : [""]);
    const self = field?.id ? custom.find((c) => c.id === field.id) : undefined;
    return {
      fields: [
        ...FIELD_DICTIONARY[entityType].map((x) => ({ ref: x.ref, label: x.label, kind: x.kind, source: "base" as const })),
        ...custom.filter((c) => c.id !== field?.id).map((c) => ({ ref: c.fieldName, label: c.fieldLabel, kind: c.fieldType, source: "custom" as const })),
      ],
      self: self?.fieldName,
    };
  }

  /** O contexto das fórmulas de um personalizado, para validar as regras ao gravar o campo. */
  async customContext(entityType: CustomFieldEntityType, field: { id?: string; scopeId?: string }): Promise<RulesFormulaContext> {
    const { fields, self } = await this.formulaFields(entityType, field);
    // Os outros calculados que ele pode ler, com o que eles leem (Fase F2b: recusar os ciclos).
    const scopeId = field.scopeId ?? "";
    const custom = await this.customFieldsFor(entityType, scopeId ? ["", scopeId] : [""]);
    const computed = new Map<string, ReadonlySet<string>>();
    for (const c of custom) {
      if (c.id === field.id) continue;
      const rules = customFieldRules(c);
      if (rules.computeFormula) computed.set(c.fieldName, formulaFields(rules, "compute"));
    }
    return { fields: new Map(fields.map((f) => [f.ref, f.kind])), self, computable: { computed } };
  }

  /** Os campos (de base e personalizados) com fórmulas gravadas, com as funções que chamam (Fase F3a). */
  async storedFormulas(): Promise<StoredFormulas[]> {
    const out: StoredFormulas[] = [];
    for (const row of await this.prisma.fieldSetting.findMany({ orderBy: [{ entityType: "asc" }, { field: "asc" }] })) {
      const field = row.entityType in FIELD_DICTIONARY ? baseField(row.entityType as CustomFieldEntityType, row.field) : undefined;
      const calls = formulaCalls(row.rules);
      if (!field || calls.length === 0) continue;
      out.push({ entityType: row.entityType as CustomFieldEntityType, key: row.field, label: field.label, scopeId: "", calls, base: { field, rules: row.rules } });
    }
    for (const c of await this.prisma.customField.findMany({ orderBy: [{ entityType: "asc" }, { sortOrder: "asc" }, { createdAt: "asc" }] })) {
      const calls = formulaCalls(c.rules);
      if (calls.length === 0 || !(c.entityType in FIELD_DICTIONARY)) continue;
      out.push({ entityType: c.entityType as CustomFieldEntityType, key: `${CUSTOM_PREFIX}${c.id}`, label: c.fieldLabel, scopeId: c.scopeId, calls, custom: c });
    }
    return out;
  }

  /**
   * Volta a validar as regras de um campo com outro catálogo de funções (Fase F3a: antes de mudar uma função). Devolve
   * a mensagem do problema, ou `null` se as fórmulas continuam a servir.
   */
  async recheck(stored: StoredFormulas, functions: ReadonlyMap<string, FunctionDef>): Promise<string | null> {
    try {
      if (stored.base) {
        parseRules(stored.base.field, stored.base.rules, { ...this.baseContext(stored.entityType, stored.base.field), functions, allowMissing: true });
      } else if (stored.custom) {
        const context = await this.customContext(stored.entityType, { id: stored.custom.id, scopeId: stored.custom.scopeId });
        parseRules(customFieldShape(stored.custom), stored.custom.rules, { ...context, functions, allowMissing: true });
      }
      return null;
    } catch (err) {
      if (err instanceof RulesError) return err.message;
      throw err;
    }
  }

  // -------------------------------------------------------------------------------------------------------------
  // API

  /** Tipo de registo de um módulo desligado = como se não existisse (404), como nos campos personalizados. */
  private entity(entityType: string): CustomFieldEntity {
    const entity = (CUSTOM_FIELD_ENTITIES as Record<string, CustomFieldEntity>)[entityType];
    if (!entity || (entity.module && !this.modules.isEnabled(entity.module))) throw new NotFoundException("Tipo de registo não encontrado");
    return entity;
  }

  private describe(entityType: CustomFieldEntityType, f: BaseField) {
    return {
      key: f.key,
      ref: f.ref,
      label: f.label,
      kind: f.kind,
      baseRequired: f.baseRequired ?? false,
      maxLength: f.maxLength ?? null,
      scale: f.scale ?? null,
      storage: f.storage ?? null,
      rules: this.rules.get(`${entityType}|${f.key}`) ?? {},
    };
  }

  list(entityType: string) {
    this.entity(entityType);
    const type = entityType as CustomFieldEntityType;
    return FIELD_DICTIONARY[type].map((f) => this.describe(type, f));
  }

  async update(entityType: string, key: string, input: Record<string, unknown>, userId: string) {
    this.entity(entityType);
    const type = entityType as CustomFieldEntityType;
    const f = baseField(type, key);
    if (!f) throw new NotFoundException("Campo não encontrado");
    const rules = this.parse(f, input, this.baseContext(type, f));
    if (Object.keys(rules).length === 0) {
      await this.prisma.fieldSetting.deleteMany({ where: { entityType: type, field: key } });
    } else {
      await this.prisma.fieldSetting.upsert({
        where: { entityType_field: { entityType: type, field: key } },
        create: { entityType: type, field: key, rules: rules as Prisma.InputJsonValue, updatedById: userId },
        update: { rules: rules as Prisma.InputJsonValue, updatedById: userId },
      });
    }
    await this.reload();
    return this.describe(type, f);
  }

  private parse(shape: FieldShape, input: unknown, context?: RulesFormulaContext): FieldRules {
    try {
      return parseRules(shape, input, context);
    } catch (err) {
      if (err instanceof RulesError) throw new BadRequestException(`Regras de «${shape.label}»: ${err.message}`);
      throw err;
    }
  }

  /** O campo (de base ou `custom:<id>`) e as regras gravadas. */
  private async target(entityType: string, key: string): Promise<Target> {
    this.entity(entityType);
    const type = entityType as CustomFieldEntityType;
    if (key.startsWith(CUSTOM_PREFIX)) {
      const id = key.slice(CUSTOM_PREFIX.length);
      const field = /^[0-9a-f-]{36}$/i.test(id) ? await this.prisma.customField.findUnique({ where: { id } }) : null;
      if (!field || field.entityType !== type) throw new NotFoundException("Campo não encontrado");
      return { kind: "custom", entityType: type, key, shape: customFieldShape(field), rules: customFieldRules(field), field };
    }
    const f = baseField(type, key);
    if (!f) throw new NotFoundException("Campo não encontrado");
    return { kind: "base", entityType: type, key, shape: f, rules: this.rules.get(`${type}|${key}`) ?? {} };
  }

  private targetContext(target: Target): Promise<RulesFormulaContext> | RulesFormulaContext {
    return target.kind === "base" ? this.baseContext(target.entityType, target.shape) : this.customContext(target.entityType, target.field);
  }

  /** Os campos que as fórmulas de um campo podem ler (`field` = chave de base ou `custom:<id>`; vazio = personalizado novo). */
  async context(entityType: string, field?: string, scopeId?: string) {
    this.entity(entityType);
    const type = entityType as CustomFieldEntityType;
    if (!field) return this.formulaFields(type, { scopeId: scopeId ?? "" });
    const target = await this.target(type, field);
    return target.kind === "base" ? this.formulaFields(type, target.shape) : this.formulaFields(type, target.field);
  }

  /** Procura registos de um tipo (para «experimentar» com os campos de um registo). Os primeiros 20. */
  async records(entityType: string, search?: string) {
    this.entity(entityType);
    const spec = RECORD_LABEL[entityType as CustomFieldEntityType];
    const term = search?.trim().slice(0, 100) ?? "";
    const or: Record<string, unknown>[] = spec.text.map((c) => ({ [c]: { contains: term, mode: "insensitive" } }));
    if (spec.number && /^\d{1,9}$/.test(term)) or.push({ [spec.number]: Number(term) });
    const rows: Columns[] = await delegateOf(this.prisma, spec.model).findMany({
      where: term ? { OR: or } : undefined,
      select: this.select([idColumn(spec.model), ...spec.text, ...(spec.number ? [spec.number] : [])]),
      orderBy: spec.number ? { [spec.number]: "desc" } : { [spec.text[0]]: "asc" },
      take: MAX_RECORDS,
    });
    return rows.map((r) => {
      const name = spec.text.map((c) => r[c]).find((v) => typeof v === "string" && v.trim() !== "") as string | undefined;
      const number = spec.number ? `${spec.prefix} n.º ${r[spec.number]}` : undefined;
      return { id: r[idColumn(spec.model)] as string, label: [number, name].filter(Boolean).join(" — ") || "(sem nome)" };
    });
  }

  /**
   * Experimenta as regras (as gravadas, ou as que vêm) num valor: transforma, ou dá o valor por omissão se o valor
   * vier vazio, e valida. Com `entityId` (só o Administrador), as fórmulas leem os campos desse registo. Não grava nada.
   */
  async try(dto: TryFieldRulesDto, user: { role: Role }) {
    const target = await this.target(dto.entityType, dto.field);
    let record = new Map<string, Value>();
    if (dto.entityId) {
      if (!ADMIN_ONLY.includes(user.role)) throw new ForbiddenException("Experimentar com os campos de um registo é só para o Administrador");
      const entity = this.entity(dto.entityType);
      if (!(await entity.exists(this.prisma, dto.entityId))) throw new NotFoundException("Registo não encontrado");
      record = await this.recordFor(target.entityType, dto.entityId);
      // Nos campos de base, as fórmulas só leem a mesma tabela (como ao gravar).
      if (target.kind === "base") {
        const readable = new Set(sameModelFields(target.entityType, target.shape.model).map((f) => f.ref));
        record = new Map([...record].filter(([ref]) => readable.has(ref)));
      }
    }
    const context = await this.targetContext(target);
    const rules = dto.rules ? this.parse(target.shape, target.kind === "custom" ? { ...dto.rules, required: undefined } : dto.rules, context) : target.rules;
    const required = target.kind === "custom" ? target.field.isRequired : rules.required;
    const now = new Date();
    try {
      // Campo calculado (Fase F2b): o valor é o da fórmula, com os campos do registo (o valor escrito não conta).
      if (rules.computeFormula && target.kind === "custom") {
        const computed = computeWithRules(target.shape, rules, record, now);
        computedColumns(target.field, computed);
        return { value: display(computed), error: null, defaulted: false };
      }
      let value: unknown = dto.value ?? null;
      let defaulted = false;
      if (isEmpty(value as Value) && (rules.default !== undefined || rules.defaultFormula)) {
        value = defaultWithRules(target.shape, rules, record, now);
        defaulted = true;
      } else {
        value = transformWithRules(target.shape, rules, value, record, now);
      }
      const reason = validateValue(target.shape, { ...rules, required }, value, now);
      const error = reason ? `«${target.shape.label}»: ${reason}` : validateWithFormula(target.shape, rules, value, record, now);
      return { value: display(value), error, defaulted };
    } catch (err) {
      if (err instanceof FieldFormulaError) return { value: null, error: err.message, defaulted: false };
      if (err instanceof BadRequestException && rules.computeFormula) return { value: null, error: err.message, defaulted: false };
      throw err;
    }
  }

  /** Lê os valores guardados do campo, aos lotes (por id), com as colunas de que a fórmula de transformar precisa. */
  private async *rows(target: Target): AsyncGenerator<Row[]> {
    let after = "";
    const refs = formulaFields(target.rules, "transform");
    for (;;) {
      let batch: Row[];
      if (target.kind === "base") {
        const col = target.shape.column;
        const byRef = new Map(sameModelFields(target.entityType, target.shape.model).map((f) => [f.ref, f.column]));
        const deps = [...refs].map((r) => byRef.get(r)).filter((c): c is string => Boolean(c));
        const idCol = idColumn(target.shape.model);
        const found: Columns[] = await delegateOf(this.prisma, target.shape.model).findMany({
          where: { [idCol]: { gt: after } },
          select: this.select([idCol, col, ...deps]),
          orderBy: { [idCol]: "asc" },
          take: BATCH,
        });
        if (found.length === 0) return;
        after = found[found.length - 1][idCol] as string;
        batch = found.map((r) => ({ id: r[idCol] as string, value: r[col], record: r }));
      } else {
        const found = await this.prisma.customFieldValue.findMany({ where: { customFieldId: target.field.id, id: { gt: after } }, orderBy: { id: "asc" }, take: BATCH });
        if (found.length === 0) return;
        after = found[found.length - 1].id;
        batch = found.map((r) => ({ id: r.id, value: fromValueColumns(target.field.fieldType, r), record: null, entityId: r.entityId }));
      }
      yield batch.filter((r) => r.value !== null && r.value !== undefined);
    }
  }

  /** Os valores que as fórmulas leem num registo da pré-visualização ou da aplicação. */
  private async rowRecord(target: Target, row: Row): Promise<Map<string, Value> | ((ref: string) => Value)> {
    if (target.kind === "base") {
      const fields = new Map(sameModelFields(target.entityType, target.shape.model).map((f) => [f.ref, f]));
      return (ref: string) => {
        const f = fields.get(ref);
        return f ? toEngineValue(f.kind, row.record?.[f.column] ?? null) : null;
      };
    }
    if (!target.rules.transformFormula && !target.rules.validateFormula) return new Map();
    return this.recordFor(target.entityType, row.entityId!);
  }

  /**
   * O valor transformado de um registo e se cumpre as validações (o modo fácil e a fórmula). Uma fórmula que dá erro
   * conta como não cumprir (fica como está).
   */
  private async evaluateRow(target: Target, row: Row, now: Date): Promise<{ after: unknown; valid: boolean }> {
    const record = await this.rowRecord(target, row);
    try {
      const after = transformWithRules(target.shape, target.rules, row.value, record, now);
      const valid = !validateValue(target.shape, { ...target.rules, required: false }, after, now) && !validateWithFormula(target.shape, target.rules, after, record, now);
      return { after, valid };
    } catch (err) {
      if (err instanceof FieldFormulaError) return { after: row.value, valid: false };
      throw err;
    }
  }

  /** Quantos registos mudam com as regras gravadas, exemplos, e quantos não as cumprem (ficam como estão). */
  async preview(entityType: string, key: string) {
    const target = await this.target(entityType, key);
    // Campo calculado (Fase F2b): não há o que transformar; o que conta são os registos com erro.
    if (target.kind === "custom" && target.rules.computeFormula) {
      const where = { customFieldId: target.field.id, NOT: { computeError: null } };
      const [total, invalid, failing] = await Promise.all([
        this.prisma.customFieldValue.count({ where: { customFieldId: target.field.id } }),
        this.prisma.customFieldValue.count({ where }),
        this.prisma.customFieldValue.findMany({ where, select: { entityId: true, computeError: true }, orderBy: { updatedAt: "desc" }, take: MAX_EXAMPLES }),
      ]);
      return { total, changed: 0, invalid, transforms: false, examples: [], errors: failing.map((f) => ({ id: f.entityId, error: f.computeError })) };
    }
    const now = new Date();
    let total = 0;
    let changed = 0;
    let invalid = 0;
    const examples: { id: string; before: unknown; after: unknown }[] = [];
    for await (const batch of this.rows(target)) {
      for (const row of batch) {
        total++;
        const { after, valid } = await this.evaluateRow(target, row, now);
        // Os que não cumprem as validações ficam como estão (não contam como «mudam»).
        if (!valid) {
          invalid++;
          continue;
        }
        if (sameValue(row.value, after)) continue;
        changed++;
        if (examples.length < MAX_EXAMPLES) examples.push({ id: row.id, before: display(row.value), after: display(after) });
      }
    }
    return { total, changed, invalid, transforms: hasTransforms(target.rules), examples };
  }

  /** Um campo personalizado mudou (criado, alterado ou apagado): relê os calculados (Fase F2b). */
  customFieldsChanged() {
    return this.computed.reload();
  }

  /** Começa a recalcular um campo calculado (e os que dependem dele) em todos os registos, em segundo plano. */
  async recompute(entityType: string, key: string, userId: string) {
    const target = await this.target(entityType, key);
    if (target.kind !== "custom" || !target.rules.computeFormula) throw new BadRequestException("Este campo não é calculado");
    return this.startRecompute(target.field, userId);
  }

  /**
   * O recálculo de um calculado (pedido, ou ao gravar a fórmula). Um de cada vez por campo (409). Ao gravar a fórmula
   * (`quiet`), se já houver um a correr não falha: esse continua, já com a fórmula nova nos lotes seguintes.
   */
  async startRecompute(field: CustomField, userId: string, quiet = false) {
    await this.computed.reload();
    let run;
    try {
      run = await this.prisma.fieldRuleRun.create({
        data: { entityType: field.entityType, field: `${CUSTOM_PREFIX}${field.id}`, customFieldId: field.id, kind: "RECOMPUTE", startedById: userId },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        if (quiet) return null;
        throw new ConflictException("Este campo já se está a recalcular");
      }
      throw err;
    }
    setImmediate(() => void this.executeRecompute(run.id, field));
    return run;
  }

  private async executeRecompute(runId: string, field: CustomField) {
    const entityType = field.entityType as CustomFieldEntityType;
    let last = { records: 0, changed: 0, errors: 0 };
    try {
      const total = await this.computed.count(entityType);
      await this.prisma.fieldRuleRun.update({ where: { id: runId }, data: { total } });
      last = await this.computed.recomputeAll(entityType, new Set([field.id]), (r) => {
        last = r;
        return this.prisma.fieldRuleRun.update({ where: { id: runId }, data: { processed: r.records, changed: r.changed, skipped: r.errors } });
      });
      await this.prisma.fieldRuleRun.update({
        where: { id: runId },
        data: { status: "DONE", processed: last.records, changed: last.changed, skipped: last.errors, total: Math.max(total, last.records), finishedAt: new Date() },
      });
    } catch (err) {
      this.logger.error(`Falha ao recalcular ${entityType}.${field.fieldName}: ${(err as Error).message}`);
      await this.prisma.fieldRuleRun
        .update({
          where: { id: runId },
          data: { status: "FAILED", processed: last.records, changed: last.changed, skipped: last.errors, error: ((err as Error).message || "Erro").slice(0, MAX_ERROR), finishedAt: new Date() },
        })
        .catch(() => undefined);
    }
  }

  /** Começa a aplicar as transformações gravadas aos registos existentes, em segundo plano. */
  async apply(entityType: string, key: string, userId: string) {
    const target = await this.target(entityType, key);
    // Num calculado, as transformações aplicam-se ao resultado: aplicar é recalcular.
    if (target.kind === "custom" && target.rules.computeFormula) return this.startRecompute(target.field, userId);
    if (!hasTransforms(target.rules)) throw new BadRequestException("Estas regras não transformam nada: não há o que aplicar");
    let run;
    try {
      run = await this.prisma.fieldRuleRun.create({
        data: { entityType: target.entityType, field: key, customFieldId: target.kind === "custom" ? target.field.id : null, startedById: userId },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw new ConflictException("Estas regras já se estão a aplicar a este campo");
      throw err;
    }
    setImmediate(() => void this.execute(run.id, target));
    return run;
  }

  private async execute(runId: string, target: Target) {
    let processed = 0;
    let changed = 0;
    let skipped = 0;
    const progress = () => this.prisma.fieldRuleRun.update({ where: { id: runId }, data: { processed, changed, skipped } });
    try {
      const total = await this.count(target);
      await this.prisma.fieldRuleRun.update({ where: { id: runId }, data: { total } });
      const now = new Date();
      for await (const batch of this.rows(target)) {
        for (const row of batch) {
          processed++;
          const { after, valid } = await this.evaluateRow(target, row, now);
          if (valid && sameValue(row.value, after)) continue;
          // Um valor que não cumpre as validações fica como estava (conta como ignorado).
          if (!valid) {
            skipped++;
            continue;
          }
          (await this.write(target, row, after)) ? changed++ : skipped++;
        }
        await progress();
      }
      // Registos criados depois da contagem também passam: o total acompanha.
      await this.prisma.fieldRuleRun.update({
        where: { id: runId },
        data: { status: "DONE", processed, changed, skipped, total: Math.max(total, processed), finishedAt: new Date() },
      });
    } catch (err) {
      this.logger.error(`Falha ao aplicar as regras de ${target.entityType}.${target.key}: ${(err as Error).message}`);
      await this.prisma.fieldRuleRun
        .update({
          where: { id: runId },
          data: { status: "FAILED", processed, changed, skipped, error: ((err as Error).message || "Erro").slice(0, MAX_ERROR), finishedAt: new Date() },
        })
        .catch(() => undefined);
    }
  }

  private async count(target: Target): Promise<number> {
    if (target.kind === "custom") {
      const col = customColumn(target.field);
      return this.prisma.customFieldValue.count({ where: { customFieldId: target.field.id, ...(col === "valueJson" ? {} : { NOT: { [col]: null } }) } });
    }
    const col = target.shape.column;
    const nullable = !Prisma.dmmf.datamodel.models.find((m) => m.name === target.shape.model)?.fields.find((f) => f.name === col)?.isRequired;
    return delegateOf(this.prisma, target.shape.model).count(nullable ? { where: { NOT: { [col]: null } } } : undefined);
  }

  /**
   * Grava um valor transformado (e já validado) se o registo ainda tiver o valor lido (escrita condicional). Não passa
   * pelas regras outra vez (uma fórmula não se aplica duas vezes) nem dispara automações.
   */
  private async write(target: Target, row: Row, after: unknown): Promise<boolean> {
    if (target.kind === "base") {
      const col = target.shape.column;
      const idCol = idColumn(target.shape.model);
      const r = await this.bypass.run(true, async () =>
        // O pedido do Prisma só corre ao ser esperado: tem de ser aqui dentro, senão sai do contexto do bypass.
        await delegateOf(this.prisma, target.shape.model).updateMany({ where: { [idCol]: row.id, [col]: row.value }, data: { [col]: after } }),
      );
      // Os calculados que leem o campo (Fase F2b): a escrita saltou o middleware.
      if (r.count === 1) await this.computed.recompute(target.entityType, [row.id], new Set([target.shape.ref]), execOf(this.prisma));
      return r.count === 1;
    }
    const col = customColumn(target.field);
    const value = col === "valueJson" ? (after as Prisma.InputJsonValue) : after;
    const was = col === "valueJson" ? { equals: row.value as Prisma.InputJsonValue } : row.value;
    const r = await this.prisma.customFieldValue.updateMany({ where: { id: row.id, [col]: was }, data: { [col]: value } });
    if (r.count === 1 && row.entityId) await this.computed.recompute(target.entityType, [row.entityId], new Set([target.field.fieldName]), execOf(this.prisma));
    return r.count === 1;
  }

  async runs(entityType: string, key: string) {
    await this.target(entityType, key);
    return this.prisma.fieldRuleRun.findMany({ where: { entityType, field: key }, orderBy: { startedAt: "desc" }, take: 5 });
  }

  async run(id: string) {
    const run = /^[0-9a-f-]{36}$/i.test(id) ? await this.prisma.fieldRuleRun.findUnique({ where: { id } }) : null;
    if (!run) throw new NotFoundException("Execução não encontrada");
    this.entity(run.entityType);
    return run;
  }
}
