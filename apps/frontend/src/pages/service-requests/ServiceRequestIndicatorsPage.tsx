import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { ServiceChannel, ServiceRequestIndicatorRow, ServiceSlaMeasure } from "@opencrm/shared-types";
import { CHANNEL_LABELS, getServiceRequestIndicators } from "@/lib/service-requests-api";
import { errorMessage } from "@/lib/errors";
import { useModuleEnabled } from "@/lib/useModules";
import { UserPicker } from "@/components/pickers";
import { ScopeNote } from "@/components/ScopeNote";
import { Bar, hours, PeriodControls, slaPercent, Stat, usePeriod } from "@/components/IndicatorParts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select } from "@/components/ui/select";

const CHANNELS = Object.keys(CHANNEL_LABELS) as ServiceChannel[];
const slaHint = (m: ServiceSlaMeasure) => (m.met + m.missed === 0 ? "nenhum no período" : `${m.met} de ${m.met + m.missed} no prazo`);

/** A tabela por canal ou por pessoa: recebidos (com a barra), resolvidos, em aberto agora e a mediana da primeira resposta. */
function Breakdown({ title, empty, label, rows }: { title: string; empty: string; label: string; rows: Array<ServiceRequestIndicatorRow & { key: string; name: string }> }) {
  const max = Math.max(0, ...rows.map((r) => r.received));
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{empty}</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="pb-1 font-medium">{label}</th>
                <th className="pb-1 font-medium">Recebidos</th>
                <th className="pb-1 text-right font-medium">Resolvidos</th>
                <th className="pb-1 text-right font-medium">Em aberto</th>
                <th className="pb-1 text-right font-medium">1.ª resposta</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-t border-border">
                  <td className="w-40 py-1 pr-3">{r.name}</td>
                  <td className="py-1">
                    <Bar value={r.received} max={max} label={String(r.received)} />
                  </td>
                  <td className="py-1 pl-3 text-right tabular-nums">{r.resolved}</td>
                  <td className="py-1 pl-3 text-right tabular-nums">{r.open}</td>
                  <td className="py-1 pl-3 text-right tabular-nums text-muted-foreground" title="Mediana do tempo até à primeira resposta">
                    {hours(r.firstResponseMedianHours)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Indicadores do atendimento (Fase 10h4): os números do período (recebidos, resolvidos, a primeira resposta, a
 * resolução, os prazos e as conversões), o que está em aberto agora, e a divisão por canal e por pessoa.
 */
export function ServiceRequestIndicatorsPage() {
  const periodState = usePeriod();
  const { period } = periodState;
  const [assigneeId, setAssigneeId] = useState("");
  const [channel, setChannel] = useState<ServiceChannel | "">("");
  const servicesOn = useModuleEnabled("assistencias");
  const leadsOn = useModuleEnabled("leads");
  const ordersOn = useModuleEnabled("encomendas");
  const query = useQuery({
    queryKey: ["service-requests", "indicators", period?.from.toISOString(), period?.to.toISOString(), assigneeId, channel],
    queryFn: () =>
      getServiceRequestIndicators({ from: period!.from.toISOString(), to: period!.to.toISOString(), assigneeId: assigneeId || undefined, channel: channel || undefined }),
    enabled: !!period,
  });
  const data = query.data;
  const conversions = data
    ? [
        servicesOn && { label: "Em assistência", value: data.conversions.serviceCase },
        leadsOn && { label: "Em lead", value: data.conversions.lead },
        ordersOn && { label: "Em encomenda", value: data.conversions.order },
      ].filter((c): c is { label: string; value: number } => !!c)
    : [];

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <Link to="/atendimento" className="text-xs text-muted-foreground hover:underline">
          ← Atendimento
        </Link>
        <h1 className="text-2xl font-semibold">Indicadores do atendimento</h1>
        <ScopeNote area="workItems" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <PeriodControls state={periodState} />
        <UserPicker aria-label="Pessoa" value={assigneeId} onChange={(id) => setAssigneeId(id)} emptyLabel="Todas as pessoas" className="w-56" />
        <Select aria-label="Canal" value={channel} onChange={(e) => setChannel(e.target.value as ServiceChannel | "")} className="w-48">
          <option value="">Todos os canais</option>
          {CHANNELS.map((c) => (
            <option key={c} value={c}>
              {CHANNEL_LABELS[c]}
            </option>
          ))}
        </Select>
      </div>
      {!period && <p className="text-sm text-red-600">Escolhe um período válido (o fim não pode ser antes do início).</p>}
      {query.isError && <p className="text-sm text-red-600">{errorMessage(query.error, "Não foi possível carregar os indicadores.")}</p>}
      {query.isLoading && period && <p className="text-muted-foreground">A carregar...</p>}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
            <Stat label="Recebidos" value={data.received} />
            <Stat label="Resolvidos" value={data.resolved} />
            <Stat label="Fechados sem resolver" value={data.closed} />
            <Stat
              label="Em aberto (agora)"
              value={data.open.total}
              hint={`${data.open.waitingUs} à espera de nós, ${data.open.waitingCustomer} do cliente${data.open.queued ? `, ${data.open.queued} por atribuir` : ""}`}
            />
            <Stat
              label="Mediana até à 1.ª resposta"
              value={hours(data.firstResponse.medianHours)}
              hint={data.firstResponse.count ? `média ${hours(data.firstResponse.averageHours)}, ${data.firstResponse.count} respondidos` : "nenhum respondido no período"}
            />
            <Stat label="Mediana até resolver" value={hours(data.resolution.medianHours)} hint={`média ${hours(data.resolution.averageHours)}, da entrada à resolução`} />
          </div>

          {data.sla && (
            <section aria-label="Prazos" className="space-y-2">
              <h2 className="text-sm font-medium text-muted-foreground">Prazos</h2>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Stat label="Resposta no prazo" value={slaPercent(data.sla.response)} hint={slaHint(data.sla.response)} />
                <Stat label="Resolução no prazo" value={slaPercent(data.sla.resolution)} hint={slaHint(data.sla.resolution)} />
                <Stat label="Em risco (agora)" value={data.sla.openAtRisk} hint="em aberto, perto do prazo" />
                <Stat label="Em atraso (agora)" value={data.sla.openBreached} hint="em aberto, já fora do prazo" />
              </div>
            </section>
          )}

          {conversions.length > 0 && (
            <section aria-label="Conversões" className="space-y-2">
              <h2 className="text-sm font-medium text-muted-foreground">Convertidos no período</h2>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                {conversions.map((c) => (
                  <Stat key={c.label} label={c.label} value={c.value} />
                ))}
              </div>
            </section>
          )}

          <div className="grid gap-4 xl:grid-cols-2">
            <Breakdown
              title="Por canal"
              label="Canal"
              empty="Nenhum pedido no período nem em aberto."
              rows={data.byChannel.map((r) => ({ ...r, key: r.channel, name: CHANNEL_LABELS[r.channel] }))}
            />
            <Breakdown
              title="Por pessoa"
              label="Responsável"
              empty="Nenhum pedido no período nem em aberto."
              rows={data.byPerson.map((r) => ({ ...r, key: r.user?.id ?? "-", name: r.user?.name ?? "Sem responsável" }))}
            />
          </div>
        </>
      )}
    </div>
  );
}
