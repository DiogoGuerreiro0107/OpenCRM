import { useState } from "react";
import { Link } from "react-router-dom";
import { equipmentLabel, listEquipment } from "@/lib/equipment-api";
import { LoadMore, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { Button } from "@/components/ui/button";
import type { RecordPanelProps } from "@/modules/types";
import { NewEquipmentDialog, WarrantyBadge } from "./EquipmentListPage";

/** Cartão «Equipamentos» nas fichas de empresa e contacto (Fase 9a): os ativos do cliente, mais recentes primeiro. */
export function EquipmentPanel({ companyId, contactId }: RecordPanelProps) {
  const canCreate = useCanWrite("equipment");
  const [creating, setCreating] = useState(false);
  const scope = companyId ? { companyId } : { contactId };
  const list = usePagedList(["equipment", "list", "of", companyId ?? null, contactId ?? null], (cursor) => listEquipment({ ...scope, cursor, limit: 5 }));
  return (
    <div className="space-y-2">
      {list.items.length === 0 && !list.isLoading && <p className="text-sm text-muted-foreground">Sem equipamentos.</p>}
      <ul className="space-y-1">
        {list.items.map((e) => (
          <li key={e.id} className="text-sm">
            <Link to={`/equipamentos/${e.id}`} className="hover:underline">
              <span className="mr-1 font-mono text-xs text-muted-foreground">{e.code}</span>
              {equipmentLabel(e)}
            </Link>
            <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {e.serialNumber && <span>série {e.serialNumber}</span>}
              <WarrantyBadge state={e.warranty} until={e.warrantyUntil} />
            </span>
          </li>
        ))}
      </ul>
      <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["equipamento", "equipamentos"]} />
      {canCreate && (
        <Button type="button" variant="outline" size="sm" onClick={() => setCreating(true)}>
          Novo equipamento
        </Button>
      )}
      {creating && <NewEquipmentDialog onClose={() => setCreating(false)} companyId={companyId} contactId={contactId} />}
    </div>
  );
}
