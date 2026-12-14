import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CustomFieldEntityType, FieldRuleRun } from "@opencrm/shared-types";
import { applyFieldRules, getFieldRuleRun, listFieldRuleRuns, previewFieldRules } from "@/lib/field-rules-api";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";

const STATUS: Record<FieldRuleRun["status"], string> = {
  RUNNING: "A aplicar…",
  DONE: "Aplicado",
  FAILED: "Falhou",
  INTERRUPTED: "Interrompido (o servidor reiniciou)",
};

const display = (v: unknown) => (v === null || v === undefined ? "(vazio)" : Array.isArray(v) ? v.join(", ") : String(v));

function RunLine({ run }: { run: FieldRuleRun }) {
  return (
    <p className="text-sm" aria-live="polite">
      <span className="font-medium">{STATUS[run.status]}</span>
      {" — "}
      {run.processed} de {run.total} vistos, {run.changed} mudados
      {run.skipped > 0 && `, ${run.skipped} ficaram como estavam (não cumprem as regras ou mudaram entretanto)`}
      {run.finishedAt && ` · ${new Date(run.finishedAt).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" })}`}
      {run.error && <span className="block text-red-600">{run.error}</span>}
    </p>
  );
}

/**
 * «Aplicar aos registos existentes» (Fase F1): pré-visualiza quantos registos mudam com as regras GRAVADAS, aplica em
 * segundo plano e mostra o progresso. Só as transformações: não valida nem dispara automações.
 */
export function ApplyRulesPanel({ entityType, field, blocked }: { entityType: CustomFieldEntityType; field: string; blocked?: string }) {
  const queryClient = useQueryClient();
  const [runId, setRunId] = useState<string | null>(null);
  const preview = useMutation({ mutationFn: () => previewFieldRules(entityType, field) });
  const { data: runs } = useQuery({ queryKey: ["field-rule-runs", entityType, field], queryFn: () => listFieldRuleRuns(entityType, field) });
  const current = runId ?? (runs?.[0]?.status === "RUNNING" ? runs[0].id : null);
  const { data: run } = useQuery({
    queryKey: ["field-rule-run", current],
    queryFn: () => getFieldRuleRun(current!),
    enabled: Boolean(current),
    refetchInterval: (query) => (query.state.data?.status === "RUNNING" || !query.state.data ? 1000 : false),
  });
  const apply = useMutation({
    mutationFn: () => applyFieldRules(entityType, field),
    onSuccess: (r) => {
      // A pré-visualização deixa de valer: o progresso e o resultado aparecem na linha da execução.
      preview.reset();
      setRunId(r.id);
      queryClient.invalidateQueries({ queryKey: ["field-rule-runs", entityType, field] });
    },
  });
  const last = run ?? runs?.[0];
  const running = last?.status === "RUNNING";

  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <p className="text-sm font-medium">Registos que já existem</p>
      <p className="text-xs text-muted-foreground">As regras aplicam-se ao gravar. Os registos antigos só mudam se as aplicares aqui (só as transformações).</p>
      {blocked ? (
        <p className="text-sm text-muted-foreground">{blocked}</p>
      ) : (
        <>
          <Button type="button" variant="outline" size="sm" disabled={preview.isPending || running} onClick={() => preview.mutate()}>
            {preview.isPending ? "A ver…" : "Ver o que muda"}
          </Button>
          {preview.isError && <p className="text-sm text-red-600">{errorMessage(preview.error, "Não foi possível pré-visualizar.")}</p>}
          {preview.data && (
            <div className="space-y-2 text-sm">
              <p>
                {preview.data.total} registo(s) com valor; <strong>{preview.data.changed}</strong> muda(m)
                {preview.data.invalid > 0 && `; ${preview.data.invalid} não cumpre(m) as validações (ficam como estão)`}.
              </p>
              {preview.data.examples.length > 0 && (
                <table className="w-full text-xs">
                  <thead className="text-left text-muted-foreground">
                    <tr>
                      <th className="py-1 pr-2 font-medium">Antes</th>
                      <th className="py-1 font-medium">Depois</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.data.examples.map((ex) => (
                      <tr key={ex.id} className="border-t border-border">
                        <td className="py-1 pr-2">{display(ex.before)}</td>
                        <td className="py-1">{display(ex.after)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {!preview.data.transforms && <p className="text-muted-foreground">Estas regras só validam: não há o que aplicar.</p>}
              {preview.data.transforms && preview.data.changed > 0 && (
                <Button
                  type="button"
                  size="sm"
                  disabled={apply.isPending || running}
                  onClick={() => {
                    if (confirm(`Aplicar as regras a ${preview.data!.changed} registo(s)? Os valores antigos não se guardam.`)) apply.mutate();
                  }}
                >
                  Aplicar a {preview.data.changed} registo(s)
                </Button>
              )}
            </div>
          )}
          {apply.isError && <p className="text-sm text-red-600">{errorMessage(apply.error, "Não foi possível aplicar.")}</p>}
        </>
      )}
      {last && <RunLine run={last} />}
    </div>
  );
}
