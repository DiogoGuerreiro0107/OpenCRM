import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { LeadKind, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { RealtimeService } from "../realtime/realtime.service";
import { WebhooksService } from "../webhooks/webhooks.service";
import { ModulesService } from "../modules/modules.service";
import { ComputedFieldsService, execOf } from "../field-rules/computed-fields.service";
import { customFieldRules, fromValueColumns } from "../custom-fields/custom-field-values";
import { foldSearch } from "../common/search-text";
import { assertKindAllowed, leadModeFrom } from "../leads/lead-mode";
import { normalizePhone, normalizeTaxId } from "../leads/lead-conversion";
import { companyKeys, contactKeys, DuplicateGroup, DuplicateType, groupDuplicates, KeyedRecord, KeyKind, leadKeys, pairKey } from "./duplicate-keys";
import { JOINED_FIELDS, MERGE_MAP, MergeEntity, MergeField } from "./merge-map";
import { ScopesService } from "../auth/scopes.service";
import { Viewer } from "../auth/read-scopes";

/** No máximo, quantos registos se juntam de uma vez (o que fica e os que desaparecem). */
export const MAX_MERGE = 10;
const PAGE = 50;
const NOT_FOUND: Record<DuplicateType, string> = { companies: "Empresa não encontrada", contacts: "Contacto não encontrado", leads: "Lead não encontrada" };
const TX_TIMEOUT = 120_000;

type Row = Record<string, unknown> & { id: string; name: string; createdAt: Date };

export interface GroupRecord {
  id: string;
  name: string;
  detail: string[];
  createdAt: string;
}

const KEY_LABEL: Record<KeyKind, string> = { taxId: "o mesmo NIF", name: "o mesmo nome", email: "o mesmo email", phone: "o mesmo telefone" };

const isEmpty = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");
const same = (a: unknown, b: unknown) => {
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  if (Prisma.Decimal.isDecimal(a) || Prisma.Decimal.isDecimal(b)) return String(a) === String(b);
  return (a ?? null) === (b ?? null);
};

/**
 * O mesmo valor escrito de outra maneira não é um valor que se perde: o NIF, o email e os telefones comparam-se como
 * nas chaves («PT 509 999 990» = «509999990»).
 */
const NORMALIZE: Record<string, (v: string) => string> = { taxId: normalizeTaxId, email: (v) => v.trim().toLowerCase(), phone: normalizePhone, mobilePhone: normalizePhone };
const sameValue = (key: string, a: string, b: string) => a === b || (!!NORMALIZE[key] && NORMALIZE[key](a) !== "" && NORMALIZE[key](a) === NORMALIZE[key](b));

/** Para mostrar e comparar um valor de campo personalizado. */
const customDisplay = (v: unknown): string | null => {
  if (v === null || v === undefined || v === "") return null;
  if (Array.isArray(v)) return v.length ? v.map(String).join(", ") : null;
  if (typeof v === "boolean") return v ? "Sim" : "Não";
  return String(v);
};

/**
 * Duplicados (Fase 9k2, docs/plano-fase-9-extras.md): encontrar os registos repetidos e juntá-los num só. A junção
 * muda tudo o que aponta para os que desaparecem (o `MERGE_MAP`, verificado contra o modelo do Prisma) e apaga-os, numa
 * transação.
 */
@Injectable()
export class DuplicatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly webhooks: WebhooksService,
    private readonly modules: ModulesService,
    private readonly computed: ComputedFieldsService,
    private readonly scopes: ScopesService,
  ) {}

  /** Só se compara, junta ou marca o que quem pede vê (Fase 10b1: as leads têm âmbito). Fora dele: `404`. */
  private async assertVisible(type: DuplicateType, ids: string[], viewer?: Viewer) {
    for (const id of ids) await this.scopes.assertVisible(viewer, MERGE_MAP[type].entityType, id, NOT_FOUND[type]);
  }

  // ---------- Encontrar ----------

  /** As colunas das chaves e do resumo, de todos os registos do tipo (as leads convertidas e os anonimizados ficam de fora). */
  private async keyed(type: DuplicateType, viewer?: Viewer): Promise<{ records: KeyedRecord[]; summary: Map<string, GroupRecord> }> {
    const summary = new Map<string, GroupRecord>();
    const order = { orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }] };
    if (type === "companies") {
      const rows = await this.prisma.company.findMany({ select: { id: true, name: true, taxId: true, email: true, phone: true, city: true, createdAt: true }, ...order });
      for (const r of rows) summary.set(r.id, { id: r.id, name: r.name, detail: [r.taxId, r.email, r.phone, r.city].filter((x): x is string => !!x), createdAt: r.createdAt.toISOString() });
      return { records: rows.map(companyKeys), summary };
    }
    if (type === "contacts") {
      const rows = await this.prisma.contact.findMany({
        where: { anonymizedAt: null },
        select: { id: true, name: true, email: true, phone: true, mobilePhone: true, companyId: true, createdAt: true, company: { select: { name: true } } },
        ...order,
      });
      for (const r of rows)
        summary.set(r.id, { id: r.id, name: r.name, detail: [r.company?.name, r.email, r.phone, r.mobilePhone].filter((x): x is string => !!x), createdAt: r.createdAt.toISOString() });
      return { records: rows.map(contactKeys), summary };
    }
    const rows = await this.prisma.lead.findMany({
      where: { AND: [{ status: { not: "CONVERTIDO" }, anonymizedAt: null }, await this.scopes.leadWhere(viewer)] },
      select: { id: true, name: true, companyName: true, email: true, phone: true, taxId: true, createdAt: true },
      ...order,
    });
    for (const r of rows) summary.set(r.id, { id: r.id, name: r.name, detail: [r.companyName, r.taxId, r.email, r.phone].filter((x): x is string => !!x), createdAt: r.createdAt.toISOString() });
    return { records: rows.map(leadKeys), summary };
  }

  private async dismissedPairs(type: DuplicateType) {
    const rows = await this.prisma.duplicateDismissal.findMany({ where: { type: MERGE_MAP[type].entityType }, select: { aId: true, bId: true } });
    return new Set(rows.map((r) => pairKey(r.aId, r.bId)));
  }

  /** O motivo, para ler: «o mesmo NIF: 509999990»; o nome mostra-se como está no primeiro registo. */
  private reasonText(reason: DuplicateGroup["reasons"][number], summary: Map<string, GroupRecord>) {
    const value = reason.kind === "name" ? (summary.get(reason.ids[0])?.name ?? reason.value) : reason.value;
    return { kind: reason.kind, label: `${KEY_LABEL[reason.kind]}: ${value}`, ids: reason.ids };
  }

  /** Os grupos, pelo nome do primeiro registo, com pesquisa (em qualquer registo do grupo) e páginas. */
  async list(type: DuplicateType, query: { search?: string; cursor?: string }, viewer?: Viewer) {
    const { records, summary } = await this.keyed(type, viewer);
    const groups = groupDuplicates(records, await this.dismissedPairs(type));
    const term = foldSearch(query.search ?? "").trim();
    const view = groups
      .map((g) => ({ records: g.ids.map((id) => summary.get(id)!), reasons: g.reasons.map((r) => this.reasonText(r, summary)) }))
      .filter((g) => !term || g.records.some((r) => foldSearch(`${r.name} ${r.detail.join(" ")}`).includes(term)))
      .sort((a, b) => foldSearch(a.records[0].name).localeCompare(foldSearch(b.records[0].name), "pt") || a.records[0].id.localeCompare(b.records[0].id));
    const start = Math.max(0, Number.parseInt(query.cursor ?? "0", 10) || 0);
    const page = view.slice(start, start + PAGE);
    return { total: view.length, items: page, nextCursor: start + PAGE < view.length ? String(start + PAGE) : null };
  }

  /** «Não são duplicados»: todos os pares dos registos dados deixam de aparecer juntos. */
  async dismiss(type: DuplicateType, ids: string[], actorId: string, viewer?: Viewer) {
    const unique = [...new Set(ids)];
    if (unique.length < 2) throw new BadRequestException("Indica pelo menos dois registos");
    await this.assertVisible(type, unique, viewer);
    await this.load(type, unique, this.prisma);
    const data: Prisma.DuplicateDismissalCreateManyInput[] = [];
    for (let i = 0; i < unique.length; i++)
      for (let j = i + 1; j < unique.length; j++) {
        const [aId, bId] = pairKey(unique[i], unique[j]).split("|");
        data.push({ type: MERGE_MAP[type].entityType, aId, bId, byId: actorId });
      }
    const { count } = await this.prisma.duplicateDismissal.createMany({ data, skipDuplicates: true });
    return { pairs: count };
  }

  // ---------- Comparar ----------

  /** Os registos, pela ordem pedida; 404 se faltar algum; as leads convertidas recusam-se. */
  private async load(type: DuplicateType, ids: string[], client: Prisma.TransactionClient | PrismaService): Promise<Row[]> {
    const model = MERGE_MAP[type].model;
    const rows = (await (client as unknown as Record<string, { findMany(a: unknown): Promise<Row[]> }>)[model.charAt(0).toLowerCase() + model.slice(1)].findMany({
      where: { id: { in: ids } },
    })) as Row[];
    const byId = new Map(rows.map((r) => [r.id, r]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) throw new NotFoundException(NOT_FOUND[type]);
    if (type === "leads" && rows.some((r) => r.status === "CONVERTIDO")) throw new BadRequestException("As leads convertidas não se juntam (já são empresa, contacto e negócio)");
    // Fase 10c2: os anonimizados ficam como estão.
    if (rows.some((r) => r.anonymizedAt)) throw new BadRequestException("Os registos anonimizados não se juntam");
    return ids.map((id) => byId.get(id)!);
  }

  private customFields(entity: MergeEntity) {
    return this.prisma.customField
      .findMany({ where: { entityType: entity.entityType, scopeId: "" }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }] })
      .then((all) => all.filter((f) => !customFieldRules(f).computeFormula));
  }

  /** Nomes dos utilizadores, empresas, contactos e listas de preços referidos, para mostrar. */
  private async names(entity: MergeEntity, rows: Row[]) {
    const ids = (kind: MergeField["kind"]) => [...new Set(entity.fields.filter((f) => f.kind === kind).flatMap((f) => rows.map((r) => r[f.key]).filter((v): v is string => typeof v === "string")))];
    const [users, companies, contacts, lists] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: ids("user") } }, select: { id: true, name: true } }),
      this.prisma.company.findMany({ where: { id: { in: ids("company") } }, select: { id: true, name: true } }),
      this.prisma.contact.findMany({ where: { id: { in: ids("contact") } }, select: { id: true, name: true } }),
      this.prisma.priceList.findMany({ where: { id: { in: ids("priceList") } }, select: { id: true, name: true } }),
    ]);
    return new Map([...users, ...companies, ...contacts, ...lists].map((x) => [x.id, x.name]));
  }

  private display(field: MergeField, value: unknown, names: Map<string, string>): string | null {
    if (isEmpty(value)) return null;
    if (field.kind === "bool") return value ? "Sim" : "Não";
    if (field.kind === "enum") return field.options?.[String(value)] ?? String(value);
    if (field.kind === "date") return (value as Date).toISOString().slice(0, 10);
    if (field.kind === "user" || field.kind === "company" || field.kind === "contact" || field.kind === "priceList") return names.get(String(value)) ?? String(value);
    return String(value);
  }

  /** Quantos registos apontam para cada um (por tabela). */
  private async counts(entity: MergeEntity, ids: string[], client: Prisma.TransactionClient | PrismaService) {
    const out = new Map<string, Map<string, number>>(ids.map((id) => [id, new Map()]));
    for (const ref of entity.refs) {
      if (ref.notMoved) continue;
      const rows = await client.$queryRawUnsafe<Array<{ id: string; n: bigint }>>(
        `SELECT "${ref.column}" AS id, count(*) AS n FROM "${ref.table}" WHERE "${ref.column}" = ANY($1::text[]) GROUP BY 1`,
        ids,
      );
      for (const r of rows) out.get(r.id)!.set(`${ref.table}.${ref.column}`, Number(r.n));
    }
    const timeline = await client.$queryRawUnsafe<Array<{ id: string; n: bigint }>>(
      `SELECT "entityId" AS id, count(*) AS n FROM "TimelineEvent" WHERE "entityType" = '${entity.entityType}' AND "entityId" = ANY($1::text[]) GROUP BY 1`,
      ids,
    );
    for (const r of timeline) out.get(r.id)!.set("TimelineEvent", Number(r.n));
    return out;
  }

  private linkedText(entity: MergeEntity, counts: Map<string, number>) {
    const parts = entity.refs
      .map((ref) => ({ ref, n: counts.get(`${ref.table}.${ref.column}`) ?? 0 }))
      .filter((x) => x.n > 0)
      .map(({ ref, n }) => `${n} ${n === 1 ? ref.one : ref.many}`);
    const events = counts.get("TimelineEvent") ?? 0;
    if (events > 0) parts.push(`${events} ${events === 1 ? "evento na timeline" : "eventos na timeline"}`);
    return parts;
  }

  /** Os registos lado a lado: cada campo com o valor de cada um, os personalizados e o que está ligado a cada um. */
  async compare(type: DuplicateType, ids: string[], viewer?: Viewer) {
    const unique = [...new Set(ids)];
    if (unique.length < 2 || unique.length > MAX_MERGE) throw new BadRequestException(`Escolhe entre 2 e ${MAX_MERGE} registos`);
    await this.assertVisible(type, unique, viewer);
    const entity = MERGE_MAP[type];
    const rows = await this.load(type, unique, this.prisma);
    const [names, custom, counts] = await Promise.all([this.names(entity, rows), this.customFields(entity), this.counts(entity, unique, this.prisma)]);
    const values = await this.prisma.customFieldValue.findMany({ where: { entityType: entity.entityType, entityId: { in: unique }, customFieldId: { in: custom.map((f) => f.id) } } });
    const fields = entity.fields.map((f) => {
      const vals = rows.map((r) => ({ id: r.id, display: this.display(f, r[f.key], names) }));
      return { key: f.key, label: f.label, values: vals, differs: new Set(vals.map((v) => v.display)).size > 1, joined: JOINED_FIELDS.has(f.key) };
    });
    for (const f of custom) {
      const vals = rows.map((r) => {
        const v = values.find((x) => x.customFieldId === f.id && x.entityId === r.id);
        return { id: r.id, display: v ? customDisplay(fromValueColumns(f.fieldType, v)) : null };
      });
      fields.push({ key: `custom:${f.id}`, label: f.fieldLabel, values: vals, differs: new Set(vals.map((v) => v.display)).size > 1, joined: false });
    }
    return {
      records: rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.createdAt.toISOString(), linked: this.linkedText(entity, counts.get(r.id)!) })),
      fields,
    };
  }

  // ---------- Juntar ----------

  async merge(
    type: DuplicateType,
    input: { targetId: string; sourceIds: string[]; values?: Record<string, string> },
    ctx: { actorId: string; ip: string | null; viewer?: Viewer },
  ) {
    const entity = MERGE_MAP[type];
    const sourceIds = [...new Set(input.sourceIds)];
    if (sourceIds.length === 0) throw new BadRequestException("Escolhe pelo menos um registo para juntar");
    if (sourceIds.includes(input.targetId)) throw new BadRequestException("O registo que fica não pode estar também nos que desaparecem");
    if (sourceIds.length + 1 > MAX_MERGE) throw new BadRequestException(`No máximo ${MAX_MERGE} registos de cada vez`);
    const all = [input.targetId, ...sourceIds];
    await this.assertVisible(type, all, ctx.viewer);
    const custom = await this.customFields(entity);
    const choices = input.values ?? {};
    for (const [key, from] of Object.entries(choices)) {
      const known = entity.fields.some((f) => f.key === key) || custom.some((f) => `custom:${f.id}` === key);
      if (!known) throw new BadRequestException(`Campo desconhecido: ${key}`);
      if (!all.includes(from)) throw new BadRequestException(`O valor de «${key}» tem de vir de um dos registos a juntar`);
    }

    const table = `"${entity.model}"`;
    const outcome = await this.prisma.$transaction(
      async (tx) => {
        // Ninguém mexe nestes registos até ao fim.
        await tx.$queryRawUnsafe(`SELECT id FROM ${table} WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE`, all);
        const rows = await this.load(type, all, tx);
        const target = rows[0];
        const sources = rows.slice(1);
        const names = await this.names(entity, rows);

        // Os campos: o escolhido; sem escolha, o do que fica ou (vazio) o primeiro preenchido; as observações juntam-se.
        const data: Record<string, unknown> = {};
        const discarded: string[] = [];
        for (const f of entity.fields) {
          let value: unknown;
          if (choices[f.key]) value = rows.find((r) => r.id === choices[f.key])![f.key];
          else if (JOINED_FIELDS.has(f.key)) {
            const parts: string[] = [];
            for (const r of rows) {
              const t = typeof r[f.key] === "string" ? (r[f.key] as string).trim() : "";
              if (t && !parts.includes(t)) parts.push(t);
            }
            value = parts.length ? parts.join("\n\n") : target[f.key];
          } else value = isEmpty(target[f.key]) ? (sources.map((r) => r[f.key]).find((v) => !isEmpty(v)) ?? target[f.key]) : target[f.key];
          // As compras e as devoluções passam para o que fica: tem de ser fornecedor.
          if (f.key === "isSupplier" && rows.some((r) => r.isSupplier === true)) value = true;
          if (!same(value, target[f.key])) data[f.key] = value;
          if (JOINED_FIELDS.has(f.key) && !choices[f.key]) continue;
          const kept = this.display(f, value, names);
          for (const r of rows) {
            // Num sim/não, só o «Sim» que não ficou é informação (um «Não» a menos não se perde).
            if (f.kind === "bool" && r[f.key] !== true) continue;
            const d = this.display(f, r[f.key], names);
            if (d !== null && !(kept !== null && sameValue(f.key, d, kept)) && !discarded.includes(`${f.label}: ${d}`)) discarded.push(`${f.label}: ${d}`);
          }
        }
        if (type === "leads") assertKindAllowed(leadModeFrom(this.modules.getOptions("leads")), ((data.kind ?? target.kind) as LeadKind) ?? "COMPANY");

        // Os personalizados: o escolhido ou, sem escolha, o do que fica ou o primeiro preenchido.
        const stored = await tx.customFieldValue.findMany({ where: { entityType: entity.entityType, entityId: { in: all } } });
        for (const f of custom) {
          const of = (id: string) => stored.find((v) => v.customFieldId === f.id && v.entityId === id);
          const chosen = choices[`custom:${f.id}`];
          const fromId = chosen ?? (of(target.id) ? target.id : (sources.find((s) => of(s.id))?.id ?? target.id));
          const keep = of(fromId);
          const kept = keep ? customDisplay(fromValueColumns(f.fieldType, keep)) : null;
          for (const r of rows) {
            const v = of(r.id);
            const d = v ? customDisplay(fromValueColumns(f.fieldType, v)) : null;
            if (d !== null && d !== kept && !discarded.includes(`${f.fieldLabel}: ${d}`)) discarded.push(`${f.fieldLabel}: ${d}`);
          }
          if (fromId === target.id) continue;
          const current = of(target.id);
          if (current) await tx.customFieldValue.delete({ where: { id: current.id } });
          if (keep) await tx.customFieldValue.update({ where: { id: keep.id }, data: { entityId: target.id } });
        }
        // Os valores que sobram dos que desaparecem (e os calculados deles) vão-se.
        await tx.customFieldValue.deleteMany({ where: { entityType: entity.entityType, entityId: { in: sourceIds } } });

        // Tudo o que apontava para os que desaparecem passa para o que fica.
        const moved = new Map<string, number>();
        for (const ref of entity.refs) {
          if (ref.table === "ProductSupplier" || ref.notMoved) continue;
          const n = await tx.$executeRawUnsafe(`UPDATE "${ref.table}" SET "${ref.column}" = $1 WHERE "${ref.column}" = ANY($2::text[])`, target.id, sourceIds);
          if (n > 0) moved.set(`${ref.table}.${ref.column}`, n);
        }
        if (entity.refs.some((r) => r.table === "ProductSupplier")) {
          const n = await this.moveProductSuppliers(tx, target.id, sourceIds);
          if (n > 0) moved.set("ProductSupplier.companyId", n);
        }
        const events = await tx.$executeRawUnsafe(
          `UPDATE "TimelineEvent" SET "entityId" = $1 WHERE "entityType" = '${entity.entityType}' AND "entityId" = ANY($2::text[])`,
          target.id,
          sourceIds,
        );
        await tx.$executeRawUnsafe(`UPDATE "AutomationRun" SET "entityId" = $1 WHERE "entityType" = '${entity.entityType}' AND "entityId" = ANY($2::text[])`, target.id, sourceIds);
        // As notificações sobre o registo (Fase 10a; ex.: «Notificar» numa automação das leads) passam a apontar para o que fica.
        await tx.$executeRawUnsafe(`UPDATE "Notification" SET "entityId" = $1 WHERE "entityType" = '${entity.entityType}' AND "entityId" = ANY($2::text[])`, target.id, sourceIds);
        for (const sourceId of sourceIds) {
          // Uma ligação por sistema externo: se o que fica já tem, a do que desaparece vai-se.
          await tx.$executeRawUnsafe(
            `DELETE FROM "ExternalLink" s WHERE s."entityType" = '${entity.linkType}' AND s."entityId" = $2
               AND EXISTS (SELECT 1 FROM "ExternalLink" t WHERE t."entityType" = s."entityType" AND t."entityId" = $1 AND t.provider = s.provider)`,
            target.id,
            sourceId,
          );
          await tx.$executeRawUnsafe(`UPDATE "ExternalLink" SET "entityId" = $1 WHERE "entityType" = '${entity.linkType}' AND "entityId" = $2`, target.id, sourceId);
        }
        await tx.duplicateDismissal.deleteMany({ where: { type: entity.entityType, OR: [{ aId: { in: sourceIds } }, { bId: { in: sourceIds } }] } });

        // O que fica recebe os campos escolhidos (pelas regras dos campos) e os outros apagam-se.
        if (Object.keys(data).length > 0) await (tx as unknown as Record<string, { update(a: unknown): Promise<unknown> }>)[this.delegate(entity)].update({ where: { id: target.id }, data });
        await (tx as unknown as Record<string, { deleteMany(a: unknown): Promise<unknown> }>)[this.delegate(entity)].deleteMany({ where: { id: { in: sourceIds } } });
        if (this.computed.has(entity.entityType)) await this.computed.recompute(entity.entityType, [target.id], "all", execOf(tx));

        // A timeline do que fica conta a junção; o que não ficou fica escrito.
        const linked: string[] = [];
        for (const ref of entity.refs) {
          const n = moved.get(`${ref.table}.${ref.column}`) ?? 0;
          if (n > 0) linked.push(`${n} ${n === 1 ? ref.one : ref.many}`);
        }
        if (events > 0) linked.push(`${events} ${events === 1 ? "evento na timeline" : "eventos na timeline"}`);
        const joinedNames = sources.map((s) => `«${s.name}»`).join(", ");
        const description = [
          `${sources.length === 1 ? "Juntou-se" : "Juntaram-se"} ${joinedNames} a este registo.`,
          linked.length ? `Passaram para aqui: ${linked.join(", ")}.` : null,
          discarded.length ? `Valores que não ficaram: ${discarded.join("; ")}.` : null,
        ]
          .filter(Boolean)
          .join(" ");
        await tx.timelineEvent.create({
          data: { entityType: entity.entityType, entityId: target.id, type: "SYSTEM", description, userId: ctx.actorId, metadata: { merged: sources.map((s) => ({ id: s.id, name: s.name })) } },
        });
        return { target, sources, moved, linked };
      },
      { timeout: TX_TIMEOUT, maxWait: 10_000 },
    );

    await this.audit.record({
      action: `${entity.linkType}.merged`,
      actorId: ctx.actorId,
      targetType: entity.linkType,
      targetId: input.targetId,
      metadata: { name: outcome.target.name, merged: outcome.sources.map((s) => ({ id: s.id, name: s.name })), moved: Object.fromEntries(outcome.moved) },
      ip: ctx.ip,
    });
    const resources = new Set<string>([entity.area, "timeline"]);
    for (const ref of entity.refs) if (outcome.moved.has(`${ref.table}.${ref.column}`) && ref.resource) resources.add(ref.resource);
    for (const r of resources) this.realtime.emit(r, "updated");
    this.webhooks.trigger(`${entity.linkType}.merged`, { [`${entity.linkType}Id`]: input.targetId, mergedIds: sourceIds });
    return { id: input.targetId, removed: sourceIds, linked: outcome.linked };
  }

  private delegate(entity: MergeEntity) {
    return entity.model.charAt(0).toLowerCase() + entity.model.slice(1);
  }

  /**
   * Os produtos dos fornecedores que desaparecem passam para o que fica. O mesmo produto nos dois: fica a linha do que
   * fica, completada com o código e o custo da outra, e com a marca de preferido se a outra a tinha. Um a um, para dois
   * que desaparecem com o mesmo produto também darem certo.
   */
  private async moveProductSuppliers(tx: Prisma.TransactionClient, targetId: string, sourceIds: string[]) {
    let total = 0;
    for (const sourceId of sourceIds) {
      await tx.$executeRawUnsafe(
        `UPDATE "ProductSupplier" t SET "supplierSku" = COALESCE(t."supplierSku", s."supplierSku"), "costPrice" = COALESCE(t."costPrice", s."costPrice"), "updatedAt" = now()
           FROM "ProductSupplier" s WHERE t."companyId" = $1 AND s."companyId" = $2 AND s."productId" = t."productId"`,
        targetId,
        sourceId,
      );
      const gone = await tx.$queryRawUnsafe<Array<{ productId: string; preferredFor: string | null }>>(
        `DELETE FROM "ProductSupplier" s USING "ProductSupplier" t
           WHERE s."companyId" = $2 AND t."companyId" = $1 AND s."productId" = t."productId"
           RETURNING s."productId", s."preferredFor"`,
        targetId,
        sourceId,
      );
      const preferred = gone.filter((g) => g.preferredFor !== null).map((g) => g.productId);
      if (preferred.length)
        await tx.$executeRawUnsafe(
          `UPDATE "ProductSupplier" SET "preferredFor" = "productId", "updatedAt" = now() WHERE "companyId" = $1 AND "productId" = ANY($2::text[]) AND "preferredFor" IS NULL`,
          targetId,
          preferred,
        );
      total += gone.length;
      total += await tx.$executeRawUnsafe(`UPDATE "ProductSupplier" SET "companyId" = $1, "updatedAt" = now() WHERE "companyId" = $2`, targetId, sourceId);
    }
    return total;
  }
}
