import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SlaPolicy, SlaTarget, TaskPriority } from "@opencrm/shared-types";
import { createSlaPolicy, deleteSlaPolicy, formatSlaMinutes, getSlaPolicy, listSlaPolicies, PRIORITY_LABELS, updateSlaPolicy } from "@/lib/sla-api";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { errorMessage } from "@/lib/errors";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { useModuleEnabled } from "@/lib/useModules";

const PRIORITIES: TaskPriority[] = ["BAIXA", "NORMAL", "ALTA", "URGENTE"];
/** O mesmo limite do servidor: 60 dias. */
const MAX_MINUTES = 60 * 24 * 60;

/** Um prazo no formulário: horas e minutos em texto (vazio = sem prazo). */
interface DurationField {
  h: string;
  m: string;
}
type TargetForm = Record<TaskPriority, { response: DurationField; resolution: DurationField }>;

const toField = (minutes: number | null): DurationField =>
  minutes ? { h: minutes >= 60 ? String(Math.floor(minutes / 60)) : "", m: minutes % 60 ? String(minutes % 60) : "" } : { h: "", m: "" };

/** null = vazio; NaN = inválido. */
function toMinutes(f: DurationField): number | null {
  const h = f.h.trim();
  const m = f.m.trim();
  if (!h && !m) return null;
  if ((h && !/^\d+$/.test(h)) || (m && !/^\d+$/.test(m))) return NaN;
  const total = Number(h || 0) * 60 + Number(m || 0);
  return total === 0 ? null : total;
}

function targetsForm(policy: SlaPolicy | null): TargetForm {
  return Object.fromEntries(
    PRIORITIES.map((p) => {
      const t = policy?.targets.find((x) => x.priority === p);
      return [p, { response: toField(t?.responseMinutes ?? null), resolution: toField(t?.resolutionMinutes ?? null) }];
    }),
  ) as TargetForm;
}

/** O que está mal nos prazos (o servidor diz o mesmo), ou null. */
function targetsProblem(targets: SlaTarget[]): string | null {
  for (const t of targets) {
    for (const v of [t.responseMinutes, t.resolutionMinutes]) {
      if (v !== null && (Number.isNaN(v) || v > MAX_MINUTES)) return `${PRIORITY_LABELS[t.priority]}: prazo inválido (até 60 dias, em horas e minutos inteiros).`;
    }
    if (t.responseMinutes && t.resolutionMinutes && t.responseMinutes > t.resolutionMinutes) {
      return `${PRIORITY_LABELS[t.priority]}: a resposta não pode demorar mais do que a resolução.`;
    }
  }
  return null;
}

function DurationInput({ label, value, onChange }: { label: string; value: DurationField; onChange: (v: DurationField) => void }) {
  return (
    <div className="flex items-center gap-1">
      <Input aria-label={`${label} (horas)`} inputMode="numeric" value={value.h} onChange={(e) => onChange({ ...value, h: e.target.value })} className="h-8 w-16 text-right" />
      <span className="text-xs text-muted-foreground">h</span>
      <Input aria-label={`${label} (minutos)`} inputMode="numeric" value={value.m} onChange={(e) => onChange({ ...value, m: e.target.value })} className="h-8 w-14 text-right" />
      <span className="text-xs text-muted-foreground">min</span>
    </div>
  );
}

/** Criar ou alterar uma política: nome, prazos por prioridade, «só horário de trabalho», «geral» e «ativa». */
function SlaPolicyDialog({ policy, onClose }: { policy: SlaPolicy | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(policy?.name ?? "");
  const [businessHours, setBusinessHours] = useState(policy?.businessHours ?? true);
  const [isDefault, setIsDefault] = useState(policy?.isDefault ?? false);
  const [forRequests, setForRequests] = useState(policy?.forRequests ?? false);
  const requestsOn = useModuleEnabled("atendimento");
  const [active, setActive] = useState(policy?.active ?? true);
  const [form, setForm] = useState<TargetForm>(() => targetsForm(policy));
  const { data: detail } = useQuery({ queryKey: ["sla-policies", "one", policy?.id], queryFn: () => getSlaPolicy(policy!.id), enabled: !!policy });

  const targets: SlaTarget[] = PRIORITIES.map((p) => ({ priority: p, responseMinutes: toMinutes(form[p].response), resolutionMinutes: toMinutes(form[p].resolution) }));
  const problem =
    targetsProblem(targets) ??
    (isDefault && !active ? "A política geral tem de estar ativa." : forRequests && !active ? "A política dos pedidos de atendimento tem de estar ativa." : null);
  const done = () => {
    queryClient.invalidateQueries({ queryKey: ["sla-policies"] });
    queryClient.invalidateQueries({ queryKey: ["service-cases"] });
    queryClient.invalidateQueries({ queryKey: ["service-requests"] });
    onClose();
  };
  const save = useMutation({
    mutationFn: () => {
      const input = { name: name.trim(), businessHours, isDefault, forRequests, active, targets };
      return policy ? updateSlaPolicy(policy.id, input) : createSlaPolicy(input);
    },
    onSuccess: done,
  });
  const remove = useMutation({ mutationFn: () => deleteSlaPolicy(policy!.id), onSuccess: done });
  const inUse = detail ? detail.usage.contracts + detail.usage.serviceCases + detail.usage.serviceRequests : null;
  const set = (p: TaskPriority, measure: "response" | "resolution") => (v: DurationField) => setForm((f) => ({ ...f, [p]: { ...f[p], [measure]: v } }));

  return (
    <Dialog open onClose={onClose} className="max-w-2xl">
      <DialogHeader>
        <DialogTitle>{policy ? "Editar política de SLA" : "Nova política de SLA"}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && !problem) save.mutate();
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="sla-name">Nome *</Label>
          <Input id="sla-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div>
          <p className="mb-1 text-sm font-medium">Prazos por prioridade</p>
          <p className="mb-2 text-xs text-muted-foreground">
            Contam desde a entrada da assistência (ou do pedido de atendimento). Resposta: até deixar de estar pendente (começar a ser tratada); resolução: até ficar fechada. Sem prazo, fica vazio.
          </p>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="pb-1 font-medium">Prioridade</th>
                <th className="pb-1 font-medium">Resposta</th>
                <th className="pb-1 font-medium">Resolução</th>
              </tr>
            </thead>
            <tbody>
              {PRIORITIES.map((p) => (
                <tr key={p} className="border-t border-border">
                  <td className="py-1.5 pr-2">{PRIORITY_LABELS[p]}</td>
                  <td className="py-1.5 pr-2">
                    <DurationInput label={`Resposta, prioridade ${PRIORITY_LABELS[p].toLowerCase()}`} value={form[p].response} onChange={set(p, "response")} />
                  </td>
                  <td className="py-1.5">
                    <DurationInput label={`Resolução, prioridade ${PRIORITY_LABELS[p].toLowerCase()}`} value={form[p].resolution} onChange={set(p, "resolution")} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="space-y-2 text-sm">
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5" checked={businessHours} onChange={(e) => setBusinessHours(e.target.checked)} />
            <span>
              Contar só o horário de trabalho
              <span className="block text-xs text-muted-foreground">
                Os dias e as horas estão nas <Link to="/configuracoes/extensoes/sla" className="underline">definições do SLA</Link>. Sem isto, conta 24 horas por dia.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
            <span>
              Política geral
              <span className="block text-xs text-muted-foreground">Vale para as assistências sem contrato com política. Só uma pode ser a geral: marcar esta tira a marca à outra.</span>
            </span>
          </label>
          {(requestsOn || forRequests) && (
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={forRequests} onChange={(e) => setForRequests(e.target.checked)} />
              <span>
                Política dos pedidos de atendimento
                <span className="block text-xs text-muted-foreground">Dá os prazos aos pedidos novos do atendimento. Só uma pode ser a dos pedidos: marcar esta tira a marca à outra.</span>
              </span>
            </label>
          )}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Ativa
          </label>
        </div>
        {policy && <p className="text-xs text-muted-foreground">As mudanças valem para as assistências e os pedidos novos e para os que mudarem de prioridade; os outros guardam os prazos que já têm.</p>}
        {problem && <p className="text-sm text-amber-700">{problem}</p>}
        {(save.isError || remove.isError) && <p className="text-sm text-red-600">{errorMessage(save.error ?? remove.error, "Não foi possível guardar.")}</p>}
        <div className="flex justify-between pt-2">
          {policy ? (
            <Button
              type="button"
              variant="outline"
              disabled={remove.isPending || inUse === null || inUse > 0}
              title={inUse ? "Está em uso: desativa-a em vez de a apagar" : undefined}
              onClick={() => {
                if (confirm(`Apagar a política «${policy.name}»?`)) remove.mutate();
              }}
            >
              Apagar
            </Button>
          ) : (
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
          )}
          <Button type="submit" disabled={save.isPending || !name.trim() || !!problem}>
            {save.isPending ? "A guardar..." : "Guardar"}
          </Button>
        </div>
        {detail && inUse! > 0 && (
          <p className="text-xs text-muted-foreground">
            Em uso: {detail.usage.serviceCases} {detail.usage.serviceCases === 1 ? "assistência" : "assistências"}, {detail.usage.contracts}{" "}
            {detail.usage.contracts === 1 ? "contrato" : "contratos"}
            {detail.usage.serviceRequests > 0 && `, ${detail.usage.serviceRequests} ${detail.usage.serviceRequests === 1 ? "pedido de atendimento" : "pedidos de atendimento"}`}. Para deixar de a usar, desativa-a.
          </p>
        )}
      </form>
    </Dialog>
  );
}

const ACTIVE_FILTERS = [
  { value: "true", label: "Ativas" },
  { value: "false", label: "Desativadas" },
  { value: "", label: "Todas" },
] as const;

/**
 * Configurações > SLA (Fase 9c, docs/plano-fase-9-extras.md): políticas com os prazos de resposta e de resolução por
 * prioridade. A geral vale para todas as assistências; um contrato pode ter a sua.
 */
export function SlaSettingsPage() {
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const [active, setActive] = useState<"true" | "false" | "">("true");
  const [editing, setEditing] = useState<{ policy: SlaPolicy | null } | null>(null);
  const list = usePagedList(["sla-policies", "list", term, active], (cursor) => listSlaPolicies({ search: term || undefined, active: active || undefined, cursor }));

  return (
    <div className="max-w-5xl space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">SLA (prazos)</h1>
          <p className="text-sm text-muted-foreground">
            Prazos de resposta e de resolução por prioridade. Cada assistência fica com a política do contrato do equipamento ou, sem ele, com a geral; cada
            pedido de atendimento novo, com a política dos pedidos. O
            horário de trabalho e o aviso de risco estão nas <Link to="/configuracoes/extensoes/sla" className="underline">definições do SLA</Link>.
          </p>
        </div>
        <Button onClick={() => setEditing({ policy: null })}>Nova política</Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Pesquisar políticas" placeholder="Nome..." value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" />
        <div className="flex overflow-hidden rounded-md border border-border" role="group" aria-label="Estado">
          {ACTIVE_FILTERS.map((f) => (
            <button key={f.value} type="button" aria-pressed={active === f.value} onClick={() => setActive(f.value)} className={cn("px-3 py-1.5 text-sm", active === f.value ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-background">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Nome</th>
              {PRIORITIES.map((p) => (
                <th key={p} className="px-3 py-2 font-medium">
                  {PRIORITY_LABELS[p]}
                  <span className="block text-xs font-normal">resposta / resolução</span>
                </th>
              ))}
              <th className="px-3 py-2 font-medium">Conta</th>
              <th className="px-3 py-2 font-medium">Estado</th>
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
                <td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">Nenhuma política. Sem políticas, as assistências não têm prazos.</td>
              </tr>
            )}
            {list.items.map((p) => (
              <tr key={p.id} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/30" onClick={() => setEditing({ policy: p })}>
                <td className="px-4 py-2 font-medium">
                  {p.name}
                  {p.isDefault && <Badge className="ml-2 border-sky-200 bg-sky-50 text-sky-800">Geral</Badge>}
                  {p.forRequests && <Badge className="ml-2 border-indigo-200 bg-indigo-50 text-indigo-800">Pedidos de atendimento</Badge>}
                </td>
                {p.targets.map((t) => (
                  <td key={t.priority} className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                    {formatSlaMinutes(t.responseMinutes)} / {formatSlaMinutes(t.resolutionMinutes)}
                  </td>
                ))}
                <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{p.businessHours ? "Horário de trabalho" : "24 horas"}</td>
                <td className="px-3 py-2">
                  <Badge className={p.active ? "border-green-200 bg-green-100 text-green-800" : ""}>{p.active ? "Ativa" : "Desativada"}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["política", "políticas"]} />

      {editing && <SlaPolicyDialog key={editing.policy?.id ?? "new"} policy={editing.policy} onClose={() => setEditing(null)} />}
    </div>
  );
}
