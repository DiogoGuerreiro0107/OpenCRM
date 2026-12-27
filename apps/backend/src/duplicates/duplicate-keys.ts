import { fold } from "../products/catalog/catalog-format";
import { MIN_PHONE_DIGITS, normalizePhone, normalizeTaxId } from "../leads/lead-conversion";

/**
 * Procura de duplicados (Fase 9k2, docs/plano-fase-9-extras.md): as chaves de cada registo e os grupos. Código puro,
 * sem base de dados: o serviço lê as colunas e entrega aqui.
 */
export type DuplicateType = "companies" | "contacts" | "leads";
export type KeyKind = "taxId" | "name" | "email" | "phone";

export interface KeyedRecord {
  id: string;
  keys: Array<{ kind: KeyKind; value: string }>;
}

export interface DuplicateGroup {
  ids: string[];
  /** Porque é que estão juntos: a chave, o valor normalizado e os registos que a partilham (só os do grupo). */
  reasons: Array<{ kind: KeyKind; value: string; ids: string[] }>;
}

/**
 * Uma chave partilhada por mais registos do que isto não é sinal de duplicado (a central telefónica de uma empresa
 * com 300 contactos, um «geral@» de grupo): fica de fora.
 */
export const MAX_SHARED = 25;

const LEGAL_FORMS = /\s(lda|limitada|unipessoal|sociedade unipessoal|s a|sa|crl|slu|sl|ltd|inc)$/;

/** O nome para comparar: sem acentos, maiúsculas, pontuação nem a forma jurídica no fim («Lda», «S.A.»). */
export function nameKey(name: string | null | undefined): string {
  let key = fold(name ?? "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // A forma jurídica só sai depois de um espaço: «Lda» sozinho fica como está.
  while (LEGAL_FORMS.test(key)) key = key.replace(LEGAL_FORMS, "").trim();
  return key;
}

export const emailKey = (email: string | null | undefined) => (email ?? "").trim().toLowerCase();

export function phoneKey(phone: string | null | undefined): string {
  const p = normalizePhone(phone);
  return p.length >= MIN_PHONE_DIGITS ? p : "";
}

const push = (keys: KeyedRecord["keys"], kind: KeyKind, value: string) => {
  if (value && !keys.some((k) => k.kind === kind && k.value === value)) keys.push({ kind, value });
};

export function companyKeys(c: { id: string; name: string; taxId: string | null; email: string | null; phone: string | null }): KeyedRecord {
  const keys: KeyedRecord["keys"] = [];
  push(keys, "taxId", normalizeTaxId(c.taxId));
  push(keys, "name", nameKey(c.name));
  push(keys, "email", emailKey(c.email));
  push(keys, "phone", phoneKey(c.phone));
  return { id: c.id, keys };
}

/** Contactos: o nome só conta dentro da mesma empresa («Ana Silva» sem empresa não diz nada). */
export function contactKeys(c: { id: string; name: string; email: string | null; phone: string | null; mobilePhone: string | null; companyId: string | null }): KeyedRecord {
  const keys: KeyedRecord["keys"] = [];
  push(keys, "email", emailKey(c.email));
  push(keys, "phone", phoneKey(c.phone));
  push(keys, "phone", phoneKey(c.mobilePhone));
  const name = nameKey(c.name);
  if (c.companyId && name) push(keys, "name", `${name}|${c.companyId}`);
  return { id: c.id, keys };
}

export function leadKeys(l: { id: string; email: string | null; phone: string | null; taxId: string | null }): KeyedRecord {
  const keys: KeyedRecord["keys"] = [];
  push(keys, "email", emailKey(l.email));
  push(keys, "phone", phoneKey(l.phone));
  push(keys, "taxId", normalizeTaxId(l.taxId));
  return { id: l.id, keys };
}

/** A chave de um par, pela ordem dos ids (a mesma do CHECK da tabela). */
export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Os grupos: os registos ligados por qualquer chave (A e B pelo NIF, B e C pelo email: A, B e C), menos os pares
 * marcados como «não são duplicados». Grupos e registos pela ordem de entrada.
 */
export function groupDuplicates(records: KeyedRecord[], dismissed: Set<string>): DuplicateGroup[] {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    while (parent.get(x) !== r) {
      const next = parent.get(x)!;
      parent.set(x, r);
      x = next;
    }
    return r;
  };
  for (const r of records) parent.set(r.id, r.id);

  const buckets = new Map<string, { kind: KeyKind; value: string; ids: string[] }>();
  for (const r of records)
    for (const k of r.keys) {
      const id = `${k.kind}:${k.value}`;
      const b = buckets.get(id) ?? { kind: k.kind, value: k.value, ids: [] };
      if (!b.ids.includes(r.id)) b.ids.push(r.id);
      buckets.set(id, b);
    }

  // As arestas de cada chave, sem os pares ignorados.
  const edges = new Map<string, Array<[string, string]>>();
  for (const [id, b] of buckets) {
    if (b.ids.length < 2 || b.ids.length > MAX_SHARED) continue;
    const list: Array<[string, string]> = [];
    for (let i = 0; i < b.ids.length; i++)
      for (let j = i + 1; j < b.ids.length; j++) if (!dismissed.has(pairKey(b.ids[i], b.ids[j]))) list.push([b.ids[i], b.ids[j]]);
    if (list.length === 0) continue;
    edges.set(id, list);
    for (const [a, c] of list) parent.set(find(a), find(c));
  }

  const order = new Map(records.map((r, i) => [r.id, i]));
  const groups = new Map<string, DuplicateGroup>();
  for (const r of records) {
    const root = find(r.id);
    const g = groups.get(root) ?? { ids: [], reasons: [] };
    g.ids.push(r.id);
    groups.set(root, g);
  }
  for (const [id, list] of edges) {
    const b = buckets.get(id)!;
    const linked = new Set(list.flat());
    const g = groups.get(find(list[0][0]))!;
    g.reasons.push({ kind: b.kind, value: b.value, ids: b.ids.filter((x) => linked.has(x)).sort((x, y) => order.get(x)! - order.get(y)!) });
  }
  return [...groups.values()].filter((g) => g.ids.length > 1);
}
