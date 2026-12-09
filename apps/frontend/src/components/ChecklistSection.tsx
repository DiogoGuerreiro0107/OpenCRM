import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Pencil, Trash2, X } from "lucide-react";
import type { TaskChecklist, TaskChecklistItem } from "@opencrm/shared-types";
import { MAX_LABEL, MAX_TASK_ITEMS, addChecklistItem, deleteChecklistItem, getTaskChecklist, updateChecklistItem } from "@/lib/checklists-api";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** Enter grava o campo, sem submeter o formulário à volta (a secção vive dentro do diálogo da tarefa). */
const onEnter = (action: () => void) => (e: React.KeyboardEvent) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  action();
};

const when = (iso: string) => new Date(iso).toLocaleString("pt-PT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/**
 * Checklist de uma tarefa ou assistência (Fase 9e, módulo checklists): cópia do modelo do tipo, mais o que se
 * acrescentar. Cada mudança grava logo. Só com a tarefa em aberto; com o modelo obrigatório, a tarefa só se conclui com
 * todos os itens marcados (o servidor confirma). Sem <form> próprio: pode estar dentro de outro formulário.
 */
export function ChecklistSection({ taskId, closed, canEdit, emptyText }: { taskId: string; closed: boolean; canEdit: boolean; emptyText?: string }) {
  const queryClient = useQueryClient();
  const key = ["task-checklist", taskId];
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => getTaskChecklist(taskId) });
  const [newLabel, setNewLabel] = useState("");
  const [editing, setEditing] = useState<{ id: string; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const editable = canEdit && !closed;
  const done = (checklist: TaskChecklist) => {
    setError(null);
    queryClient.setQueryData(key, checklist);
    // O resumo («3/5») da lista das tarefas.
    queryClient.invalidateQueries({ queryKey: ["tasks"] });
  };
  const onError = (fallback: string) => (err: unknown) => {
    setError(errorMessage(err, fallback));
    queryClient.invalidateQueries({ queryKey: key });
  };

  const toggle = useMutation({
    mutationFn: (item: TaskChecklistItem) => updateChecklistItem(taskId, item.id, { checked: !item.checkedAt }),
    onSuccess: done,
    onError: onError("Não foi possível marcar o item."),
  });
  const rename = useMutation({
    mutationFn: (change: { id: string; label: string }) => updateChecklistItem(taskId, change.id, { label: change.label }),
    onSuccess: (checklist) => {
      setEditing(null);
      done(checklist);
    },
    onError: onError("Não foi possível mudar o texto."),
  });
  const add = useMutation({
    mutationFn: () => addChecklistItem(taskId, newLabel.trim()),
    onSuccess: (checklist) => {
      setNewLabel("");
      done(checklist);
    },
    onError: onError("Não foi possível acrescentar o item."),
  });
  const remove = useMutation({
    mutationFn: (itemId: string) => deleteChecklistItem(taskId, itemId),
    onSuccess: done,
    onError: onError("Não foi possível apagar o item."),
  });

  const saveLabel = (item: TaskChecklistItem) => {
    const label = editing?.label.trim();
    if (label && label !== item.label) rename.mutate({ id: item.id, label });
    else setEditing(null);
  };
  const addItem = () => {
    if (newLabel.trim() && !add.isPending) add.mutate();
  };

  const items = data?.items ?? [];
  const checked = items.filter((i) => i.checkedAt).length;
  const busy = toggle.isPending || rename.isPending || add.isPending || remove.isPending;

  if (isLoading) return null;
  // Sem itens e sem poder acrescentar, a secção não diz nada (ou só `emptyText`).
  if (items.length === 0 && !editable) return emptyText ? <p className="text-sm text-muted-foreground">{emptyText}</p> : null;

  return (
    <section className="space-y-2" aria-label="Checklist">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">Checklist</h3>
        {items.length > 0 && (
          <span className={cn("text-xs", checked === items.length ? "text-green-700" : "text-muted-foreground")}>
            {checked} de {items.length}
          </span>
        )}
        {data?.required && (
          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">Obrigatória para concluir</span>
        )}
      </div>
      {closed && items.length > 0 && <p className="text-xs text-muted-foreground">A tarefa está fechada: reabre-a para mudar a checklist.</p>}

      <ul className="space-y-1">
        {items.map((item) => {
          const locked = data?.required && item.fromTemplate;
          return (
            <li key={item.id} className="flex items-start gap-2 rounded-md px-1 py-1 hover:bg-muted/40">
              <input
                type="checkbox"
                className="mt-1"
                aria-label={item.label}
                checked={!!item.checkedAt}
                disabled={!editable || busy}
                onChange={() => toggle.mutate(item)}
              />
              <div className="min-w-0 flex-1">
                {editing?.id === item.id ? (
                  <div className="flex gap-1">
                    <Input
                      autoFocus
                      aria-label="Texto do item"
                      value={editing.label}
                      maxLength={MAX_LABEL}
                      onChange={(e) => setEditing({ id: item.id, label: e.target.value })}
                      onKeyDown={onEnter(() => saveLabel(item))}
                      className="h-8"
                    />
                    <Button type="button" size="sm" variant="outline" aria-label="Guardar o texto" disabled={busy || !editing.label.trim()} onClick={() => saveLabel(item)}>
                      <Check className="h-4 w-4" />
                    </Button>
                    <Button type="button" size="sm" variant="outline" aria-label="Não mudar o texto" onClick={() => setEditing(null)}>
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ) : (
                  <>
                    <p className={cn("break-words text-sm", item.checkedAt && "text-muted-foreground line-through")}>{item.label}</p>
                    {item.checkedAt && (
                      <p className="text-xs text-muted-foreground">
                        {item.checkedBy?.name ?? "—"} · {when(item.checkedAt)}
                      </p>
                    )}
                  </>
                )}
              </div>
              {editable && editing?.id !== item.id && (
                <div className="flex shrink-0 gap-1">
                  <button type="button" aria-label={`Mudar o texto de ${item.label}`} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => setEditing({ id: item.id, label: item.label })}>
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  {!locked && (
                    <button type="button" aria-label={`Apagar ${item.label}`} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-red-600" disabled={busy} onClick={() => remove.mutate(item.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {editable && items.length < MAX_TASK_ITEMS && (
        <div className="flex gap-2">
          <Input
            aria-label="Novo item da checklist"
            placeholder="Acrescentar um item…"
            value={newLabel}
            maxLength={MAX_LABEL}
            onChange={(e) => setNewLabel(e.target.value)}
            onKeyDown={onEnter(addItem)}
            className="h-8"
          />
          <Button type="button" size="sm" variant="outline" disabled={busy || !newLabel.trim()} onClick={addItem}>
            Acrescentar
          </Button>
        </div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </section>
  );
}
