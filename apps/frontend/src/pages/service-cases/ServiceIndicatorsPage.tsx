import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { formatQuantity, getServiceIndicators } from "@/lib/service-cases-api";
import { formatDuration } from "@/lib/time-entries-api";
import { errorMessage } from "@/lib/errors";
import { useModuleEnabled } from "@/lib/useModules";
import { UserPicker } from "@/components/pickers";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { ServiceSlaMeasure } from "@opencrm/shared-types";
import { ScopeNote } from "@/components/ScopeNote";
import { Bar, hours, PeriodControls, slaPercent, Stat, usePeriod } from "@/components/IndicatorParts";

const slaHint = (m: ServiceSlaMeasure) => (m.met + m.missed === 0 ? "nenhuma no período" : `${m.met} de ${m.met + m.missed} no prazo`);

/**
 * Indicadores das assistências (Fase 4c): números do período, em aberto por passo (agora), tempo por técnico e peças
 * mais usadas. O filtro de pessoa vale para o responsável das assistências e, no tempo, para quem o registou.
 */
export function ServiceIndicatorsPage() {
  const periodState = usePeriod();
  const { period } = periodState;
  const [assigneeId, setAssigneeId] = useState("");
  const productsOn = useModuleEnabled("produtos");
  const query = useQuery({
    queryKey: ["service-cases", "indicators", period?.from.toISOString(), period?.to.toISOString(), assigneeId],
    queryFn: () => getServiceIndicators({ from: period!.from.toISOString(), to: period!.to.toISOString(), assigneeId: assigneeId || undefined }),
    enabled: !!period,
  });
  const data = query.data;
  const maxOpen = Math.max(0, ...(data?.openByStep.map((s) => s.count) ?? []));
  const maxTime = Math.max(0, ...(data?.timeByTechnician.map((t) => t.totalSeconds) ?? []));

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <Link to="/assistencias" className="text-xs text-muted-foreground hover:underline">← Assistências</Link>
        <h1 className="text-2xl font-semibold">Indicadores das assistências</h1>
        <ScopeNote area="workItems" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <PeriodControls state={periodState} />
        <UserPicker aria-label="Pessoa" value={assigneeId} onChange={(id) => setAssigneeId(id)} emptyLabel="Todas as pessoas" className="w-56" />
      </div>
      {!period && <p className="text-sm text-red-600">Escolhe um período válido (o fim não pode ser antes do início).</p>}
      {query.isError && <p className="text-sm text-red-600">{errorMessage(query.error, "Não foi possível carregar os indicadores.")}</p>}
      {query.isLoading && period && <p className="text-muted-foreground">A carregar...</p>}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
            <Stat label="Entradas" value={data.created} />
            <Stat label="Resolvidas" value={data.resolved} />
            <Stat label="Sem reparação" value={data.notRepaired} />
            <Stat label="Em aberto (agora)" value={data.openTotal} />
            <Stat label="Tempo médio até resolver" value={hours(data.resolution.averageHours)} hint="da entrada à conclusão" />
            <Stat label="Mediana até resolver" value={hours(data.resolution.medianHours)} />
          </div>

          {data.sla && (
            <section aria-label="SLA" className="space-y-2">
              <h2 className="text-sm font-medium text-muted-foreground">SLA</h2>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Stat label="Resposta no prazo" value={slaPercent(data.sla.response)} hint={slaHint(data.sla.response)} />
                <Stat label="Resolução no prazo" value={slaPercent(data.sla.resolution)} hint={slaHint(data.sla.resolution)} />
                <Stat label="Em risco (agora)" value={data.sla.openAtRisk} hint="em aberto, perto do prazo" />
                <Stat label="Falhadas (agora)" value={data.sla.openBreached} hint="em aberto, já fora do prazo" />
              </div>
            </section>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Em aberto por passo</CardTitle>
              </CardHeader>
              <CardContent>
                {data.openByStep.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nenhuma assistência em aberto.</p>
                ) : (
                  <table className="w-full text-sm">
                    <tbody>
                      {data.openByStep.map((s) => (
                        <tr key={s.stepId ?? s.name}>
                          <td className="w-40 py-1 pr-3">{s.name}</td>
                          <td className="py-1">
                            <Bar value={s.count} max={maxOpen} label={String(s.count)} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Tempo por técnico</CardTitle>
              </CardHeader>
              <CardContent>
                {data.timeByTechnician.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Sem tempo registado em assistências no período.</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead className="text-left text-xs text-muted-foreground">
                      <tr>
                        <th className="pb-1 font-medium">Técnico</th>
                        <th className="pb-1 font-medium">Total</th>
                        <th className="pb-1 text-right font-medium">Faturável</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.timeByTechnician.map((t) => (
                        <tr key={t.user.id}>
                          <td className="w-40 py-1 pr-3">{t.user.name}</td>
                          <td className="py-1">
                            <Bar value={t.totalSeconds} max={maxTime} label={formatDuration(t.totalSeconds)} />
                          </td>
                          <td className="py-1 pl-3 text-right tabular-nums text-muted-foreground">{formatDuration(t.billableSeconds)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Peças mais usadas</CardTitle>
            </CardHeader>
            <CardContent>
              {data.topParts.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sem peças registadas no período.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="pb-1 font-medium">Peça</th>
                      <th className="pb-1 font-medium">Referência</th>
                      <th className="pb-1 text-right font-medium">Quantidade</th>
                      <th className="pb-1 text-right font-medium">Assistências</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.topParts.map((p) => (
                      <tr key={p.productId ?? `${p.description}|${p.reference ?? ""}`} className="border-t border-border">
                        <td className="py-1">
                          {p.productId && productsOn ? (
                            <Link to={`/produtos/${p.productId}`} className="hover:underline">
                              {p.description}
                            </Link>
                          ) : (
                            p.description
                          )}
                        </td>
                        <td className="py-1 font-mono text-xs text-muted-foreground">{p.reference ?? "—"}</td>
                        <td className="py-1 text-right tabular-nums">{formatQuantity(p.quantity)}</td>
                        <td className="py-1 text-right tabular-nums">{p.cases}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
