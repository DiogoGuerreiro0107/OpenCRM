import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ApprovalEntity } from "@opencrm/shared-types";
import type { RecordPanelProps } from "@/modules/types";
import { approvalWhen, getApprovalCheck } from "@/lib/approvals-api";
import { formatMoney } from "@/lib/products-api";
import { Button } from "@/components/ui/button";
import { ApprovalActionDialog, ApprovalStatusBadge, ReasonList } from "./approval-ui";

/**
 * Cartão «Aprovação» nas fichas da proposta e da encomenda (Fase 9h): se precisa e porquê, o pedido mais recente e o
 * que este utilizador pode fazer (pedir, aprovar, recusar, cancelar).
 */
export function ApprovalPanel({ proposalId, orderId, recordCode }: RecordPanelProps) {
  const entityType: ApprovalEntity = proposalId ? "PROPOSAL" : "ORDER";
  const id = (proposalId ?? orderId)!;
  const { data, isLoading, isError } = useQuery({ queryKey: ["approvals", "check", entityType, id], queryFn: () => getApprovalCheck(entityType, id) });
  const [action, setAction] = useState<"approve" | "reject" | "cancel" | "request" | null>(null);
  if (isLoading) return <p className="text-sm text-muted-foreground">A carregar...</p>;
  if (isError || !data) return <p className="text-sm text-red-600">Não foi possível ver a aprovação.</p>;
  if (!data.enabled) return <p className="text-sm text-muted-foreground">As aprovações estão desligadas para este tipo.</p>;
  const latest = data.latest;
  const step = entityType === "PROPOSAL" ? "enviar" : "confirmar";
  return (
    <div className="space-y-3 text-sm">
      {!data.needed && !latest && <p className="text-muted-foreground">Não precisa de aprovação.</p>}
      {data.needed && (
        <div className="space-y-1">
          <p>
            {data.approved ? (
              <span className="font-medium text-green-800">Aprovada: pode {step}.</span>
            ) : (
              <span className="font-medium text-amber-800">Precisa de aprovação antes de {step}:</span>
            )}
          </p>
          {!data.approved && <ReasonList reasons={data.reasons} />}
        </div>
      )}
      {latest && (
        <div className="space-y-1 rounded-md border border-border px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <ApprovalStatusBadge status={latest.status} />
            <span className="text-muted-foreground">
              {formatMoney(latest.amount)} · pedida {approvalWhen(latest.requestedAt)}
              {latest.requestedBy && ` por ${latest.requestedBy.name}`}
            </span>
          </div>
          {latest.requestNote && <p>Nota: {latest.requestNote}</p>}
          {latest.decidedAt && (
            <p className="text-muted-foreground">
              {latest.status === "CANCELLED" ? "Cancelada" : "Decidida"} {approvalWhen(latest.decidedAt)}
              {latest.decidedBy && ` por ${latest.decidedBy.name}`}
              {latest.decisionNote && `: ${latest.decisionNote}`}
            </p>
          )}
          {latest.current === false && (latest.status === "PENDING" || latest.status === "APPROVED") && (
            <p className="text-amber-800">Mudou depois do pedido: {latest.status === "PENDING" ? "ao decidir, o pedido é cancelado" : "a aprovação já não vale"}. Pede outra vez.</p>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {data.canRequest && (
          <Button size="sm" onClick={() => setAction("request")}>
            Pedir aprovação
          </Button>
        )}
        {latest?.canDecide && (
          <>
            <Button size="sm" onClick={() => setAction("approve")}>
              Aprovar
            </Button>
            <Button size="sm" variant="outline" className="text-red-700" onClick={() => setAction("reject")}>
              Recusar
            </Button>
          </>
        )}
        {latest?.canCancel && (
          <Button size="sm" variant="outline" onClick={() => setAction("cancel")}>
            Cancelar o pedido
          </Button>
        )}
      </div>
      {action && (
        <ApprovalActionDialog
          action={action}
          request={action === "request" ? undefined : latest ?? undefined}
          target={{ entityType, id, code: recordCode ?? "" }}
          onClose={() => setAction(null)}
        />
      )}
    </div>
  );
}
