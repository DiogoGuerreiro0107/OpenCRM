import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  compareStockNow,
  listStockDifferences,
  listStockReconciliations,
  STOCK_DIFFERENCE_KIND,
  type StockDifferenceKind,
  type StockReconciliationView,
} from "@/lib/billing-api";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

const dateTime = (v: string | null) => (v ? new Date(v).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" }) : "—");
const qty = (n: number | null) => (n === null ? "—" : n.toLocaleString("pt-PT", { maximumFractionDigits: 2 }));
const signed = (n: number) => (n > 0 ? `+${qty(n)}` : qty(n));
const KINDS = Object.keys(STOCK_DIFFERENCE_KIND) as StockDifferenceKind[];

const STATUS: Record<StockReconciliationView["status"], { label: string; className: string }> = {
  RUNNING: { label: "A comparar", className: "border-blue-200 bg-blue-100 text-blue-800" },
  OK: { label: "Feita", className: "border-green-200 bg-green-100 text-green-800" },
  FAILED: { label: "Falhou", className: "border-red-200 bg-red-100 text-red-800" },
};

const who = (r: StockReconciliationView) => (r.trigger === "job" ? "tarefa agendada" : (r.requestedBy?.name ?? "—"));

/**
 * Configurações > Comparação do stock (Fase 7c): o stock do CRM comparado com o do programa de faturação, que manda
 * (D3). Mostra as diferenças; nunca corrige — acerta-se no produto, com um acerto de contagem.
 */
export function StockReconciliationPage() {
  const canBill = useCanWrite("billing");
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [kind, setKind] = useState<"" | StockDifferenceKind>("");
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());

  const history = usePagedList(["stock-reconciliation", "list"], (cursor) => listStockReconciliations({ cursor, limit: 20 }));
  const selected = history.items.find((r) => r.id === selectedId) ?? history.items[0] ?? null;
  const differences = usePagedList(
    ["stock-reconciliation", "lines", selected?.id, kind, term],
    (cursor) => listStockDifferences(selected!.id, { kind: kind || undefined, q: term || undefined, cursor, limit: 50 }),
    { enabled: !!selected && selected.status === "OK" },
  );
  const compare = useMutation({
    mutationFn: compareStockNow,
    onSuccess: (r) => {
      setSelectedId(r.id);
      void queryClient.invalidateQueries({ queryKey: ["stock-reconciliation"] });
    },
  });

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Comparação do stock</h1>
        <p className="text-sm text-muted-foreground">
          O programa de faturação <strong>manda no stock</strong>. O CRM lê o stock dele, compara com o seu e mostra as
          diferenças — <strong>nunca corrige sozinho</strong>. Uma diferença pode ser passageira (por exemplo, uma
          encomenda já enviada no CRM e ainda não faturada); para acertar, faz um acerto de contagem no produto. A
          comparação corre todos os dias às 6:00 (Configurações → Tarefas agendadas).
        </p>
      </div>

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-medium">{selected ? `Comparação de ${dateTime(selected.startedAt)}` : "Ainda não há comparações"}</h2>
            {canBill && (
              <Button size="sm" disabled={compare.isPending} onClick={() => compare.mutate()}>
                {compare.isPending ? "A comparar..." : "Comparar agora"}
              </Button>
            )}
          </div>
          {compare.isError && <p className="text-sm text-red-700">{errorMessage(compare.error, "Não foi possível comparar.")}</p>}
          {selected && <Summary r={selected} />}
        </CardContent>
      </Card>

      {selected?.status === "OK" && (
        <Card>
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-medium">Diferenças</h2>
              <div className="flex flex-wrap gap-2">
                <Input aria-label="Pesquisar" placeholder="Referência ou nome" className="h-8 w-56" value={search} onChange={(e) => setSearch(e.target.value)} />
                <Select aria-label="Tipo" className="h-8 w-56" value={kind} onChange={(e) => setKind(e.target.value as "" | StockDifferenceKind)}>
                  <option value="">Todos os tipos</option>
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {STOCK_DIFFERENCE_KIND[k].label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-2 font-medium">Referência</th>
                    <th className="py-1 pr-2 font-medium">Nome</th>
                    <th className="py-1 pr-2 text-right font-medium">No CRM</th>
                    <th className="py-1 pr-2 text-right font-medium">No programa</th>
                    <th className="py-1 pr-2 text-right font-medium" title="Programa − CRM">
                      Diferença
                    </th>
                    <th className="py-1 font-medium">Tipo</th>
                  </tr>
                </thead>
                <tbody>
                  {!differences.isLoading && differences.items.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-3 text-muted-foreground">
                        {selected.differences === 0 ? "Sem diferenças: o stock do CRM bate certo com o do programa." : "Nenhuma diferença com estes filtros."}
                      </td>
                    </tr>
                  )}
                  {differences.items.map((d) => (
                    <tr key={d.id} className="border-t border-border align-top">
                      <td className="py-1.5 pr-2">
                        {d.productId ? (
                          <Link to={`/produtos/${d.productId}`} className="font-mono text-xs hover:underline">
                            {d.sku}
                          </Link>
                        ) : (
                          <span className="font-mono text-xs">{d.sku}</span>
                        )}
                      </td>
                      <td className="py-1.5 pr-2">{d.name ?? "—"}</td>
                      <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">{qty(d.crmQuantity)}</td>
                      <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">{qty(d.programQuantity)}</td>
                      <td className={`whitespace-nowrap py-1.5 pr-2 text-right font-medium tabular-nums ${d.difference < 0 ? "text-red-700" : "text-green-700"}`}>{signed(d.difference)}</td>
                      <td className="py-1.5">
                        <Badge className={STOCK_DIFFERENCE_KIND[d.kind].className} title={STOCK_DIFFERENCE_KIND[d.kind].hint}>
                          {STOCK_DIFFERENCE_KIND[d.kind].label}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <LoadMore
              shown={differences.items.length}
              hasMore={differences.hasNextPage}
              loading={differences.isFetchingNextPage}
              onMore={() => differences.fetchNextPage()}
              noun={["diferença", "diferenças"]}
            />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="space-y-3 p-4">
          <h2 className="font-medium">Histórico</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 pr-2 font-medium">Quando</th>
                  <th className="py-1 pr-2 font-medium">Por</th>
                  <th className="py-1 pr-2 font-medium">Estado</th>
                  <th className="py-1 pr-2 text-right font-medium">Diferenças</th>
                  <th className="py-1 font-medium" />
                </tr>
              </thead>
              <tbody>
                {!history.isLoading && history.items.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-3 text-muted-foreground">
                      Ainda não há comparações.
                    </td>
                  </tr>
                )}
                {history.items.map((r) => (
                  <tr key={r.id} className={`border-t border-border ${r.id === selected?.id ? "bg-muted/50" : ""}`}>
                    <td className="whitespace-nowrap py-1.5 pr-2">{dateTime(r.startedAt)}</td>
                    <td className="py-1.5 pr-2">{who(r)}</td>
                    <td className="py-1.5 pr-2">
                      <Badge className={STATUS[r.status].className}>{STATUS[r.status].label}</Badge>
                    </td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{r.status === "OK" ? r.differences : "—"}</td>
                    <td className="py-1.5 text-right">
                      {r.id !== selected?.id && (
                        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setSelectedId(r.id)}>
                          Ver
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <LoadMore shown={history.items.length} hasMore={history.hasNextPage} loading={history.isFetchingNextPage} onMore={() => history.fetchNextPage()} noun={["comparação", "comparações"]} />
        </CardContent>
      </Card>
    </div>
  );
}

function Summary({ r }: { r: StockReconciliationView }) {
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge className={STATUS[r.status].className}>{STATUS[r.status].label}</Badge>
        <span className="text-muted-foreground">
          {r.trigger === "job" ? "Pela tarefa agendada" : `Por ${r.requestedBy?.name ?? "—"}`}
          {r.source ? ` · stock de: ${r.source}` : ""}
          {r.programAsOf ? ` · stock do programa de ${dateTime(r.programAsOf)}` : ""}
        </span>
      </div>
      {r.status === "FAILED" && (
        <p className="text-red-700">
          Não se comparou: {r.error ?? "erro desconhecido"}. Nada foi guardado desta vez (um stock incompleto mostraria diferenças falsas).
        </p>
      )}
      {r.status === "RUNNING" && <p className="text-muted-foreground">A comparação ainda está a correr.</p>}
      {r.status === "OK" && (
        <>
          <p>
            {r.comparedProducts} produto(s) com stock no CRM; {r.programItems} referência(s) no programa;{" "}
            <strong>{r.differences === 0 ? "sem diferenças" : `${r.differences} diferença(s)`}</strong>.
          </p>
          {r.differences > 0 && (
            <div className="flex flex-wrap gap-2">
              {KINDS.filter((k) => r.byKind[k] > 0).map((k) => (
                <Badge key={k} className={STOCK_DIFFERENCE_KIND[k].className} title={STOCK_DIFFERENCE_KIND[k].hint}>
                  {STOCK_DIFFERENCE_KIND[k].label}: {r.byKind[k]}
                </Badge>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
