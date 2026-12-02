import { useState } from "react";
import { Link } from "react-router-dom";
import { listProposals } from "@/lib/proposals-api";
import { LoadMore, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { Button } from "@/components/ui/button";
import type { RecordPanelProps } from "@/modules/types";
import { NewProposalDialog, ProposalStatusBadge, ProposalValue } from "./ProposalsListPage";

/**
 * Cartão «Propostas» nas fichas de empresa e contacto e no negócio (contribuição do módulo, Fase 8a), mais recentes
 * primeiro. No negócio, só as dele, e a proposta nova fica ligada a ele (com o cliente dele).
 */
export function ProposalsPanel({ companyId, contactId, dealId }: RecordPanelProps) {
  const canCreate = useCanWrite("proposals");
  const [creating, setCreating] = useState(false);
  const scope = dealId ? { dealId } : companyId ? { companyId } : { contactId };
  const list = usePagedList(["proposals", "list", "of", dealId ?? null, companyId ?? null, contactId ?? null], (cursor) => listProposals({ ...scope, cursor, limit: 5 }));
  return (
    <div className="space-y-2">
      {list.items.length === 0 && !list.isLoading && <p className="text-sm text-muted-foreground">Sem propostas.</p>}
      <ul className="space-y-1">
        {list.items.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
            <Link to={`/propostas/${p.id}`} className="font-mono text-xs hover:underline">
              {p.code}
            </Link>
            <span className="min-w-0 truncate">{p.title}</span>
            <ProposalStatusBadge status={p.status} />
            <span className="tabular-nums text-muted-foreground">
              <ProposalValue oneOff={p.oneOff.subtotal} monthly={p.monthly.subtotal} />
            </span>
          </li>
        ))}
      </ul>
      <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["proposta", "propostas"]} />
      {canCreate && (
        <Button type="button" variant="outline" size="sm" onClick={() => setCreating(true)}>
          Nova proposta
        </Button>
      )}
      {creating && <NewProposalDialog onClose={() => setCreating(false)} companyId={companyId} contactId={contactId} dealId={dealId} />}
    </div>
  );
}
