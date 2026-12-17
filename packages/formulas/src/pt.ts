/**
 * Transformações e validações portuguesas (Fase F1, passadas para o motor no F2a). Funções puras: as regras do modo
 * fácil (backend, field-rules.ts) e as funções das fórmulas usam estas mesmas, para darem sempre o mesmo resultado.
 */

/** Partículas dos nomes portugueses: em minúsculas, exceto no início. */
const NAME_PARTICLES = new Set(["de", "da", "do", "das", "dos", "e"]);
const COMPANY_SUFFIXES: Record<string, string> = {
  lda: "Lda.",
  "lda.": "Lda.",
  ldª: "Lda.",
  sa: "S.A.",
  "s.a.": "S.A.",
  "s.a": "S.A.",
  unipessoal: "Unipessoal",
  cia: "Cia.",
  "cia.": "Cia.",
  crl: "CRL",
  "c.r.l.": "CRL",
};

const capitalize = (word: string) => (word ? word.charAt(0).toLocaleUpperCase("pt-PT") + word.slice(1).toLocaleLowerCase("pt-PT") : word);
const letters = (word: string) => word.replace(/[^\p{L}]/gu, "");

/** Uma palavra (sem espaços) em «Iniciais»: as partes ligadas por hífen também levam maiúscula. */
function titleWord(word: string, index: number, company: boolean): string {
  const lower = word.toLocaleLowerCase("pt-PT");
  if (company && COMPANY_SUFFIXES[lower]) return COMPANY_SUFFIXES[lower];
  if (index > 0 && NAME_PARTICLES.has(lower)) return lower;
  // Siglas (só no nome de empresa): até 4 letras, escritas todas em maiúsculas.
  const only = letters(word);
  if (company && only.length >= 2 && only.length <= 4 && only === only.toLocaleUpperCase("pt-PT") && only !== only.toLocaleLowerCase("pt-PT")) return word;
  // «d'Oliveira»: a partícula colada fica em minúsculas (não no início).
  const elided = /^(d)['’](.+)$/i.exec(word);
  if (elided && index > 0) return `d'${titleWord(elided[2], 0, false)}`;
  return word
    .split("-")
    .map((part) => capitalize(part))
    .join("-");
}

/** «Iniciais Maiúsculas» (com as partículas em minúsculas); `company` = nome de empresa (Lda., S.A., siglas). */
export function titleCase(text: string, company: boolean): string {
  let index = 0;
  return text
    .split(/(\s+)/)
    .map((piece) => (/^\s+$/.test(piece) || piece === "" ? piece : titleWord(piece, index++, company)))
    .join("");
}

export const upperCase = (text: string) => text.toLocaleUpperCase("pt-PT");
export const lowerCase = (text: string) => text.toLocaleLowerCase("pt-PT");
export const firstUpper = (text: string) => text.replace(/^(\s*)(\p{L})/u, (_m, space: string, ch: string) => space + ch.toLocaleUpperCase("pt-PT"));
export const sentences = (text: string) =>
  text.replace(/(^\s*|[.!?]\s+|\n\s*)(\p{L})/gu, (_m, lead: string, ch: string) => lead + ch.toLocaleUpperCase("pt-PT"));
export const withoutAccents = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");
export const collapseSpaces = (text: string) => text.replace(/\s+/g, " ");

// Formatos portugueses. `normalize*` devolve o valor no formato, ou `null` se não couber.
export function nifValid(nif: string): boolean {
  if (!/^\d{9}$/.test(nif)) return false;
  const sum = [...nif.slice(0, 8)].reduce((acc, d, i) => acc + Number(d) * (9 - i), 0);
  const check = 11 - (sum % 11);
  return (check >= 10 ? 0 : check) === Number(nif[8]);
}
export const normalizeNif = (v: string) => {
  const compact = v.replace(/[\s.\-]/g, "").replace(/^PT/i, "");
  return /^\d{9}$/.test(compact) ? compact : null;
};
export const normalizePostalCode = (v: string) => {
  const digits = v.replace(/\D/g, "");
  return digits.length === 7 && /^[\d\s\-]+$/.test(v) ? `${digits.slice(0, 4)}-${digits.slice(4)}` : null;
};
export const postalCodeValid = (v: string) => /^\d{4}-\d{3}$/.test(v);
export const ibanCompact = (v: string) => v.replace(/[\s\-]/g, "").toUpperCase();
export function ibanValid(compact: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(compact)) return false;
  const rearranged = compact.slice(4) + compact.slice(0, 4);
  const digits = rearranged.replace(/[A-Z]/g, (ch) => String(ch.charCodeAt(0) - 55));
  let rest = 0;
  for (const d of digits) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}
export const normalizeIban = (v: string) => {
  const compact = ibanCompact(v);
  return /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(compact) ? compact.replace(/(.{4})(?=.)/g, "$1 ") : null;
};
export const normalizePlate = (v: string) => {
  const compact = v.replace(/[\s.\-]/g, "").toUpperCase();
  return /^[A-Z0-9]{6}$/.test(compact) ? `${compact.slice(0, 2)}-${compact.slice(2, 4)}-${compact.slice(4)}` : null;
};
const PLATE = /^([A-Z]{2}|\d{2})-([A-Z]{2}|\d{2})-([A-Z]{2}|\d{2})$/;
export const plateValid = (v: string) => PLATE.test(v) && /[A-Z]{2}/.test(v) && /\d{2}/.test(v);

const slotFits = (slot: string, ch: string) => (slot === "9" ? /\d/.test(ch) : slot === "A" ? /\p{L}/u.test(ch) : /[\p{L}\d]/u.test(ch));
/** Uma máscara serve se tiver pelo menos um 9 (dígito), A (letra) ou # (letra ou dígito). */
export const maskUsable = (mask: string) => /[9A#]/.test(mask);
/** Encaixa os caracteres escritos na máscara; os literais da máscara que vierem escritos consomem-se. */
export function normalizeMask(value: string, mask: string): string | null {
  const input = [...value].filter((ch) => /[\p{L}\d]/u.test(ch));
  let i = 0;
  let out = "";
  for (const m of mask) {
    if (m === "9" || m === "A" || m === "#") {
      if (i >= input.length || !slotFits(m, input[i])) return null;
      out += input[i++];
    } else {
      out += m;
      if (/[\p{L}\d]/u.test(m) && i < input.length && input[i].toLocaleUpperCase("pt-PT") === m.toLocaleUpperCase("pt-PT")) i++;
    }
  }
  return i === input.length ? out : null;
}
export function maskValid(value: string, mask: string): boolean {
  const chars = [...value];
  const slots = [...mask];
  if (chars.length !== slots.length) return false;
  return slots.every((m, i) => (m === "9" || m === "A" || m === "#" ? slotFits(m, chars[i]) : chars[i] === m));
}

/** Telefone: internacional com +351 por omissão («+351 912 345 678») ou só dígitos. Fica como veio se não couber. */
export function formatPhone(value: string, format: "INTERNATIONAL" | "DIGITS"): string {
  const trimmed = value.trim();
  let compact = trimmed.replace(/[\s.\-()/]/g, "");
  if (compact.startsWith("00")) compact = `+${compact.slice(2)}`;
  if (!/^\+?\d+$/.test(compact)) return value;
  if (format === "DIGITS") return compact;
  if (/^\d{9}$/.test(compact)) compact = `+351${compact}`;
  const pt = /^\+351(\d{3})(\d{3})(\d{3})$/.exec(compact);
  if (pt) return `+351 ${pt[1]} ${pt[2]} ${pt[3]}`;
  return compact.startsWith("+") ? compact : value;
}
export const phoneValid = (v: string) => /^\+?\d{6,15}$/.test(v.replace(/\s/g, ""));

export const emailValid = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
export const withHttps = (v: string) => (v !== "" && !/^[a-z][a-z0-9+.\-]*:\/\//i.test(v) ? `https://${v}` : v);
