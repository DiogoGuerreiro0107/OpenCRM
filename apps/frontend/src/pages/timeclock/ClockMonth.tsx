import { Fragment, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { ClockCorrection, ClockDay, ClockEntry } from "@opencrm/shared-types";
import {
  CLOCK_KIND_LABEL,
  clockTime,
  clockToday,
  downloadClockMap,
  formatBalance,
  formatClockDay,
  formatMinutes,
  formatMonth,
  getClockDays,
  monthRange,
  occurrenceLabel,
  occurrenceWarns,
  shiftMonth,
  weekStartOf,
} from "@/lib/timeclock-api";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ClockCorrectionDialog } from "./ClockCorrectionDialogs";

const COLUMNS = 8;

/**
 * Os dias de um mês de uma pessoa (Fases 10e1 e 10e2): entrada, saída, pausas, trabalhado, previsto, saldo e estado, com
 * a soma de cada semana; ao abrir um dia, os registos (os substituídos riscados), com «Corrigir» em cada um e
 * «Acrescentar» no dia.
 */
export function ClockMonth({
  userId,
  month,
  onMonth,
  openDay,
  onOpenCorrection,
}: {
  /** Sem pessoa: o próprio. */
  userId?: string;
  month: string;
  onMonth: (month: string) => void;
  /** O dia a abrir (a ligação das notificações). */
  openDay?: string | null;
  onOpenCorrection: (c: ClockCorrection) => void;
}) {
  const range = monthRange(month);
  const days = useQuery({ queryKey: ["timeclock", "days", userId ?? "me", month], queryFn: () => getClockDays({ ...(userId ? { userId } : {}), ...range }) });
  const [open, setOpen] = useState<string | null>(openDay ?? null);
  const [fixing, setFixing] = useState<{ day: string; entry?: ClockEntry } | null>(null);
  const data = days.data;
  const exportMap = useMutation({ mutationFn: () => downloadClockMap(month, data!.user) });
  const canFix = !!data && (data.canRequest || data.canCorrect);
  const thisMonth = clockToday().slice(0, 7);
  const hasSchedule = !!data && data.days.some((d) => d.expectedMinutes !== null);

  // Os dias agrupados por semana (segunda a domingo), para a soma de cada uma.
  const weeks: Array<{ start: string; days: ClockDay[] }> = [];
  for (const d of data?.days ?? []) {
    const start = weekStartOf(d.day);
    if (weeks[weeks.length - 1]?.start !== start) weeks.push({ start, days: [] });
    weeks[weeks.length - 1].days.push(d);
  }

  return (
    <section className="space-y-2" aria-label={`Ponto de ${formatMonth(month)}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" aria-label="Mês anterior" onClick={() => onMonth(shiftMonth(month, -1))}>
          ←
        </Button>
        <span className="min-w-36 text-center font-medium">{formatMonth(month)}</span>
        <Button variant="outline" size="sm" aria-label="Mês seguinte" disabled={month >= thisMonth} onClick={() => onMonth(shiftMonth(month, 1))}>
          →
        </Button>
        {data && (
          <span className="text-sm text-muted-foreground">
            Trabalhado: <strong className="text-foreground">{formatMinutes(data.totalWorkedMinutes)}</strong>
            {hasSchedule && (
              <>
                {" "}
                · previsto {formatMinutes(data.totalExpectedMinutes)} · saldo{" "}
                <strong className={cn(data.totalBalanceMinutes < 0 ? "text-red-700" : data.totalBalanceMinutes > 0 ? "text-green-800" : "text-foreground")}>
                  {formatBalance(data.totalBalanceMinutes)}
                </strong>
              </>
            )}
            {data.schedule ? ` · horário «${data.schedule.name}»` : " · sem horário atribuído"}
            {data.pendingCorrections > 0 && ` · ${data.pendingCorrections} ${data.pendingCorrections === 1 ? "correção pendente" : "correções pendentes"}`}
          </span>
        )}
        <div className="ml-auto flex gap-2">
          {data && (
            <Button size="sm" variant="outline" disabled={exportMap.isPending} onClick={() => exportMap.mutate()}>
              Exportar (CSV)
            </Button>
          )}
          {canFix && (
            <Button size="sm" variant="outline" onClick={() => setFixing({ day: clockToday() < range.to ? clockToday() : range.to })}>
              Acrescentar um registo
            </Button>
          )}
        </div>
      </div>
      {exportMap.isError && <p className="text-sm text-red-700">{errorMessage(exportMap.error, "Não foi possível exportar o mapa.")}</p>}

      {days.isError && <p className="text-sm text-red-700">{errorMessage(days.error, "Não foi possível ler o ponto.")}</p>}
      <div className="overflow-x-auto rounded-lg border border-border bg-background">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Dia</th>
              <th className="px-3 py-2 font-medium">Entrada</th>
              <th className="px-3 py-2 font-medium">Saída</th>
              <th className="px-3 py-2 text-right font-medium">Pausas</th>
              <th className="px-3 py-2 text-right font-medium">Trabalhado</th>
              <th className="px-3 py-2 text-right font-medium">Previsto</th>
              <th className="px-3 py-2 text-right font-medium">Saldo</th>
              <th className="px-3 py-2 font-medium">Estado</th>
            </tr>
          </thead>
          <tbody>
            {days.isLoading && (
              <tr>
                <td colSpan={COLUMNS} className="px-4 py-6 text-center text-muted-foreground">
                  A carregar...
                </td>
              </tr>
            )}
            {data && data.days.length === 0 && (
              <tr>
                <td colSpan={COLUMNS} className="px-4 py-6 text-center text-muted-foreground">
                  Nenhum registo neste mês.
                </td>
              </tr>
            )}
            {weeks.map((w) => (
              <Fragment key={w.start}>
                {w.days.map((d) => (
                  <Fragment key={d.day}>
                    <tr className="cursor-pointer border-b border-border hover:bg-muted/40" onClick={() => setOpen(open === d.day ? null : d.day)} aria-expanded={open === d.day}>
                      <td className="whitespace-nowrap px-3 py-2 font-medium">{formatClockDay(d.day)}</td>
                      <td className="px-3 py-2 tabular-nums">{d.firstIn ? clockTime(d.firstIn) : "—"}</td>
                      <td className="px-3 py-2 tabular-nums">{d.lastOut ? clockTime(d.lastOut) : "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{d.breakMinutes ? formatMinutes(d.breakMinutes) : "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatMinutes(d.workedMinutes)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{d.expectedMinutes === null ? "—" : formatMinutes(d.expectedMinutes)}</td>
                      <td className={cn("whitespace-nowrap px-3 py-2 text-right tabular-nums", (d.balanceMinutes ?? 0) < 0 && "text-red-700", (d.balanceMinutes ?? 0) > 0 && "text-green-800")}>
                        {d.balanceMinutes === null ? "—" : formatBalance(d.balanceMinutes)}
                      </td>
                      <td className="px-3 py-2">
                        <DayState day={d} />
                      </td>
                    </tr>
                    {open === d.day && (
                      <tr className="border-b border-border bg-muted/20">
                        <td colSpan={COLUMNS} className="px-4 py-3">
                          {d.entries.length === 0 && <p className="text-muted-foreground">Sem registos neste dia.</p>}
                          <ul className="space-y-1">
                            {d.entries.map((e) => (
                              <li key={e.id} className="flex flex-wrap items-center gap-x-3">
                                <span className={cn("tabular-nums", e.replacedByCorrectionId && "text-muted-foreground line-through")}>{e.kind === "MISSING_OUT" ? "—:—" : clockTime(e.at)}</span>
                                <span className={cn(e.replacedByCorrectionId && "text-muted-foreground line-through", e.kind === "MISSING_OUT" && "text-amber-800")}>{CLOCK_KIND_LABEL[e.kind]}</span>
                                {e.source === "CORRECTION" && <span className="text-xs text-muted-foreground">corrigido{e.createdBy ? ` por ${e.createdBy.name}` : ""}</span>}
                                {e.source === "KIOSK" && <span className="text-xs text-muted-foreground">no quiosque {e.kiosk?.name ?? ""}</span>}
                                {e.replacedByCorrectionId && <span className="text-xs text-muted-foreground">substituído</span>}
                                {e.pendingCorrectionId && <span className="text-xs text-amber-800">correção pendente</span>}
                                {canFix && !e.replacedByCorrectionId && !e.pendingCorrectionId && (
                                  <button className="text-xs text-primary hover:underline" onClick={() => setFixing({ day: d.day, entry: e })}>
                                    {e.kind === "MISSING_OUT" ? "Indicar a hora da saída" : "Corrigir"}
                                  </button>
                                )}
                              </li>
                            ))}
                          </ul>
                          {canFix && (
                            <button className="mt-2 text-xs text-primary hover:underline" onClick={() => setFixing({ day: d.day })}>
                              Acrescentar um registo neste dia
                            </button>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
                {hasSchedule && <WeekTotal days={w.days} />}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {fixing && data && (
        <ClockCorrectionDialog
          userId={data.user.id}
          userName={data.user.name}
          forOther={!data.canRequest}
          day={fixing.day}
          entry={fixing.entry}
          onClose={() => setFixing(null)}
          onDone={(c) => {
            setFixing(null);
            onOpenCorrection(c);
          }}
        />
      )}
    </section>
  );
}

/** A soma de uma semana (os dias sem saldo não somam). */
function WeekTotal({ days }: { days: ClockDay[] }) {
  const worked = days.reduce((s, d) => s + d.workedMinutes, 0);
  const expected = days.reduce((s, d) => s + (d.expectedMinutes ?? 0), 0);
  const balance = days.reduce((s, d) => s + (d.balanceMinutes ?? 0), 0);
  return (
    <tr className="border-b-2 border-border bg-muted/30 text-xs text-muted-foreground">
      <td colSpan={4} className="px-3 py-1.5 text-right">
        Semana
      </td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{formatMinutes(worked)}</td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{formatMinutes(expected)}</td>
      <td className={cn("whitespace-nowrap px-3 py-1.5 text-right font-medium tabular-nums", balance < 0 && "text-red-700", balance > 0 && "text-green-800")}>{formatBalance(balance)}</td>
      <td />
    </tr>
  );
}

function DayState({ day }: { day: ClockDay }) {
  const parts: Array<[string, string]> = [];
  if (day.open) parts.push(["Em curso", "text-green-800"]);
  for (const o of day.occurrences) parts.push([occurrenceLabel(o), occurrenceWarns(o) ? "text-amber-800 font-medium" : "text-muted-foreground"]);
  if (day.pendingCorrections > 0) parts.push([day.pendingCorrections === 1 ? "Correção pendente" : `${day.pendingCorrections} correções pendentes`, "text-amber-800"]);
  // Sem registos e sem nada a assinalar (hoje, ainda por registar): nada a dizer.
  if (!parts.length) parts.push(day.entries.length ? ["Completo", "text-muted-foreground"] : ["—", "text-muted-foreground"]);
  return (
    <span className="flex flex-wrap gap-x-2">
      {parts.map(([text, cls]) => (
        <span key={text} className={cls}>
          {text}
        </span>
      ))}
    </span>
  );
}
