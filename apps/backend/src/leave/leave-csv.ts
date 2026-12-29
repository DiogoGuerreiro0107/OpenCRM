/**
 * CSV do mapa das ausências (Fase 10d2): `;`, UTF-8 com BOM e CRLF, como os ficheiros da faturação (abre bem no Excel
 * português). Um valor que comece por `=`, `+`, `-` ou `@` leva um apóstrofo à frente, para o Excel não o correr como
 * fórmula (um nome escrito por alguém pode ser `=HYPERLINK(...)`).
 */
export function csvField(v: string | number | null): string {
  if (v === null) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[;"\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: readonly string[], rows: ReadonlyArray<ReadonlyArray<string | number | null>>): string {
  return "\uFEFF" + [header.map(csvField).join(";"), ...rows.map((r) => r.map(csvField).join(";"))].join("\r\n") + "\r\n";
}
