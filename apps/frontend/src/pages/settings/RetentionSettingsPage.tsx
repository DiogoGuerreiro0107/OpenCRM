import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { RetentionSetting } from "@opencrm/shared-types";
import { getRetention, updateRetention } from "@/lib/personal-data-api";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";

type Draft = Record<RetentionSetting["category"], { on: boolean; days: string }>;

const draftOf = (list: RetentionSetting[]) =>
  Object.fromEntries(list.map((s) => [s.category, { on: s.days !== null, days: String(s.days ?? s.minDays) }])) as Draft;

/**
 * Configurações > Conservação de dados (Fase 10c2): quanto tempo o CRM guarda a auditoria, o conteúdo dos emails, os
 * links das gravações e as leads perdidas. Por omissão guarda tudo; a tarefa agendada aplica os prazos às 4:00.
 */
export function RetentionSettingsPage() {
  const queryClient = useQueryClient();
  const { data: list, isLoading } = useQuery({ queryKey: ["retention"], queryFn: getRetention });
  const [draft, setDraft] = useState<Draft | null>(null);
  useEffect(() => {
    if (list) setDraft(draftOf(list));
  }, [list]);

  const save = useMutation({
    mutationFn: () => updateRetention(list!.map((s) => ({ category: s.category, days: draft![s.category].on ? Number(draft![s.category].days) : null }))),
    onSuccess: (data) => queryClient.setQueryData(["retention"], data),
  });

  const changed = !!list && !!draft && list.some((s) => (draft[s.category].on ? Number(draft[s.category].days) : null) !== s.days);
  const invalid =
    !!list && !!draft && list.some((s) => draft[s.category].on && !(Number.isInteger(Number(draft[s.category].days)) && Number(draft[s.category].days) >= s.minDays));

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Conservação de dados</h1>
        <p className="text-sm text-muted-foreground">
          Quanto tempo o CRM guarda alguns dados pessoais. Por omissão guarda tudo. Os prazos aplicam-se todos os dias às
          4:00 (<Link to="/configuracoes/tarefas-agendadas" className="underline">Tarefas agendadas</Link> › «Prazos de
          conservação»), por lotes. O que se apaga não se recupera. Para um pedido de um titular, usa «Exportar dados
          pessoais» e «Anonimizar» na ficha do contacto ou da lead.
        </p>
      </div>
      {isLoading && <p className="text-sm text-muted-foreground">A carregar...</p>}
      {list && draft && (
        <Card>
          <CardContent className="divide-y divide-border pt-2">
            {list.map((s) => {
              const d = draft[s.category];
              return (
                <div key={s.category} className="flex items-start justify-between gap-4 py-4">
                  <label className="flex min-w-0 flex-1 items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={d.on}
                      onChange={(e) => setDraft({ ...draft, [s.category]: { ...d, on: e.target.checked } })}
                    />
                    <span>
                      <span className="font-medium">{s.label}</span>
                      <span className="block text-muted-foreground">{s.description}</span>
                      <span className="block text-xs text-muted-foreground">Mínimo: {s.minDays} dias.</span>
                    </span>
                  </label>
                  <div className="flex w-52 shrink-0 items-center gap-2 text-sm">
                    <Input
                      aria-label={`Prazo de «${s.label}» em dias`}
                      type="number"
                      min={s.minDays}
                      className="w-28"
                      disabled={!d.on}
                      value={d.days}
                      onChange={(e) => setDraft({ ...draft, [s.category]: { ...d, days: e.target.value } })}
                    />
                    <span className="whitespace-nowrap text-muted-foreground">{d.on ? "dias" : "guardar sempre"}</span>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
      {invalid && <p className="text-sm text-red-600">Cada prazo ligado tem de ser um número inteiro de dias, pelo menos o mínimo.</p>}
      {save.isError && <p className="text-sm text-red-600">{errorMessage(save.error, "Não foi possível guardar os prazos.")}</p>}
      {save.isSuccess && !changed && <p className="text-sm text-green-700">Prazos guardados.</p>}
      <div className="flex justify-end">
        <Button type="button" disabled={!changed || invalid || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? "A guardar..." : "Guardar"}
        </Button>
      </div>
    </div>
  );
}
