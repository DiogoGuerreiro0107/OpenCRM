import { useRef, useState } from "react";
import { isAxiosError } from "axios";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CatalogImportReport } from "@opencrm/shared-types";
import { downloadCatalog, importCatalog } from "@/lib/products-api";
import { errorMessage } from "@/lib/errors";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const PAGE = 20;

/** O relatório vem também num 400 (o ficheiro tinha erros ao importar). */
const reportOf = (error: unknown): CatalogImportReport | null =>
  isAxiosError(error) && error.response?.data && typeof error.response.data === "object" && "report" in error.response.data
    ? (error.response.data as { report: CatalogImportReport }).report
    : null;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function Counts({ report }: { report: CatalogImportReport }) {
  const { products: p, suppliers: s } = report;
  const items = [
    ["Produtos novos", p.created],
    ["Produtos alterados", p.updated],
    ["Produtos iguais", p.unchanged],
    ["Fornecedores ligados", s.created],
    ["Fornecedores alterados", s.updated],
  ] as const;
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {items.map(([label, n]) => (
          <div key={label} className="rounded-md border border-border px-3 py-2">
            <div className="text-xl font-semibold tabular-nums">{n}</div>
            <div className="text-xs text-muted-foreground">{label}</div>
          </div>
        ))}
      </div>
      {report.newCategories.length > 0 && (
        <p className="text-sm">
          <span className="text-muted-foreground">Categorias novas:</span> {report.newCategories.join(", ")}
        </p>
      )}
      {report.companiesMarkedAsSuppliers > 0 && (
        <p className="text-sm text-muted-foreground">{plural(report.companiesMarkedAsSuppliers, "empresa passa a estar marcada como fornecedor.", "empresas passam a estar marcadas como fornecedor.")}</p>
      )}
    </div>
  );
}

function ErrorsTable({ report }: { report: CatalogImportReport }) {
  const [shown, setShown] = useState(PAGE);
  return (
    <div className="space-y-2">
      <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
        O ficheiro tem {plural(report.errorCount, "erro", "erros")}: corrige-{report.errorCount === 1 ? "o" : "os"} no Excel e escolhe o ficheiro outra vez. Nada foi importado.
      </p>
      <div className="max-h-80 overflow-y-auto rounded-md border border-border">
        <table className="w-full text-sm">
          <thead className="sticky top-0 border-b border-border bg-muted text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-1.5 font-medium">Folha</th>
              <th className="px-3 py-1.5 font-medium">Linha</th>
              <th className="px-3 py-1.5 font-medium">Coluna</th>
              <th className="px-3 py-1.5 font-medium">Erro</th>
            </tr>
          </thead>
          <tbody>
            {report.errors.slice(0, shown).map((e, i) => (
              <tr key={i} className="border-b border-border last:border-0 align-top">
                <td className="whitespace-nowrap px-3 py-1.5">{e.sheet}</td>
                <td className="px-3 py-1.5 tabular-nums">{e.row ?? "—"}</td>
                <td className="px-3 py-1.5">{e.column ?? "—"}</td>
                <td className="px-3 py-1.5">{e.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>
          {Math.min(shown, report.errors.length)} de {report.errorCount}
          {report.errors.length < report.errorCount && ` (só se mostram os primeiros ${report.errors.length})`}
        </span>
        {shown < report.errors.length && (
          <Button size="sm" variant="outline" onClick={() => setShown(shown + PAGE)}>
            Ver mais
          </Button>
        )}
      </div>
    </div>
  );
}

function ChangesTable({ report }: { report: CatalogImportReport }) {
  const [shown, setShown] = useState(PAGE);
  if (report.changeCount === 0) return <p className="text-sm text-muted-foreground">O ficheiro é igual ao catálogo: não há nada para importar.</p>;
  return (
    <div className="space-y-2">
      <div className="max-h-80 overflow-y-auto rounded-md border border-border">
        <table className="w-full text-sm">
          <thead className="sticky top-0 border-b border-border bg-muted text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-1.5 font-medium">Referência</th>
              <th className="px-3 py-1.5 font-medium">Produto</th>
              <th className="px-3 py-1.5 font-medium">O que muda</th>
            </tr>
          </thead>
          <tbody>
            {report.changes.slice(0, shown).map((c) => (
              <tr key={c.sku} className="border-b border-border last:border-0 align-top">
                <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs">{c.sku}</td>
                <td className="px-3 py-1.5">
                  {c.name}
                  {c.action === "created" && <Badge className="ml-2 border-emerald-200 bg-emerald-50 text-emerald-800">Novo</Badge>}
                </td>
                <td className="px-3 py-1.5 text-muted-foreground">{c.fields.length > 0 ? c.fields.join(", ") : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>
          {Math.min(shown, report.changes.length)} de {report.changeCount} produtos
          {report.changes.length < report.changeCount && ` (só se mostram os primeiros ${report.changes.length})`}
        </span>
        {shown < report.changes.length && (
          <Button size="sm" variant="outline" onClick={() => setShown(shown + PAGE)}>
            Ver mais
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Importar o catálogo de um Excel (Fase 8b): escolher o ficheiro → pré-visualização (contagens, o que muda e os
 * erros com a folha, a linha e a coluna) → importar, só sem erros (tudo ou nada) → relatório.
 */
export function CatalogImportDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const preview = useMutation({ mutationFn: (f: File) => importCatalog(f, false) });
  const apply = useMutation({
    mutationFn: (f: File) => importCatalog(f, true),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["product-categories"] });
    },
  });
  const template = useMutation({ mutationFn: () => downloadCatalog(true) });

  const choose = (f: File | null) => {
    setFile(f);
    apply.reset();
    if (f) preview.mutate(f);
    else preview.reset();
  };
  const done = apply.data;
  const refused = reportOf(apply.error);
  const report = refused ?? preview.data;
  const nothing = report && report.errorCount === 0 && report.changeCount === 0;

  return (
    <Dialog open onClose={onClose} className="max-w-3xl">
      <DialogHeader>
        <DialogTitle>Importar o catálogo</DialogTitle>
      </DialogHeader>

      {done ? (
        <div className="space-y-4">
          <p className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">Catálogo importado de «{done.fileName}».</p>
          <Counts report={done} />
          <div className="flex justify-end">
            <Button onClick={onClose}>Fechar</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>
              Um ficheiro Excel (.xlsx) com a folha «Produtos» e, se quiseres, a folha «Fornecedores» — como o que sai em «Exportar». Os produtos são identificados
              pela referência: os que existem são atualizados, os outros criados. Nada é apagado.
            </p>
            <p>
              Uma coluna que não está no ficheiro não mexe em nada; uma célula vazia apaga o valor. Antes de gravar, vês o que muda.{" "}
              <button type="button" className="text-primary underline underline-offset-2" onClick={() => template.mutate()} disabled={template.isPending}>
                Descarregar o modelo
              </button>{" "}
              (com as instruções).
            </p>
            {template.isError && <p className="text-red-600">{errorMessage(template.error, "Não foi possível descarregar o modelo.")}</p>}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={input}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="hidden"
              aria-label="Ficheiro Excel do catálogo"
              onChange={(e) => {
                choose(e.target.files?.[0] ?? null);
                e.target.value = "";
              }}
            />
            <Button variant="outline" onClick={() => input.current?.click()} disabled={preview.isPending || apply.isPending}>
              {file ? "Escolher outro ficheiro" : "Escolher o ficheiro"}
            </Button>
            {file && <span className="truncate text-sm">{file.name}</span>}
            {preview.isPending && <span className="text-sm text-muted-foreground">A ler o ficheiro...</span>}
          </div>

          {preview.isError && <p className="text-sm text-red-600">{errorMessage(preview.error, "Não foi possível ler o ficheiro.")}</p>}
          {apply.isError && !refused && <p className="text-sm text-red-600">{errorMessage(apply.error, "Não foi possível importar o catálogo.")}</p>}

          {report && !preview.isPending && (
            <div className="space-y-4">
              <Counts report={report} />
              {report.errorCount > 0 ? <ErrorsTable report={report} /> : <ChangesTable report={report} />}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button onClick={() => file && apply.mutate(file)} disabled={!file || !report || report.errorCount > 0 || !!nothing || preview.isPending || apply.isPending}>
              {apply.isPending ? "A importar..." : report && report.errorCount === 0 && report.changeCount > 0 ? `Importar (${plural(report.changeCount, "produto", "produtos")})` : "Importar"}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
