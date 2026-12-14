import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleInit } from "@nestjs/common";
import { CustomField, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { CUSTOM_FIELD_ENTITIES, CustomFieldEntity, CustomFieldEntityType } from "../custom-fields/entity-registry";
import { customFieldRules, customFieldShape, fromValueColumns } from "../custom-fields/custom-field-values";
import { BaseField, ENTITY_OF_MODEL, FIELD_DICTIONARY, baseField } from "./field-dictionary";
import { FieldRules, FieldShape, RulesError, hasTransforms, parseRules, sameValue, transformValue, validateValue } from "./field-rules";
import { TryFieldRulesDto } from "./dto/field-rules.dto";

const WRITE_ACTIONS = new Set<Prisma.PrismaAction>(["create", "createMany", "update", "updateMany", "upsert"]);
const BATCH = 500;
const MAX_EXAMPLES = 10;
const MAX_ERROR = 500;
const CUSTOM_PREFIX = "custom:";

type Ruled = { f: BaseField; rules: FieldRules };
type Check = { f: BaseField; rules: FieldRules; value: unknown };
type Row = { id: string; value: unknown };

/** O campo a que se aplicam as regras: de base (dicionário) ou personalizado. */
type Target =
  | { kind: "base"; entityType: CustomFieldEntityType; key: string; shape: BaseField; rules: FieldRules }
  | { kind: "custom"; entityType: CustomFieldEntityType; key: string; shape: FieldShape; rules: FieldRules; field: CustomField };

const delegateOf = (prisma: PrismaService, model: Prisma.ModelName) =>
  (prisma as unknown as Record<string, any>)[model.charAt(0).toLowerCase() + model.slice(1)]; // eslint-disable-line @typescript-eslint/no-explicit-any

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !(v instanceof Date) && !Prisma.Decimal.isDecimal(v) && !Array.isArray(v);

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

/**
 * Regras dos campos (Fase F1, docs/plano-fase-f-campos-formulas.md).
 *
 * Campos de base: um middleware do Prisma nas escritas dos modelos do dicionário aplica as regras venha a gravação de
 * onde vier (serviços, conversões, automações, importações, API), também dentro de transações. As regras ficam em
 * memória (`reload()` quando mudam), para não fazer leituras a meio das transações; a única leitura é a do valor
 * guardado quando um valor não serve (a validação só conta quando o valor muda).
 * Campos personalizados: em `toValueColumns` (custom-field-values.ts).
 */
@Injectable()
export class FieldRulesService implements OnModuleInit {
  private readonly logger = new Logger("Regras dos campos");
  private rules = new Map<string, FieldRules>();
  private registered = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
  ) {}

  async onModuleInit() {
    await this.reload();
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
        const rules = parseRules(field, row.rules);
        if (Object.keys(rules).length > 0) next.set(`${row.entityType}|${row.field}`, rules);
      } catch (err) {
        this.logger.warn(`Regras de ${row.entityType}.${row.field} ignoradas: ${(err as Error).message}`);
      }
    }
    this.rules = next;
  }

  // -------------------------------------------------------------------------------------------------------------
  // Middleware

  private async middleware(params: Prisma.MiddlewareParams, next: (params: Prisma.MiddlewareParams) => Promise<unknown>) {
    const model = params.model as Prisma.ModelName | undefined;
    if (!model || !WRITE_ACTIONS.has(params.action)) return next(params);
    const entityType = ENTITY_OF_MODEL[model];
    if (!entityType) return next(params);
    const ruled: Ruled[] = [];
    for (const f of FIELD_DICTIONARY[entityType]) {
      const rules = f.model === model ? this.rules.get(`${entityType}|${f.key}`) : undefined;
      if (rules) ruled.push({ f, rules });
    }
    if (ruled.length === 0) return next(params);

    const args = params.args ?? {};
    switch (params.action) {
      case "create": {
        const { data, checks } = this.transform(ruled, args.data, "create");
        await this.validate(model, checks);
        args.data = data;
        break;
      }
      case "createMany": {
        const list = Array.isArray(args.data) ? args.data : [args.data];
        const out = [];
        for (const item of list) {
          const { data, checks } = this.transform(ruled, item, "create");
          await this.validate(model, checks);
          out.push(data);
        }
        args.data = Array.isArray(args.data) ? out : out[0];
        break;
      }
      case "update":
      case "updateMany": {
        const { data, checks } = this.transform(ruled, args.data, "update");
        // `update` tem um registo (where único): um valor que não serve passa se for o que já estava guardado.
        await this.validate(model, checks, params.action === "update" ? args.where : undefined);
        args.data = data;
        break;
      }
      case "upsert": {
        const create = this.transform(ruled, args.create, "create");
        const update = this.transform(ruled, args.update, "update");
        args.create = create.data;
        args.update = update.data;
        const failing = [...create.checks, ...update.checks].some((c) => validateValue(c.f, c.rules, c.value, new Date()));
        if (failing) {
          const exists = await delegateOf(this.prisma, model).findUnique({ where: args.where, select: { id: true } });
          if (exists) await this.validate(model, update.checks, args.where);
          else await this.validate(model, create.checks);
        }
        break;
      }
    }
    params.args = args;
    return next(params);
  }

  /** Transforma os campos com regras que vêm na escrita; ao criar, põe os valores por omissão. Nunca falha. */
  private transform(ruled: Ruled[], input: unknown, mode: "create" | "update"): { data: Record<string, unknown>; checks: Check[] } {
    if (!isPlainObject(input)) return { data: input as Record<string, unknown>, checks: [] };
    const data: Record<string, unknown> = { ...input };
    const checks: Check[] = [];
    for (const { f, rules } of ruled) {
      if (Object.prototype.hasOwnProperty.call(data, f.column)) {
        const raw = data[f.column];
        const wrapped = isPlainObject(raw) && Object.keys(raw).length === 1 && "set" in raw;
        const value = wrapped ? (raw as { set: unknown }).set : raw;
        if (value === undefined || isPlainObject(value)) continue; // incrementos e outras operações: não se tocam
        const out = transformValue(f, rules, value); // já no tipo da coluna (Decimal só nas colunas Decimal)
        data[f.column] = wrapped ? { set: out } : out;
        checks.push({ f, rules, value: out });
      } else if (mode === "create") {
        if (rules.default !== undefined) {
          const out = rules.default;
          data[f.column] = out;
          checks.push({ f, rules, value: out });
        } else if (rules.required) {
          checks.push({ f, rules, value: null });
        }
      }
    }
    return { data, checks };
  }

  private async validate(model: Prisma.ModelName, checks: Check[], where?: unknown) {
    const now = new Date();
    for (const c of checks) {
      const reason = validateValue(c.f, c.rules, c.value, now);
      if (!reason) continue;
      if (where) {
        const current = await delegateOf(this.prisma, model).findUnique({ where, select: { [c.f.column]: true } });
        if (current && sameValue(current[c.f.column], c.value)) continue;
      }
      throw new BadRequestException(`«${c.f.label}»: ${reason}`);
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
    const rules = this.parse(f, input);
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

  private parse(shape: FieldShape, input: unknown): FieldRules {
    try {
      return parseRules(shape, input);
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

  /** Experimenta regras (as gravadas, ou as que vêm) num valor. Não grava nada. */
  async try(dto: TryFieldRulesDto) {
    const target = await this.target(dto.entityType, dto.field);
    const rules = dto.rules ? this.parse(target.shape, target.kind === "custom" ? { ...dto.rules, required: undefined } : dto.rules) : target.rules;
    const value = transformValue(target.shape, rules, dto.value ?? null);
    const reason = validateValue(target.shape, target.kind === "custom" ? { ...rules, required: target.field.isRequired } : rules, value, new Date());
    return { value: display(value), error: reason ? `«${target.shape.label}»: ${reason}` : null };
  }

  /** Lê os valores guardados do campo, aos lotes (por id). */
  private async *rows(target: Target): AsyncGenerator<Row[]> {
    let after = "";
    for (;;) {
      let batch: Row[];
      if (target.kind === "base") {
        const col = target.shape.column;
        const found: Record<string, unknown>[] = await delegateOf(this.prisma, target.shape.model).findMany({
          where: { id: { gt: after } },
          select: { id: true, [col]: true },
          orderBy: { id: "asc" },
          take: BATCH,
        });
        if (found.length === 0) return;
        after = found[found.length - 1].id as string;
        batch = found.map((r) => ({ id: r.id as string, value: r[col] }));
      } else {
        const found = await this.prisma.customFieldValue.findMany({ where: { customFieldId: target.field.id, id: { gt: after } }, orderBy: { id: "asc" }, take: BATCH });
        if (found.length === 0) return;
        after = found[found.length - 1].id;
        batch = found.map((r) => ({ id: r.id, value: fromValueColumns(target.field.fieldType, r) }));
      }
      yield batch.filter((r) => r.value !== null && r.value !== undefined);
    }
  }

  /** Quantos registos mudam com as regras gravadas, exemplos, e quantos não as cumprem (ficam como estão). */
  async preview(entityType: string, key: string) {
    const target = await this.target(entityType, key);
    const now = new Date();
    let total = 0;
    let changed = 0;
    let invalid = 0;
    const examples: { id: string; before: unknown; after: unknown }[] = [];
    for await (const batch of this.rows(target)) {
      for (const row of batch) {
        total++;
        const after = transformValue(target.shape, target.rules, row.value);
        // Os que não cumprem as validações ficam como estão (não contam como «mudam»).
        if (validateValue(target.shape, { ...target.rules, required: false }, after, now)) {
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

  /** Começa a aplicar as transformações gravadas aos registos existentes, em segundo plano. */
  async apply(entityType: string, key: string, userId: string) {
    const target = await this.target(entityType, key);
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
      for await (const batch of this.rows(target)) {
        for (const row of batch) {
          processed++;
          const after = transformValue(target.shape, target.rules, row.value);
          if (sameValue(row.value, after)) continue;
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
   * Grava um valor transformado se o registo ainda tiver o valor lido (escrita condicional). Não dispara automações.
   * Um valor que não cumpre as validações fica como estava (conta como ignorado).
   */
  private async write(target: Target, row: Row, after: unknown): Promise<boolean> {
    try {
      if (target.kind === "base") {
        const col = target.shape.column;
        const r = await delegateOf(this.prisma, target.shape.model).updateMany({ where: { id: row.id, [col]: row.value }, data: { [col]: after } });
        return r.count === 1;
      }
      if (validateValue(target.shape, { ...target.rules, required: false }, after, new Date())) return false;
      const col = customColumn(target.field);
      const value = col === "valueJson" ? (after as Prisma.InputJsonValue) : after;
      const was = col === "valueJson" ? { equals: row.value as Prisma.InputJsonValue } : row.value;
      const r = await this.prisma.customFieldValue.updateMany({ where: { id: row.id, [col]: was }, data: { [col]: value } });
      return r.count === 1;
    } catch (err) {
      if (err instanceof BadRequestException) return false;
      throw err;
    }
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
