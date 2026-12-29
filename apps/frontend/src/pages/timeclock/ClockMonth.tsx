import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ClockCorrection, ClockDay, ClockEntry } from "@opencrm/shared-types";
import { CLOCK_KIND_LABEL, clockTime, clockToday, formatClockDay, formatMinutes, formatMonth, getClockDays, monthRange, shiftMonth } from "@/lib/timeclock-api";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ClockCorrectionDialog } from "./ClockCorrectionDialogs";

/**
 * Os dias de um mês de uma pessoa (Fase 10e1): entrada, saída, pausas, trabalhado e estado; ao abrir um dia, os registos
 * (os substituídos riscados), com «Corrigir» em cada um e «Acrescentar» no dia.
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
  const canFix = !!data && (data.canRequest || data.canCorrect);
  const thisMonth = clockToday().slice(0, 7);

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
            Trabalhado no mês: <strong className="text-foreground">{formatMinutes(data.totalWorkedMinutes)}</strong>
            {data.pendingCorrections > 0 && ` · ${data.pendingCorrections} ${data.pendingCorrections === 1 ? "correção pendente" : "correções pendentes"}`}
          </span>
        )}
        {canFix && (
          <Button size="sm" variant="outline" className="ml-auto" onClick={() => setFixing({ day: clockToday() < range.to ? clockToday() : range.to })}>
            Acrescentar um registo
          </Button>
        )}
      </div>

      {days.isError && <p className="text-sm text-red-700">{errorMessage(days.error, "Não foi possível ler o ponto.")}</p>}
      <div className="overflow-x-auto rounded-lg border border-border bg-background">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Dia</th>
              <th className="px-4 py-2 font-medium">Entrada</th>
              <th className="px-4 py-2 font-medium">Saída</th>
              <th className="px-4 py-2 text-right font-medium">Pausas</th>
              <th className="px-4 py-2 text-right font-medium">Trabalhado</th>
              <th className="px-4 py-2 font-medium">Estado</th>
            </tr>
          </thead>
          <tbody>
            {days.isLoading && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">
                  A carregar...
                </td>
              </tr>
            )}
            {data && data.days.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">
                  Nenhum registo neste mês.
                </td>
              </tr>
            )}
            {data?.days.map((d) => (
              <Fragment key={d.day}>
                <tr className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/40" onClick={() => setOpen(open === d.day ? null : d.day)} aria-expanded={open === d.day}>
                  <td className="whitespace-nowrap px-4 py-2 font-medium">{formatClockDay(d.day)}</td>
                  <td className="px-4 py-2 tabular-nums">{d.firstIn ? clockTime(d.firstIn) : "—"}</td>
                  <td className="px-4 py-2 tabular-nums">{d.lastOut ? clockTime(d.lastOut) : "—"}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{d.breakMinutes ? formatMinutes(d.breakMinutes) : "—"}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatMinutes(d.workedMinutes)}</td>
                  <td className="px-4 py-2">
                    <DayState day={d} />
                  </td>
                </tr>
                {open === d.day && (
                  <tr className="border-b border-border bg-muted/20">
                    <td colSpan={6} className="px-4 py-3">
                      <ul className="space-y-1">
                        {d.entries.map((e) => (
                          <li key={e.id} className="flex flex-wrap items-center gap-x-3">
                            <span className={cn("tabular-nums", e.replacedByCorrectionId && "text-muted-foreground line-through")}>{e.kind === "MISSING_OUT" ? "—:—" : clockTime(e.at)}</span>
                            <span className={cn(e.replacedByCorrectionId && "text-muted-foreground line-through", e.kind === "MISSING_OUT" && "text-amber-800")}>{CLOCK_KIND_LABEL[e.kind]}</span>
                            {e.source === "CORRECTION" && <span className="text-xs text-muted-foreground">corrigido{e.createdBy ? ` por ${e.createdBy.name}` : ""}</span>}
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

function DayState({ day }: { day: ClockDay }) {
  const parts: Array<[string, string]> = [];
  if (day.open) parts.push(["Em curso", "text-green-800"]);
  if (day.missingOut) parts.push(["Saída por registar", "text-amber-800 font-medium"]);
  if (day.pendingCorrections > 0) parts.push([day.pendingCorrections === 1 ? "Correção pendente" : `${day.pendingCorrections} correções pendentes`, "text-amber-800"]);
  if (!parts.length) parts.push(["Completo", "text-muted-foreground"]);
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
