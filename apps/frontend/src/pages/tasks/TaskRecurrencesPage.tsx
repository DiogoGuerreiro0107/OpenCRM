import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { RecurrenceStatus, Task, TaskRecurrenceRow } from "@opencrm/shared-types";
import { listRecurrences, RECURRENCE_STATUS_CLASSES, RECURRENCE_STATUS_LABELS, stopRecurrence } from "@/lib/recurrences-api";
import { getTask } from "@/lib/tasks-api";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { errorMessage } from "@/lib/errors";
import { useCanWrite } from "@/lib/useCanWrite";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { TaskDialog } from "./TaskDialog";
import { TASK_STATUS_LABELS } from "./task-labels";

const STATUS_FILTERS: Array<{ value: RecurrenceStatus | ""; label: string }> = [
  { value: "ACTIVE", label: "Ativas" },
  { value: "STOPPED", label: "Paradas" },
  { value: "FINISHED", label: "Terminadas" },
  { value: "", label: "Todas" },
];

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("pt-PT") : "—");

/** O que nasce a seguir: no calendário, o prazo; quando a anterior fecha, isso mesmo. */
function nextText(r: TaskRecurrenceRow) {
  if (r.status !== "ACTIVE") return "—";
  return r.mode === "ON_SCHEDULE" ? `Prazo a ${day(r.nextDueAt)}` : "Quando a última fechar";
}

/**
 * Tarefas › Recorrentes (Fase 9d, docs/plano-fase-9-extras.md): as séries de tarefas que se repetem, com a última
 * tarefa e o que nasce a seguir. A repetição configura-se no diálogo da tarefa.
 */
export function TaskRecurrencesPage() {
  const queryClient = useQueryClient();
  const canWrite = useCanWrite("dailyWork");
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const [status, setStatus] = useState<RecurrenceStatus | "">("ACTIVE");
  const [openTask, setOpenTask] = useState<Task | null>(null);
  const list = usePagedList(["task-recurrences", "list", term, status], (cursor) => listRecurrences({ search: term || undefined, status: status || undefined, cursor }));

  const open = useMutation({ mutationFn: (id: string) => getTask(id), onSuccess: setOpenTask });
  const stop = useMutation({
    mutationFn: (taskId: string) => stopRecurrence(taskId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["task-recurrences"] });
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
    },
  });

  return (
    <div className="max-w-6xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Tarefas recorrentes</h1>
        <p className="text-sm text-muted-foreground">
          Tarefas que se repetem: cada série cria a seguinte copiando a última, quando ela fecha ou na data (com antecedência). Configura-se em «Repetir»,
          no diálogo da tarefa.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Pesquisar séries" placeholder="Título da tarefa..." value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" />
        <div className="flex overflow-hidden rounded-md border border-border" role="group" aria-label="Estado">
          {STATUS_FILTERS.map((f) => (
            <button key={f.value} type="button" aria-pressed={status === f.value} onClick={() => setStatus(f.value)} className={cn("px-3 py-1.5 text-sm", status === f.value ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      {(open.isError || stop.isError) && <p className="text-sm text-red-600">{errorMessage(open.error ?? stop.error, "Não foi possível concluir. Tenta novamente.")}</p>}

      <div className="overflow-x-auto rounded-lg border border-border bg-background">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Última tarefa</th>
              <th className="px-3 py-2 font-medium">Repetição</th>
              <th className="whitespace-nowrap px-3 py-2 font-medium">A seguir</th>
              <th className="px-3 py-2 font-medium">Responsável</th>
              <th className="px-3 py-2 text-right font-medium">Criadas</th>
              <th className="px-3 py-2 font-medium">Estado</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {list.isLoading && (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">A carregar...</td>
              </tr>
            )}
            {!list.isLoading && list.items.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">Nenhuma série. Para repetir uma tarefa, abre-a e escolhe a frequência em «Repetir».</td>
              </tr>
            )}
            {list.items.map((r) => (
              <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/30">
                <td className="px-4 py-2">
                  {r.latestTask ? (
                    <button type="button" className="text-left font-medium hover:underline" onClick={() => open.mutate(r.latestTask!.id)}>
                      {r.latestTask.title}
                    </button>
                  ) : (
                    <span className="text-muted-foreground">Sem tarefas</span>
                  )}
                  {r.latestTask && (
                    <span className="block text-xs text-muted-foreground">
                      N.º {r.latestTask.occurrence} · prazo {day(r.latestTask.dueDate)} · {TASK_STATUS_LABELS[r.latestTask.status].toLowerCase()}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 text-muted-foreground">{r.summary.replace(/^Repete-se /, "")}</td>
                <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{nextText(r)}</td>
                <td className="px-3 py-2 text-muted-foreground">{r.latestTask?.assignee.name ?? "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.occurrences}</td>
                <td className="px-3 py-2">
                  <Badge className={RECURRENCE_STATUS_CLASSES[r.status]}>{RECURRENCE_STATUS_LABELS[r.status]}</Badge>
                </td>
                <td className="px-3 py-2 text-right">
                  {canWrite && r.status === "ACTIVE" && r.latestTask && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={stop.isPending}
                      onClick={() => {
                        if (confirm("Parar esta repetição? As tarefas que já existem ficam.")) stop.mutate(r.latestTask!.id);
                      }}
                    >
                      Parar
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["série", "séries"]} />

      <TaskDialog open={!!openTask} task={openTask} onClose={() => setOpenTask(null)} />
    </div>
  );
}
