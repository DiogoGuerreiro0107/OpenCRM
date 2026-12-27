/**
 * Texto de um email que só traz HTML. O mailparser fazia isto com o html-to-text até à 3.14; a 3.15 deixou de o fazer
 * (e com isso de depender do domutils vulnerável). A entrada por email (Fase 9f) usa o texto na descrição do que cria.
 * Simples de propósito: parágrafos e quebras viram linhas, itens de lista ganham «- », o resto das etiquetas sai.
 */

const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", euro: "€", copy: "©", reg: "®", hellip: "…", ndash: "–", mdash: "—", laquo: "«", raquo: "»", ordm: "º", ordf: "ª", deg: "°" };
const ACCENTED = { aacute: "á", agrave: "à", acirc: "â", atilde: "ã", eacute: "é", ecirc: "ê", iacute: "í", oacute: "ó", ocirc: "ô", otilde: "õ", uacute: "ú", ccedil: "ç" };

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    }
    const lower = code.toLowerCase();
    if (NAMED[lower] !== undefined) return NAMED[lower];
    const accented = ACCENTED[lower];
    if (accented) return code[0] === code[0].toUpperCase() ? accented.toUpperCase() : accented;
    return whole;
  });
}

export function htmlToText(html) {
  if (typeof html !== "string" || !html.trim()) return undefined;
  const text = decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(head|script|style|title)\b[\s\S]*?<\/\1\s*>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<li\b[^>]*>/gi, "\n- ")
      .replace(/<\/?(p|div|tr|table|ul|ol|h[1-6]|blockquote|section|article|header|footer)\b[^>]*>/gi, "\n")
      .replace(/<\/(td|th)\s*>/gi, " ")
      .replace(/<[^>]*>/g, ""),
  )
    .replace(/\r/g, "")
    .replace(/[ \t\u00a0]+/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text || undefined;
}
