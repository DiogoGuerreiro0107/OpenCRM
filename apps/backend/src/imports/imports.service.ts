import { BadRequestException, HttpException, Injectable } from "@nestjs/common";
import { CustomField, LeadKind, Prisma, Role } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { isEmail } from "class-validator";
import { toEngineValue, Value } from "@opencrm/formulas";
import { PrismaService } from "../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { PermissionsService } from "../auth/permissions.service";
import { ModulesService } from "../modules/modules.service";
import { RealtimeService } from "../realtime/realtime.service";
import { ComputedFieldsService, execOf } from "../field-rules/computed-fields.service";
import { FIELD_DICTIONARY } from "../field-rules/field-dictionary";
import { customFieldRules, fromValueColumns, toValueColumns, ValueColumns } from "../custom-fields/custom-field-values";
import { customFieldInput, parseBoolean, parseDate, parseText, Parsed } from "../products/catalog/catalog-format";
import { foldSearch } from "../common/search-text";
import { MIN_PHONE_DIGITS, normalizePhone, normalizeTaxId, PHONE_SQL, TAX_ID_SQL } from "../leads/lead-conversion";
import { assertKindAllowed, defaultKind, leadModeFrom } from "../leads/lead-mode";
import { CsvError, CsvFile, parseCsv } from "./csv";
import { choiceOf, IMPORT_FIELDS, ImportEntity, ImportFieldDef, MappableField, suggestMapping } from "./import-fields";

/**
 * Importar empresas, contactos e leads de CSV (Fase 9k1, docs/plano-fase-9-extras.md).
 *
 * A pré-visualização faz a importação a sério numa transação e desfaz tudo no fim: cada linha grava-se num ponto de
 * restauro (SAVEPOINT), e uma linha que falha (regras dos campos, campos personalizados, CHECKs) volta ao ponto e fica
 * como erro. A importação é a mesma coisa sem desfazer, e só sem erros (tudo ou nada).
 */

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 20_000;
const MAX_COLUMNS = 200;
const MAX_ERRORS = 500;
const MAX_CHANGES = 300;
const SAMPLES = 3;
const TX_TIMEOUT = 300_000;
const BATCH = 500;

type EntityType = "COMPANY" | "CONTACT" | "LEAD";
const ENTITY: Record<ImportEntity, { type: EntityType; area: "companies" | "contacts" | "leads"; noun: string; created: string }> = {
  companies: { type: "COMPANY", area: "companies", noun: "Empresa", created: "Empresa importada" },
  contacts: { type: "CONTACT", area: "contacts", noun: "Contacto", created: "Contacto importado" },
  leads: { type: "LEAD", area: "leads", noun: "Lead", created: "Lead importada" },
};

export type ExistingMode = "skip" | "update";

export interface ImportConfig {
  mapping?: Array<string | null>;
  existing?: ExistingMode;
  ownerId?: string | null;
  createCompanies?: boolean;
}

export interface ImportError {
  /** Linha do ficheiro (1 = o cabeçalho); null para um erro do ficheiro todo. */
  row: number | null;
  /** O cabeçalho da coluna, se o erro é de uma célula. */
  column: string | null;
  message: string;
}

export interface ImportChange {
  row: number;
  name: string;
  action: "created" | "updated";
  fields: string[];
}

export interface ImportResult {
  file: { fileName: string | null; encoding: string; delimiter: string; headers: string[]; samples: string[][]; rowCount: number };
  fields: Array<{ key: string; label: string; required: boolean; multi: boolean }>;
  mapping: Array<string | null>;
  options: { existing: ExistingMode; ownerId: string | null; createCompanies: boolean };
  report: {
    applied: boolean;
    created: number;
    updated: number;
    unchanged: number;
    skipped: number;
    /** Empresas criadas para os contactos (só na importação de contactos). */
    newCompanies: string[];
    changes: ImportChange[];
    changeCount: number;
    errors: ImportError[];
    errorCount: number;
  };
}

/** Uma coluna mapeada: um campo de base ou um personalizado. */
type Column = { index: number; header: string } & ({ kind: "base"; def: ImportFieldDef } | { kind: "custom"; field: CustomField });

interface ParsedRow {
  row: number;
  /** Os valores de base presentes (não vazios), já convertidos para as colunas da tabela. */
  values: Record<string, unknown>;
  /** Rótulos dos campos de base com valor, para o relatório. */
  labels: Map<string, string>;
  custom: Array<{ field: CustomField; value: unknown; header: string }>;
  name: string;
  ownerId: string | null | undefined;
  /** Contactos: a referência da empresa (NIF ou nome) e a empresa resolvida. */
  companyRef?: string;
  companyId?: string | null;
  newCompanyKey?: string;
  key: string | null;
  existingId: string | null;
}

class Rollback extends Error {}

class Errors {
  private readonly kept: Array<ImportError & { seq: number }> = [];
  count = 0;
  add(row: number | null, column: string | null, message: string) {
    this.count++;
    if (this.kept.length < MAX_ERRORS * 10) this.kept.push({ row, column, message, seq: this.count });
  }
  sorted(): ImportError[] {
    return [...this.kept]
      .sort((a, b) => (a.row ?? 0) - (b.row ?? 0) || a.seq - b.seq)
      .slice(0, MAX_ERRORS)
      .map(({ seq: _seq, ...e }) => e);
  }
}

/** Nome comparável: sem acentos, maiúsculas nem espaços a mais (igual a NAME_SQL). */
export const nameKey = (s: string) => foldSearch(s.trim()).replace(/\s+/g, " ");
const NAME_SQL = (column: string) => `regexp_replace(lower(unaccent(btrim(${column}))), '\\s+', ' ', 'g')`;

const storedOf = (field: CustomField, v: ValueColumns) => fromValueColumns(field.fieldType, { ...v, valueJson: v.valueJson === Prisma.JsonNull ? null : (v.valueJson as Prisma.JsonValue) });
const columnsKey = (c: ValueColumns) =>
  JSON.stringify([c.valueText, c.valueNumber, c.valueDate ? c.valueDate.toISOString() : null, c.valueBoolean, c.valueJson === Prisma.JsonNull ? null : c.valueJson]);
const EMPTY_KEY = columnsKey({ valueText: null, valueNumber: null, valueDate: null, valueBoolean: null, valueJson: Prisma.JsonNull });

/**
 * O valor do ficheiro é igual ao guardado? O NIF, o email e os telefones comparam-se como nas chaves (sem espaços, «PT»,
 * maiúsculas nem indicativo): «509 999 990» não substitui «509999990».
 */
const SAME_AS: Record<string, (v: string) => string> = {
  taxId: normalizeTaxId,
  email: (v) => v.trim().toLowerCase(),
  phone: normalizePhone,
  mobilePhone: normalizePhone,
};
const sameBase = (key: string, a: unknown, b: unknown) => {
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  const norm = SAME_AS[key];
  if (norm && typeof a === "string" && typeof b === "string" && norm(a) !== "") return norm(a) === norm(b);
  return (a ?? null) === (b ?? null);
};

/** A mensagem de uma gravação que falhou (regras dos campos, campos personalizados, base de dados). */
function failureMessage(err: unknown): string {
  if (err instanceof HttpException) {
    const res = err.getResponse();
    const msg = typeof res === "string" ? res : (res as { message?: unknown }).message;
    return Array.isArray(msg) ? msg.join("; ") : String(msg ?? err.message);
  }
  const text = err instanceof Error ? err.message : String(err);
  const check = text.match(/violates check constraint \\?"([^"\\]+)\\?"/);
  if (check) return `Valor não aceite pela base de dados (regra ${check[1]})`;
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return "Já existe um registo com este valor";
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") return "Ligação a um registo que não existe";
  throw err;
}

const chunks = <T>(list: T[], size = 5000): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

@Injectable()
export class ImportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly permissions: PermissionsService,
    private readonly modules: ModulesService,
    private readonly realtime: RealtimeService,
    private readonly computed: ComputedFieldsService,
  ) {}

  private customFields(entity: ImportEntity) {
    return this.prisma.customField
      .findMany({ where: { entityType: ENTITY[entity].type, scopeId: "" }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }] })
      .then((all) => all.filter((f) => !customFieldRules(f).computeFormula));
  }

  /** Lê a configuração (JSON da query). */
  static parseConfig(raw: string | undefined): ImportConfig {
    if (!raw) return {};
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new BadRequestException("A configuração da importação não é JSON válido");
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new BadRequestException("A configuração da importação não é válida");
    const c = value as Record<string, unknown>;
    const out: ImportConfig = {};
    if (c.mapping !== undefined) {
      if (!Array.isArray(c.mapping) || c.mapping.some((m) => m !== null && typeof m !== "string")) throw new BadRequestException("O mapeamento não é válido");
      out.mapping = c.mapping as Array<string | null>;
    }
    if (c.existing !== undefined) {
      if (c.existing !== "skip" && c.existing !== "update") throw new BadRequestException("«existing» tem de ser skip ou update");
      out.existing = c.existing;
    }
    if (c.ownerId !== undefined) {
      if (c.ownerId !== null && typeof c.ownerId !== "string") throw new BadRequestException("O responsável não é válido");
      out.ownerId = c.ownerId;
    }
    if (c.createCompanies !== undefined) {
      if (typeof c.createCompanies !== "boolean") throw new BadRequestException("«createCompanies» tem de ser true ou false");
      out.createCompanies = c.createCompanies;
    }
    return out;
  }

  async run(
    entity: ImportEntity,
    data: Uint8Array,
    opts: { dryRun: boolean; fileName: string | null; config: ImportConfig; actor: { userId: string; role: Role }; ip: string | null },
  ): Promise<ImportResult> {
    let csv: CsvFile;
    try {
      csv = parseCsv(data, { maxRows: MAX_IMPORT_ROWS, maxColumns: MAX_COLUMNS });
    } catch (err) {
      if (err instanceof CsvError) throw new BadRequestException(err.message);
      throw err;
    }

    const customFields = await this.customFields(entity);
    const fields: MappableField[] = [
      ...IMPORT_FIELDS[entity].map((f) => ({ key: f.key, label: f.label, required: !!f.required, multi: !!f.multi, aliases: f.aliases })),
      ...customFields.map((f) => ({ key: `custom:${f.id}`, label: f.fieldLabel, required: false, multi: false, aliases: [f.fieldName] })),
    ];
    const mapping = opts.config.mapping ?? suggestMapping(csv.headers, fields);
    if (mapping.length !== csv.headers.length) throw new BadRequestException("O mapeamento não tem o mesmo número de colunas que o ficheiro");
    const fieldByKey = new Map(fields.map((f) => [f.key, f]));
    const options = { existing: opts.config.existing ?? "skip", ownerId: opts.config.ownerId ?? null, createCompanies: opts.config.createCompanies ?? true };

    const result: ImportResult = {
      file: {
        fileName: opts.fileName,
        encoding: csv.encoding,
        delimiter: csv.delimiter === "\t" ? "tab" : csv.delimiter,
        headers: csv.headers,
        samples: csv.headers.map((_, i) =>
          csv.rows
            .map((r) => r.cells[i] ?? "")
            .filter((v) => v !== "")
            .slice(0, SAMPLES),
        ),
        rowCount: csv.rows.length,
      },
      fields: fields.map(({ aliases: _a, ...f }) => f),
      mapping,
      options,
      report: { applied: false, created: 0, updated: 0, unchanged: 0, skipped: 0, newCompanies: [], changes: [], changeCount: 0, errors: [], errorCount: 0 },
    };
    const errors = new Errors();

    // ---- Colunas ----
    const columns: Column[] = [];
    const usedOnce = new Map<string, string>();
    mapping.forEach((key, index) => {
      if (key === null || key === "") return;
      const f = fieldByKey.get(key);
      const header = csv.headers[index] || `coluna ${index + 1}`;
      if (!f) return errors.add(null, header, `Campo desconhecido no mapeamento: «${key}»`);
      if (!f.multi && usedOnce.has(key)) return errors.add(null, header, `«${f.label}» já está ligado à coluna «${usedOnce.get(key)}»`);
      usedOnce.set(key, header);
      if (key.startsWith("custom:")) columns.push({ index, header, kind: "custom", field: customFields.find((c) => `custom:${c.id}` === key)! });
      else columns.push({ index, header, kind: "base", def: IMPORT_FIELDS[entity].find((d) => d.key === key)! });
    });
    if (!columns.some((c) => c.kind === "base" && c.def.key === "name")) errors.add(null, null, "Liga pelo menos uma coluna ao campo «Nome»");
    if (csv.rows.length === 0) errors.add(null, null, "O ficheiro não tem linhas além do cabeçalho");

    // ---- Opções ----
    const users = await this.prisma.user.findMany({ select: { id: true, name: true, email: true, active: true } });
    if (options.ownerId && !users.some((u) => u.id === options.ownerId && u.active)) errors.add(null, null, "O responsável por omissão não existe ou está desativado");
    const leadMode = leadModeFrom(this.modules.getOptions("leads"));

    if (errors.count > 0) return this.finish(result, errors);

    // ---- Linhas ----
    const usersByEmail = new Map(users.map((u) => [u.email.toLowerCase(), u]));
    const usersByName = new Map<string, typeof users>();
    for (const u of users) usersByName.set(nameKey(u.name), [...(usersByName.get(nameKey(u.name)) ?? []), u]);
    const parsed: ParsedRow[] = [];
    for (const { row, cells } of csv.rows) {
      const p = this.parseRow(entity, row, cells, columns, errors, { usersByEmail, usersByName });
      if (p) parsed.push(p);
    }

    // ---- Empresa dos contactos ----
    const newCompanies = new Map<string, { id: string; name: string; row: number }>();
    if (entity === "contacts") await this.resolveCompanies(parsed, errors, options.createCompanies, newCompanies, opts.actor.role);

    // ---- Chaves: repetidas no ficheiro e já existentes ----
    for (const p of parsed) p.key = this.keyOf(entity, p);
    const seen = new Map<string, number>();
    const unique: ParsedRow[] = [];
    for (const p of parsed) {
      if (p.key) {
        const first = seen.get(p.key);
        if (first !== undefined) {
          errors.add(p.row, null, `Repetido: ${this.keyLabel(p.key)} já está na linha ${first}`);
          continue;
        }
        seen.set(p.key, p.row);
      }
      unique.push(p);
    }
    const matches = await this.findExisting(entity, unique);
    for (const p of unique) {
      const ids = p.key ? (matches.get(p.key) ?? []) : [];
      if (ids.length > 1 && options.existing === "update") {
        errors.add(p.row, null, `Há ${ids.length} registos com ${this.keyLabel(p.key!)}: não se sabe qual atualizar`);
        p.key = null;
        p.existingId = "ambiguous";
      } else p.existingId = ids[0] ?? null;
    }
    const valid = unique.filter((p) => p.existingId !== "ambiguous");

    // ---- Gravar (a sério ou a fingir) ----
    const changes: ImportChange[] = [];
    try {
      await this.prisma.$transaction(
        async (tx) => {
          await this.write(entity, tx, valid, { errors, changes, result, options, newCompanies, leadMode, fileName: opts.fileName, actorId: opts.actor.userId });
          if (opts.dryRun || errors.count > 0) throw new Rollback();
        },
        { maxWait: 15_000, timeout: TX_TIMEOUT },
      );
      result.report.applied = true;
    } catch (err) {
      if (!(err instanceof Rollback)) throw err;
    }

    changes.sort((a, b) => a.row - b.row);
    result.report.changeCount = changes.length;
    result.report.changes = changes.slice(0, MAX_CHANGES);
    result.report.newCompanies = [...newCompanies.values()].map((c) => c.name).sort((a, b) => a.localeCompare(b, "pt"));
    this.finish(result, errors);

    if (!opts.dryRun && errors.count > 0) throw new BadRequestException({ statusCode: 400, message: "O ficheiro tem erros: nada foi importado", result });
    if (result.report.applied) {
      await this.audit.record({
        action: `${entity === "companies" ? "company" : entity === "contacts" ? "contact" : "lead"}.imported`,
        actorId: opts.actor.userId,
        targetType: entity === "companies" ? "company" : entity === "contacts" ? "contact" : "lead",
        metadata: {
          fileName: opts.fileName,
          created: result.report.created,
          updated: result.report.updated,
          skipped: result.report.skipped,
          newCompanies: result.report.newCompanies.length,
        },
        ip: opts.ip,
      });
      this.realtime.emit(entity, "imported");
      if (newCompanies.size > 0) this.realtime.emit("companies", "imported");
    }
    return result;
  }

  private finish(result: ImportResult, errors: Errors): ImportResult {
    result.report.errorCount = errors.count;
    result.report.errors = errors.sorted();
    return result;
  }

  // ------------------------------------------------------------------------------------------------ ler as linhas

  private parseRow(
    entity: ImportEntity,
    row: number,
    cells: string[],
    columns: Column[],
    errors: Errors,
    ctx: { usersByEmail: Map<string, { id: string; name: string; active: boolean }>; usersByName: Map<string, Array<{ id: string; name: string; active: boolean }>> },
  ): ParsedRow | null {
    let ok = true;
    const fail = (header: string | null, message: string) => {
      errors.add(row, header, message);
      ok = false;
    };
    const values: Record<string, unknown> = {};
    const labels = new Map<string, string>();
    const custom: ParsedRow["custom"] = [];
    const multi = new Map<string, string[]>();
    let ownerId: string | null | undefined;
    let companyRef: string | undefined;

    for (const col of columns) {
      const cell = cells[col.index] ?? "";
      if (col.kind === "custom") {
        const p = customFieldInput(col.field.fieldType, cell);
        if (!p.ok) fail(col.header, `${col.field.fieldLabel}: ${p.error}`);
        else if (p.value !== null && !(Array.isArray(p.value) && p.value.length === 0)) custom.push({ field: col.field, value: p.value, header: col.header });
        continue;
      }
      const def = col.def;
      if (def.multi) {
        const p = parseText(cell, 10_000);
        if (p.ok && p.value) multi.set(def.key, [...(multi.get(def.key) ?? []), p.value]);
        continue;
      }
      const parsed: Parsed<unknown> = (() => {
        const kind = def.kind;
        switch (kind.type) {
          case "text":
            return parseText(cell, kind.max);
          case "email": {
            const t = parseText(cell, 254);
            if (!t.ok || t.value === null) return t;
            return isEmail(t.value) ? { ok: true, value: t.value } : { ok: false, error: "o email não é válido" };
          }
          case "boolean":
            return parseBoolean(cell);
          case "date": {
            const d = parseDate(cell);
            if (!d.ok || d.value === null) return d;
            const date = new Date(`${d.value}T00:00:00.000Z`);
            return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== d.value ? { ok: false, error: "não é uma data válida" } : { ok: true, value: date };
          }
          case "choice": {
            const t = parseText(cell, 100);
            if (!t.ok || t.value === null) return t;
            const code = choiceOf(kind.options, t.value);
            if (!code) return { ok: false, error: `«${t.value}» não é um valor da lista (${Object.values(kind.options).join(", ")})` };
            if (entity === "leads" && def.key === "status" && code === "CONVERTIDO") return { ok: false, error: "uma lead só fica «Convertida» pela conversão" };
            return { ok: true, value: code };
          }
          case "user": {
            const t = parseText(cell, 200);
            if (!t.ok || t.value === null) return t;
            const byEmail = ctx.usersByEmail.get(t.value.toLowerCase());
            const byName = ctx.usersByName.get(nameKey(t.value)) ?? [];
            const user = byEmail ?? (byName.length === 1 ? byName[0] : undefined);
            if (!user) return { ok: false, error: byName.length > 1 ? `há ${byName.length} utilizadores com o nome «${t.value}» (usa o email)` : `não há nenhum utilizador «${t.value}»` };
            if (!user.active) return { ok: false, error: `o utilizador «${user.name}» está desativado` };
            return { ok: true, value: user.id };
          }
          case "company":
            return parseText(cell, 200);
        }
      })();
      if (!parsed.ok) {
        fail(col.header, `${def.label}: ${parsed.error}`);
        continue;
      }
      if (parsed.value === null) continue;
      if (def.kind.type === "user") ownerId = parsed.value as string;
      else if (def.kind.type === "company") companyRef = parsed.value as string;
      else {
        values[def.key] = parsed.value;
        labels.set(def.key, def.label);
      }
    }
    for (const [key, parts] of multi) {
      const def = IMPORT_FIELDS[entity].find((d) => d.key === key)!;
      const joined = parts.join(def.multi!);
      const max = def.kind.type === "text" ? def.kind.max : 10_000;
      if (joined.length > max) fail(columns.find((c) => c.kind === "base" && c.def.key === key)!.header, `${def.label}: tem no máximo ${max} caracteres`);
      else {
        values[key] = joined;
        labels.set(key, def.label);
      }
    }
    const name = typeof values.name === "string" ? values.name : "";
    if (!name) fail(columns.find((c) => c.kind === "base" && c.def.key === "name")?.header ?? null, "Nome: indica o nome");
    if (!ok) return null;
    return { row, values, labels, custom, name, ownerId, companyRef, key: null, existingId: null };
  }

  // ------------------------------------------------------------------------------------------------ chaves

  /** A chave que diz se o registo já existe (null: não se procura). */
  private keyOf(entity: ImportEntity, p: ParsedRow): string | null {
    const s = (k: string) => (typeof p.values[k] === "string" ? (p.values[k] as string) : "");
    if (entity === "companies") {
      const nif = normalizeTaxId(s("taxId"));
      return nif ? `nif:${nif}` : `name:${nameKey(p.name)}`;
    }
    if (entity === "contacts") {
      if (s("email")) return `email:${s("email").toLowerCase()}`;
      // Sem email: o nome na mesma empresa (a criar, pela chave; sem empresa, «-»).
      const company = p.companyId ?? (p.newCompanyKey ? `new:${p.newCompanyKey}` : "-");
      return `name:${nameKey(p.name)}|${company}`;
    }
    if (s("email")) return `email:${s("email").toLowerCase()}`;
    const phone = normalizePhone(s("phone"));
    return phone.length >= MIN_PHONE_DIGITS ? `phone:${phone}` : null;
  }

  private keyLabel(key: string): string {
    const [kind, value] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
    if (kind === "nif") return `o NIF ${value}`;
    if (kind === "email") return `o email ${value}`;
    if (kind === "phone") return `o telefone ${value}`;
    return "o mesmo nome";
  }

  /** Os registos que já existem, por chave (os ids; mais de um = ambíguo). */
  private async findExisting(entity: ImportEntity, rows: ParsedRow[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    const add = (key: string, id: string) => out.set(key, [...(out.get(key) ?? []), id]);
    const values = (prefix: string) => [...new Set(rows.flatMap((p) => (p.key?.startsWith(prefix) ? [p.key.slice(prefix.length)] : [])))];
    const table = entity === "companies" ? '"Company"' : entity === "contacts" ? '"Contact"' : '"Lead"';
    const query = async (expr: string, prefix: string, extra = "") => {
      for (const part of chunks(values(prefix))) {
        if (part.length === 0) continue;
        const found = await this.prisma.$queryRawUnsafe<Array<{ id: string; k: string }>>(
          `SELECT id, ${expr} AS k FROM ${table} WHERE ${expr} = ANY($1::text[]) ${extra} ORDER BY "createdAt", id`,
          part,
        );
        for (const r of found) add(`${prefix}${r.k}`, r.id);
      }
    };
    if (entity === "companies") {
      await query(TAX_ID_SQL('"taxId"'), "nif:");
      await query(NAME_SQL('"name"'), "name:");
    } else if (entity === "contacts") {
      await query('lower(btrim("email"))', "email:");
      const named = rows.filter((p) => p.key?.startsWith("name:") && !p.newCompanyKey);
      for (const part of chunks(named)) {
        const found = await this.prisma.$queryRawUnsafe<Array<{ id: string; k: string; companyId: string | null }>>(
          `SELECT id, ${NAME_SQL('"name"')} AS k, "companyId" FROM "Contact" WHERE ${NAME_SQL('"name"')} = ANY($1::text[]) ORDER BY "createdAt", id`,
          [...new Set(part.map((p) => nameKey(p.name)))],
        );
        for (const r of found) add(`name:${r.k}|${r.companyId ?? "-"}`, r.id);
      }
    } else {
      await query('lower(btrim("email"))', "email:");
      await query(PHONE_SQL('"phone"'), "phone:");
    }
    return out;
  }

  /** A empresa de cada contacto: pelo NIF ou pelo nome; a que não existe cria-se (com a opção) ou é erro. */
  private async resolveCompanies(rows: ParsedRow[], errors: Errors, create: boolean, newCompanies: Map<string, { id: string; name: string; row: number }>, role: Role) {
    const refs = rows.filter((p) => p.companyRef);
    if (refs.length === 0) return;
    const byNif = new Map<string, string[]>();
    const byName = new Map<string, string[]>();
    const nifs = [...new Set(refs.map((p) => normalizeTaxId(p.companyRef)).filter((n) => /^[0-9]{9}$|^[A-Z]{2}[0-9A-Z]{2,13}$/.test(n)))];
    for (const part of chunks(nifs)) {
      if (part.length === 0) continue;
      const found = await this.prisma.$queryRawUnsafe<Array<{ id: string; k: string }>>(`SELECT id, ${TAX_ID_SQL('"taxId"')} AS k FROM "Company" WHERE ${TAX_ID_SQL('"taxId"')} = ANY($1::text[])`, part);
      for (const r of found) byNif.set(r.k, [...(byNif.get(r.k) ?? []), r.id]);
    }
    for (const part of chunks([...new Set(refs.map((p) => nameKey(p.companyRef!)))])) {
      const found = await this.prisma.$queryRawUnsafe<Array<{ id: string; k: string }>>(`SELECT id, ${NAME_SQL('"name"')} AS k FROM "Company" WHERE ${NAME_SQL('"name"')} = ANY($1::text[])`, part);
      for (const r of found) byName.set(r.k, [...(byName.get(r.k) ?? []), r.id]);
    }
    const canCreate = this.permissions.canWrite(role, "companies");
    for (const p of refs) {
      const ref = p.companyRef!;
      const nifHits = byNif.get(normalizeTaxId(ref)) ?? [];
      const nameHits = byName.get(nameKey(ref)) ?? [];
      const hits = nifHits.length > 0 ? nifHits : nameHits;
      if (hits.length === 1) p.companyId = hits[0];
      else if (hits.length > 1) {
        errors.add(p.row, null, `Empresa: há ${hits.length} empresas com ${nifHits.length > 0 ? "este NIF" : "o nome «" + ref + "» (usa o NIF)"}`);
      } else if (!create) errors.add(p.row, null, `Empresa: não há nenhuma empresa «${ref}» (liga a opção de criar as que faltam)`);
      else if (!canCreate) errors.add(p.row, null, `Empresa: não há nenhuma empresa «${ref}» e não tens permissão para criar empresas`);
      else {
        const key = nameKey(ref);
        if (!newCompanies.has(key)) newCompanies.set(key, { id: randomUUID(), name: ref, row: p.row });
        p.newCompanyKey = key;
        p.companyId = newCompanies.get(key)!.id;
      }
    }
    // As linhas com a empresa por resolver (erro) não seguem.
    for (let i = rows.length - 1; i >= 0; i--) {
      const p = rows[i];
      if (p.companyRef && p.companyId === undefined) rows.splice(i, 1);
    }
  }

  // ------------------------------------------------------------------------------------------------ gravar

  private async write(
    entity: ImportEntity,
    tx: Prisma.TransactionClient,
    rows: ParsedRow[],
    ctx: {
      errors: Errors;
      changes: ImportChange[];
      result: ImportResult;
      options: ImportResult["options"];
      newCompanies: Map<string, { id: string; name: string; row: number }>;
      leadMode: ReturnType<typeof leadModeFrom>;
      fileName: string | null;
      actorId: string;
    },
  ) {
    const { errors, changes, result, options } = ctx;
    const report = result.report;
    const type = ENTITY[entity].type;
    const file = ctx.fileName ? ` (${ctx.fileName})` : "";
    const events: Prisma.TimelineEventCreateManyInput[] = [];
    let sp = 0;
    /** Corre `fn` num ponto de restauro; se falhar, volta ao ponto e devolve a mensagem. */
    const attempt = async (fn: () => Promise<void>): Promise<string | null> => {
      const name = `imp_${++sp}`;
      await tx.$executeRawUnsafe(`SAVEPOINT ${name}`);
      try {
        await fn();
        await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${name}`);
        return null;
      } catch (err) {
        await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${name}`);
        return failureMessage(err);
      }
    };

    // Empresas novas dos contactos (antes dos contactos).
    const failedCompanies = new Set<string>();
    for (const [key, c] of ctx.newCompanies) {
      const failure = await attempt(async () => {
        await tx.company.create({ data: { id: c.id, name: c.name, source: "IMPORTACAO", ownerId: options.ownerId } });
      });
      if (failure) {
        failedCompanies.add(key);
        errors.add(c.row, null, `Empresa «${c.name}»: ${failure}`);
      } else events.push({ entityType: "COMPANY", entityId: c.id, type: "SYSTEM", description: `Empresa criada pela importação de contactos de CSV${file}.`, userId: ctx.actorId });
    }

    // Os registos que já existem (para atualizar: os valores atuais).
    const existingIds = [...new Set(rows.flatMap((p) => (p.existingId ? [p.existingId] : [])))];
    const current = new Map<string, Record<string, unknown>>();
    const delegate = (entity === "companies" ? tx.company : entity === "contacts" ? tx.contact : tx.lead) as unknown as {
      findMany(args: unknown): Promise<Array<Record<string, unknown>>>;
      create(args: unknown): Promise<Record<string, unknown>>;
      createMany(args: unknown): Promise<{ count: number }>;
      updateMany(args: unknown): Promise<{ count: number }>;
      update(args: unknown): Promise<Record<string, unknown>>;
    };
    for (const part of chunks(existingIds)) for (const r of await delegate.findMany({ where: { id: { in: part } } })) current.set(r.id as string, r);
    const storedCustom = new Map<string, Map<string, ValueColumns>>();
    const customIds = [...new Set(rows.flatMap((p) => p.custom.map((c) => c.field.id)))];
    if (customIds.length > 0 && options.existing === "update") {
      for (const part of chunks(existingIds)) {
        for (const v of await tx.customFieldValue.findMany({ where: { entityId: { in: part }, customFieldId: { in: customIds } } })) {
          if (!storedCustom.has(v.entityId)) storedCustom.set(v.entityId, new Map());
          storedCustom.get(v.entityId)!.set(v.customFieldId, { ...v, valueJson: v.valueJson === null ? Prisma.JsonNull : (v.valueJson as Prisma.InputJsonValue) });
        }
      }
    }
    const ownerColumn = entity === "leads" ? "responsavelId" : "ownerId";
    const labels = IMPORT_FIELDS[entity].map((d) => d.label);
    const labelOrder = (label: string) => labels.indexOf(label);

    const markCreated = (p: ParsedRow, id: string) => {
      report.created++;
      changes.push({ row: p.row, name: p.name, action: "created", fields: [] });
      events.push({ entityType: type, entityId: id, type: "SYSTEM", description: `${ENTITY[entity].created} de CSV${file}.`, userId: ctx.actorId });
    };
    /** Criações sem campos personalizados: gravam-se em lotes (uma ida à base por lote). */
    const batch: Array<{ p: ParsedRow; data: Record<string, unknown> }> = [];
    /** Atualizações sem campos personalizados: um ponto de restauro por lote (não por linha). */
    const updates: Array<{ p: ParsedRow; id: string; data: Record<string, unknown>; labels: string[] }> = [];
    const markUpdated = (p: ParsedRow, id: string, fields: string[]) => {
      report.updated++;
      changes.push({ row: p.row, name: p.name, action: "updated", fields });
      events.push({ entityType: type, entityId: id, type: "SYSTEM", description: `Atualizado pela importação de CSV${file}: ${fields.join(", ")}.`, userId: ctx.actorId });
    };

    for (const p of rows) {
      if (p.newCompanyKey && failedCompanies.has(p.newCompanyKey)) {
        errors.add(p.row, null, "A empresa do contacto não pôde ser criada");
        continue;
      }
      const existing = p.existingId ? (current.get(p.existingId) ?? null) : null;
      if (existing && (options.existing === "skip" || (entity === "leads" && existing.status === "CONVERTIDO"))) {
        report.skipped++;
        continue;
      }
      const data: Record<string, unknown> = { ...p.values };
      if (p.ownerId !== undefined) data[ownerColumn] = p.ownerId;
      if (entity === "contacts" && p.companyId !== undefined) data.companyId = p.companyId;
      const changedLabels: string[] = [];

      if (!existing) {
        if (data[ownerColumn] === undefined && options.ownerId) data[ownerColumn] = options.ownerId;
        if (entity === "companies" && data.source === undefined) data.source = "IMPORTACAO";
        if (entity === "leads") {
          const kind = (data.kind as LeadKind | undefined) ?? defaultKind(ctx.leadMode, { companyName: data.companyName as string | undefined });
          try {
            assertKindAllowed(ctx.leadMode, kind);
          } catch (err) {
            errors.add(p.row, null, failureMessage(err));
            continue;
          }
          data.kind = kind;
        }
        if (p.custom.length === 0) {
          batch.push({ p, data: { ...data, id: randomUUID() } });
          continue;
        }
      } else {
        for (const [k, v] of Object.entries(data)) {
          if (sameBase(k, existing[k], v)) delete data[k];
          else changedLabels.push(k === ownerColumn ? "Responsável" : k === "companyId" ? "Empresa (NIF ou nome)" : (p.labels.get(k) ?? k));
        }
        // Pela ordem dos campos (a das colunas do ficheiro varia).
        changedLabels.sort((a, b) => labelOrder(a) - labelOrder(b));
        // Igual ao que está e sem personalizados: nada a gravar.
        if (changedLabels.length === 0 && p.custom.length === 0) {
          report.unchanged++;
          continue;
        }
        if (entity === "leads" && data.kind !== undefined) {
          try {
            assertKindAllowed(ctx.leadMode, data.kind as LeadKind);
          } catch (err) {
            errors.add(p.row, null, failureMessage(err));
            continue;
          }
        }
        if (p.custom.length === 0) {
          updates.push({ p, id: existing.id as string, data, labels: changedLabels });
          continue;
        }
      }
      let outcome: "created" | "updated" | "unchanged" = "created";
      let savedId = "";

      const failure = await attempt(async () => {
        let saved: Record<string, unknown>;
        if (!existing) saved = await delegate.create({ data });
        else saved = Object.keys(data).length > 0 ? await delegate.update({ where: { id: existing.id }, data }) : existing;
        const id = saved.id as string;
        savedId = id;

        // Campos personalizados: as validações da ficha, com as fórmulas a lerem o registo gravado.
        if (p.custom.length > 0) {
          const stored = storedCustom.get(id);
          const record = new Map<string, Value>();
          for (const f of FIELD_DICTIONARY[type]) record.set(f.ref, toEngineValue(f.kind, (saved[f.column] as never) ?? null));
          for (const [fieldId, cols] of stored ?? []) {
            const f = p.custom.find((c) => c.field.id === fieldId)?.field;
            if (f) record.set(f.fieldName, toEngineValue(f.fieldType, storedOf(f, cols)));
          }
          for (const c of p.custom) record.set(c.field.fieldName, toEngineValue(c.field.fieldType, c.value as never));
          const changedRefs = new Set(p.custom.map((c) => c.field.fieldName));
          const formula = { record, changed: (ref: string) => changedRefs.has(ref) };
          const writtenNames = new Set<string>();
          for (const c of p.custom) {
            const before = stored?.get(c.field.id);
            let cols: ValueColumns;
            try {
              cols = toValueColumns(c.field, c.value, before ? storedOf(c.field, before) : existing ? null : undefined, formula);
            } catch (err) {
              throw new BadRequestException(`${c.header}: ${failureMessage(err)}`);
            }
            if (columnsKey(cols) === (before ? columnsKey(before) : EMPTY_KEY)) continue;
            await tx.customFieldValue.upsert({
              where: { customFieldId_entityId: { customFieldId: c.field.id, entityId: id } },
              update: cols,
              create: { customFieldId: c.field.id, entityType: type, entityId: id, ...cols },
            });
            writtenNames.add(c.field.fieldName);
            changedLabels.push(c.field.fieldLabel);
          }
          if (writtenNames.size > 0 && this.computed.has(type)) await this.computed.recompute(type, [id], writtenNames, execOf(tx));
        }

        if (!existing) outcome = "created";
        else outcome = changedLabels.length > 0 ? "updated" : "unchanged";
      });
      if (failure) {
        errors.add(p.row, null, failure);
        continue;
      }
      if (outcome === "created") markCreated(p, savedId);
      else if (outcome === "updated") markUpdated(p, savedId, changedLabels);
      else report.unchanged++;
    }

    // Os lotes: um lote que falha repete-se linha a linha, para se saber quais falham.
    for (const part of chunks(updates, BATCH)) {
      const failure = await attempt(async () => {
        // As linhas com as mesmas alterações gravam-se juntas (ex.: a mesma localidade em muitas empresas).
        const groups = new Map<string, { data: Record<string, unknown>; ids: string[] }>();
        for (const u of part) {
          const key = JSON.stringify(u.data);
          const g = groups.get(key) ?? { data: u.data, ids: [] };
          g.ids.push(u.id);
          groups.set(key, g);
        }
        for (const g of groups.values()) await delegate.updateMany({ where: { id: { in: g.ids } }, data: g.data });
      });
      if (!failure) {
        for (const u of part) markUpdated(u.p, u.id, u.labels);
        continue;
      }
      for (const u of part) {
        const one = await attempt(async () => {
          await delegate.update({ where: { id: u.id }, data: u.data });
        });
        if (one) errors.add(u.p.row, null, one);
        else markUpdated(u.p, u.id, u.labels);
      }
    }
    for (const part of chunks(batch, BATCH)) {
      const failure = await attempt(async () => {
        await delegate.createMany({ data: part.map((b) => b.data) });
      });
      if (!failure) {
        for (const { p, data } of part) markCreated(p, data.id as string);
        continue;
      }
      for (const { p, data } of part) {
        const one = await attempt(async () => {
          await delegate.create({ data });
        });
        if (one) errors.add(p.row, null, one);
        else markCreated(p, data.id as string);
      }
    }

    for (const part of chunks(events, 1000)) await tx.timelineEvent.createMany({ data: part });
  }
}
