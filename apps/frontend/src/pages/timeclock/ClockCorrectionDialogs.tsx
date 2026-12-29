import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ClockCorrection, ClockCorrectionStatus, ClockEntry, ClockPunchKind } from "@opencrm/shared-types";
import {
  CLOCK_CORRECTION_STATUS_LABEL,
  CLOCK_FORM_LABEL,
  CLOCK_KIND_LABEL,
  clockDayOf,
  clockTime,
  createClockCorrection,
  decideClockCorrection,
  describeCorrection,
  type ClockCorrectionInput,
} from "@/lib/timeclock-api";
import { useAuth } from "@/lib/AuthContext";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CustomFieldsSection } from "@/components/CustomFieldsSection";

/** O ponto (Fase 10e1): pedir uma correção e ver uma correção (decidir, cancelar, campos personalizados). */

const STATUS_CLASS: Record<ClockCorrectionStatus, string> = {
  PENDING: "border-amber-300 bg-amber-50 text-amber-800",
  APPROVED: "border-green-300 bg-green-50 text-green-800",
  REJECTED: "border-red-300 bg-red-50 text-red-800",
  CANCELLED: "",
};

export function ClockCorrectionBadge({ status }: { status: ClockCorrectionStatus }) {
  return <Badge className={cn(STATUS_CLASS[status])}>{CLOCK_CORRECTION_STATUS_LABEL[status]}</Badge>;
}

const PUNCH_KINDS: ClockPunchKind[] = ["IN", "BREAK_START", "BREAK_END", "OUT"];
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Lisbon" }) : "");

/**
 * Pedir uma correção (ou, para quem decide as correções da pessoa, corrigir logo). Sem `entry`, acrescenta um registo
 * no dia; com `entry`, muda-o ou tira-o; uma saída por registar só se corrige com a hora da saída.
 */
export function ClockCorrectionDialog({
  userId,
  userName,
  forOther,
  day,
  entry,
  onClose,
  onDone,
}: {
  userId: string;
  userName: string;
  /** Quem corrige decide as correções desta pessoa: fica logo aprovada. */
  forOther: boolean;
  day: string;
  entry?: ClockEntry;
  onClose: () => void;
  onDone: (c: ClockCorrection) => void;
}) {
  const queryClient = useQueryClient();
  const missing = entry?.kind === "MISSING_OUT";
  const [remove, setRemove] = useState(false);
  const [kind, setKind] = useState<ClockPunchKind>(missing ? "OUT" : entry && entry.kind !== "MISSING_OUT" ? entry.kind : "IN");
  const [onDay, setOnDay] = useState(entry && !missing ? clockDayOf(entry.at) : day);
  const [time, setTime] = useState(entry && !missing ? clockTime(entry.at) : "");
  const [reason, setReason] = useState("");
  const save = useMutation({
    mutationFn: () => {
      const input: ClockCorrectionInput = { reason: reason.trim(), ...(forOther ? { userId } : {}), ...(entry ? { replacesEntryId: entry.id } : {}) };
      return createClockCorrection(remove ? input : { ...input, kind, day: onDay, time });
    },
    onSuccess: (c) => {
      queryClient.invalidateQueries({ queryKey: ["timeclock"] });
      onDone(c);
    },
  });
  const title = missing ? "Indicar a hora da saída" : entry ? `Corrigir: ${CLOCK_KIND_LABEL[entry.kind].toLowerCase()} das ${clockTime(entry.at)}` : "Acrescentar um registo";

  return (
    <Dialog open onClose={onClose} className="max-w-md">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        {forOther ? (
          <p className="rounded-md border border-border bg-muted/40 px-3 py-2">
            Corriges o ponto de <strong>{userName}</strong>: a correção fica logo aprovada, e a pessoa recebe um aviso.
          </p>
        ) : (
          <p className="text-muted-foreground">O pedido vai para quem decide as tuas correções. O registo original não se apaga: fica marcado como substituído.</p>
        )}
        {entry && !missing && (
          <div className="flex gap-4" role="radiogroup" aria-label="O que fazer">
            <label className="flex items-center gap-2">
              <input type="radio" name="clock-fix" checked={!remove} onChange={() => setRemove(false)} /> Mudar a hora ou o tipo
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="clock-fix" checked={remove} onChange={() => setRemove(true)} /> Tirar (feito por engano)
            </label>
          </div>
        )}
        {!remove && (
          <div className="grid grid-cols-[1fr_auto_auto] gap-2">
            <div className="space-y-1">
              <Label htmlFor="clock-kind">Registo</Label>
              <Select id="clock-kind" value={kind} disabled={missing} onChange={(e) => setKind(e.target.value as ClockPunchKind)}>
                {PUNCH_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {CLOCK_KIND_LABEL[k]}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="clock-day">Dia</Label>
              <Input id="clock-day" type="date" value={onDay} onChange={(e) => setOnDay(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="clock-time">Hora</Label>
              <Input id="clock-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} required />
            </div>
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor="clock-reason">Motivo</Label>
          <Textarea id="clock-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} rows={2} required placeholder="Ex.: esqueci-me de registar a saída" />
        </div>
        {save.isError && <p className="text-red-700">{errorMessage(save.error, "Não foi possível guardar a correção.")}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={save.isPending || !reason.trim() || (!remove && (!onDay || !time))}>
            {forOther ? "Corrigir" : "Pedir a correção"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

type Action = "approve" | "reject" | "cancel";
const ACTION_LABEL: Record<Action, string> = { approve: "Aprovar", reject: "Recusar", cancel: "Cancelar o pedido" };

/** Uma correção: o que se pede, a decisão, as ações e os campos personalizados. */
export function ClockCorrectionDetail({ correction, onClose }: { correction: ClockCorrection; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const managesClock = useCanWrite("timeclock");
  // A rota dos valores dos campos personalizados pede a área «Trabalho diário» (Leitura apenas não a tem).
  const dailyWork = useCanWrite("dailyWork");
  const [c, setC] = useState(correction);
  const [action, setAction] = useState<Action | null>(null);
  const [note, setNote] = useState("");
  const decide = useMutation({
    mutationFn: (a: Action) => decideClockCorrection(c.id, a, note),
    onSuccess: (r) => {
      setC(r);
      setAction(null);
      setNote("");
      queryClient.invalidateQueries({ queryKey: ["timeclock"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
  const mine = c.requestedBy.id === user?.id;
  const canWriteFields = dailyWork && (managesClock || (mine && c.status === "PENDING"));
  const fieldsNotice = dailyWork && mine && c.status !== "PENDING" ? "A correção já não está pendente: só a gestão do ponto altera estes campos." : undefined;

  return (
    <Dialog open onClose={onClose} className="max-w-xl">
      <DialogHeader>
        <DialogTitle>Correção do ponto de {c.user.name}</DialogTitle>
      </DialogHeader>
      <div className="space-y-4 text-sm">
        <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2">
          <dt className="text-muted-foreground">Correção</dt>
          <dd>
            {CLOCK_FORM_LABEL[c.form]}: {describeCorrection(c)}
          </dd>
          <dt className="text-muted-foreground">Estado</dt>
          <dd>
            <ClockCorrectionBadge status={c.status} />
          </dd>
          <dt className="text-muted-foreground">Motivo</dt>
          <dd className="whitespace-pre-wrap">{c.reason}</dd>
          <dt className="text-muted-foreground">Pedida</dt>
          <dd>
            {when(c.createdAt)}
            {c.requestedBy.id !== c.user.id && ` · por ${c.requestedBy.name}`}
          </dd>
          {c.decidedBy && (
            <>
              <dt className="text-muted-foreground">{c.status === "REJECTED" ? "Recusada" : "Aprovada"}</dt>
              <dd>
                {when(c.decidedAt)} · {c.decidedBy.name}
              </dd>
            </>
          )}
          {c.decisionNote && (
            <>
              <dt className="text-muted-foreground">Nota da decisão</dt>
              <dd className="whitespace-pre-wrap">{c.decisionNote}</dd>
            </>
          )}
          {c.cancelledAt && (
            <>
              <dt className="text-muted-foreground">Cancelada</dt>
              <dd>{when(c.cancelledAt)}</dd>
            </>
          )}
        </dl>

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
                <Label htmlFor="clock-decision-note">{action === "reject" ? "Motivo da recusa" : "Nota (opcional)"}</Label>
                <Textarea id="clock-decision-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} required={action === "reject"} />
              </div>
            )}
            {action === "approve" && <p className="text-muted-foreground">O ponto passa a contar com a correção; o registo original fica, marcado como substituído.</p>}
            {action === "cancel" && <p>O pedido fica cancelado.</p>}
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
          (c.canDecide || c.canCancel) && (
            <div className="flex flex-wrap gap-2">
              {c.canDecide && (
                <>
                  <Button size="sm" onClick={() => setAction("approve")}>
                    Aprovar
                  </Button>
                  <Button size="sm" variant="outline" className="text-red-700" onClick={() => setAction("reject")}>
                    Recusar
                  </Button>
                </>
              )}
              {c.canCancel && (
                <Button size="sm" variant="outline" onClick={() => setAction("cancel")}>
                  Cancelar o pedido
                </Button>
              )}
            </div>
          )
        )}

        <CustomFieldsSection entityType="TIMECLOCK_CORRECTION" entityId={c.id} canWrite={canWriteFields} readOnlyNotice={fieldsNotice} />

        <div className="flex justify-end">
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
