import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LeaveType, LeaveUnit } from "@opencrm/shared-types";
import {
  LEAVE_UNIT_LABEL,
  addHoliday,
  addNationalHolidays,
  createLeaveType,
  formatDay,
  getLeavePolicy,
  listHolidays,
  listLeaveTypes,
  removeHoliday,
  updateLeavePolicy,
  updateLeaveType,
  type LeaveTypeInput,
} from "@/lib/leave-api";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { currentYear, yearOptions } from "@/pages/leave/leave-ui";

/** Configurações › Férias (Fase 10d1, área «Férias: gestão»): a política, os tipos de ausência e os feriados. */
export function LeaveSettingsPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Férias e ausências</h1>
      <PolicyCard />
      <TypesCard />
      <HolidaysCard />
    </div>
  );
}

function PolicyCard() {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ["leave", "policy"], queryFn: getLeavePolicy });
  const [annualDays, setAnnualDays] = useState("");
  const [allowNegative, setAllowNegative] = useState(false);
  const [limit, setLimit] = useState("");
  // Fecho do ano (Fase 10d3).
  const [carryMax, setCarryMax] = useState("");
  const [carryUntil, setCarryUntil] = useState("");
  const [perMonth, setPerMonth] = useState("");
  const [firstMax, setFirstMax] = useState("");
  useEffect(() => {
    if (!data) return;
    const dec = (n: number) => String(n).replace(".", ",");
    setAnnualDays(dec(data.annualDays));
    setAllowNegative(data.allowNegative);
    setLimit(data.maxAbsentPerTeam ? String(data.maxAbsentPerTeam) : "");
    setCarryMax(data.carryOverMaxDays === null ? "" : dec(data.carryOverMaxDays));
    setCarryUntil(data.carryOverUntil ? data.carryOverUntil.split("-").reverse().join("/") : "");
    setPerMonth(dec(data.firstYearDaysPerMonth));
    setFirstMax(dec(data.firstYearMaxDays));
  }, [data]);
  const num = (s: string) => Number(s.trim().replace(",", "."));
  /** 30/04 → 04-30 (o servidor valida; um texto que não é DD/MM vai como está e volta com a mensagem). */
  const monthDay = (s: string) => {
    const m = /^(\d{1,2})\/(\d{1,2})$/.exec(s.trim());
    return m ? `${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : s.trim();
  };
  const save = useMutation({
    mutationFn: () =>
      updateLeavePolicy({
        annualDays: num(annualDays),
        allowNegative,
        maxAbsentPerTeam: limit.trim() ? Number(limit.trim()) : null,
        carryOverMaxDays: carryMax.trim() ? num(carryMax) : null,
        carryOverUntil: carryUntil.trim() ? monthDay(carryUntil) : null,
        firstYearDaysPerMonth: num(perMonth),
        firstYearMaxDays: num(firstMax),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["leave"] }),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Política</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-3 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="flex items-center gap-3">
            <Label htmlFor="leave-annual" className="w-52 shrink-0">
              Dias de férias por ano
            </Label>
            <Input id="leave-annual" inputMode="decimal" value={annualDays} onChange={(e) => setAnnualDays(e.target.value)} className="w-24 text-right" required />
            <span className="text-muted-foreground">o número proposto ao atribuir os dias do ano (cada pessoa pode ter o seu)</span>
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={allowNegative} onChange={(e) => setAllowNegative(e.target.checked)} />
            Permitir pedir mais dias do que o saldo (fica negativo)
          </label>
          <div className="flex items-center gap-3">
            <Label htmlFor="leave-limit" className="w-52 shrink-0">
              Máximo de ausentes por equipa
            </Label>
            <Input id="leave-limit" inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} className="w-24 text-right" placeholder="sem limite" />
            <span className="text-muted-foreground">
              no mesmo dia útil, entre quem tem o mesmo responsável direto; verifica-se ao aprovar (a doença e o que a gestão regista não são travados)
            </span>
          </div>
          <h3 className="pt-2 font-medium">Fecho do ano</h3>
          <div className="flex items-center gap-3">
            <Label htmlFor="leave-carry-max" className="w-52 shrink-0">
              Máximo de dias transportados
            </Label>
            <Input id="leave-carry-max" inputMode="decimal" value={carryMax} onChange={(e) => setCarryMax(e.target.value)} className="w-24 text-right" placeholder="todos" />
            <span className="text-muted-foreground">o que passa do saldo de um ano para o seguinte ao fechar o ano (vazio = todos; 0 = nenhum); o resto caduca</span>
          </div>
          <div className="flex items-center gap-3">
            <Label htmlFor="leave-carry-until" className="w-52 shrink-0">
              Gozam-se até
            </Label>
            <Input id="leave-carry-until" value={carryUntil} onChange={(e) => setCarryUntil(e.target.value)} className="w-24 text-right" placeholder="não caducam" />
            <span className="text-muted-foreground">dia e mês (DD/MM) do ano seguinte; os transportados que ficarem por gozar caducam no dia seguinte (vazio = não caducam)</span>
          </div>
          <h3 className="pt-2 font-medium">Primeiro ano de trabalho</h3>
          <div className="flex items-center gap-3">
            <Label htmlFor="leave-first-month" className="w-52 shrink-0">
              Dias por mês completo
            </Label>
            <Input id="leave-first-month" inputMode="decimal" value={perMonth} onChange={(e) => setPerMonth(e.target.value)} className="w-24 text-right" required />
            <span className="text-muted-foreground">desde a admissão até ao fim do ano (o mês da admissão conta se entrar no dia 1)</span>
          </div>
          <div className="flex items-center gap-3">
            <Label htmlFor="leave-first-max" className="w-52 shrink-0">
              Máximo no primeiro ano
            </Label>
            <Input id="leave-first-max" inputMode="decimal" value={firstMax} onChange={(e) => setFirstMax(e.target.value)} className="w-24 text-right" required />
            <span className="text-muted-foreground">a proposta ao atribuir os dias a quem tem a data de admissão nesse ano</span>
          </div>
          {save.isError && <p className="text-red-700">{errorMessage(save.error, "Não foi possível guardar.")}</p>}
          {save.isSuccess && <p className="text-green-700">Guardado.</p>}
          <Button type="submit" disabled={save.isPending || !data}>
            Guardar
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function TypesCard() {
  const { data: types } = useQuery({ queryKey: ["leave", "types"], queryFn: listLeaveTypes });
  const [editing, setEditing] = useState<LeaveType | "new" | null>(null);
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>Tipos de ausência</CardTitle>
        <Button size="sm" onClick={() => setEditing("new")}>
          Novo tipo
        </Button>
      </CardHeader>
      <CardContent>
        <table className="w-full text-sm">
          <thead className="border-b border-border text-left text-muted-foreground">
            <tr>
              <th className="py-1 font-medium">Tipo</th>
              <th className="py-1 font-medium">Conta</th>
              <th className="py-1 font-medium">Aprovação</th>
              <th className="py-1 font-medium">Desconta das férias</th>
              <th className="py-1 font-medium">Reservado</th>
              <th className="py-1" />
            </tr>
          </thead>
          <tbody>
            {(types ?? []).map((t) => (
              <tr key={t.id} className={`border-b border-border last:border-0 ${t.active ? "" : "text-muted-foreground"}`}>
                <td className="py-1">
                  <span className="inline-flex items-center gap-2">
                    <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full border border-border" style={{ backgroundColor: t.color }} />
                    {t.name}
                    {!t.active && " (desativado)"}
                  </span>
                </td>
                <td className="py-1">{LEAVE_UNIT_LABEL[t.unit]}</td>
                <td className="py-1">{t.requiresApproval ? "Sim" : "Não"}</td>
                <td className="py-1">{t.deductsBalance ? "Sim" : "Não"}</td>
                <td className="py-1">{t.sensitive ? "Sim" : "Não"}</td>
                <td className="py-1 text-right">
                  <Button size="sm" variant="outline" onClick={() => setEditing(t)}>
                    Editar
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-muted-foreground">
          Reservado: quem vê a ausência pela equipa sabe só que a pessoa está ausente (sem o tipo nem as observações). Os tipos não se apagam: desativam-se.
        </p>
        {editing && <TypeDialog type={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      </CardContent>
    </Card>
  );
}

function TypeDialog({ type, onClose }: { type: LeaveType | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<LeaveTypeInput & { active: boolean }>({
    name: type?.name ?? "",
    color: type?.color ?? "#64748b",
    unit: type?.unit ?? "WORKING_DAYS",
    requiresApproval: type?.requiresApproval ?? true,
    deductsBalance: type?.deductsBalance ?? false,
    sensitive: type?.sensitive ?? false,
    active: type?.active ?? true,
  });
  const save = useMutation({
    mutationFn: () => {
      const { active, ...rest } = form;
      return type ? updateLeaveType(type.id, { ...rest, active }) : createLeaveType(rest);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["leave"] });
      onClose();
    },
  });
  const check = (key: "requiresApproval" | "deductsBalance" | "sensitive" | "active", label: string) => (
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={form[key]} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.checked }))} />
      {label}
    </label>
  );
  return (
    <Dialog open onClose={onClose}>
      <DialogHeader>
        <DialogTitle>{type ? `Editar «${type.name}»` : "Novo tipo de ausência"}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="space-y-1">
          <Label htmlFor="leave-type-name">Nome</Label>
          <Input id="leave-type-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} maxLength={80} required />
        </div>
        <div className="flex gap-3">
          <div className="space-y-1">
            <Label htmlFor="leave-type-color">Cor</Label>
            <Input id="leave-type-color" type="color" value={form.color} onChange={(e) => setForm((f) => ({ ...f, color: e.target.value }))} className="h-10 w-16 p-1" />
          </div>
          <div className="flex-1 space-y-1">
            <Label htmlFor="leave-type-unit">Conta</Label>
            <Select id="leave-type-unit" value={form.unit} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value as LeaveUnit }))}>
              <option value="WORKING_DAYS">Dias úteis (sem fins de semana nem feriados)</option>
              <option value="CALENDAR_DAYS">Dias seguidos</option>
            </Select>
          </div>
        </div>
        {check("requiresApproval", "Precisa de aprovação")}
        {check("deductsBalance", "Desconta das férias")}
        {check("sensitive", "Reservado (a equipa não vê o tipo)")}
        {type && check("active", "Ativo")}
        {save.isError && <p className="text-red-700">{errorMessage(save.error, "Não foi possível guardar o tipo.")}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Guardar
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function HolidaysCard() {
  const queryClient = useQueryClient();
  const [year, setYear] = useState(currentYear());
  const { data: holidays } = useQuery({ queryKey: ["leave", "holidays", year], queryFn: () => listHolidays(year) });
  const [date, setDate] = useState("");
  const [name, setName] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const changed = () => queryClient.invalidateQueries({ queryKey: ["leave"] });
  const national = useMutation({
    mutationFn: () => addNationalHolidays(year),
    onSuccess: (r) => {
      setMessage(r.added ? `Acrescentados ${r.added} feriados nacionais.` : "Os feriados nacionais deste ano já lá estavam.");
      changed();
    },
  });
  const add = useMutation({
    mutationFn: () => addHoliday(date, name.trim()),
    onSuccess: () => {
      setDate("");
      setName("");
      setMessage(null);
      changed();
    },
  });
  const remove = useMutation({ mutationFn: removeHoliday, onSuccess: changed });
  const error = national.error ?? add.error ?? remove.error;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Feriados</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          Não contam nos tipos em dias úteis. Um só calendário para todos: os nacionais (incluindo a Sexta-feira Santa, a Páscoa e o Corpo de Deus) e os da
          empresa (o municipal, por exemplo).
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Select aria-label="Ano dos feriados" value={String(year)} onChange={(e) => setYear(Number(e.target.value))} className="w-28">
            {yearOptions().map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </Select>
          <Button variant="outline" onClick={() => national.mutate()} disabled={national.isPending}>
            Acrescentar os nacionais de {year}
          </Button>
        </div>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="holiday-date">Dia</Label>
            <Input id="holiday-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </div>
          <div className="space-y-1">
            <Label htmlFor="holiday-name">Nome</Label>
            <Input id="holiday-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required placeholder="ex.: Feriado municipal" />
          </div>
          <Button type="submit" disabled={add.isPending}>
            Acrescentar
          </Button>
        </form>
        {message && <p className="text-green-700">{message}</p>}
        {error && <p className="text-red-700">{errorMessage(error, "Não foi possível guardar.")}</p>}
        <table className="w-full">
          <tbody>
            {(holidays ?? []).length === 0 && (
              <tr>
                <td className="py-2 text-muted-foreground">Sem feriados em {year}.</td>
              </tr>
            )}
            {(holidays ?? []).map((h) => (
              <tr key={h.id} className="border-b border-border last:border-0">
                <td className="w-28 py-1 tabular-nums">{formatDay(h.date)}</td>
                <td className="py-1">
                  {h.name}
                  {h.kind === "COMPANY" && <span className="text-muted-foreground"> (empresa)</span>}
                </td>
                <td className="py-1 text-right">
                  <Button size="sm" variant="outline" onClick={() => remove.mutate(h.id)} disabled={remove.isPending}>
                    Tirar
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
