import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ApprovalReason, ApprovalRequest } from "@opencrm/shared-types";
import { APPROVAL_STATUS_LABEL, decideApproval, requestApproval } from "@/lib/approvals-api";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/** Aprovações (Fase 9h): peças comuns à página e ao cartão das fichas. */

const STATUS_CLASS: Record<ApprovalRequest["status"], string> = {
  PENDING: "border-amber-300 bg-amber-50 text-amber-800",
  APPROVED: "border-green-300 bg-green-50 text-green-800",
  REJECTED: "border-red-300 bg-red-50 text-red-800",
  CANCELLED: "",
};

export function ApprovalStatusBadge({ status }: { status: ApprovalRequest["status"] }) {
  return <Badge className={cn(STATUS_CLASS[status])}>{APPROVAL_STATUS_LABEL[status]}</Badge>;
}

export function ReasonList({ reasons }: { reasons: ApprovalReason[] }) {
  if (!reasons.length) return null;
  return (
    <ul className="list-inside list-disc text-sm">
      {reasons.map((r) => (
        <li key={r.kind}>{r.text}</li>
      ))}
    </ul>
  );
}

/** Invalida o que uma aprovação muda: as listas, o cartão das fichas e a timeline. */
export function useApprovalChanged() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ["approvals"] });
    queryClient.invalidateQueries({ queryKey: ["timeline"] });
  };
}

type Action = "approve" | "reject" | "cancel" | "request";
const TITLE: Record<Action, string> = { approve: "Aprovar", reject: "Recusar", cancel: "Cancelar o pedido", request: "Pedir aprovação" };

/** Diálogo para aprovar (nota opcional), recusar (motivo obrigatório), cancelar ou pedir (nota opcional). */
export function ApprovalActionDialog({
  action,
  request,
  target,
  onClose,
}: {
  action: Action;
  request?: ApprovalRequest;
  /** Ao pedir: o registo. */
  target?: { entityType: ApprovalRequest["entityType"]; id: string; code: string };
  onClose: () => void;
}) {
  const [note, setNote] = useState("");
  const changed = useApprovalChanged();
  const run = useMutation({
    mutationFn: () => (action === "request" ? requestApproval(target!.entityType, target!.id, note) : decideApproval(request!.id, action, note)),
    onSuccess: () => {
      changed();
      onClose();
    },
    // Um pedido cancelado porque o registo mudou também muda as listas.
    onError: changed,
  });
  const needsNote = action === "reject";
  const withNote = action !== "cancel";
  const code = request?.entity?.code ?? target?.code ?? "";
  return (
    <Dialog open onClose={onClose} className="max-w-md">
      <DialogHeader>
        <DialogTitle>
          {TITLE[action]}: {code}
        </DialogTitle>
      </DialogHeader>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!needsNote || note.trim()) run.mutate();
        }}
      >
        {request && <ReasonList reasons={request.reasons} />}
        {withNote && (
          <div className="space-y-1">
            <Label htmlFor="approval-note">{needsNote ? "Motivo *" : "Nota (opcional)"}</Label>
            <Textarea id="approval-note" rows={3} value={note} maxLength={1000} autoFocus onChange={(e) => setNote(e.target.value)} />
          </div>
        )}
        {action === "cancel" && <p className="text-sm">O pedido fica cancelado; para enviar ou confirmar é preciso pedir outra vez.</p>}
        {run.isError && <p className="text-sm text-red-600">{errorMessage(run.error, "Não foi possível gravar.")}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Voltar
          </Button>
          <Button type="submit" className={action === "reject" ? "bg-red-700 hover:bg-red-800" : undefined} disabled={run.isPending || (needsNote && !note.trim())}>
            {run.isPending ? "A gravar..." : TITLE[action]}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
