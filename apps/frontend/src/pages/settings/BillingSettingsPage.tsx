import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BILLING_STATUS, listBillingRequests, retryBilling, testBillingConnection, type BillingStatus } from "@/lib/billing-api";
import { LoadMore, usePagedList } from "@/lib/pagination";
import { useAuth } from "@/lib/AuthContext";
import { ADMIN_ONLY, hasRole } from "@/lib/permissions";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { ExtensionSettingsForm } from "@/components/ExtensionSettingsForm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Select } from "@/components/ui/select";

const dateTime = (v: string | null) => (v ? new Date(v).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" }) : "—");
const money = (n: number) => n.toLocaleString("pt-PT", { style: "currency", currency: "EUR" });

/**
 * Configurações > Faturação (Fase 7a): o programa de faturação (o Administrador escolhe), testar a ligação e a fila
 * dos pedidos de fatura, com «Tentar de novo» nos que estão em quarentena.
 */
export function BillingSettingsPage() {
  const { user } = useAuth();
  const isAdmin = hasRole(user?.role, ADMIN_ONLY);
  const canBill = useCanWrite("billing");
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<"" | BillingStatus>("");
  const [kind, setKind] = useState<"" | "INVOICE" | "CREDIT_NOTE">("");
  const list = usePagedList(["billing", "requests", status, kind], (cursor) => listBillingRequests({ status: status || undefined, kind: kind || undefined, cursor, limit: 50 }));
  const test = useMutation({ mutationFn: testBillingConnection });
  const retry = useMutation({ mutationFn: retryBilling, onSuccess: () => queryClient.invalidateQueries({ queryKey: ["billing"] }) });

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Faturação</h1>
        <p className="text-sm text-muted-foreground">
          O CRM <strong>não emite faturas</strong>: pede-as ao programa de faturação, que as emite, e guarda o número. Os
          pedidos ficam numa fila: se o programa estiver em baixo, são enviados depois; se não responder, o CRM confirma se
          o pedido chegou antes de o repetir (nunca cria duas faturas); recusados 5 vezes, ficam em quarentena.
        </p>
        <p className="mt-1 text-sm">
          <Link to="/configuracoes/comparacao-stock" className="text-primary hover:underline">
            Comparação do stock com o programa →
          </Link>
        </p>
      </div>

      <Card>
        <CardContent className="space-y-3 p-4">
          <h2 className="font-medium">Programa de faturação</h2>
          {isAdmin ? <ExtensionSettingsForm extensionId="faturacao" /> : <p className="text-sm text-muted-foreground">Só o Administrador muda o programa de faturação.</p>}
          {canBill && (
            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
              <Button size="sm" variant="outline" disabled={test.isPending} onClick={() => test.mutate()}>
                {test.isPending ? "A testar..." : "Testar ligação"}
              </Button>
              {test.data && <span className={`text-sm ${test.data.ok ? "text-green-700" : "text-red-700"}`}>{test.data.provider}: {test.data.message}</span>}
              {test.isError && <span className="text-sm text-red-700">{errorMessage(test.error, "Não foi possível testar.")}</span>}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-medium">Pedidos ao programa</h2>
            <div className="flex flex-wrap gap-2">
              <Select aria-label="Tipo de documento" className="h-8 w-60" value={kind} onChange={(e) => setKind(e.target.value as "" | "INVOICE" | "CREDIT_NOTE")}>
                <option value="">Faturas e notas de crédito</option>
                <option value="INVOICE">Faturas</option>
                <option value="CREDIT_NOTE">Notas de crédito</option>
              </Select>
              <Select aria-label="Estado" className="h-8 w-56" value={status} onChange={(e) => setStatus(e.target.value as "" | BillingStatus)}>
                <option value="">Todos os estados</option>
                {(Object.keys(BILLING_STATUS) as BillingStatus[]).map((s) => (
                  <option key={s} value={s}>
                    {BILLING_STATUS[s].label}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 pr-2 font-medium">Documento pedido</th>
                  <th className="py-1 pr-2 font-medium">Cliente</th>
                  <th className="py-1 pr-2 text-right font-medium">Total</th>
                  <th className="py-1 pr-2 font-medium">Estado</th>
                  <th className="py-1 pr-2 font-medium">Documento / erro</th>
                  <th className="py-1 font-medium">Pedido</th>
                </tr>
              </thead>
              <tbody>
                {!list.isLoading && list.items.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-3 text-muted-foreground">
                      Ainda não há pedidos{status || kind ? " com estes filtros" : ""}.
                    </td>
                  </tr>
                )}
                {list.items.map((r) => (
                  <tr key={r.id} className="border-t border-border align-top">
                    <td className="py-1.5 pr-2">
                      {r.kind === "CREDIT_NOTE" && r.return ? (
                        <>
                          <div className="text-xs">Nota de crédito</div>
                          <Link to={`/devolucoes/${r.return.id}`} className="font-mono text-xs hover:underline">
                            {r.return.code}
                          </Link>
                          <span className="text-xs text-muted-foreground">
                            {" "}
                            · {r.order.code}
                            {r.relatedDocument ? ` · ${r.relatedDocument}` : ""}
                          </span>
                        </>
                      ) : (
                        <>
                          <div className="text-xs">Fatura</div>
                          <Link to={`/encomendas/${r.order.id}`} className="font-mono text-xs hover:underline">
                            {r.order.code}
                          </Link>
                        </>
                      )}
                    </td>
                    <td className="py-1.5 pr-2">{r.order.customer ?? "—"}</td>
                    <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">{money(r.total)}</td>
                    <td className="py-1.5 pr-2">
                      <Badge className={BILLING_STATUS[r.status].className}>{BILLING_STATUS[r.status].label}</Badge>
                    </td>
                    <td className="min-w-[14rem] py-1.5 pr-2">
                      {r.documentNumber ? <span className="font-mono">{r.documentNumber}</span> : r.lastError ? <span className="text-xs text-red-700">{r.lastError}</span> : "—"}
                      {r.status === "FAILED" && canBill && (
                        <Button size="sm" variant="outline" className="ml-2 h-7 px-2 text-xs" disabled={retry.isPending} onClick={() => retry.mutate(r.id)}>
                          Tentar de novo
                        </Button>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-1.5 text-xs text-muted-foreground">{dateTime(r.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {retry.isError && <p className="text-xs text-red-600">{errorMessage(retry.error, "Não foi possível.")}</p>}
          <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["pedido", "pedidos"]} />
        </CardContent>
      </Card>
    </div>
  );
}
