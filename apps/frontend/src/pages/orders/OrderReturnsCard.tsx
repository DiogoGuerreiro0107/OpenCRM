import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { SalesOrder } from "@opencrm/shared-types";
import { createReturn, listReturns } from "@/lib/returns-api";
import { decimalInput, parseDecimal } from "@/lib/products-api";
import { LoadMore, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { ReturnStatusBadge, day, qty } from "@/pages/returns/return-ui";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const RETURNABLE = new Set(["CONFIRMED", "SHIPPED", "DELIVERED"]);

/** O que ainda se pode devolver de cada linha: o que saiu menos o já devolvido. */
const returnable = (l: SalesOrder["lines"][number]) => Math.round((l.shippedQuantity - l.returnedQuantity) * 100) / 100;

/**
 * Cartão «Devoluções» da encomenda (Fase 9j1): as devoluções da encomenda e «Nova devolução» sobre o que saiu. A
 * receção, o cancelamento e a nota de crédito fazem-se na ficha da devolução.
 */
export function OrderReturnsCard({ order }: { order: SalesOrder }) {
  const canWrite = useCanWrite("returns");
  const [creating, setCreating] = useState(false);
  const returns = usePagedList(["returns", "order", order.id], (cursor) => listReturns({ orderId: order.id, cursor }));
  const open = RETURNABLE.has(order.status) && order.lines.some((l) => returnable(l) > 0);

  return (
    <Card>
      <CardContent className="space-y-2 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">Devoluções</h2>
          {canWrite && open && (
            <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
              Nova devolução
            </Button>
          )}
        </div>
        {returns.items.length === 0 && !returns.isLoading && (
          <p className="text-sm text-muted-foreground">{open ? "Sem devoluções." : "Devolve-se o que saiu de uma encomenda confirmada, enviada ou entregue."}</p>
        )}
        {returns.items.length > 0 && (
          <ul className="divide-y divide-border text-sm">
            {returns.items.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 py-1.5">
                <Link to={`/devolucoes/${r.id}`} className="font-mono font-medium text-primary hover:underline">
                  {r.code}
                </Link>
                <ReturnStatusBadge status={r.status} />
                <span className="text-muted-foreground">{day(r.requestedAt)}</span>
                <span className="min-w-0 flex-1 truncate">{r.reason}</span>
                {r.credit?.documentNumber && <span className="font-mono text-xs text-muted-foreground">{r.credit.documentNumber}</span>}
              </li>
            ))}
          </ul>
        )}
        <LoadMore shown={returns.items.length} hasMore={returns.hasNextPage} loading={returns.isFetchingNextPage} onMore={() => returns.fetchNextPage()} noun={["devolução", "devoluções"]} />
      </CardContent>
      {creating && <NewReturnDialog order={order} onClose={() => setCreating(false)} />}
    </Card>
  );
}

/** Nova devolução: por linha, a quantidade (até ao que se pode devolver) e o motivo. */
function NewReturnDialog({ order, onClose }: { order: SalesOrder; onClose: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const lines = order.lines.filter((l) => returnable(l) > 0);
  const [quantities, setQuantities] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((l) => [l.id, ""])));
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");

  const picks = lines.map((l) => ({ line: l, quantity: parseDecimal(quantities[l.id] ?? "") ?? 0 })).filter((p) => p.quantity !== 0);
  const bad = picks.find((p) => Number.isNaN(p.quantity) || p.quantity < 0 || p.quantity > returnable(p.line) || Math.round(p.quantity * 100) !== p.quantity * 100);
  const blocked = bad ? `${bad.line.description}: só se podem devolver ${qty(returnable(bad.line))}.` : picks.length === 0 ? "Indica o que o cliente devolve." : !reason.trim() ? "Indica o motivo." : null;

  const create = useMutation({
    mutationFn: () => createReturn({ orderId: order.id, reason: reason.trim(), notes: notes.trim() || null, lines: picks.map((p) => ({ orderLineId: p.line.id, quantity: p.quantity })) }),
    onSuccess: (ret) => {
      queryClient.invalidateQueries({ queryKey: ["returns"] });
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["timeline"] });
      navigate(`/devolucoes/${ret.id}`);
    },
  });

  return (
    <Dialog open onClose={onClose} className="max-w-2xl">
      <DialogHeader>
        <DialogTitle>Devolução de {order.code}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!blocked) create.mutate();
        }}
      >
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="pb-1 font-medium">Linha</th>
              <th className="pb-1 text-right font-medium">Saiu</th>
              <th className="pb-1 text-right font-medium">Pode devolver</th>
              <th className="pb-1 text-right font-medium">Devolve</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id} className="border-t border-border">
                <td className="py-1 pr-2">
                  {l.description}
                  {l.sku && <span className="ml-2 font-mono text-xs text-muted-foreground">{l.sku}</span>}
                </td>
                <td className="py-1 text-right tabular-nums">{qty(l.shippedQuantity)}</td>
                <td className="py-1 text-right tabular-nums">{qty(returnable(l))}</td>
                <td className="w-28 py-1 pl-2">
                  <div className="flex items-center gap-1">
                    <Input
                      aria-label={`Quantidade a devolver de ${l.description}`}
                      inputMode="decimal"
                      className="h-8 text-right"
                      value={quantities[l.id] ?? ""}
                      onChange={(e) => setQuantities({ ...quantities, [l.id]: e.target.value })}
                    />
                    <button
                      type="button"
                      className="text-xs text-primary hover:underline"
                      onClick={() => setQuantities({ ...quantities, [l.id]: decimalInput(returnable(l)) })}
                      aria-label={`Devolver tudo de ${l.description}`}
                    >
                      Tudo
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="space-y-1">
          <Label htmlFor="return-reason">Motivo</Label>
          <Textarea id="return-reason" rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: toner com defeito, engano no pedido..." />
        </div>
        <div className="space-y-1">
          <Label htmlFor="return-notes">Observações (opcional)</Label>
          <Textarea id="return-notes" rows={2} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <p className="text-xs text-muted-foreground">O stock só entra quando a devolução for recebida; aí escolhe-se o que volta ao stock.</p>
        {blocked && <p className="text-sm text-amber-700">{blocked}</p>}
        {create.isError && <p className="text-sm text-red-600">{errorMessage(create.error, "Não foi possível criar a devolução.")}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Voltar
          </Button>
          <Button type="submit" disabled={create.isPending || !!blocked}>
            {create.isPending ? "A criar..." : "Criar devolução"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
