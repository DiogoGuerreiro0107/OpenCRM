import { useState } from "react";
import { Link } from "react-router-dom";
import type { ApprovalEntity, ApprovalRequest } from "@opencrm/shared-types";
import { APPROVAL_ENTITY_LABEL, approvalEntityLink, approvalWhen, listApprovals, type ApprovalFilters } from "@/lib/approvals-api";
import { formatMoney } from "@/lib/products-api";
import { LoadMore, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { ApprovalActionDialog, ApprovalStatusBadge, ReasonList } from "./approval-ui";

const TABS: Array<{ value: "pending" | "decided"; label: string }> = [
  { value: "pending", label: "À espera de decisão" },
  { value: "decided", label: "Decididas" },
];

/** Página «Aprovações» (Fase 9h): os pedidos das propostas e encomendas; quem tem a área «Aprovações» decide aqui. */
export function ApprovalsPage() {
  const [status, setStatus] = useState<"pending" | "decided">("pending");
  const [entityType, setEntityType] = useState<"" | ApprovalEntity>("");
  const [mine, setMine] = useState(false);
  const canDecide = useCanWrite("approvals");
  const [action, setAction] = useState<{ action: "approve" | "reject" | "cancel"; request: ApprovalRequest } | null>(null);
  const filters: ApprovalFilters = { status, ...(entityType ? { entityType } : {}), ...(mine ? { mine: "true" } : {}) };
  const list = usePagedList(["approvals", "list", filters], (cursor) => listApprovals({ ...filters, cursor }));

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Aprovações</h1>
      <p className="text-sm text-muted-foreground">
        As propostas e encomendas que passam as regras (Configurações › Aprovações) só se enviam ou confirmam depois de aprovadas. A aprovação vale para o que foi
        pedido: se o registo mudar, é preciso pedir outra vez.
        {!canDecide && " Aprovar e recusar é de quem tem a área «Aprovações»."}
      </p>

      <div className="flex flex-wrap gap-2 border-b border-border" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.value}
            role="tab"
            aria-selected={t.value === status}
            onClick={() => setStatus(t.value)}
            className={cn("border-b-2 px-3 py-2 text-sm font-medium", t.value === status ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Select aria-label="Tipo" value={entityType} onChange={(e) => setEntityType(e.target.value as "" | ApprovalEntity)} className="w-48">
          <option value="">Propostas e encomendas</option>
          <option value="PROPOSAL">Propostas</option>
          <option value="ORDER">Encomendas</option>
        </Select>
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Só os meus pedidos
        </label>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-background">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Registo</th>
              <th className="px-4 py-2 font-medium">Cliente</th>
              <th className="px-4 py-2 font-medium">Porquê</th>
              <th className="px-4 py-2 text-right font-medium">Valor</th>
              <th className="px-4 py-2 font-medium">Pedido</th>
              <th className="px-4 py-2 font-medium">{status === "pending" ? "" : "Decisão"}</th>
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
                  {status === "pending" ? "Nenhum pedido à espera de decisão." : "Nenhum pedido decidido."}
                </td>
              </tr>
            )}
            {list.items.map((r) => {
              const link = approvalEntityLink(r);
              const customer = r.entity?.company?.name ?? r.entity?.contact?.name ?? "—";
              return (
                <tr key={r.id} className="border-b border-border align-top last:border-0">
                  <td className="px-4 py-2">
                    <div className="text-xs text-muted-foreground">{APPROVAL_ENTITY_LABEL[r.entityType]}</div>
                    {link ? (
                      <Link to={link} className="font-medium hover:underline">
                        <span className="font-mono">{r.entity!.code}</span>
                        {r.entity!.title && ` ${r.entity!.title}`}
                      </Link>
                    ) : (
                      "—"
                    )}
                    {r.current === false && <div className="text-xs text-amber-800">Mudou depois do pedido</div>}
                  </td>
                  <td className="px-4 py-2">{customer}</td>
                  <td className="px-4 py-2">
                    <ReasonList reasons={r.reasons} />
                    {r.requestNote && <p className="text-muted-foreground">Nota: {r.requestNote}</p>}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatMoney(r.amount)}</td>
                  <td className="px-4 py-2 text-muted-foreground">
                    {approvalWhen(r.requestedAt)}
                    {r.requestedBy && <div>{r.requestedBy.name}</div>}
                  </td>
                  <td className="px-4 py-2">
                    {r.status === "PENDING" ? (
                      <div className="flex flex-wrap gap-1">
                        {r.canDecide && (
                          <>
                            <Button size="sm" onClick={() => setAction({ action: "approve", request: r })}>
                              Aprovar
                            </Button>
                            <Button size="sm" variant="outline" className="text-red-700" onClick={() => setAction({ action: "reject", request: r })}>
                              Recusar
                            </Button>
                          </>
                        )}
                        {r.canCancel && (
                          <Button size="sm" variant="outline" onClick={() => setAction({ action: "cancel", request: r })}>
                            Cancelar
                          </Button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-1">
                        <ApprovalStatusBadge status={r.status} />
                        <div className="text-muted-foreground">
                          {approvalWhen(r.decidedAt)}
                          {r.decidedBy && ` · ${r.decidedBy.name}`}
                        </div>
                        {r.decisionNote && <div>{r.decisionNote}</div>}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["pedido", "pedidos"]} />
      {action && <ApprovalActionDialog action={action.action} request={action.request} onClose={() => setAction(null)} />}
    </div>
  );
}
