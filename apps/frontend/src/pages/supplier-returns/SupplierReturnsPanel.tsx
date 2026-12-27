import { useState } from "react";
import { Link } from "react-router-dom";
import { listSupplierReturns } from "@/lib/supplier-returns-api";
import { LoadMore, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { Button } from "@/components/ui/button";
import type { RecordPanelProps } from "@/modules/types";
import { NewSupplierReturnDialog } from "./NewSupplierReturnDialog";
import { SUPPLIER_RETURN_KIND, SupplierReturnStatusBadge } from "./supplier-return-ui";

/** Cartão «Devoluções ao fornecedor» na ficha das empresas fornecedoras (Fase 9j2), mais recentes primeiro. */
export function SupplierReturnsPanel({ companyId }: RecordPanelProps) {
  const canCreate = useCanWrite("purchases");
  const [creating, setCreating] = useState(false);
  const list = usePagedList(["supplier-returns", "list", "supplier", companyId ?? null], (cursor) => listSupplierReturns({ supplierId: companyId, cursor, limit: 5 }));
  return (
    <div className="space-y-2">
      {list.items.length === 0 && !list.isLoading && <p className="text-sm text-muted-foreground">Sem devoluções.</p>}
      <ul className="space-y-1">
        {list.items.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 text-sm">
            <Link to={`/devolucoes-fornecedor/${r.id}`} className="font-mono text-xs hover:underline">
              {r.code}
            </Link>
            <SupplierReturnStatusBadge status={r.status} />
            <span className="text-xs text-muted-foreground">{SUPPLIER_RETURN_KIND[r.kind]}</span>
            {r.rmaNumber && <span className="font-mono text-xs text-muted-foreground">RMA {r.rmaNumber}</span>}
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{r.reason}</span>
          </li>
        ))}
      </ul>
      <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["devolução", "devoluções"]} />
      {canCreate && companyId && (
        <Button type="button" variant="outline" size="sm" onClick={() => setCreating(true)}>
          Nova devolução
        </Button>
      )}
      {creating && <NewSupplierReturnDialog onClose={() => setCreating(false)} supplierId={companyId} />}
    </div>
  );
}
