import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { LeaveCalendar, LeaveScope } from "@opencrm/shared-types";
import { formatLeavePeriod, getLeaveCalendar } from "@/lib/leave-api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { today } from "./leave-ui";

type Absence = LeaveCalendar["absences"][number];

const WEEKDAY = ["D", "S", "T", "Q", "Q", "S", "S"];
const NO_TYPE_COLOR = "#94a3b8";
const pad = (n: number) => String(n).padStart(2, "0");
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

function monthDays(year: number, month: number) {
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Array.from({ length: last }, (_, i) => `${year}-${pad(month + 1)}-${pad(i + 1)}`);
}

/**
 * Calendário da equipa (Fase 10d2): uma linha por pessoa, uma coluna por dia do mês. As aprovadas a cheio, as pendentes
 * tracejadas, os meios dias em meia célula; os fins de semana e os feriados sombreados; os dias em que uma equipa passa
 * o limite marcados no cabeçalho.
 */
export function LeaveCalendarTab({ manages, onOpen }: { manages: boolean; onOpen: (id: string) => void }) {
  const [anchor, setAnchor] = useState(() => {
    const [y, m] = today().split("-").map(Number);
    return { year: y, month: m - 1 };
  });
  const [scope, setScope] = useState<LeaveScope>("team");
  const days = useMemo(() => monthDays(anchor.year, anchor.month), [anchor]);
  const from = days[0];
  const to = days[days.length - 1];
  const { data, isLoading } = useQuery({ queryKey: ["leave", "calendar", from, to, scope], queryFn: () => getLeaveCalendar(from, to, scope) });

  const move = (delta: number) =>
    setAnchor(({ year, month }) => {
      const d = new Date(Date.UTC(year, month + delta, 1));
      return { year: d.getUTCFullYear(), month: d.getUTCMonth() };
    });
  const monthName = new Intl.DateTimeFormat("pt-PT", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(anchor.year, anchor.month, 1)));
  const monthLabel = monthName.charAt(0).toUpperCase() + monthName.slice(1);
  const todayKey = today();

  const holidays = new Map((data?.holidays ?? []).map((h) => [h.date, h.name]));
  const names = new Map((data?.people ?? []).map((p) => [p.id, p.name]));
  const crowded = new Map<string, string[]>();
  for (const c of data?.crowded ?? []) crowded.set(c.day, [...(crowded.get(c.day) ?? []), c.userIds.map((id) => names.get(id) ?? "?").join(", ")]);
  // A ausência de cada pessoa em cada dia (as aprovadas primeiro).
  const byCell = new Map<string, Absence>();
  for (const a of [...(data?.absences ?? [])].sort((x, y) => (x.status === y.status ? 0 : x.status === "APPROVED" ? 1 : -1))) {
    for (const day of days) if (day >= a.startDate && day <= a.endDate) byCell.set(`${a.userId}|${day}`, a);
  }
  const legend = new Map<string, string>();
  for (const a of data?.absences ?? []) legend.set(a.type?.name ?? "Ausência", a.type?.color ?? NO_TYPE_COLOR);
  const off = (day: string) => weekday(day) === 0 || weekday(day) === 6 || holidays.has(day);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => move(-1)} aria-label="Mês anterior">
          ‹
        </Button>
        <span className="w-40 text-center font-medium">{monthLabel}</span>
        <Button variant="outline" size="sm" onClick={() => move(1)} aria-label="Mês seguinte">
          ›
        </Button>
        <Select aria-label="De quem" value={scope} onChange={(e) => setScope(e.target.value as LeaveScope)} className="w-56">
          <option value="team">Eu e a minha equipa</option>
          <option value="mine">Só eu</option>
          {manages && <option value="all">Todos</option>}
        </Select>
        {data?.limit && (
          <span className="text-xs text-muted-foreground">
            Limite: {data.limit} {data.limit === 1 ? "pessoa ausente" : "pessoas ausentes"} por equipa no mesmo dia útil.
          </span>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-background">
        <table className="w-full min-w-[42rem] table-fixed border-collapse text-xs">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 w-40 border-b border-border bg-background px-3 py-1 text-left font-medium text-muted-foreground">Pessoa</th>
              {days.map((day) => {
                const over = crowded.get(day);
                return (
                  <th
                    key={day}
                    title={[holidays.get(day), over && `Acima do limite: ${over.join(" · ")}`].filter(Boolean).join(" — ") || undefined}
                    className={cn(
                      "border-b border-l border-border px-0 py-1 text-center font-normal",
                      off(day) && "bg-muted text-muted-foreground",
                      over && "bg-red-100 text-red-800",
                      day === todayKey && "font-bold text-primary",
                    )}
                  >
                    <div>{WEEKDAY[weekday(day)]}</div>
                    <div>{Number(day.slice(8))}</div>
                    {over && <div aria-label="Acima do limite">!</div>}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={days.length + 1} className="px-3 py-6 text-center text-muted-foreground">
                  A carregar...
                </td>
              </tr>
            )}
            {data?.people.map((person) => (
              <tr key={person.id} className="border-b border-border last:border-0">
                <th scope="row" className="sticky left-0 z-10 truncate bg-background px-3 py-1 text-left text-sm font-medium" title={person.name}>
                  {person.name}
                </th>
                {days.map((day) => {
                  const a = byCell.get(`${person.id}|${day}`);
                  return (
                    <td key={day} className={cn("h-8 border-l border-border p-0.5", off(day) && "bg-muted")}>
                      {a && <AbsenceCell absence={a} day={day} name={person.name} onOpen={onOpen} />}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {[...legend].map(([name, color]) => (
          <span key={name} className="inline-flex items-center gap-1">
            <span aria-hidden className="inline-block h-3 w-3 rounded-sm" style={{ backgroundColor: color }} />
            {name}
          </span>
        ))}
        <span className="inline-flex items-center gap-1">
          <span aria-hidden className="inline-block h-3 w-3 rounded-sm border border-dashed border-foreground/60" />
          Pendente
        </span>
        <span className="inline-flex items-center gap-1">
          <span aria-hidden className="inline-block h-3 w-3 rounded-sm bg-muted" />
          Fim de semana ou feriado
        </span>
        {(data?.crowded.length ?? 0) > 0 && (
          <span className="inline-flex items-center gap-1">
            <span aria-hidden className="inline-block h-3 w-3 rounded-sm bg-red-100" />
            Acima do limite
          </span>
        )}
      </div>
    </div>
  );
}

function AbsenceCell({ absence: a, day, name, onOpen }: { absence: Absence; day: string; name: string; onOpen: (id: string) => void }) {
  const color = a.type?.color ?? NO_TYPE_COLOR;
  const pending = a.status === "PENDING";
  // Meio dia: «começa à tarde» enche a metade da direita; «acaba ao meio-dia», a da esquerda.
  const afternoon = a.startHalf && day === a.startDate;
  const morning = a.endHalf && day === a.endDate;
  const label = `${name}: ${a.type?.name ?? "Ausência"}, ${formatLeavePeriod(a)}${pending ? " (pendente)" : ""}`;
  return (
    <button type="button" title={label} aria-label={label} onClick={() => onOpen(a.id)} className="flex h-full w-full">
      <span
        className={cn("h-full rounded-sm", afternoon && "ml-auto", afternoon || morning ? "w-1/2" : "w-full", pending && "border border-dashed")}
        style={pending ? { borderColor: color, backgroundColor: `${color}33` } : { backgroundColor: color }}
      />
    </button>
  );
}
