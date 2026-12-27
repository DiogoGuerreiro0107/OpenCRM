import { useState } from "react";
import { Link } from "react-router-dom";
import type { CustomerReturnStatus } from "@opencrm/shared-types";
import { listReturns } from "@/lib/returns-api";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { RETURN_STATUS, ReturnStatusBadge, day, qty } from "./return-ui";

/**
 * Devoluções de clientes (Fase 9j1). Criam-se na ficha da encomenda (cartão «Devoluções»), sobre o que saiu; aqui
 * vêem-se todas, com pesquisa pelo código, pela encomenda, pelo cliente ou pelo motivo.
 */
export function ReturnsListPage() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<CustomerReturnStatus | "">("");
  const term = useDebounced(search.trim());
  const filters = { search: term || undefined, status: status || undefined };
  const returns = usePagedList(["returns", "list", filters], (cursor) => listReturns({ ...filters, cursor }));

  return (
    <div className="max-w-5xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Devoluções</h1>
        <p className="text-sm text-muted-foreground">
          Devoluções de clientes sobre o que lhes foi enviado. Criam-se na ficha da encomenda; ao receber, escolhe-se o que volta ao stock e, com a fatura emitida, pede-se a
          nota de crédito ao programa de faturação.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Pesquisar devoluções" placeholder="Código, encomenda, cliente ou motivo..." value={search} onChange={(e) => setSearch(e.target.value)} className="w-72" />
        <Select aria-label="Estado" value={status} onChange={(e) => setStatus(e.target.value as CustomerReturnStatus | "")} className="w-40">
          <option value="">Todas</option>
          {(Object.keys(RETURN_STATUS) as CustomerReturnStatus[]).map((s) => (
            <option key={s} value={s}>
              {RETURN_STATUS[s].label}
            </option>
          ))}
        </Select>
      </div>

      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            <th className="py-1 pr-2 font-medium">Devolução</th>
            <th className="py-1 pr-2 font-medium">Encomenda</th>
            <th className="py-1 pr-2 font-medium">Cliente</th>
            <th className="py-1 pr-2 font-medium">Motivo</th>
            <th className="py-1 pr-2 text-right font-medium">Quantidade</th>
            <th className="py-1 pr-2 font-medium">Estado</th>
            <th className="py-1 font-medium">Nota de crédito</th>
          </tr>
        </thead>
        <tbody>
          {returns.items.map((r) => (
            <tr key={r.id} className="border-t border-border align-top">
              <td className="py-2 pr-2">
                <Link to={`/devolucoes/${r.id}`} className="font-mono font-medium text-primary hover:underline">
                  {r.code}
                </Link>
                <div className="text-xs text-muted-foreground">{day(r.requestedAt)}</div>
              </td>
              <td className="py-2 pr-2">
                <Link to={`/encomendas/${r.order.id}`} className="font-mono hover:underline">
                  {r.order.code}
                </Link>
              </td>
              <td className="py-2 pr-2">{r.order.customer ?? "—"}</td>
              <td className="max-w-xs truncate py-2 pr-2">{r.reason}</td>
              <td className="py-2 pr-2 text-right tabular-nums">
                {qty(r.quantity)}
                <div className="text-xs text-muted-foreground">{r.lineCount === 1 ? "1 linha" : `${r.lineCount} linhas`}</div>
              </td>
              <td className="py-2 pr-2">
                <ReturnStatusBadge status={r.status} />
              </td>
              <td className="py-2 font-mono text-xs">{r.credit ? (r.credit.documentNumber ?? "pedida") : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {returns.items.length === 0 && !returns.isLoading && <p className="text-sm text-muted-foreground">{term || status ? "Nenhuma devolução encontrada." : "Ainda não há devoluções."}</p>}
      <LoadMore shown={returns.items.length} hasMore={returns.hasNextPage} loading={returns.isFetchingNextPage} onMore={() => returns.fetchNextPage()} noun={["devolução", "devoluções"]} />
    </div>
  );
}
