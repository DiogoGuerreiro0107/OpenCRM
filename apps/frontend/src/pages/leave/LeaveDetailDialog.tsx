import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LeaveRequest } from "@opencrm/shared-types";
import { decideLeaveRequest, formatLeaveDays, formatLeavePeriod, getLeaveOverlaps } from "@/lib/leave-api";
import { useAuth } from "@/lib/AuthContext";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CustomFieldsSection } from "@/components/CustomFieldsSection";
import { LeaveStatusBadge, LeaveTypeLabel, useManagesLeave } from "./leave-ui";

type Action = "approve" | "reject" | "cancel";
const ACTION_LABEL: Record<Action, string> = { approve: "Aprovar", reject: "Recusar", cancel: "Cancelar o pedido" };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" }) : "");

/** Um pedido de ausência (Fase 10d1): o que se pediu, a decisão, as ações e os campos personalizados. */
export function LeaveDetailDialog({ request, onClose }: { request: LeaveRequest; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const manages = useManagesLeave();
  // A rota dos valores dos campos personalizados pede a área «Trabalho diário» (Leitura apenas não a tem).
  const dailyWork = useCanWrite("dailyWork");
  const [current, setCurrent] = useState(request);
  const [action, setAction] = useState<Action | null>(null);
  const [note, setNote] = useState("");
  const decide = useMutation({
    mutationFn: (a: Action) => decideLeaveRequest(current.id, a, note),
    onSuccess: (r) => {
      setCurrent(r);
      setAction(null);
      setNote("");
      queryClient.invalidateQueries({ queryKey: ["leave"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
  const r = current;
  // Os colegas da mesma equipa ausentes no mesmo período (Fase 10d2): ajuda quem decide.
  const open = r.status === "PENDING" || r.status === "APPROVED";
  const overlaps = useQuery({ queryKey: ["leave", "overlaps", r.id], queryFn: () => getLeaveOverlaps(r.id), enabled: open });
  // Os campos personalizados escreve-os quem pediu (enquanto está pendente) e a gestão (entity-registry.ts no backend).
  const canWriteFields = dailyWork && (manages || (r.user.id === user?.id && r.status === "PENDING"));
  const fieldsNotice = dailyWork && r.user.id === user?.id && r.status !== "PENDING" ? "O pedido já não está pendente: só a gestão das férias altera estes campos." : undefined;

  return (
    <Dialog open onClose={onClose} className="max-w-xl">
      <DialogHeader>
        <DialogTitle>Ausência de {r.user.name}</DialogTitle>
      </DialogHeader>
      <div className="space-y-4 text-sm">
        <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2">
          <dt className="text-muted-foreground">Tipo</dt>
          <dd>
            <LeaveTypeLabel type={r.type} />
          </dd>
          <dt className="text-muted-foreground">Período</dt>
          <dd>{formatLeavePeriod(r)}</dd>
          <dt className="text-muted-foreground">Dias</dt>
          <dd>
            {formatLeaveDays(r.days)}
            {r.type && !r.type.deductsBalance && <span className="text-muted-foreground"> (não desconta das férias)</span>}
          </dd>
          <dt className="text-muted-foreground">Estado</dt>
          <dd>
            <LeaveStatusBadge status={r.status} />
          </dd>
          {r.note && (
            <>
              <dt className="text-muted-foreground">Observações</dt>
              <dd className="whitespace-pre-wrap">{r.note}</dd>
            </>
          )}
          <dt className="text-muted-foreground">Pedido</dt>
          <dd>
            {when(r.createdAt)}
            {r.createdBy && r.createdBy.id !== r.user.id && ` · registado por ${r.createdBy.name}`}
          </dd>
          {r.decidedBy && (
            <>
              <dt className="text-muted-foreground">{r.status === "REJECTED" ? "Recusado" : "Aprovado"}</dt>
              <dd>
                {when(r.decidedAt)} · {r.decidedBy.name}
              </dd>
            </>
          )}
          {!r.decidedBy && r.decidedAt && (
            <>
              <dt className="text-muted-foreground">Aprovado</dt>
              <dd className="text-muted-foreground">Registado sem aprovação</dd>
            </>
          )}
          {r.decisionNote && (
            <>
              <dt className="text-muted-foreground">Nota da decisão</dt>
              <dd className="whitespace-pre-wrap">{r.decisionNote}</dd>
            </>
          )}
          {r.cancelledAt && (
            <>
              <dt className="text-muted-foreground">Cancelado</dt>
              <dd>
                {when(r.cancelledAt)}
                {r.cancelledBy && ` · ${r.cancelledBy.name}`}
              </dd>
            </>
          )}
        </dl>

        {open && overlaps.data && (overlaps.data.items.length > 0 || (r.canDecide && overlaps.data.limit)) && (
          <section className="space-y-1 rounded-md border border-border bg-muted/30 p-3" aria-label="Colegas ausentes no mesmo período">
            <h3 className="font-medium">Na mesma equipa, no mesmo período</h3>
            {overlaps.data.items.length === 0 ? (
              <p className="text-muted-foreground">Ninguém.</p>
            ) : (
              <ul className="space-y-1">
                {overlaps.data.items.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center gap-x-2">
                    <strong>{o.user.name}</strong>
                    <LeaveTypeLabel type={o.type} />
                    <span>{formatLeavePeriod(o)}</span>
                    {o.status === "PENDING" && <span className="text-muted-foreground">(pendente)</span>}
                  </li>
                ))}
              </ul>
            )}
            {overlaps.data.limit && (
              <p className="text-xs text-muted-foreground">
                Limite: {overlaps.data.limit} {overlaps.data.limit === 1 ? "pessoa ausente" : "pessoas ausentes"} da mesma equipa ao mesmo tempo (só contam as aprovadas, nos dias úteis).
              </p>
            )}
          </section>
        )}

        {action ? (
          <form
            className="space-y-2 rounded-md border border-border p-3"
            onSubmit={(e) => {
              e.preventDefault();
              decide.mutate(action);
            }}
          >
            {action !== "cancel" && (
              <div className="space-y-1">
                <Label htmlFor="leave-decision-note">{action === "reject" ? "Motivo da recusa" : "Nota (opcional)"}</Label>
                <Textarea id="leave-decision-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} required={action === "reject"} />
              </div>
            )}
            {action === "cancel" && <p>{r.status === "APPROVED" ? "Os dias voltam ao saldo." : "O pedido fica cancelado."}</p>}
            {decide.isError && <p className="text-red-700">{errorMessage(decide.error, "Não foi possível guardar.")}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setAction(null)}>
                Voltar
              </Button>
              <Button type="submit" disabled={decide.isPending} className={action === "approve" ? "" : "bg-red-700 hover:bg-red-700/90"}>
                {ACTION_LABEL[action]}
              </Button>
            </div>
          </form>
        ) : (
          (r.canDecide || r.canCancel) && (
            <div className="flex flex-wrap gap-2">
              {r.canDecide && (
                <>
                  <Button size="sm" onClick={() => setAction("approve")}>
                    Aprovar
                  </Button>
                  <Button size="sm" variant="outline" className="text-red-700" onClick={() => setAction("reject")}>
                    Recusar
                  </Button>
                </>
              )}
              {r.canCancel && (
                <Button size="sm" variant="outline" onClick={() => setAction("cancel")}>
                  Cancelar o pedido
                </Button>
              )}
            </div>
          )
        )}

        <CustomFieldsSection entityType="LEAVE_REQUEST" entityId={r.id} canWrite={canWriteFields} readOnlyNotice={fieldsNotice} />

        <div className="flex justify-end">
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
