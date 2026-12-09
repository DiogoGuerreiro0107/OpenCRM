import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import type { WorkItemType } from "@opencrm/shared-types";
import { MAX_LABEL, MAX_TEMPLATE_ITEMS, getChecklistTemplate, setChecklistTemplate } from "@/lib/checklists-api";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * Checklist modelo de um tipo de tarefa (Fase 9e, módulo checklists). Copia-se para cada tarefa nova do tipo; mudar o
 * modelo não mexe nas tarefas que já existem. Edita-se aqui e grava-se de uma vez (Guardar a checklist).
 */
export function ChecklistTemplateSection({ type }: { type: WorkItemType }) {
  const queryClient = useQueryClient();
  const key = ["checklist-template", type.id];
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => getChecklistTemplate(type.id) });
  const [labels, setLabels] = useState<string[]>([]);
  const [required, setRequired] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!data) return;
    setLabels(data.items.map((i) => i.label));
    setRequired(data.required);
  }, [data]);

  const save = useMutation({
    mutationFn: () => setChecklistTemplate(type.id, { required, items: labels.map((label) => ({ label: label.trim() })) }),
    onSuccess: (template) => {
      queryClient.setQueryData(key, template);
      setSaved(true);
    },
  });

  const change = (next: string[]) => {
    setLabels(next);
    setSaved(false);
  };
  const move = (index: number, delta: number) => {
    const next = [...labels];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    change(next);
  };
  const addItem = () => {
    if (!newLabel.trim() || labels.length >= MAX_TEMPLATE_ITEMS) return;
    change([...labels, newLabel.trim()]);
    setNewLabel("");
  };

  const dirty = !!data && (required !== data.required || labels.join("\n") !== data.items.map((i) => i.label).join("\n"));
  const invalid = labels.some((l) => !l.trim());

  return (
    <section className="space-y-3 border-t border-border pt-4" aria-label="Checklist">
      <div>
        <h3 className="text-sm font-semibold">Checklist</h3>
        <p className="text-xs text-muted-foreground">
          Copiada para cada tarefa nova deste tipo, onde os itens se marcam (com quem e quando). Mudar a checklist não mexe nas tarefas que já existem.
        </p>
      </div>
      {isLoading && <p className="text-sm text-muted-foreground">A carregar...</p>}

      {labels.map((label, index) => (
        <div key={index} className="flex items-center gap-2">
          <div className="flex flex-col">
            <button type="button" aria-label={`Subir ${label}`} className="text-muted-foreground hover:text-foreground disabled:opacity-30" disabled={index === 0} onClick={() => move(index, -1)}>
              <ArrowUp className="h-3 w-3" />
            </button>
            <button type="button" aria-label={`Descer ${label}`} className="text-muted-foreground hover:text-foreground disabled:opacity-30" disabled={index === labels.length - 1} onClick={() => move(index, 1)}>
              <ArrowDown className="h-3 w-3" />
            </button>
          </div>
          <Input aria-label={`Item ${index + 1}`} value={label} maxLength={MAX_LABEL} className="h-8 flex-1" onChange={(e) => change(labels.map((l, i) => (i === index ? e.target.value : l)))} />
          <button type="button" aria-label={`Apagar ${label}`} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-red-600" onClick={() => change(labels.filter((_, i) => i !== index))}>
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ))}

      {labels.length < MAX_TEMPLATE_ITEMS ? (
        <div className="flex gap-2">
          <Input
            aria-label="Novo item da checklist"
            placeholder="Acrescentar um item…"
            value={newLabel}
            maxLength={MAX_LABEL}
            className="h-8"
            onChange={(e) => setNewLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              addItem();
            }}
          />
          <Button type="button" size="sm" variant="outline" disabled={!newLabel.trim()} onClick={addItem}>
            Acrescentar
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">No máximo {MAX_TEMPLATE_ITEMS} itens.</p>
      )}

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={required}
          onChange={(e) => {
            setRequired(e.target.checked);
            setSaved(false);
          }}
        />
        Não deixa concluir as tarefas sem a checklist completa
      </label>

      {save.isError && <p className="text-sm text-red-600">{errorMessage(save.error, "Não foi possível guardar a checklist.")}</p>}
      <div className="flex items-center justify-end gap-2">
        {saved && !dirty && <span className="text-xs text-green-700">Checklist guardada.</span>}
        <Button type="button" size="sm" disabled={!dirty || invalid || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? "A guardar..." : "Guardar a checklist"}
        </Button>
      </div>
    </section>
  );
}
