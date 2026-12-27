import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CustomerReturn } from "@opencrm/shared-types";
import { cancelReturn, getReturn, getReturnCredit, receiveReturn, requestCreditNote, updateReturn } from "@/lib/returns-api";
import { BILLING_STATUS, retryBilling } from "@/lib/billing-api";
import { useCanWrite } from "@/lib/useCanWrite";
import { useModuleEnabled } from "@/lib/useModules";
import { errorMessage } from "@/lib/errors";
import { CustomFieldsSection } from "@/components/CustomFieldsSection";
import { TimelineSection } from "@/components/TimelineSection";
import { ReadOnlyFieldset } from "@/components/ReadOnly";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ReturnStatusBadge, dateTime, qty } from "./return-ui";
import { NewSupplierReturnDialog, type CustomerLineChoice } from "../supplier-returns/NewSupplierReturnDialog";
import { OUTCOMES } from "../supplier-returns/supplier-return-ui";

/**
 * Ficha da devolução de cliente (Fase 9j1): as linhas, o motivo, «Receber» (o que volta ao stock), «Cancelar» e a nota
 * de crédito (pedida ao programa de faturação, com a fatura da encomenda emitida).
 */
export function ReturnDetailPage() {
  const { id = "" } = useParams();
  const { data: ret, isLoading, error } = useQuery({ queryKey: ["returns", "detail", id], queryFn: () => getReturn(id) });

  if (isLoading) return <p className="text-sm text-muted-foreground">A carregar...</p>;
  if (error || !ret) return <p className="text-sm text-red-600">{errorMessage(error, "Devolução não encontrada.")}</p>;
  return <ReturnView ret={ret} />;
}

function ReturnView({ ret }: { ret: CustomerReturn }) {
  const queryClient = useQueryClient();
  const canWrite = useCanWrite("returns");
  const billingOn = useModuleEnabled("faturacao");
  const supplierOn = useModuleEnabled("devolucoes-fornecedor");
  const canSupplier = useCanWrite("purchases");
  const [receiving, setReceiving] = useState(false);
  const [toSupplier, setToSupplier] = useState(false);
  // Linhas que não voltaram ao stock (de produtos do catálogo) e ainda não seguiram todas para o fornecedor (Fase 9j2).
  const supplierChoices: CustomerLineChoice[] = ret.lines.flatMap((l) => {
    const left = Math.round((l.quantity - l.supplierQuantity) * 100) / 100;
    return ret.status === "RECEIVED" && l.restock === false && l.productId && left > 0 ? [{ customerReturnLineId: l.id, description: l.description, sku: l.sku, left }] : [];
  });
  const [cancelling, setCancelling] = useState(false);
  const changed = () => {
    queryClient.invalidateQueries({ queryKey: ["returns"] });
    queryClient.invalidateQueries({ queryKey: ["orders"] });
    queryClient.invalidateQueries({ queryKey: ["timeline"] });
  };
  const customer = ret.order.company ? (
    <Link to={`/empresas/${ret.order.company.id}`} className="hover:underline">
      {ret.order.company.name}
    </Link>
  ) : ret.order.contact ? (
    <Link to={`/contactos/${ret.order.contact.id}`} className="hover:underline">
      {ret.order.contact.name}
    </Link>
  ) : (
    "—"
  );

  return (
    <div className="max-w-5xl space-y-4">
      <Link to="/devolucoes" className="text-sm text-muted-foreground hover:underline">
        ← Devoluções
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-mono text-2xl font-semibold">{ret.code}</h1>
            <ReturnStatusBadge status={ret.status} />
          </div>
          <p className="text-sm text-muted-foreground">
            Encomenda{" "}
            <Link to={`/encomendas/${ret.order.id}`} className="font-mono text-foreground hover:underline">
              {ret.order.code}
            </Link>{" "}
            · {customer} · pedida em {dateTime(ret.requestedAt)}
            {ret.createdBy ? ` por ${ret.createdBy.name}` : ""}
            {ret.receivedAt && ` · recebida em ${dateTime(ret.receivedAt)}`}
            {ret.cancelledAt && ` · cancelada em ${dateTime(ret.cancelledAt)}`}
          </p>
        </div>
        {canWrite && ret.status === "REQUESTED" && (
          <div className="flex gap-2">
            <Button onClick={() => setReceiving(true)}>Receber</Button>
            <Button variant="outline" onClick={() => setCancelling(true)}>
              Cancelar
            </Button>
          </div>
        )}
      </div>
      {ret.status === "CANCELLED" && ret.cancelReason && <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">Cancelada: {ret.cancelReason}</p>}

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>Linhas devolvidas</CardTitle>
          {supplierOn && canSupplier && supplierChoices.length > 0 && (
            <Button size="sm" variant="outline" onClick={() => setToSupplier(true)}>
              Devolver ao fornecedor
            </Button>
          )}
        </CardHeader>
        <CardContent>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="pb-1 font-medium">Linha</th>
                <th className="pb-1 text-right font-medium">Quantidade</th>
                <th className="pb-1 pl-4 font-medium">Volta ao stock</th>
              </tr>
            </thead>
            <tbody>
              {ret.lines.map((l) => (
                <tr key={l.id} className="border-t border-border">
                  <td className="py-1.5 pr-2">
                    {l.description}
                    {l.sku &&
                      (l.productId ? (
                        <Link to={`/produtos/${l.productId}`} className="ml-2 font-mono text-xs text-muted-foreground hover:underline">
                          {l.sku}
                        </Link>
                      ) : (
                        <span className="ml-2 font-mono text-xs text-muted-foreground">{l.sku}</span>
                      ))}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{qty(l.quantity)}</td>
                  <td className="py-1.5 pl-4">
                    {l.restock !== null ? (l.restock ? "Sim" : "Não") : <span className="text-muted-foreground">{ret.status === "REQUESTED" ? "decide-se ao receber" : "—"}</span>}
                    {l.supplierReturns.length > 0 && (
                      <div className="text-xs text-muted-foreground">
                        Fornecedor:{" "}
                        {l.supplierReturns.map((s, i) => (
                          <span key={s.id}>
                            {i > 0 && "; "}
                            <Link to={`/devolucoes-fornecedor/${s.id}`} className="font-mono hover:underline">
                              {s.code}
                            </Link>{" "}
                            ({qty(s.quantity)}
                            {s.outcome ? `, ${OUTCOMES[s.outcome].label.toLowerCase()}` : s.status === "CANCELLED" ? ", cancelada" : ""})
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {billingOn && ret.status !== "CANCELLED" && <CreditNoteCard ret={ret} onChanged={changed} />}

      <div className="grid gap-4 lg:grid-cols-2">
        <ReasonCard ret={ret} canWrite={canWrite} onSaved={changed} />
        <Card>
          <CardHeader>
            <CardTitle>Campos personalizados</CardTitle>
          </CardHeader>
          <CardContent>
            <CustomFieldsSection entityType="CUSTOMER_RETURN" entityId={ret.id} />
          </CardContent>
        </Card>
      </div>
      <TimelineSection entityType="CUSTOMER_RETURN" entityId={ret.id} />

      {toSupplier && <NewSupplierReturnDialog onClose={() => setToSupplier(false)} customerLines={supplierChoices} customerReturnCode={ret.code} />}
      {receiving && (
        <ReceiveDialog
          ret={ret}
          onClose={() => setReceiving(false)}
          onDone={() => {
            setReceiving(false);
            changed();
          }}
        />
      )}
      {cancelling && (
        <CancelDialog
          ret={ret}
          onClose={() => setCancelling(false)}
          onDone={() => {
            setCancelling(false);
            changed();
          }}
        />
      )}
    </div>
  );
}

function ReasonCard({ ret, canWrite, onSaved }: { ret: CustomerReturn; canWrite: boolean; onSaved: () => void }) {
  const [reason, setReason] = useState(ret.reason);
  const [notes, setNotes] = useState(ret.notes ?? "");
  useEffect(() => {
    setReason(ret.reason);
    setNotes(ret.notes ?? "");
  }, [ret.reason, ret.notes]);
  const editable = canWrite && ret.status !== "CANCELLED";
  const save = useMutation({ mutationFn: () => updateReturn(ret.id, { reason: reason.trim(), notes: notes.trim() || null }), onSuccess: onSaved });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Motivo e observações</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim()) save.mutate();
          }}
        >
          <ReadOnlyFieldset disabled={!editable} notice={canWrite && ret.status === "CANCELLED" ? "A devolução está cancelada: já não se altera." : undefined}>
            <div className="space-y-1">
              <Label htmlFor="ret-reason">Motivo</Label>
              <Textarea id="ret-reason" rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ret-notes">Observações</Label>
              <Textarea id="ret-notes" rows={3} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </ReadOnlyFieldset>
          {save.isError && <p className="text-sm text-red-600">{errorMessage(save.error, "Não foi possível guardar.")}</p>}
          {save.isSuccess && !save.isPending && <p className="text-sm text-green-700">Guardado.</p>}
          {editable && (
            <Button type="submit" disabled={save.isPending || !reason.trim()}>
              {save.isPending ? "A guardar..." : "Guardar"}
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

/** A nota de crédito: pedir (devolução recebida, fatura emitida) e acompanhar o pedido na fila da faturação. */
function CreditNoteCard({ ret, onChanged }: { ret: CustomerReturn; onChanged: () => void }) {
  const queryClient = useQueryClient();
  const canBill = useCanWrite("billing");
  const { data: req, isLoading } = useQuery({ queryKey: ["billing", "return", ret.id], queryFn: () => getReturnCredit(ret.id) });
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["billing"] });
    onChanged();
  };
  const ask = useMutation({ mutationFn: () => requestCreditNote(ret.id), onSuccess: refresh });
  const retry = useMutation({ mutationFn: () => retryBilling(req!.id), onSuccess: refresh });
  const invoice = ret.order.invoice;
  const why =
    ret.status !== "RECEIVED"
      ? "Pede-se depois de receber a devolução."
      : !invoice
        ? "A encomenda não tem fatura pedida pelo CRM: se foi faturada fora, a nota de crédito pede-se no programa."
        : invoice.status !== "ISSUED"
          ? "A fatura da encomenda ainda não foi emitida."
          : null;

  return (
    <Card>
      <CardContent className="space-y-2 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-medium">Nota de crédito</h2>
          {req && <Badge className={BILLING_STATUS[req.status].className}>{BILLING_STATUS[req.status].label}</Badge>}
        </div>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">A carregar...</p>
        ) : !req ? (
          <>
            <p className="text-sm text-muted-foreground">
              {why ?? `Ainda não foi pedida. Vai para o programa de faturação, sobre a fatura ${invoice?.documentNumber}, com as linhas devolvidas e os preços da encomenda.`}
            </p>
            {!why && canBill && (
              <Button size="sm" disabled={ask.isPending} onClick={() => ask.mutate()}>
                {ask.isPending ? "A pedir..." : "Pedir nota de crédito"}
              </Button>
            )}
          </>
        ) : (
          <div className="space-y-1 text-sm">
            {req.status === "ISSUED" ? (
              <p>
                Nota de crédito <strong className="font-mono">{req.documentNumber}</strong> emitida em {dateTime(req.issuedAt)}, sobre a fatura{" "}
                <span className="font-mono">{req.relatedDocument}</span>.
              </p>
            ) : (
              <p className="text-muted-foreground">
                Pedida em {dateTime(req.createdAt)}
                {req.requestedBy ? ` por ${req.requestedBy.name}` : ""}, sobre a fatura <span className="font-mono">{req.relatedDocument}</span>.{" "}
                {req.status === "UNKNOWN" && "O programa não respondeu: o CRM confirma se a recebeu antes de voltar a enviar."}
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
        {(ask.error ?? retry.error) && <p className="text-xs text-red-600">{errorMessage(ask.error ?? retry.error, "Não foi possível.")}</p>}
      </CardContent>
    </Card>
  );
}

/** Receber a devolução: por linha, se volta ao stock (por omissão sim). */
function ReceiveDialog({ ret, onClose, onDone }: { ret: CustomerReturn; onClose: () => void; onDone: () => void }) {
  const [restock, setRestock] = useState<Record<string, boolean>>(() => Object.fromEntries(ret.lines.map((l) => [l.id, true])));
  const [note, setNote] = useState("");
  const receive = useMutation({
    mutationFn: () => receiveReturn(ret.id, { lines: ret.lines.map((l) => ({ lineId: l.id, restock: restock[l.id] ?? true })), note: note.trim() || null }),
    onSuccess: onDone,
  });
  return (
    <Dialog open onClose={onClose} className="max-w-xl">
      <DialogHeader>
        <DialogTitle>Receber {ret.code}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          receive.mutate();
        }}
      >
        <p className="text-sm text-muted-foreground">
          O que volta ao stock dá entrada (nos produtos que controlam stock) e serve primeiro as encomendas à espera. O que não volta (avariado, aberto) fica registado na
          devolução.
        </p>
        <ul className="divide-y divide-border text-sm">
          {ret.lines.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-2 py-1.5">
              <span>
                {qty(l.quantity)} × {l.description}
                {l.sku && <span className="ml-2 font-mono text-xs text-muted-foreground">{l.sku}</span>}
              </span>
              <label className="flex shrink-0 items-center gap-2">
                <input type="checkbox" aria-label={`${l.description}: volta ao stock`} checked={restock[l.id] ?? true} onChange={(e) => setRestock({ ...restock, [l.id]: e.target.checked })} />
                Volta ao stock
              </label>
            </li>
          ))}
        </ul>
        <div className="space-y-1">
          <Label htmlFor="receive-note">Nota (opcional)</Label>
          <Textarea id="receive-note" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {receive.isError && <p className="text-sm text-red-600">{errorMessage(receive.error, "Não foi possível receber.")}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Voltar
          </Button>
          <Button type="submit" disabled={receive.isPending}>
            {receive.isPending ? "A registar..." : "Registar receção"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function CancelDialog({ ret, onClose, onDone }: { ret: CustomerReturn; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const cancel = useMutation({ mutationFn: () => cancelReturn(ret.id, reason.trim()), onSuccess: onDone });
  return (
    <Dialog open onClose={onClose} className="max-w-md">
      <DialogHeader>
        <DialogTitle>Cancelar {ret.code}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (reason.trim()) cancel.mutate();
        }}
      >
        <p className="text-sm text-muted-foreground">O que estava a ser devolvido volta a poder devolver-se.</p>
        <div className="space-y-1">
          <Label htmlFor="cancel-reason">Motivo</Label>
          <Textarea id="cancel-reason" rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        {cancel.isError && <p className="text-sm text-red-600">{errorMessage(cancel.error, "Não foi possível cancelar.")}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Voltar
          </Button>
          <Button type="submit" disabled={cancel.isPending || !reason.trim()}>
            {cancel.isPending ? "A cancelar..." : "Cancelar devolução"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
