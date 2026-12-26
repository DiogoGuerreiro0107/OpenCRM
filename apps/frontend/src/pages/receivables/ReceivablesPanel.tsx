import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { getReceivablesSummary, listReceivables } from "@/lib/receivables-api";
import { formatMoney } from "@/lib/products-api";
import { LoadMore, usePagedList } from "@/lib/pagination";
import { cn } from "@/lib/utils";
import type { RecordPanelProps } from "@/modules/types";
import { dueText, PromiseBadge } from "./ReceivablesListPage";

/** Cartão «Cobranças» nas fichas de empresa e contacto (Fase 9g): o que o cliente deve, vencido primeiro. */
export function ReceivablesPanel({ companyId, contactId }: RecordPanelProps) {
  const scope = companyId ? { companyId } : { contactId };
  const summary = useQuery({ queryKey: ["receivables", "summary", "of", companyId ?? null, contactId ?? null], queryFn: () => getReceivablesSummary(scope) });
  const list = usePagedList(["receivables", "list", "of", companyId ?? null, contactId ?? null], (cursor) => listReceivables({ ...scope, view: "open", cursor, limit: 5 }));
  const s = summary.data;
  return (
    <div className="space-y-2">
      {s && s.openCount > 0 && (
        <p className="text-sm">
          Em dívida <span className="font-medium tabular-nums">{formatMoney(s.openAmount)}</span>
          {s.overdueAmount > 0 && (
            <>
              {" "}
              · vencido <span className="font-medium tabular-nums text-red-700">{formatMoney(s.overdueAmount)}</span>
            </>
          )}
          {s.brokenPromises > 0 && <span className="text-amber-700"> · {s.brokenPromises === 1 ? "1 promessa falhada" : `${s.brokenPromises} promessas falhadas`}</span>}
        </p>
      )}
      {list.items.length === 0 && !list.isLoading && <p className="text-sm text-muted-foreground">Nada em dívida.</p>}
      <ul className="space-y-1">
        {list.items.map((r) => (
          <li key={r.id} className="text-sm">
            <Link to={`/cobrancas/${r.id}`} className="hover:underline">
              {r.documentNumber}
            </Link>
            <span className="ml-1 tabular-nums">{formatMoney(r.openAmount)}</span>
            <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className={cn(r.overdue && "text-red-700")}>{dueText(r)}</span>
              {r.promise && <PromiseBadge state={r.promise.state} />}
            </span>
          </li>
        ))}
      </ul>
      <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["documento", "documentos"]} />
      <Link to={companyId ? `/cobrancas?vista=open&empresa=${companyId}` : "/cobrancas?vista=open"} className="text-xs text-muted-foreground hover:underline">
        Ver em Cobranças
      </Link>
    </div>
  );
}
