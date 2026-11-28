import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BILLING_STATUS, getOrderBilling, requestInvoice, retryBilling } from "@/lib/billing-api";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

const BILLABLE = new Set(["CONFIRMED", "SHIPPED", "DELIVERED"]);
const dateTime = (v: string | null) => (v ? new Date(v).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" }) : "");

/**
 * Cartão «Faturação» da encomenda (Fase 7a): pedir a fatura ao programa de faturação e acompanhar o pedido. O CRM não
 * emite a fatura — o programa de faturação é que a emite; aqui fica o número.
 */
export function OrderBillingCard({ order }: { order: { id: string; status: string; company: { taxId: string | null } | null; lines: unknown[] } }) {
  const queryClient = useQueryClient();
  const canBill = useCanWrite("billing");
  const { data: req, isLoading } = useQuery({ queryKey: ["billing", "order", order.id], queryFn: () => getOrderBilling(order.id) });
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["billing"] });
    queryClient.invalidateQueries({ queryKey: ["timeline"] });
  };
  const ask = useMutation({ mutationFn: () => requestInvoice(order.id), onSuccess: refresh });
  const retry = useMutation({ mutationFn: () => retryBilling(req!.id), onSuccess: refresh });
  const error = ask.error ?? retry.error;
  const billable = BILLABLE.has(order.status) && order.lines.length > 0;

  return (
    <Card>
      <CardContent className="space-y-2 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-medium">Faturação</h2>
          {req && <Badge className={BILLING_STATUS[req.status].className}>{BILLING_STATUS[req.status].label}</Badge>}
        </div>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">A carregar...</p>
        ) : !req ? (
          <>
            <p className="text-sm text-muted-foreground">
              {billable
                ? "Ainda não foi pedida a fatura. O pedido vai para o programa de faturação, que emite o documento."
                : "Pede-se a fatura de uma encomenda confirmada, enviada ou entregue."}
            </p>
            {billable && !order.company?.taxId && <p className="text-xs text-amber-700">O cliente não tem NIF: o pedido vai sem NIF.</p>}
            {billable && canBill && (
              <Button size="sm" disabled={ask.isPending} onClick={() => ask.mutate()}>
                {ask.isPending ? "A pedir..." : "Pedir fatura"}
              </Button>
            )}
          </>
        ) : (
          <div className="space-y-1 text-sm">
            {req.status === "ISSUED" ? (
              <p>
                Fatura <strong className="font-mono">{req.documentNumber}</strong> emitida no programa de faturação em {dateTime(req.issuedAt)}.
              </p>
            ) : (
              <p className="text-muted-foreground">
                Pedida em {dateTime(req.createdAt)}
                {req.requestedBy ? ` por ${req.requestedBy.name}` : ""}.{" "}
                {req.status === "UNKNOWN" && "O programa não respondeu: o CRM confirma se a recebeu antes de voltar a enviar (nunca cria duas faturas)."}
                {req.status === "WAITING" && "O programa recebeu o pedido; o número chega a seguir."}
                {req.status === "PENDING" && req.attempts > 0 && `Recusado ${req.attempts} ${req.attempts === 1 ? "vez" : "vezes"}; volta a tentar às ${dateTime(req.nextAttemptAt)}.`}
              </p>
            )}
            {req.lastError && req.status !== "ISSUED" && <p className="text-xs text-red-700">{req.lastError}</p>}
            {req.status === "FAILED" && canBill && (
              <Button size="sm" variant="outline" disabled={retry.isPending} onClick={() => retry.mutate()}>
                Tentar de novo
              </Button>
            )}
          </div>
        )}
        {error && <p className="text-xs text-red-600">{errorMessage(error, "Não foi possível.")}</p>}
      </CardContent>
    </Card>
  );
}
