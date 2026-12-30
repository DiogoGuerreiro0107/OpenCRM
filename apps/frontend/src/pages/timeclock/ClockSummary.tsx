import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { clockToday, downloadClockSummary, formatBalance, formatMinutes, formatMonth, getClockSummary, shiftMonth } from "@/lib/timeclock-api";
import { errorMessage } from "@/lib/errors";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * O resumo do mês (Fase 10e2): uma linha por pessoa que quem lê pode ver, com o horário, o previsto, o trabalhado, o
 * saldo e o que falta tratar. Escolher uma pessoa abre os seus dias. Ler e exportar ficam na auditoria.
 */
export function ClockSummary({ month, onMonth, selected, onSelect }: { month: string; onMonth: (m: string) => void; selected: string; onSelect: (userId: string) => void }) {
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim());
  const list = usePagedList(["timeclock", "summary", month, q], (cursor) => getClockSummary({ month, ...(q ? { search: q } : {}), cursor, limit: 25 }));
  const exportAll = useMutation({ mutationFn: () => downloadClockSummary(month) });
  const thisMonth = clockToday().slice(0, 7);

  return (
    <section className="space-y-2" aria-label={`Resumo de ${formatMonth(month)}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" aria-label="Mês anterior do resumo" onClick={() => onMonth(shiftMonth(month, -1))}>
          ←
        </Button>
        <span className="min-w-36 text-center font-medium">{formatMonth(month)}</span>
        <Button variant="outline" size="sm" aria-label="Mês seguinte do resumo" disabled={month >= thisMonth} onClick={() => onMonth(shiftMonth(month, 1))}>
          →
        </Button>
        <Input aria-label="Pesquisar pessoa" placeholder="Pesquisar pessoa" value={search} onChange={(e) => setSearch(e.target.value)} className="w-56" />
        <Button size="sm" variant="outline" className="ml-auto" disabled={exportAll.isPending} onClick={() => exportAll.mutate()}>
          Exportar o resumo (CSV)
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">Ver o resumo e exportar ficam registados na auditoria. Escolhe uma pessoa para ver os dias.</p>
      {exportAll.isError && <p className="text-sm text-red-700">{errorMessage(exportAll.error, "Não foi possível exportar o resumo.")}</p>}
      {list.isError && <p className="text-sm text-red-700">{errorMessage(list.error, "Não foi possível ler o resumo.")}</p>}
      <div className="overflow-x-auto rounded-lg border border-border bg-background">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Pessoa</th>
              <th className="px-3 py-2 font-medium">Horário</th>
              <th className="px-3 py-2 text-right font-medium">Previsto</th>
              <th className="px-3 py-2 text-right font-medium">Trabalhado</th>
              <th className="px-3 py-2 text-right font-medium">Saldo</th>
              <th className="px-3 py-2 font-medium">Por tratar</th>
            </tr>
          </thead>
          <tbody>
            {list.isLoading && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">
                  A carregar...
                </td>
              </tr>
            )}
            {!list.isLoading && list.items.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">
                  Ninguém encontrado.
                </td>
              </tr>
            )}
            {list.items.map((r) => {
              const todo = [
                r.noRecordDays && `${r.noRecordDays} ${r.noRecordDays === 1 ? "dia sem registo" : "dias sem registo"}`,
                r.missingOutDays && `${r.missingOutDays} ${r.missingOutDays === 1 ? "saída por registar" : "saídas por registar"}`,
                r.pendingCorrections && `${r.pendingCorrections} ${r.pendingCorrections === 1 ? "correção pendente" : "correções pendentes"}`,
              ].filter(Boolean);
              return (
                <tr
                  key={r.user.id}
                  className={cn("cursor-pointer border-b border-border last:border-0 hover:bg-muted/40", selected === r.user.id && "bg-primary/5")}
                  onClick={() => onSelect(r.user.id)}
                  aria-selected={selected === r.user.id}
                >
                  <td className="px-3 py-2 font-medium">
                    {r.user.name}
                    {!r.user.active && <span className="ml-1 text-xs font-normal text-muted-foreground">(desativado)</span>}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{r.schedule?.name ?? "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.schedule && r.schedule.kind !== "EXEMPT" ? formatMinutes(r.expectedMinutes) : "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatMinutes(r.workedMinutes)}</td>
                  <td className={cn("px-3 py-2 text-right tabular-nums", r.balanceMinutes < 0 && "text-red-700", r.balanceMinutes > 0 && "text-green-800")}>
                    {r.schedule && r.schedule.kind !== "EXEMPT" ? formatBalance(r.balanceMinutes) : "—"}
                  </td>
                  <td className="px-3 py-2 text-amber-800">{todo.join(" · ")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["pessoa", "pessoas"]} />
    </section>
  );
}
