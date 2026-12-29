import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LeaveRequest } from "@opencrm/shared-types";
import { createLeaveRequest, formatDay, formatLeaveDays, listLeaveTypes, previewLeave, type LeavePeriodInput } from "@/lib/leave-api";
import { useAuth } from "@/lib/AuthContext";
import { errorMessage } from "@/lib/errors";
import { useDebounced } from "@/lib/pagination";
import { Button } from "@/components/ui/button";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { UserPicker } from "@/components/pickers";
import { today, useManagesLeave } from "./leave-ui";

/**
 * Pedir uma ausência (Fase 10d1). Mostra, antes de pedir, os dias que conta (sem fins de semana e feriados, nos tipos
 * em dias úteis) e o saldo do ano. A gestão das férias pode registar por outra pessoa (fica logo aprovado).
 */
export function LeaveRequestDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (r: LeaveRequest) => void }) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const manages = useManagesLeave();
  const { data: types } = useQuery({ queryKey: ["leave", "types"], queryFn: listLeaveTypes });
  const active = (types ?? []).filter((t) => t.active);
  const [userId, setUserId] = useState("");
  const [typeId, setTypeId] = useState("");
  const [startDate, setStartDate] = useState(today());
  const [endDate, setEndDate] = useState(today());
  const [startHalf, setStartHalf] = useState(false);
  const [endHalf, setEndHalf] = useState(false);
  const [note, setNote] = useState("");
  const chosenType = typeId || active[0]?.id || "";
  const oneDay = startDate === endDate;

  const period: LeavePeriodInput = {
    ...(userId && userId !== user?.id ? { userId } : {}),
    typeId: chosenType,
    startDate,
    endDate,
    ...(startHalf ? { startHalf } : {}),
    ...(endHalf ? { endHalf } : {}),
  };
  const debounced = useDebounced(period, 300);
  const preview = useQuery({
    queryKey: ["leave", "preview", debounced],
    queryFn: () => previewLeave(debounced),
    enabled: !!debounced.typeId && !!debounced.startDate && !!debounced.endDate,
    retry: false,
  });

  const create = useMutation({
    mutationFn: () => createLeaveRequest({ ...period, note: note.trim() || null }),
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: ["leave"] });
      onCreated(r);
    },
  });

  const p = preview.data;
  const forOther = !!period.userId;
  return (
    <Dialog open onClose={onClose}>
      <DialogHeader>
        <DialogTitle>Pedir ausência</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        {manages && (
          <div className="space-y-1">
            <Label htmlFor="leave-user">Pessoa</Label>
            <UserPicker id="leave-user" value={userId} onChange={(id) => setUserId(id)} emptyLabel="Eu" allowEmpty />
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor="leave-type">Tipo</Label>
          <Select id="leave-type" value={chosenType} onChange={(e) => setTypeId(e.target.value)}>
            {active.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label htmlFor="leave-start">Primeiro dia</Label>
            <Input
              id="leave-start"
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                if (e.target.value > endDate) setEndDate(e.target.value);
              }}
              required
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="leave-end">Último dia</Label>
            <Input id="leave-end" type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} required />
          </div>
        </div>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={startHalf}
              onChange={(e) => {
                setStartHalf(e.target.checked);
                if (e.target.checked && oneDay) setEndHalf(false);
              }}
            />
            {oneDay ? "Só a tarde" : "Primeiro dia só à tarde"}
          </label>
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={endHalf}
              onChange={(e) => {
                setEndHalf(e.target.checked);
                if (e.target.checked && oneDay) setStartHalf(false);
              }}
            />
            {oneDay ? "Só a manhã" : "Último dia só de manhã"}
          </label>
        </div>
        <div className="space-y-1">
          <Label htmlFor="leave-note">Observações</Label>
          <Textarea id="leave-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} />
        </div>

        <div className="rounded-md border border-border bg-muted/40 p-3 text-sm" aria-live="polite">
          {preview.isError ? (
            <p className="text-red-700">{errorMessage(preview.error, "Não foi possível contar os dias.")}</p>
          ) : !p ? (
            <p className="text-muted-foreground">A contar os dias...</p>
          ) : (
            <>
              <p>
                <strong>{formatLeaveDays(p.days)}</strong>
                {p.deductsBalance ? ` a descontar das férias de ${p.year}.` : " (não desconta das férias)."}
              </p>
              {p.deductsBalance && (
                <p className="text-muted-foreground">
                  Saldo {formatLeaveDays(p.balance)}
                  {p.pending > 0 && `, ${formatLeaveDays(p.pending)} pendentes`} — disponíveis {formatLeaveDays(p.available)}.
                </p>
              )}
              {p.deductsBalance && p.expiring && (
                <p className="text-muted-foreground">
                  {formatLeaveDays(p.expiring.days)} transportados do ano anterior caducam a {formatDay(p.expiring.on)}, antes desta ausência: já não contam.
                </p>
              )}
              {p.deductsBalance && p.days > p.available && (
                <p className={p.allowNegative ? "text-amber-800" : "text-red-700"}>
                  {p.allowNegative ? "Fica com saldo negativo (a política permite)." : "Não há dias suficientes."}
                </p>
              )}
              <p className="text-muted-foreground">
                {forOther ? "Registado pela gestão: fica logo aprovado." : p.requiresApproval ? "Fica pendente até ser aprovado." : "Este tipo não precisa de aprovação: fica logo registado."}
              </p>
            </>
          )}
        </div>

        {create.isError && <p className="text-sm text-red-700">{errorMessage(create.error, "Não foi possível pedir a ausência.")}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={create.isPending || !chosenType}>
            {forOther ? "Registar" : "Pedir"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
