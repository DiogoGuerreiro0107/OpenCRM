import { Repeat } from "lucide-react";
import type { RecurrenceFrequency, RecurrenceMode, TaskRecurrenceInput, TaskRecurrenceRef } from "@opencrm/shared-types";
import {
  FREQUENCY_LABELS,
  FREQUENCY_UNITS,
  MAX_INTERVAL,
  MAX_LEAD_DAYS,
  MAX_OCCURRENCES,
  MODE_HELP,
  MODE_LABELS,
  RECURRENCE_STATUS_LABELS,
  recurrenceSummary,
} from "@/lib/recurrences-api";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";

/** O bloco «Repetir» do diálogo da tarefa (Fase 9d). Texto nos campos numéricos, validado antes de enviar. */
export interface RecurrenceForm {
  /** Vazio = não repete. */
  frequency: "" | RecurrenceFrequency;
  interval: string;
  mode: RecurrenceMode;
  leadDays: string;
  end: "never" | "date" | "count";
  endDate: string;
  maxOccurrences: string;
}

/** O formulário de uma tarefa: com a série ativa, os valores dela; parada ou terminada, os valores mas «não repete». */
export function recurrenceFormOf(current: TaskRecurrenceRef | null | undefined): RecurrenceForm {
  if (!current) return { frequency: "", interval: "1", mode: "AFTER_CLOSE", leadDays: "0", end: "never", endDate: "", maxOccurrences: "" };
  return {
    frequency: current.status === "ACTIVE" ? current.frequency : "",
    interval: String(current.interval),
    mode: current.mode,
    leadDays: String(current.leadDays),
    end: current.endDate ? "date" : current.maxOccurrences ? "count" : "never",
    endDate: current.endDate ? current.endDate.slice(0, 10) : "",
    maxOccurrences: current.maxOccurrences ? String(current.maxOccurrences) : "",
  };
}

const intIn = (v: string, min: number, max: number) => /^\d+$/.test(v.trim()) && Number(v) >= min && Number(v) <= max;

/** O que está mal (o servidor diz o mesmo), ou null. `dueDate` em datetime-local. */
export function recurrenceProblem(f: RecurrenceForm, dueDate: string): string | null {
  if (!f.frequency) return null;
  if (!dueDate) return "Para se repetir, a tarefa precisa de prazo.";
  if (!intIn(f.interval, 1, MAX_INTERVAL)) return `«A cada» é um número inteiro de 1 a ${MAX_INTERVAL}.`;
  if (f.mode === "ON_SCHEDULE" && !intIn(f.leadDays, 0, MAX_LEAD_DAYS)) return `A antecedência é um número inteiro de dias, de 0 a ${MAX_LEAD_DAYS}.`;
  if (f.end === "date" && !f.endDate) return "Indica a data final.";
  if (f.end === "date" && f.endDate < dueDate.slice(0, 10)) return "A data final não pode ser antes do prazo.";
  if (f.end === "count" && !intIn(f.maxOccurrences, 1, MAX_OCCURRENCES)) return `O número de vezes é um inteiro de 1 a ${MAX_OCCURRENCES}.`;
  return null;
}

export function recurrenceInputOf(f: RecurrenceForm): TaskRecurrenceInput {
  return {
    frequency: f.frequency as RecurrenceFrequency,
    interval: Number(f.interval),
    mode: f.mode,
    leadDays: f.mode === "ON_SCHEDULE" ? Number(f.leadDays) : 0,
    endDate: f.end === "date" ? f.endDate : null,
    maxOccurrences: f.end === "count" ? Number(f.maxOccurrences) : null,
  };
}

/** O que guardar: começar/mudar («set»), parar («stop») ou nada. */
export function recurrenceAction(f: RecurrenceForm, current: TaskRecurrenceRef | null | undefined): "set" | "stop" | null {
  const active = current?.status === "ACTIVE";
  if (!f.frequency) return active ? "stop" : null;
  if (!active) return "set";
  const now = recurrenceInputOf(f);
  const before = recurrenceInputOf(recurrenceFormOf(current));
  return JSON.stringify(now) === JSON.stringify(before) ? null : "set";
}

export function RecurrenceFields({
  value,
  onChange,
  current,
  occurrence,
}: {
  value: RecurrenceForm;
  onChange: (f: RecurrenceForm) => void;
  current: TaskRecurrenceRef | null | undefined;
  occurrence: number | null | undefined;
}) {
  const set = (patch: Partial<RecurrenceForm>) => onChange({ ...value, ...patch });
  const unit = value.frequency ? FREQUENCY_UNITS[value.frequency] : null;
  const action = recurrenceAction(value, current);
  return (
    <div className="space-y-3 rounded-md border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-medium">
          <Repeat className="h-4 w-4" aria-hidden /> Repetir
        </p>
        {current && occurrence && (
          <span className="text-xs text-muted-foreground">
            N.º {occurrence} de {current.occurrences} da série · {RECURRENCE_STATUS_LABELS[current.status].toLowerCase()}
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label htmlFor="recurrence-frequency">Frequência</Label>
          <Select id="recurrence-frequency" value={value.frequency} onChange={(e) => set({ frequency: e.target.value as RecurrenceForm["frequency"] })}>
            <option value="">Não repete</option>
            {(Object.keys(FREQUENCY_LABELS) as RecurrenceFrequency[]).map((f) => (
              <option key={f} value={f}>
                {FREQUENCY_LABELS[f]}
              </option>
            ))}
          </Select>
        </div>
        {unit && (
          <div className="space-y-1">
            <Label htmlFor="recurrence-interval">A cada</Label>
            <div className="flex items-center gap-2">
              <Input id="recurrence-interval" inputMode="numeric" className="w-20 text-right" value={value.interval} onChange={(e) => set({ interval: e.target.value })} />
              <span className="text-sm text-muted-foreground">{value.interval.trim() === "1" ? unit[0] : unit[1]}</span>
            </div>
          </div>
        )}
      </div>
      {unit && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="recurrence-mode">A seguinte nasce</Label>
              <Select id="recurrence-mode" value={value.mode} onChange={(e) => set({ mode: e.target.value as RecurrenceMode })}>
                {(Object.keys(MODE_LABELS) as RecurrenceMode[]).map((m) => (
                  <option key={m} value={m}>
                    {MODE_LABELS[m]}
                  </option>
                ))}
              </Select>
            </div>
            {value.mode === "ON_SCHEDULE" && (
              <div className="space-y-1">
                <Label htmlFor="recurrence-lead">Antecedência</Label>
                <div className="flex items-center gap-2">
                  <Input id="recurrence-lead" inputMode="numeric" className="w-20 text-right" value={value.leadDays} onChange={(e) => set({ leadDays: e.target.value })} />
                  <span className="text-sm text-muted-foreground">dias antes do prazo</span>
                </div>
              </div>
            )}
          </div>
          <p className="text-xs text-muted-foreground">{MODE_HELP[value.mode]} Copia a última tarefa da série (título, responsável, ligações, prioridade, horário e lembretes).</p>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="recurrence-end">Termina</Label>
              <Select id="recurrence-end" value={value.end} onChange={(e) => set({ end: e.target.value as RecurrenceForm["end"] })}>
                <option value="never">Nunca</option>
                <option value="date">Numa data</option>
                <option value="count">Ao fim de N vezes</option>
              </Select>
            </div>
            {value.end === "date" && (
              <div className="space-y-1">
                <Label htmlFor="recurrence-end-date">Último prazo até</Label>
                <Input id="recurrence-end-date" type="date" value={value.endDate} onChange={(e) => set({ endDate: e.target.value })} />
              </div>
            )}
            {value.end === "count" && (
              <div className="space-y-1">
                <Label htmlFor="recurrence-count">Número de vezes</Label>
                <Input id="recurrence-count" inputMode="numeric" className="w-24 text-right" value={value.maxOccurrences} onChange={(e) => set({ maxOccurrences: e.target.value })} />
              </div>
            )}
          </div>
        </>
      )}
      {current?.status === "ACTIVE" && current.mode === "ON_SCHEDULE" && current.nextDueAt && action === null && (
        <p className="text-xs text-muted-foreground">Próxima: prazo a {new Date(current.nextDueAt).toLocaleDateString("pt-PT")}.</p>
      )}
      {current && current.status !== "ACTIVE" && !value.frequency && (
        <p className="text-xs text-muted-foreground">
          A repetição {current.status === "STOPPED" ? "está parada" : "terminou"} ({recurrenceSummary(current).replace(/^Repete-se/, "repetia-se")}). Escolhe a frequência
          para a retomar a partir da última tarefa.
        </p>
      )}
      {action === "stop" && <p className="text-xs text-amber-700">Ao guardar, a série deixa de se repetir (as tarefas que já existem ficam).</p>}
    </div>
  );
}
