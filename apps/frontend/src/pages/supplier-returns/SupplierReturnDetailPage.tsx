import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupplierReturn, SupplierReturnKind, SupplierReturnOutcome } from "@opencrm/shared-types";
import { cancelSupplierReturn, closeSupplierReturn, getSupplierReturn, sendSupplierReturn, updateSupplierReturn } from "@/lib/supplier-returns-api";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { CustomFieldsSection } from "@/components/CustomFieldsSection";
import { TimelineSection } from "@/components/TimelineSection";
import { ReadOnlyFieldset } from "@/components/ReadOnly";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { OUTCOMES, SUPPLIER_RETURN_KIND, SupplierReturnStatusBadge } from "./supplier-return-ui";

const qty = (n: number) => n.toLocaleString("pt-PT", { maximumFractionDigits: 2 });
const dateTime = (v: string | null) => (v ? new Date(v).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" }) : "");

/**
 * Ficha da devolução ao fornecedor (Fase 9j2): as linhas (origem e resultado), o motivo, o RMA e as observações,
 * «Enviar» (o stock sai), «Fechar» (o que o fornecedor fez a cada linha) e «Cancelar» (só aberta).
 */
export function SupplierReturnDetailPage() {
  const { id = "" } = useParams();
  const { data: ret, isLoading, error } = useQuery({ queryKey: ["supplier-returns", "detail", id], queryFn: () => getSupplierReturn(id) });
  if (isLoading) return <p className="text-sm text-muted-foreground">A carregar...</p>;
  if (error || !ret) return <p className="text-sm text-red-600">{errorMessage(error, "Devolução não encontrada.")}</p>;
  return <SupplierReturnView ret={ret} />;
}

function SupplierReturnView({ ret }: { ret: SupplierReturn }) {
  const queryClient = useQueryClient();
  const canWrite = useCanWrite("purchases");
  const [dialog, setDialog] = useState<"send" | "close" | "cancel" | null>(null);
  const changed = () => {
    setDialog(null);
    for (const key of ["supplier-returns", "returns", "products", "stock", "orders", "timeline"]) queryClient.invalidateQueries({ queryKey: [key] });
  };
  const fromStock = ret.lines.filter((l) => !l.customerReturn);

  return (
    <div className="max-w-5xl space-y-4">
      <Link to="/devolucoes-fornecedor" className="text-sm text-muted-foreground hover:underline">
        ← Devoluções a fornecedores
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-mono text-2xl font-semibold">{ret.code}</h1>
            <SupplierReturnStatusBadge status={ret.status} />
            <span className="text-sm text-muted-foreground">{SUPPLIER_RETURN_KIND[ret.kind]}</span>
          </div>
          <p className="text-sm text-muted-foreground">
            <Link to={`/empresas/${ret.supplier.id}`} className="text-foreground hover:underline">
              {ret.supplier.name}
            </Link>
            {ret.rmaNumber && (
              <>
                {" "}
                · RMA <span className="font-mono">{ret.rmaNumber}</span>
              </>
            )}{" "}
            · criada em {dateTime(ret.createdAt)}
            {ret.createdBy ? ` por ${ret.createdBy.name}` : ""}
            {ret.sentAt && ` · enviada em ${dateTime(ret.sentAt)}`}
            {ret.closedAt && ` · fechada em ${dateTime(ret.closedAt)}`}
            {ret.cancelledAt && ` · cancelada em ${dateTime(ret.cancelledAt)}`}
          </p>
        </div>
        {canWrite && (ret.status === "OPEN" || ret.status === "SENT") && (
          <div className="flex gap-2">
            {ret.status === "OPEN" && <Button onClick={() => setDialog("send")}>Enviar</Button>}
            {ret.status === "SENT" && <Button onClick={() => setDialog("close")}>Fechar</Button>}
            {ret.status === "OPEN" && (
              <Button variant="outline" onClick={() => setDialog("cancel")}>
                Cancelar
              </Button>
            )}
          </div>
        )}
      </div>
      {ret.status === "CANCELLED" && ret.cancelReason && <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">Cancelada: {ret.cancelReason}</p>}
      {ret.status === "CLOSED" && ret.supplierDocument && (
        <p className="text-sm">
          Documento do fornecedor: <span className="font-mono">{ret.supplierDocument}</span>
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Linhas</CardTitle>
        </CardHeader>
        <CardContent>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="pb-1 font-medium">Produto</th>
                <th className="pb-1 text-right font-medium">Quantidade</th>
                <th className="pb-1 pl-4 font-medium">Origem</th>
                <th className="pb-1 pl-4 font-medium">Resultado</th>
              </tr>
            </thead>
            <tbody>
              {ret.lines.map((l) => (
                <tr key={l.id} className="border-t border-border">
                  <td className="py-1.5 pr-2">
                    {l.description}
                    <Link to={`/produtos/${l.productId}`} className="ml-2 font-mono text-xs text-muted-foreground hover:underline">
                      {l.sku}
                    </Link>
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{qty(l.quantity)}</td>
                  <td className="py-1.5 pl-4">
                    {l.customerReturn ? (
                      <Link to={`/devolucoes/${l.customerReturn.id}`} className="font-mono hover:underline">
                        {l.customerReturn.code}
                      </Link>
                    ) : (
                      <>
                        Stock
                        {l.available !== null && (
                          <span className={l.available < l.quantity ? "ml-2 text-xs text-amber-700" : "ml-2 text-xs text-muted-foreground"}>disponível {qty(l.available)}</span>
                        )}
                      </>
                    )}
                  </td>
                  <td className="py-1.5 pl-4">{l.outcome ? OUTCOMES[l.outcome].label : <span className="text-muted-foreground">{ret.status === "CANCELLED" ? "—" : "decide-se ao fechar"}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {ret.status === "OPEN" && fromStock.length > 0 && <p className="mt-2 text-xs text-muted-foreground">Ao enviar, as linhas do stock saem do stock (só o disponível: o reservado para encomendas não sai).</p>}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <DetailsCard ret={ret} canWrite={canWrite} onSaved={changed} />
        <Card>
          <CardHeader>
            <CardTitle>Campos personalizados</CardTitle>
          </CardHeader>
          <CardContent>
            <CustomFieldsSection entityType="SUPPLIER_RETURN" entityId={ret.id} />
          </CardContent>
        </Card>
      </div>
      <TimelineSection entityType="SUPPLIER_RETURN" entityId={ret.id} />

      {dialog === "send" && <SendDialog ret={ret} onClose={() => setDialog(null)} onDone={changed} />}
      {dialog === "close" && <CloseDialog ret={ret} onClose={() => setDialog(null)} onDone={changed} />}
      {dialog === "cancel" && <CancelDialog ret={ret} onClose={() => setDialog(null)} onDone={changed} />}
    </div>
  );
}

function DetailsCard({ ret, canWrite, onSaved }: { ret: SupplierReturn; canWrite: boolean; onSaved: () => void }) {
  const [form, setForm] = useState({ kind: ret.kind, reason: ret.reason, rmaNumber: ret.rmaNumber ?? "", notes: ret.notes ?? "" });
  useEffect(() => setForm({ kind: ret.kind, reason: ret.reason, rmaNumber: ret.rmaNumber ?? "", notes: ret.notes ?? "" }), [ret.kind, ret.reason, ret.rmaNumber, ret.notes]);
  const done = ret.status === "CLOSED" || ret.status === "CANCELLED";
  const editable = canWrite && !done;
  const save = useMutation({
    mutationFn: () => updateSupplierReturn(ret.id, { kind: form.kind, reason: form.reason.trim(), rmaNumber: form.rmaNumber.trim() || null, notes: form.notes.trim() || null }),
    onSuccess: onSaved,
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Dados da devolução</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (form.reason.trim()) save.mutate();
          }}
        >
          <ReadOnlyFieldset disabled={!editable} notice={canWrite && done ? `A devolução está ${ret.status === "CLOSED" ? "fechada" : "cancelada"}: já não se altera.` : undefined}>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="srd-kind">Tipo</Label>
                <Select id="srd-kind" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as SupplierReturnKind })}>
                  {(Object.keys(SUPPLIER_RETURN_KIND) as SupplierReturnKind[]).map((k) => (
                    <option key={k} value={k}>
                      {SUPPLIER_RETURN_KIND[k]}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="srd-rma">N.º RMA</Label>
                <Input id="srd-rma" maxLength={100} value={form.rmaNumber} onChange={(e) => setForm({ ...form, rmaNumber: e.target.value })} />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="srd-reason">Motivo</Label>
              <Textarea id="srd-reason" rows={2} maxLength={2000} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="srd-notes">Observações</Label>
              <Textarea id="srd-notes" rows={3} maxLength={4000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
          </ReadOnlyFieldset>
          {save.isError && <p className="text-sm text-red-600">{errorMessage(save.error, "Não foi possível guardar.")}</p>}
          {save.isSuccess && !save.isPending && <p className="text-sm text-green-700">Guardado.</p>}
          {editable && (
            <Button type="submit" disabled={save.isPending || !form.reason.trim()}>
              {save.isPending ? "A guardar..." : "Guardar"}
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

function SendDialog({ ret, onClose, onDone }: { ret: SupplierReturn; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const send = useMutation({ mutationFn: () => sendSupplierReturn(ret.id, note.trim() || null), onSuccess: onDone });
  const out = ret.lines.filter((l) => !l.customerReturn && l.available !== null);
  return (
    <Dialog open onClose={onClose} className="max-w-lg">
      <DialogHeader>
        <DialogTitle>Enviar {ret.code}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          send.mutate();
        }}
      >
        {out.length > 0 ? (
          <div className="text-sm">
            <p className="text-muted-foreground">Sai do stock:</p>
            <ul className="mt-1 list-disc pl-5">
              {out.map((l) => (
                <li key={l.id}>
                  {qty(l.quantity)} × {l.description}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Nada sai do stock (as linhas vêm de devoluções de clientes ou de produtos que não controlam stock).</p>
        )}
        <div className="space-y-1">
          <Label htmlFor="send-note">Nota (opcional)</Label>
          <Textarea id="send-note" rows={2} maxLength={2000} placeholder="Ex.: pela transportadora, guia n.º..." value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {send.isError && <p className="text-sm text-red-600">{errorMessage(send.error, "Não foi possível enviar.")}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Voltar
          </Button>
          <Button type="submit" disabled={send.isPending}>
            {send.isPending ? "A registar..." : "Registar envio"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Fechar: o que o fornecedor fez a cada linha (todas); o que volta entra no stock. */
function CloseDialog({ ret, onClose, onDone }: { ret: SupplierReturn; onClose: () => void; onDone: () => void }) {
  const [outcomes, setOutcomes] = useState<Record<string, SupplierReturnOutcome | "">>(() => Object.fromEntries(ret.lines.map((l) => [l.id, ret.kind === "REPAIR" ? "REPAIRED" : ""])));
  const [supplierDocument, setSupplierDocument] = useState("");
  const [note, setNote] = useState("");
  const missing = ret.lines.find((l) => !outcomes[l.id]);
  const close = useMutation({
    mutationFn: () =>
      closeSupplierReturn(ret.id, {
        lines: ret.lines.map((l) => ({ lineId: l.id, outcome: outcomes[l.id] as SupplierReturnOutcome })),
        supplierDocument: supplierDocument.trim() || null,
        note: note.trim() || null,
      }),
    onSuccess: onDone,
  });
  return (
    <Dialog open onClose={onClose} className="max-w-xl">
      <DialogHeader>
        <DialogTitle>Fechar {ret.code}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!missing) close.mutate();
        }}
      >
        <p className="text-sm text-muted-foreground">O que volta (trocado, reparado ou recusado e devolvido) dá entrada no stock e serve primeiro as encomendas à espera.</p>
        <ul className="divide-y divide-border text-sm">
          {ret.lines.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
              <span>
                {qty(l.quantity)} × {l.description}
                {l.customerReturn && <span className="ml-2 font-mono text-xs text-muted-foreground">{l.customerReturn.code}</span>}
              </span>
              <Select
                aria-label={`O que o fornecedor fez a ${l.description}`}
                className="h-9 w-56 py-1"
                value={outcomes[l.id] ?? ""}
                onChange={(e) => setOutcomes({ ...outcomes, [l.id]: e.target.value as SupplierReturnOutcome | "" })}
              >
                <option value="">Escolher...</option>
                {(Object.keys(OUTCOMES) as SupplierReturnOutcome[]).map((o) => (
                  <option key={o} value={o}>
                    {OUTCOMES[o].label}
                    {OUTCOMES[o].back ? " (volta ao stock)" : ""}
                  </option>
                ))}
              </Select>
            </li>
          ))}
        </ul>
        <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
          <div className="space-y-1">
            <Label htmlFor="close-doc">Documento do fornecedor</Label>
            <Input id="close-doc" maxLength={100} placeholder="Ex.: NC 2026/55" value={supplierDocument} onChange={(e) => setSupplierDocument(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="close-note">Nota (opcional)</Label>
            <Input id="close-note" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
        {(close.error || missing) && <p className="text-sm text-amber-700">{close.error ? errorMessage(close.error, "Não foi possível fechar.") : `Indica o que o fornecedor fez a ${missing!.description}.`}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Voltar
          </Button>
          <Button type="submit" disabled={!!missing || close.isPending}>
            {close.isPending ? "A fechar..." : "Fechar devolução"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function CancelDialog({ ret, onClose, onDone }: { ret: SupplierReturn; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const cancel = useMutation({ mutationFn: () => cancelSupplierReturn(ret.id, reason.trim()), onSuccess: onDone });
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
        <p className="text-sm text-muted-foreground">Nada saiu do stock. O que vinha de devoluções de clientes volta a poder seguir para o fornecedor.</p>
        <div className="space-y-1">
          <Label htmlFor="sr-cancel-reason">Motivo</Label>
          <Textarea id="sr-cancel-reason" rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />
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
