import type { ServiceCaseSla, SlaMeasureView, SlaState } from "@opencrm/shared-types";
import { formatSpan, SLA_STATE_CLASSES, SLA_STATE_LABELS } from "@/lib/sla-api";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const when = (iso: string) => new Date(iso).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" });

export function SlaStateBadge({ state, label }: { state: SlaState; label?: string }) {
  return <Badge className={cn("whitespace-nowrap", SLA_STATE_CLASSES[state])}>{label ?? SLA_STATE_LABELS[state]}</Badge>;
}

/**
 * Coluna «SLA» da lista (Fase 9c): o pior prazo em aberto; fechada, como acabou a resolução (ou a resposta); sem
 * prazos, «—».
 */
export function SlaListCell({ sla }: { sla: ServiceCaseSla | null }) {
  if (!sla || !sla.policy) return <span className="text-muted-foreground">—</span>;
  if (sla.open) return <SlaStateBadge state={sla.open} />;
  const done = sla.resolution.state !== "NONE" ? sla.resolution.state : sla.response.state;
  return done === "NONE" ? <span className="text-muted-foreground">—</span> : <SlaStateBadge state={done} />;
}

/** Em aberto: quanto falta para o prazo ou há quanto passou. */
function remaining(m: SlaMeasureView, now: number) {
  if (!m.dueAt || m.doneAt) return null;
  const left = new Date(m.dueAt).getTime() - now;
  return left > 0 ? `faltam ${formatSpan(left)}` : `passou há ${formatSpan(left)}`;
}

function MeasureRow({ label, m, doneLabel }: { label: string; m: SlaMeasureView; doneLabel: string }) {
  const left = remaining(m, Date.now());
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-2 first:border-0">
      <div>
        <p className="font-medium">
          {label}
          {left && <span className="ml-2 text-xs font-normal text-muted-foreground">{left}</span>}
        </p>
        <p className="text-xs text-muted-foreground">
          {m.dueAt ? `Prazo ${when(m.dueAt)}` : "Sem prazo para esta prioridade"}
          {m.dueAt && m.riskAt && !m.doneAt && ` · em risco a partir de ${when(m.riskAt)}`}
          {m.doneAt && ` · ${doneLabel} ${when(m.doneAt)}`}
        </p>
      </div>
      {m.state !== "NONE" && <SlaStateBadge state={m.state} />}
    </div>
  );
}

/** Cartão «SLA» da ficha da assistência (Fase 9c): a política e os prazos de resposta e de resolução. */
export function SlaSection({ sla }: { sla: ServiceCaseSla }) {
  if (!sla.policy) {
    return <p className="text-sm text-muted-foreground">Sem política de SLA: não havia política geral nem contrato com política quando a assistência entrou.</p>;
  }
  return (
    <div className="space-y-1 text-sm">
      <p className="text-muted-foreground">
        Política: <span className="text-foreground">{sla.policy.name}</span>
      </p>
      <div>
        <MeasureRow label="Resposta" m={sla.response} doneLabel="respondida a" />
        <MeasureRow label="Resolução" m={sla.resolution} doneLabel="fechada a" />
      </div>
      <p className="text-xs text-muted-foreground">Mudar a prioridade recalcula os prazos em aberto.</p>
    </div>
  );
}
