import { useState } from "react";
import { Link } from "react-router-dom";
import { listContracts, BILLING_PERIOD_LABELS } from "@/lib/contracts-api";
import { LoadMore, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { Button } from "@/components/ui/button";
import type { RecordPanelProps } from "@/modules/types";
import { ContractStateBadge, contractDates, NewContractDialog } from "./ContractsListPage";

/** Cartão «Contratos» nas fichas de empresa e contacto (Fase 9b): os contratos do cliente, mais recentes primeiro. */
export function ContractsPanel({ companyId, contactId }: RecordPanelProps) {
  const canCreate = useCanWrite("contracts");
  const [creating, setCreating] = useState(false);
  const scope = companyId ? { companyId } : { contactId };
  const list = usePagedList(["contracts", "list", "of", companyId ?? null, contactId ?? null], (cursor) => listContracts({ ...scope, cursor, limit: 5 }));
  return (
    <div className="space-y-2">
      {list.items.length === 0 && !list.isLoading && <p className="text-sm text-muted-foreground">Sem contratos.</p>}
      <ul className="space-y-1">
        {list.items.map((c) => (
          <li key={c.id} className="text-sm">
            <Link to={`/contratos/${c.id}`} className="hover:underline">
              <span className="mr-1 font-mono text-xs text-muted-foreground">{c.code}</span>
              {c.title}
            </Link>
            <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>
                {BILLING_PERIOD_LABELS[c.billingPeriod]} · {contractDates(c)} · {c.equipmentCount} {c.equipmentCount === 1 ? "equipamento" : "equipamentos"}
              </span>
              <ContractStateBadge state={c.state} />
            </span>
          </li>
        ))}
      </ul>
      <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["contrato", "contratos"]} />
      {canCreate && (
        <Button type="button" variant="outline" size="sm" onClick={() => setCreating(true)}>
          Novo contrato
        </Button>
      )}
      {creating && <NewContractDialog onClose={() => setCreating(false)} companyId={companyId} contactId={contactId} />}
    </div>
  );
}
