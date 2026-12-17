import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CustomFieldEntityType, FieldRuleRun } from "@opencrm/shared-types";
import { applyFieldRules, getFieldRuleRun, listFieldRuleRuns, previewFieldRules, recomputeField } from "@/lib/field-rules-api";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";

const STATUS: Record<FieldRuleRun["status"], string> = {
  RUNNING: "A aplicar…",
  DONE: "Aplicado",
  FAILED: "Falhou",
  INTERRUPTED: "Interrompido (o servidor reiniciou)",
};

const RECOMPUTE_STATUS: Record<FieldRuleRun["status"], string> = {
  RUNNING: "A recalcular…",
  DONE: "Recalculado",
  FAILED: "Falhou",
  INTERRUPTED: "Interrompido (o servidor reiniciou)",
};

const display = (v: unknown) => (v === null || v === undefined ? "(vazio)" : Array.isArray(v) ? v.join(", ") : String(v));

function RunLine({ run }: { run: FieldRuleRun }) {
  const recompute = run.kind === "RECOMPUTE";
  return (
    <p className="text-sm" aria-live="polite">
      <span className="font-medium">{(recompute ? RECOMPUTE_STATUS : STATUS)[run.status]}</span>
      {" — "}
      {run.processed} de {run.total} {recompute ? "registos" : "vistos"}, {run.changed} {recompute ? "mudaram" : "mudados"}
      {run.skipped > 0 && (recompute ? `, ${run.skipped} com erro na fórmula` : `, ${run.skipped} ficaram como estavam (não cumprem as regras ou mudaram entretanto)`)}
      {run.finishedAt && ` · ${new Date(run.finishedAt).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" })}`}
      {run.error && <span className="block text-red-600">{run.error}</span>}
    </p>
  );
}

/**
 * «Aplicar aos registos existentes» (Fase F1): pré-visualiza quantos registos mudam com as regras GRAVADAS, aplica em
 * segundo plano e mostra o progresso. Só as transformações: não valida nem dispara automações.
 */
export function ApplyRulesPanel({ entityType, field, blocked, computed }: { entityType: CustomFieldEntityType; field: string; blocked?: string; computed?: boolean }) {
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
  const recompute = useMutation({
    mutationFn: () => recomputeField(entityType, field),
    onSuccess: (r) => {
      preview.reset();
      setRunId(r.id);
      queryClient.invalidateQueries({ queryKey: ["field-rule-runs", entityType, field] });
    },
  });
  const last = run ?? runs?.[0];
  const running = last?.status === "RUNNING";

  if (computed) {
    // Campo calculado (Fase F2b): os valores calculam-se sozinhos; aqui vêem-se os erros e recalcula-se tudo.
    return (
      <div className="space-y-2 rounded-md border border-border p-3">
        <p className="text-sm font-medium">Registos que já existem</p>
        <p className="text-xs text-muted-foreground">
          Gravar a fórmula recalcula todos os registos; depois, cada um recalcula-se quando muda um campo que a fórmula lê. «Recalcular todos» corrige valores que
          tenham ficado para trás.
        </p>
        {blocked ? (
          <p className="text-sm text-muted-foreground">{blocked}</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" disabled={preview.isPending} onClick={() => preview.mutate()}>
                {preview.isPending ? "A ver…" : "Ver os erros"}
              </Button>
              <Button type="button" size="sm" disabled={recompute.isPending || running} onClick={() => recompute.mutate()}>
                Recalcular todos
              </Button>
            </div>
            {preview.isError && <p className="text-sm text-red-600">{errorMessage(preview.error, "Não foi possível ver os erros.")}</p>}
            {preview.data && (
              <div className="space-y-1 text-sm">
                <p>
                  {preview.data.total} registo(s); <strong>{preview.data.invalid}</strong> com erro na fórmula.
                </p>
                {(preview.data.errors ?? []).length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-5 text-xs text-red-700">
                    {preview.data.errors!.map((e) => (
                      <li key={e.id}>{e.error}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {recompute.isError && <p className="text-sm text-red-600">{errorMessage(recompute.error, "Não foi possível recalcular.")}</p>}
          </>
        )}
        {last && <RunLine run={last} />}
      </div>
    );
  }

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
