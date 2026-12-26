import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PromiseState, Receivable, ReceivableSync } from "@opencrm/shared-types";
import {
  getReceivablesSummary,
  listReceivables,
  listReceivableSyncs,
  PROMISE_STATE_CLASSES,
  PROMISE_STATE_LABELS,
  receivableCustomer,
  syncReceivables,
  type ReceivableFilters,
  type ReceivableView,
} from "@/lib/receivables-api";
import { formatDay } from "@/lib/contracts-api";
import { formatMoney } from "@/lib/products-api";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { useAuth } from "@/lib/AuthContext";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { CompanyPicker } from "@/components/pickers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

const TABS: Array<{ value: ReceivableView; label: string }> = [
  { value: "overdue", label: "Vencidas" },
  { value: "open", label: "Em aberto" },
  { value: "settled", label: "Pagas" },
];

export function PromiseBadge({ state }: { state: PromiseState }) {
  return <Badge className={PROMISE_STATE_CLASSES[state]}>{PROMISE_STATE_LABELS[state]}</Badge>;
}

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** «vence a 31/12/2026», «vence hoje» ou «vencida há 12 dias». */
export function dueText(r: Pick<Receivable, "status" | "dueDate" | "overdue" | "daysOverdue">) {
  if (r.status === "SETTLED") return `venceu a ${formatDay(r.dueDate)}`;
  if (!r.overdue) return r.dueDate === localToday() ? "vence hoje" : `vence a ${formatDay(r.dueDate)}`;
  return `vencida há ${r.daysOverdue} ${r.daysOverdue === 1 ? "dia" : "dias"}`;
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" }) : "—");

/** A última atualização das dívidas: quando, de onde, o que mudou (ou porque falhou). */
export function LastSync({ sync }: { sync: ReceivableSync | undefined }) {
  if (!sync) return <p className="text-sm text-muted-foreground">Ainda não se atualizou nenhuma vez a partir do programa de faturação.</p>;
  if (sync.status === "RUNNING") return <p className="text-sm text-muted-foreground">A atualizar a partir do programa de faturação...</p>;
  if (sync.status === "FAILED")
    return (
      <p className="text-sm text-red-700">
        A última atualização ({when(sync.startedAt)}) falhou: {sync.error ?? "sem motivo"}. As dívidas mostradas são as da atualização anterior.
      </p>
    );
  return (
    <p className="text-sm text-muted-foreground">
      Atualizado a {when(sync.finishedAt)}
      {sync.source && `, a partir do ${sync.source}`}: {sync.documents} em aberto no programa · {sync.created} novos · {sync.settled} pagos · {sync.reopened} reabertos
      {sync.ignored > 0 && ` · ${sync.ignored} ignorados (saldo 0 ou negativo)`}.
    </p>
  );
}

function Stat({ label, value, sub, tone, onClick }: { label: string; value: string; sub?: string; tone?: "red" | "amber"; onClick?: () => void }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={cn("rounded-lg border border-border bg-background p-3 text-left", onClick && "hover:bg-muted/40")}
    >
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("text-xl font-semibold tabular-nums", tone === "red" && "text-red-700", tone === "amber" && "text-amber-700")}>{value}</div>
      {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
    </Tag>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Cobranças (Fase 9g): o que está em dívida, vencido e a vencer; atualizar a partir do programa; a lista. */
export function ReceivablesListPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const canWrite = useCanWrite("collections");
  const [params, setParams] = useSearchParams();
  const view = (TABS.some((t) => t.value === params.get("vista")) ? params.get("vista") : "overdue") as ReceivableView;
  const setView = (v: ReceivableView) => setParams((p) => ({ ...Object.fromEntries(p), vista: v }), { replace: true });
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const [companyId, setCompanyId] = useState(params.get("empresa") ?? "");
  const [mine, setMine] = useState(false);
  const [unlinked, setUnlinked] = useState(false);
  const [promise, setPromise] = useState<"" | "pending" | "broken">("");
  const filters: ReceivableFilters = {
    view,
    q: term || undefined,
    companyId: companyId || undefined,
    assigneeId: mine && user ? user.id : undefined,
    unlinked: unlinked ? "true" : undefined,
    promise: view !== "settled" && promise ? promise : undefined,
  };
  const list = usePagedList(["receivables", "list", filters], (cursor) => listReceivables({ ...filters, cursor }));
  const summary = useQuery({ queryKey: ["receivables", "summary"], queryFn: () => getReceivablesSummary() });
  const lastSync = useQuery({ queryKey: ["receivables", "syncs", "last"], queryFn: () => listReceivableSyncs({ limit: 1 }) });
  const sync = useMutation({
    mutationFn: syncReceivables,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["receivables"] }),
  });
  const s = summary.data;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Cobranças</h1>
        {canWrite && (
          <Button variant="outline" disabled={sync.isPending} onClick={() => sync.mutate()}>
            {sync.isPending ? "A atualizar..." : "Atualizar agora"}
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        As faturas em dívida vêm do programa de faturação, que regista os recebimentos: uma fatura paga sai daqui na atualização seguinte (todos os dias às 6:30, ou com «Atualizar agora»).
      </p>
      <LastSync sync={lastSync.data?.items[0]} />
      {sync.isError && <p className="text-sm text-red-600">{errorMessage(sync.error, "Não foi possível atualizar.")}</p>}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Em dívida" value={s ? formatMoney(s.openAmount) : "—"} sub={s ? plural(s.openCount, "documento", "documentos") : undefined} onClick={() => setView("open")} />
        <Stat label="Vencido" value={s ? formatMoney(s.overdueAmount) : "—"} sub={s ? plural(s.overdueCount, "documento", "documentos") : undefined} tone={s && s.overdueAmount > 0 ? "red" : undefined} onClick={() => setView("overdue")} />
        <Stat label="A vencer" value={s ? formatMoney(s.notDueAmount) : "—"} />
        <Stat
          label="Promessas falhadas"
          value={s ? String(s.brokenPromises) : "—"}
          tone={s && s.brokenPromises > 0 ? "amber" : undefined}
          onClick={() => {
            setView("open");
            setPromise("broken");
          }}
        />
      </div>

      <div className="flex flex-wrap gap-2 border-b border-border" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.value}
            role="tab"
            aria-selected={t.value === view}
            onClick={() => setView(t.value)}
            className={cn("border-b-2 px-3 py-2 text-sm font-medium", t.value === view ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Input aria-label="Pesquisar cobranças" placeholder="Documento, cliente ou NIF..." value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" />
        <CompanyPicker aria-label="Empresa" value={companyId} onChange={(id) => setCompanyId(id)} emptyLabel="Todas as empresas" className="w-56" />
        {view !== "settled" && (
          <Select aria-label="Promessas" value={promise} onChange={(e) => setPromise(e.target.value as "" | "pending" | "broken")} className="w-48">
            <option value="">Qualquer promessa</option>
            <option value="pending">Promessa pendente</option>
            <option value="broken">Promessa falhada</option>
          </Select>
        )}
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Só as minhas
        </label>
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" checked={unlinked} onChange={(e) => setUnlinked(e.target.checked)} /> Sem cliente no CRM
        </label>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-background">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Documento</th>
              <th className="px-4 py-2 font-medium">Cliente</th>
              <th className="px-4 py-2 font-medium">Vencimento</th>
              <th className="px-4 py-2 text-right font-medium">Total</th>
              <th className="px-4 py-2 text-right font-medium">{view === "settled" ? "Pago em" : "Em dívida"}</th>
              <th className="px-4 py-2 font-medium">Cobrança</th>
            </tr>
          </thead>
          <tbody>
            {list.isLoading && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">
                  A carregar...
                </td>
              </tr>
            )}
            {!list.isLoading && list.items.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">
                  {view === "overdue" ? "Nada vencido." : view === "open" ? "Nada em dívida." : "Nenhum documento pago."}
                </td>
              </tr>
            )}
            {list.items.map((r) => (
              <tr key={r.id} className="cursor-pointer border-b border-border align-top last:border-0 hover:bg-muted/30" onClick={() => navigate(`/cobrancas/${r.id}`)}>
                <td className="whitespace-nowrap px-4 py-2">
                  <Link to={`/cobrancas/${r.id}`} onClick={(ev) => ev.stopPropagation()} className="font-medium hover:underline">
                    {r.documentNumber}
                  </Link>
                  {r.issueDate && <div className="text-xs text-muted-foreground">emitido a {formatDay(r.issueDate)}</div>}
                </td>
                <td className="px-4 py-2">
                  {receivableCustomer(r)}
                  {!r.company && !r.contact && <div className="text-xs text-amber-700">Sem cliente no CRM{r.customerTaxId && ` · NIF ${r.customerTaxId}`}</div>}
                </td>
                <td className={cn("whitespace-nowrap px-4 py-2", r.overdue && "font-medium text-red-700")}>{dueText(r)}</td>
                <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">{formatMoney(r.total)}</td>
                <td className="whitespace-nowrap px-4 py-2 text-right font-medium tabular-nums">{view === "settled" ? when(r.settledAt) : formatMoney(r.openAmount)}</td>
                <td className="px-4 py-2">
                  <div className="flex flex-wrap items-center gap-1">
                    {r.promise && r.status === "OPEN" && <PromiseBadge state={r.promise.state} />}
                    <span className="text-xs text-muted-foreground">{r.assignee?.name ?? "Sem responsável"}</span>
                  </div>
                  {r.lastContactAt && <div className="text-xs text-muted-foreground">último registo {when(r.lastContactAt)}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["documento", "documentos"]} />
    </div>
  );
}
