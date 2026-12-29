import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ClockSchedule, ClockScheduleKind, ClockSchedulePerson } from "@opencrm/shared-types";
import {
  SCHEDULE_KIND_LABEL,
  WEEKDAY_LABEL,
  assignClockSchedule,
  clockToday,
  formatMinutes,
  getScheduleHistory,
  listClockSchedules,
  listSchedulePeople,
  saveClockSchedule,
  unassignClockSchedule,
  type ClockScheduleInput,
} from "@/lib/timeclock-api";
import { errorMessage } from "@/lib/errors";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";

/** Configurações › Ponto (Fase 10e2): os horários e os horários de cada pessoa (área restrita «Ponto: gestão»). */

const WEEK = [1, 2, 3, 4, 5, 6, 7];
const dayText = (s: string) => s.split("-").reverse().join("/");

/** «7:30», «7» ou «7,5» → minutos; null se não for um número de horas. */
function parseHours(value: string): number | null {
  const v = value.trim();
  const hm = /^(\d{1,2}):([0-5]\d)$/.exec(v);
  if (hm) return Number(hm[1]) * 60 + Number(hm[2]);
  const n = Number(v.replace(",", "."));
  return v && Number.isFinite(n) && n > 0 ? Math.round(n * 60) : null;
}

function describeDays(s: ClockSchedule) {
  if (s.kind === "EXEMPT") return "Sem previsto";
  return s.days
    .map((d) => `${WEEKDAY_LABEL[d.weekday].slice(0, 3)} ${s.kind === "FIXED" ? `${d.start}–${d.end}` : formatMinutes(d.expectedMinutes)}`)
    .join(" · ");
}

export function SchedulesCard() {
  const schedules = useQuery({ queryKey: ["timeclock", "schedules"], queryFn: listClockSchedules });
  const [editing, setEditing] = useState<ClockSchedule | "new" | null>(null);
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>Horários</CardTitle>
        <Button size="sm" onClick={() => setEditing("new")}>
          Novo horário
        </Button>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <p className="text-muted-foreground">
          O saldo de cada dia é o trabalhado menos o previsto no horário; dentro da tolerância conta 0. Os feriados e as ausências aprovadas (com o módulo das
          férias) tiram o previsto. Depois de atribuído, um horário já não muda os dias: cria outro e atribui-o a partir de uma data.
        </p>
        {schedules.isError && <p className="text-red-700">{errorMessage(schedules.error, "Não foi possível ler os horários.")}</p>}
        {schedules.data?.length === 0 && <p className="text-muted-foreground">Ainda não há horários.</p>}
        <ul className="divide-y divide-border rounded-md border border-border">
          {schedules.data?.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
              <button className="font-medium text-primary hover:underline" onClick={() => setEditing(s)}>
                {s.name}
              </button>
              <Badge>{SCHEDULE_KIND_LABEL[s.kind]}</Badge>
              {!s.active && <Badge className="border-border bg-muted text-muted-foreground">Desativado</Badge>}
              {s.inUse && <span className="text-xs text-muted-foreground">em uso</span>}
              <span className="w-full text-xs text-muted-foreground">
                {describeDays(s)}
                {s.kind !== "EXEMPT" && ` · tolerância ${s.toleranceMinutes} min`}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
      {editing && <ScheduleDialog schedule={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

type DayForm = { on: boolean; start: string; end: string; pause: string; hours: string };

function ScheduleDialog({ schedule, onClose }: { schedule: ClockSchedule | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(schedule?.name ?? "");
  const [kind, setKind] = useState<ClockScheduleKind>(schedule?.kind ?? "FIXED");
  const [tolerance, setTolerance] = useState(String(schedule?.toleranceMinutes ?? 5));
  const [active, setActive] = useState(schedule?.active ?? true);
  const [days, setDays] = useState<Record<number, DayForm>>(() =>
    Object.fromEntries(
      WEEK.map((w) => {
        const d = schedule?.days.find((x) => x.weekday === w);
        const hours = d ? `${Math.floor(d.expectedMinutes / 60)}:${String(d.expectedMinutes % 60).padStart(2, "0")}` : "8:00";
        return [w, d ? { on: true, start: d.start ?? "09:00", end: d.end ?? "18:00", pause: String(d.breakMinutes), hours } : { on: !schedule && w <= 5, start: "09:00", end: "18:00", pause: "60", hours }];
      }),
    ),
  );
  const locked = !!schedule?.inUse;
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (input: ClockScheduleInput) => saveClockSchedule(schedule?.id ?? null, input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["timeclock"] });
      onClose();
    },
  });
  const set = (w: number, patch: Partial<DayForm>) => setDays((all) => ({ ...all, [w]: { ...all[w], ...patch } }));

  function submit() {
    setProblem(null);
    const list: ClockScheduleInput["days"] = [];
    if (kind !== "EXEMPT") {
      for (const w of WEEK) {
        const d = days[w];
        if (!d.on) continue;
        if (kind === "FIXED") list.push({ weekday: w, start: d.start, end: d.end, breakMinutes: Number(d.pause || 0) });
        else {
          const minutes = parseHours(d.hours);
          if (minutes === null) return setProblem(`As horas de ${WEEKDAY_LABEL[w].toLowerCase()} não são um número de horas (ex.: 7:30)`);
          list.push({ weekday: w, expectedMinutes: minutes });
        }
      }
    }
    save.mutate({ name: name.trim(), kind, toleranceMinutes: Number(tolerance || 0), active, days: list });
  }

  return (
    <Dialog open onClose={onClose} className="max-w-2xl">
      <DialogHeader>
        <DialogTitle>{schedule ? `Horário «${schedule.name}»` : "Novo horário"}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="grid grid-cols-[1fr_auto_auto] gap-3">
          <div className="space-y-1">
            <Label htmlFor="schedule-name">Nome</Label>
            <Input id="schedule-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
          </div>
          <div className="space-y-1">
            <Label htmlFor="schedule-kind">Tipo</Label>
            <Select id="schedule-kind" value={kind} disabled={locked} onChange={(e) => setKind(e.target.value as ClockScheduleKind)}>
              {(Object.keys(SCHEDULE_KIND_LABEL) as ClockScheduleKind[]).map((k) => (
                <option key={k} value={k}>
                  {SCHEDULE_KIND_LABEL[k]}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="schedule-tolerance">Tolerância (min)</Label>
            <Input id="schedule-tolerance" inputMode="numeric" value={tolerance} onChange={(e) => setTolerance(e.target.value)} className="w-24 text-right" />
          </div>
        </div>
        {locked && <p className="rounded-md border border-border bg-muted/40 px-3 py-2">Este horário já foi atribuído: o tipo e os dias não mudam (mudariam o saldo passado). Para mudar, cria outro e atribui-o a partir de uma data.</p>}
        {kind === "EXEMPT" ? (
          <p className="text-muted-foreground">Na isenção de horário regista-se o ponto, sem horas previstas nem saldo.</p>
        ) : (
          <table className="w-full">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-1 font-medium">Dia</th>
                {kind === "FIXED" ? (
                  <>
                    <th className="py-1 font-medium">Entrada</th>
                    <th className="py-1 font-medium">Saída</th>
                    <th className="py-1 font-medium">Pausa (min)</th>
                  </>
                ) : (
                  <th className="py-1 font-medium">Horas previstas</th>
                )}
              </tr>
            </thead>
            <tbody>
              {WEEK.map((w) => {
                const d = days[w];
                return (
                  <tr key={w}>
                    <td className="py-1 pr-3">
                      <label className="flex items-center gap-2">
                        <input type="checkbox" checked={d.on} disabled={locked} onChange={(e) => set(w, { on: e.target.checked })} /> {WEEKDAY_LABEL[w]}
                      </label>
                    </td>
                    {kind === "FIXED" ? (
                      <>
                        <td className="py-1 pr-2">
                          <Input type="time" aria-label={`Entrada de ${WEEKDAY_LABEL[w]}`} value={d.start} disabled={locked || !d.on} onChange={(e) => set(w, { start: e.target.value })} required={d.on} />
                        </td>
                        <td className="py-1 pr-2">
                          <Input type="time" aria-label={`Saída de ${WEEKDAY_LABEL[w]}`} value={d.end} disabled={locked || !d.on} onChange={(e) => set(w, { end: e.target.value })} required={d.on} />
                        </td>
                        <td className="py-1">
                          <Input inputMode="numeric" aria-label={`Pausa de ${WEEKDAY_LABEL[w]}`} value={d.pause} disabled={locked || !d.on} onChange={(e) => set(w, { pause: e.target.value })} className="w-20 text-right" />
                        </td>
                      </>
                    ) : (
                      <td className="py-1">
                        <Input aria-label={`Horas de ${WEEKDAY_LABEL[w]}`} value={d.hours} disabled={locked || !d.on} onChange={(e) => set(w, { hours: e.target.value })} className="w-24 text-right" placeholder="7:30" />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Ativo (um horário desativado não se atribui; onde já está atribuído continua a valer)
        </label>
        {(problem || save.isError) && <p className="text-red-700">{problem ?? errorMessage(save.error, "Não foi possível guardar o horário.")}</p>}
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

export function SchedulePeopleCard() {
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim());
  const list = usePagedList(["timeclock", "schedule-people", q], (cursor) => listSchedulePeople({ ...(q ? { search: q } : {}), cursor, limit: 25 }));
  const [person, setPerson] = useState<ClockSchedulePerson["user"] | null>(null);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Horários das pessoas</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <p className="text-muted-foreground">
          O horário vale a partir da data indicada. Antes da primeira atribuição não há previsto nem saldo (o ponto regista-se na mesma). Atribuir e tirar
          ficam na auditoria.
        </p>
        <Input aria-label="Pesquisar pessoa nos horários" placeholder="Pesquisar pessoa" value={search} onChange={(e) => setSearch(e.target.value)} className="w-64" />
        {list.isError && <p className="text-red-700">{errorMessage(list.error, "Não foi possível ler as pessoas.")}</p>}
        <ul className="divide-y divide-border rounded-md border border-border">
          {list.items.map((r) => (
            <li key={r.user.id} className="flex flex-wrap items-center gap-x-3 px-3 py-2">
              <span className="min-w-40 font-medium">{r.user.name}</span>
              <span className={r.schedule ? "" : "text-muted-foreground"}>{r.schedule?.name ?? "Sem horário"}</span>
              {r.next && (
                <span className="text-xs text-muted-foreground">
                  a partir de {dayText(r.next.startsOn)}: {r.next.schedule.name}
                </span>
              )}
              <Button size="sm" variant="outline" className="ml-auto" onClick={() => setPerson(r.user)}>
                Horário
              </Button>
            </li>
          ))}
        </ul>
        <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["pessoa", "pessoas"]} />
      </CardContent>
      {person && <PersonScheduleDialog person={person} onClose={() => setPerson(null)} />}
    </Card>
  );
}

function PersonScheduleDialog({ person, onClose }: { person: { id: string; name: string }; onClose: () => void }) {
  const queryClient = useQueryClient();
  const schedules = useQuery({ queryKey: ["timeclock", "schedules"], queryFn: listClockSchedules });
  const history = useQuery({ queryKey: ["timeclock", "schedule-history", person.id], queryFn: () => getScheduleHistory(person.id) });
  const [scheduleId, setScheduleId] = useState("");
  const [startsOn, setStartsOn] = useState(clockToday());
  const done = () => queryClient.invalidateQueries({ queryKey: ["timeclock"] });
  const assign = useMutation({ mutationFn: () => assignClockSchedule({ userId: person.id, scheduleId, startsOn }), onSuccess: done });
  const remove = useMutation({ mutationFn: unassignClockSchedule, onSuccess: done });
  // Um aviso só fica enquanto vale: a ação seguinte, num ou noutro, limpa-o.
  const doAssign = () => {
    remove.reset();
    assign.mutate();
  };
  const doRemove = (id: string) => {
    assign.reset();
    remove.mutate(id);
  };
  const options = (schedules.data ?? []).filter((s) => s.active);

  return (
    <Dialog open onClose={onClose} className="max-w-lg">
      <DialogHeader>
        <DialogTitle>Horário de {person.name}</DialogTitle>
      </DialogHeader>
      <div className="space-y-4 text-sm">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            doAssign();
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="assign-schedule">Horário</Label>
            <Select id="assign-schedule" value={scheduleId} onChange={(e) => setScheduleId(e.target.value)} className="w-52" required>
              <option value="">Escolhe um horário</option>
              {options.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="assign-from">A partir de</Label>
            <Input id="assign-from" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} required />
          </div>
          <Button type="submit" disabled={assign.isPending || !scheduleId}>
            Atribuir
          </Button>
        </form>
        {assign.isError && <p className="text-red-700">{errorMessage(assign.error, "Não foi possível atribuir o horário.")}</p>}
        {remove.isError && <p className="text-red-700">{errorMessage(remove.error, "Não foi possível tirar a atribuição.")}</p>}
        <div className="space-y-1">
          <h3 className="font-medium">Histórico</h3>
          {history.data?.items.length === 0 && <p className="text-muted-foreground">Sem horários atribuídos.</p>}
          <ul className="divide-y divide-border rounded-md border border-border">
            {history.data?.items.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center gap-x-3 px-3 py-2">
                <span className="tabular-nums">desde {dayText(h.startsOn)}</span>
                <span className="font-medium">{h.schedule.name}</span>
                <span className="text-xs text-muted-foreground">por {h.createdBy.name}</span>
                <button
                  className="ml-auto text-xs text-red-700 hover:underline"
                  disabled={remove.isPending}
                  onClick={() => {
                    if (window.confirm(`Tirar o horário «${h.schedule.name}» desde ${dayText(h.startsOn)}? O saldo desses dias volta a contar com o horário anterior.`)) doRemove(h.id);
                  }}
                >
                  Tirar
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex justify-end">
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
