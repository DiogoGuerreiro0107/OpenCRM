import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { EmailIntakeLogEntry, EmailIntakeRule, EmailIntakeStatus, EmailIntakeTarget } from "@opencrm/shared-types";
import {
  STATUS_LABELS,
  TARGET_LABELS,
  createIntakeRule,
  deleteIntakeRule,
  listEmailAccounts,
  listIntakeLog,
  listIntakeRules,
  moveIntakeRule,
  retryIntake,
  updateIntakeRule,
} from "@/lib/email-intake-api";
import { listWorkItemTypes } from "@/lib/work-item-types-api";
import { LoadMore, usePagedList } from "@/lib/pagination";
import { useModuleEnabled } from "@/lib/useModules";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { UserPicker } from "@/components/pickers";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { LeadOpener, TaskOpener } from "@/pages/agenda/openers";

const TARGETS: EmailIntakeTarget[] = ["SERVICE_CASE", "SERVICE_REQUEST", "LEAD", "TASK"];
const SERVICE_CASE_TYPE = "ASSISTENCIA";
/** Os pedidos de atendimento (Fase 10h1) criam-se só pelo destino próprio, não como tipo de tarefa. */
const SERVICE_REQUEST_TYPE = "PEDIDO";
const formatDate = (iso: string) => new Date(iso).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" });

/** As condições de uma regra, em texto curto («Qualquer email» se não tiver nenhuma). */
function conditionsText(rule: EmailIntakeRule): string {
  const parts = [
    rule.account && `caixa ${rule.account.email}`,
    rule.recipient && `para ${rule.recipient}`,
    rule.subjectContains && `assunto com «${rule.subjectContains}»`,
    rule.knownSendersOnly && "só remetentes conhecidos",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Qualquer email";
}

function targetText(rule: Pick<EmailIntakeRule, "target" | "taskType">): string {
  if (rule.target === "TASK") return `Tarefa (${rule.taskType?.name ?? "Tarefa"})`;
  return TARGET_LABELS[rule.target];
}

/** Criar ou alterar uma regra: nome, condições, o que cria e o responsável. */
function RuleDialog({ rule, onClose }: { rule: EmailIntakeRule | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const servicesOn = useModuleEnabled("assistencias");
  const leadsOn = useModuleEnabled("leads");
  const requestsOn = useModuleEnabled("atendimento");
  const [form, setForm] = useState({
    name: rule?.name ?? "",
    active: rule?.active ?? true,
    accountId: rule?.accountId ?? "",
    recipient: rule?.recipient ?? "",
    subjectContains: rule?.subjectContains ?? "",
    knownSendersOnly: rule?.knownSendersOnly ?? false,
    target: rule?.target ?? (servicesOn ? "SERVICE_CASE" : "TASK"),
    taskTypeId: rule?.taskTypeId ?? "",
    assigneeId: rule?.assigneeId ?? "",
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));
  const { data: accounts } = useQuery({ queryKey: ["email-intake", "accounts"], queryFn: listEmailAccounts });
  const { data: types } = useQuery({ queryKey: ["work-item-types", "active"], queryFn: () => listWorkItemTypes(true) });
  const taskTypes = (types ?? []).filter((t) => t.id !== SERVICE_CASE_TYPE && t.id !== SERVICE_REQUEST_TYPE);
  const targetOff = (t: EmailIntakeTarget) => (t === "SERVICE_CASE" && !servicesOn) || (t === "LEAD" && !leadsOn) || (t === "SERVICE_REQUEST" && !requestsOn);

  const done = () => {
    queryClient.invalidateQueries({ queryKey: ["email-intake"] });
    onClose();
  };
  const save = useMutation({
    mutationFn: () => {
      const input = {
        name: form.name.trim(),
        active: form.active,
        accountId: form.accountId || null,
        recipient: form.recipient.trim() || null,
        subjectContains: form.subjectContains.trim() || null,
        knownSendersOnly: form.knownSendersOnly,
        target: form.target,
        taskTypeId: form.target === "TASK" ? form.taskTypeId || null : null,
        assigneeId: form.assigneeId,
      };
      return rule ? updateIntakeRule(rule.id, input) : createIntakeRule(input);
    },
    onSuccess: done,
  });
  const remove = useMutation({ mutationFn: () => deleteIntakeRule(rule!.id), onSuccess: done });
  const ready = form.name.trim() !== "" && form.assigneeId !== "";

  return (
    <Dialog open onClose={onClose} className="max-w-xl">
      <DialogHeader>
        <DialogTitle>{rule ? "Editar regra" : "Nova regra"}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) save.mutate();
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="rule-name">Nome *</Label>
          <Input id="rule-name" value={form.name} maxLength={100} onChange={(e) => set("name", e.target.value)} placeholder="ex.: Pedidos de assistência" required />
        </div>

        <fieldset className="space-y-3 rounded-md border border-border p-3">
          <legend className="px-1 text-sm font-medium">Quando chega um email…</legend>
          <p className="text-xs text-muted-foreground">Só contam as condições preenchidas; sem nenhuma, a regra apanha todos os emails.</p>
          <div className="space-y-1">
            <Label htmlFor="rule-account">Na caixa</Label>
            <Select id="rule-account" value={form.accountId} onChange={(e) => set("accountId", e.target.value)}>
              <option value="">Qualquer caixa</option>
              {accounts?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.email}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="rule-recipient">Enviado para (no «Para»)</Label>
            <Input id="rule-recipient" type="email" value={form.recipient} maxLength={254} onChange={(e) => set("recipient", e.target.value)} placeholder="ex.: assistencia@globaltoner.pt" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="rule-subject">O assunto contém</Label>
            <Input id="rule-subject" value={form.subjectContains} maxLength={100} onChange={(e) => set("subjectContains", e.target.value)} placeholder="ex.: avaria (sem distinguir maiúsculas nem acentos)" />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.knownSendersOnly} onChange={(e) => set("knownSendersOnly", e.target.checked)} />
            Só de remetentes conhecidos (o email é de um contacto)
          </label>
        </fieldset>

        <fieldset className="space-y-3 rounded-md border border-border p-3">
          <legend className="px-1 text-sm font-medium">…cria</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="rule-target">O quê</Label>
              <Select id="rule-target" value={form.target} onChange={(e) => set("target", e.target.value as EmailIntakeTarget)}>
                {TARGETS.map((t) => (
                  <option key={t} value={t} disabled={targetOff(t) && t !== rule?.target}>
                    {TARGET_LABELS[t]}
                    {targetOff(t) ? " (módulo desligado)" : ""}
                  </option>
                ))}
              </Select>
            </div>
            {form.target === "TASK" && (
              <div className="space-y-1">
                <Label htmlFor="rule-type">Tipo de tarefa</Label>
                <Select id="rule-type" value={form.taskTypeId} onChange={(e) => set("taskTypeId", e.target.value)}>
                  <option value="">Tarefa</option>
                  {taskTypes
                    .filter((t) => t.id !== "TAREFA")
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  {rule?.taskType && !taskTypes.some((t) => t.id === rule.taskTypeId) && <option value={rule.taskType.id}>{rule.taskType.name} (desativado)</option>}
                </Select>
              </div>
            )}
          </div>
          <div className="space-y-1">
            <Label htmlFor="rule-assignee">Responsável *</Label>
            <UserPicker id="rule-assignee" value={form.assigneeId} selectedLabel={rule?.assignee.name} onChange={(id) => set("assigneeId", id)} emptyLabel="Escolher" />
            <p className="text-xs text-muted-foreground">Fica com o que se cria, e é em nome dele que se cria. O remetente liga-se ao contacto com o mesmo email, se houver.</p>
          </div>
        </fieldset>

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.active} onChange={(e) => set("active", e.target.checked)} />
          Ativa
        </label>

        {(save.isError || remove.isError) && <p className="text-sm text-red-600">{errorMessage(save.error ?? remove.error, "Não foi possível guardar.")}</p>}
        <div className="flex justify-between pt-2">
          {rule ? (
            <Button
              type="button"
              variant="outline"
              disabled={remove.isPending}
              onClick={() => {
                if (confirm(`Apagar a regra «${rule.name}»? O registo das entradas que tratou fica.`)) remove.mutate();
              }}
            >
              Apagar
            </Button>
          ) : (
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
          )}
          <Button type="submit" disabled={save.isPending || !ready}>
            {save.isPending ? "A guardar..." : "Guardar"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

const STATUS_FILTERS: Array<{ value: EmailIntakeStatus | ""; label: string }> = [
  { value: "", label: "Todas" },
  { value: "CREATED", label: "Criadas" },
  { value: "REPLY", label: "Respostas" },
  { value: "FAILED", label: "Falharam" },
];

const STATUS_STYLES: Record<EmailIntakeStatus, string> = {
  PROCESSING: "",
  CREATED: "border-green-200 bg-green-100 text-green-800",
  REPLY: "border-sky-200 bg-sky-50 text-sky-800",
  FAILED: "border-red-200 bg-red-50 text-red-800",
};

/** O que a entrada criou (ou onde se juntou), para abrir. */
function resultText(entry: EmailIntakeLogEntry): string | null {
  if (entry.workItem) {
    const kind = entry.workItem.typeId === SERVICE_CASE_TYPE ? "Assistência" : entry.workItem.typeId === SERVICE_REQUEST_TYPE ? "Pedido de atendimento" : "Tarefa";
    return `${kind}: ${entry.workItem.title}`;
  }
  if (entry.lead) return `Lead: ${entry.lead.name}`;
  return null;
}

function IntakeLog() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<EmailIntakeStatus | "">("");
  const [opening, setOpening] = useState<{ kind: "task" | "lead"; id: string } | null>(null);
  const list = usePagedList(["email-intake", "log", status], (cursor) => listIntakeLog({ status: status || undefined, cursor }));
  const retry = useMutation({
    mutationFn: retryIntake,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["email-intake", "log"] }),
  });

  return (
    <section className="space-y-3" aria-label="Entradas tratadas">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">Entradas tratadas</h2>
          <p className="text-sm text-muted-foreground">Os emails que uma regra tratou, mais recentes primeiro. Os que não servem nenhuma regra ficam só na caixa de email.</p>
        </div>
        <div className="flex overflow-hidden rounded-md border border-border" role="group" aria-label="Estado das entradas">
          {STATUS_FILTERS.map((f) => (
            <button key={f.value} type="button" aria-pressed={status === f.value} onClick={() => setStatus(f.value)} className={cn("px-3 py-1.5 text-sm", status === f.value ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      {retry.isError && <p className="text-sm text-red-600">{errorMessage(retry.error, "Não foi possível tentar outra vez.")}</p>}
      <div className="overflow-x-auto rounded-lg border border-border bg-background">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Recebido</th>
              <th className="px-3 py-2 font-medium">Email</th>
              <th className="px-3 py-2 font-medium">Regra</th>
              <th className="px-3 py-2 font-medium">Resultado</th>
            </tr>
          </thead>
          <tbody>
            {list.isLoading && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-muted-foreground">A carregar...</td>
              </tr>
            )}
            {!list.isLoading && list.items.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-muted-foreground">Nenhuma entrada.</td>
              </tr>
            )}
            {list.items.map((entry) => {
              const result = resultText(entry);
              return (
                <tr key={entry.id} className="border-b border-border align-top last:border-0">
                  <td className="whitespace-nowrap px-4 py-2 text-muted-foreground">{formatDate(entry.message.sentAt)}</td>
                  <td className="px-3 py-2">
                    <span className="font-medium">{entry.message.subject || "(sem assunto)"}</span>
                    <span className="block text-xs text-muted-foreground">{entry.message.fromName ? `${entry.message.fromName} <${entry.message.fromAddress}>` : entry.message.fromAddress}</span>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{entry.rule?.name ?? "(regra apagada)"}</td>
                  <td className="px-3 py-2">
                    <Badge className={STATUS_STYLES[entry.status]}>{STATUS_LABELS[entry.status]}</Badge>
                    {result && (
                      <button
                        type="button"
                        className="ml-2 text-left text-primary hover:underline"
                        onClick={() => setOpening(entry.workItem ? { kind: "task", id: entry.workItem.id } : { kind: "lead", id: entry.lead!.id })}
                      >
                        {result}
                      </button>
                    )}
                    {entry.status !== "FAILED" && !result && entry.status !== "PROCESSING" && <span className="ml-2 text-xs text-muted-foreground">(ficha apagada)</span>}
                    {entry.error && <span className="mt-1 block text-xs text-red-700">{entry.error}</span>}
                    {entry.status === "FAILED" && entry.rule && (
                      <Button type="button" variant="outline" size="sm" className="mt-1" disabled={retry.isPending} onClick={() => retry.mutate(entry.id)}>
                        Tentar outra vez
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["entrada", "entradas"]} />
      {opening?.kind === "task" && <TaskOpener id={opening.id} onClose={() => setOpening(null)} />}
      {opening?.kind === "lead" && <LeadOpener id={opening.id} onClose={() => setOpening(null)} />}
    </section>
  );
}

/**
 * Configurações > Entrada por email (Fase 9f, docs/plano-fase-9-extras.md): regras que transformam um email recebido
 * numa assistência, numa lead ou numa tarefa, e o registo do que trataram.
 */
export function EmailIntakeSettingsPage() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<{ rule: EmailIntakeRule | null } | null>(null);
  const { data: rules, isLoading } = useQuery({ queryKey: ["email-intake", "rules"], queryFn: listIntakeRules });
  const move = useMutation({
    mutationFn: ({ id, direction }: { id: string; direction: "up" | "down" }) => moveIntakeRule(id, direction),
    onSuccess: (list) => queryClient.setQueryData(["email-intake", "rules"], list),
  });

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Entrada por email</h1>
          <p className="text-sm text-muted-foreground">
            Cada email recebido passa pelas regras, por esta ordem: a primeira que serve cria uma assistência, um pedido de atendimento, uma lead ou uma tarefa, ligada ao contacto do remetente, com o email e os anexos na ficha.
            As respostas a esse email juntam-se à mesma ficha. As respostas automáticas e os emails das próprias caixas não criam nada.
          </p>
        </div>
        <Button onClick={() => setEditing({ rule: null })}>Nova regra</Button>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-background">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="w-20 px-4 py-2 font-medium">Ordem</th>
              <th className="px-3 py-2 font-medium">Regra</th>
              <th className="px-3 py-2 font-medium">Cria</th>
              <th className="px-3 py-2 font-medium">Responsável</th>
              <th className="px-3 py-2 font-medium">Estado</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">A carregar...</td>
              </tr>
            )}
            {rules?.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">Nenhuma regra: os emails ficam só na caixa de email.</td>
              </tr>
            )}
            {rules?.map((rule, index) => (
              <tr key={rule.id} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/30" onClick={() => setEditing({ rule })}>
                <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}>
                  <div className="flex gap-1">
                    <Button type="button" variant="outline" size="sm" aria-label={`Subir «${rule.name}»`} disabled={index === 0 || move.isPending} onClick={() => move.mutate({ id: rule.id, direction: "up" })}>
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button type="button" variant="outline" size="sm" aria-label={`Descer «${rule.name}»`} disabled={index === rules.length - 1 || move.isPending} onClick={() => move.mutate({ id: rule.id, direction: "down" })}>
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </td>
                <td className="px-3 py-2">
                  <span className="font-medium">{rule.name}</span>
                  <span className="block text-xs text-muted-foreground">{conditionsText(rule)}</span>
                </td>
                <td className="whitespace-nowrap px-3 py-2">{targetText(rule)}</td>
                <td className="px-3 py-2 text-muted-foreground">
                  {rule.assignee.name}
                  {!rule.assignee.active && <span className="block text-xs text-amber-700">desativado: a regra falha</span>}
                </td>
                <td className="px-3 py-2">
                  <Badge className={rule.active ? "border-green-200 bg-green-100 text-green-800" : ""}>{rule.active ? "Ativa" : "Desativada"}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {move.isError && <p className="text-sm text-red-600">{errorMessage(move.error, "Não foi possível mudar a ordem.")}</p>}

      <IntakeLog />

      {editing && <RuleDialog key={editing.rule?.id ?? "new"} rule={editing.rule} onClose={() => setEditing(null)} />}
    </div>
  );
}
