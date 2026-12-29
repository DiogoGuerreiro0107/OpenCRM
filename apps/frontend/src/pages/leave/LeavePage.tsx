import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { LeaveRequest, LeaveScope, LeaveStatus } from "@opencrm/shared-types";
import { LEAVE_STATUS_LABEL, downloadLeaveMap, formatLeaveDays, formatLeavePeriod, getLeaveBalances, getLeaveRequest, listLeaveRequests, listLeaveToDecide } from "@/lib/leave-api";
import { errorMessage } from "@/lib/errors";
import { LoadMore, usePagedList } from "@/lib/pagination";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { LeaveDetailDialog } from "./LeaveDetailDialog";
import { LeaveRequestDialog } from "./LeaveRequestDialog";
import { LeaveBalancesTab } from "./LeaveBalancesTab";
import { LeaveCalendarTab } from "./LeaveCalendarTab";
import { LeaveStatusBadge, LeaveTypeLabel, currentYear, useManagesLeave, yearOptions } from "./leave-ui";

type Tab = LeaveScope | "calendar" | "balances";

/**
 * Página «Férias» (Fase 10d1): os meus pedidos e o meu saldo, os da equipa (quem está abaixo de mim), todos (a gestão
 * das férias), o calendário da equipa e o mapa anual (Fase 10d2) e os saldos. O que espera a minha decisão aparece em cima.
 */
export function LeavePage() {
  const manages = useManagesLeave();
  const [tab, setTab] = useState<Tab>("mine");
  const [year, setYear] = useState(currentYear());
  const [status, setStatus] = useState<"" | LeaveStatus>("");
  const [open, setOpen] = useState<LeaveRequest | null>(null);
  const [asking, setAsking] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // `?abrir=<id>` (a ligação das notificações): abre o pedido e tira o parâmetro do endereço.
  const [params, setParams] = useSearchParams();
  const openId = params.get("abrir");
  const toOpen = useQuery({ queryKey: ["leave", "open", openId], queryFn: () => getLeaveRequest(openId!), enabled: !!openId, retry: false });
  useEffect(() => {
    if (!openId || toOpen.isLoading) return;
    if (toOpen.data) setOpen(toOpen.data);
    setParams((p) => {
      p.delete("abrir");
      return p;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só quando o pedido chega
  }, [openId, toOpen.isLoading, toOpen.data]);

  const toDecide = useQuery({ queryKey: ["leave", "to-decide"], queryFn: listLeaveToDecide });
  const mineBalance = useQuery({ queryKey: ["leave", "balances", year, "mine"], queryFn: () => getLeaveBalances(year, "mine"), enabled: tab === "mine" });
  const listing = tab === "mine" || tab === "team" || tab === "all";
  const scope: LeaveScope = listing ? tab : "mine";
  const filters = { scope, year, ...(status ? { status } : {}) };
  const list = usePagedList(["leave", "requests", filters], (cursor) => listLeaveRequests({ ...filters, cursor }), { enabled: listing });
  const openById = (id: string) => getLeaveRequest(id).then(setOpen, () => undefined);
  const exportMap = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await downloadLeaveMap(year, scope);
    } catch (err) {
      setExportError(errorMessage(err, "Não foi possível exportar o mapa."));
    } finally {
      setExporting(false);
    }
  };

  const tabs: Array<{ value: Tab; label: string }> = [
    { value: "mine", label: "As minhas" },
    { value: "team", label: "Da minha equipa" },
    ...(manages ? [{ value: "all" as Tab, label: "Todas" }] : []),
    { value: "calendar", label: "Calendário" },
    { value: "balances", label: "Saldos" },
  ];
  const me = mineBalance.data?.rows[0];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Férias e ausências</h1>
        <Button onClick={() => setAsking(true)}>Pedir ausência</Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Os pedidos vão para o responsável direto (ou, sem ele, para o Administrador); decide quem está acima na hierarquia. Os dias contam-se sem fins de semana
        nem feriados nos tipos em dias úteis.
      </p>

      {(toDecide.data?.length ?? 0) > 0 && (
        <section className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
          <h2 className="text-sm font-semibold text-amber-900">À espera da tua decisão ({toDecide.data!.length})</h2>
          <ul className="space-y-1 text-sm">
            {toDecide.data!.map((r) => (
              <li key={r.id}>
                <button className="text-left hover:underline" onClick={() => setOpen(r)}>
                  <strong>{r.user.name}</strong> — <LeaveTypeLabel type={r.type} /> · {formatLeavePeriod(r)} ({formatLeaveDays(r.days)})
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap gap-2 border-b border-border" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.value}
            role="tab"
            aria-selected={t.value === tab}
            onClick={() => setTab(t.value)}
            className={cn("border-b-2 px-3 py-2 text-sm font-medium", t.value === tab ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "calendar" ? (
        <LeaveCalendarTab manages={manages} onOpen={openById} />
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Select aria-label="Ano" value={String(year)} onChange={(e) => setYear(Number(e.target.value))} className="w-28">
            {yearOptions().map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </Select>
          {listing && (
            <Select aria-label="Estado" value={status} onChange={(e) => setStatus(e.target.value as "" | LeaveStatus)} className="w-44">
              <option value="">Todos os estados</option>
              {(Object.keys(LEAVE_STATUS_LABEL) as LeaveStatus[]).map((s) => (
                <option key={s} value={s}>
                  {LEAVE_STATUS_LABEL[s]}
                </option>
              ))}
            </Select>
          )}
          {tab === "mine" && me && (
            <p className="text-sm">
              Férias de {year}: saldo <strong>{formatLeaveDays(me.balance)}</strong>
              {me.pending > 0 && `, ${formatLeaveDays(me.pending)} pendentes`} — disponíveis <strong>{formatLeaveDays(me.available)}</strong>
              {me.granted === null && <span className="text-muted-foreground"> (os dias do ano ainda não foram atribuídos)</span>}
            </p>
          )}
          {listing && (
            <Button variant="outline" size="sm" className="ml-auto" disabled={exporting} onClick={exportMap} title="Uma linha por ausência aprovada do ano (CSV para o Excel)">
              Exportar o mapa de {year}
            </Button>
          )}
          {exportError && <p className="w-full text-sm text-red-700">{exportError}</p>}
        </div>
      )}

      {tab === "calendar" ? null : tab === "balances" ? (
        <LeaveBalancesTab year={year} />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border bg-background">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                <tr>
                  {tab !== "mine" && <th className="px-4 py-2 font-medium">Pessoa</th>}
                  <th className="px-4 py-2 font-medium">Tipo</th>
                  <th className="px-4 py-2 font-medium">Período</th>
                  <th className="px-4 py-2 text-right font-medium">Dias</th>
                  <th className="px-4 py-2 font-medium">Estado</th>
                </tr>
              </thead>
              <tbody>
                {list.isLoading && (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">
                      A carregar...
                    </td>
                  </tr>
                )}
                {!list.isLoading && list.items.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">
                      {tab === "team" ? "Nenhuma ausência de quem está abaixo de ti neste ano." : "Nenhuma ausência neste ano."}
                    </td>
                  </tr>
                )}
                {list.items.map((r) => (
                  <tr key={r.id} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/40" onClick={() => setOpen(r)}>
                    {tab !== "mine" && <td className="px-4 py-2 font-medium">{r.user.name}</td>}
                    <td className="px-4 py-2">
                      <LeaveTypeLabel type={r.type} />
                    </td>
                    <td className="px-4 py-2">
                      <button
                        className="text-left hover:underline"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpen(r);
                        }}
                      >
                        {formatLeavePeriod(r)}
                      </button>
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatLeaveDays(r.days)}</td>
                    <td className="px-4 py-2">
                      <LeaveStatusBadge status={r.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["ausência", "ausências"]} />
        </>
      )}

      {asking && (
        <LeaveRequestDialog
          onClose={() => setAsking(false)}
          onCreated={(r) => {
            setAsking(false);
            setOpen(r);
          }}
        />
      )}
      {open && <LeaveDetailDialog key={open.id} request={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
