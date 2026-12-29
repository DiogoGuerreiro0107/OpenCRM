/** Descarrega um JSON como ficheiro `<prefixo>-<nome em minúsculas sem acentos>.json` (exportações dos dados pessoais). */
export function downloadJson(data: unknown, prefix: string, name: string, fallback: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  const slug = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
  link.download = `${prefix}-${slug || fallback}.json`;
  link.click();
  URL.revokeObjectURL(url);
}
