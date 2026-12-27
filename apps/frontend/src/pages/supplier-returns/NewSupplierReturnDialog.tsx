import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Product, SupplierReturnKind } from "@opencrm/shared-types";
import { createSupplierReturn, type SupplierReturnLineInput } from "@/lib/supplier-returns-api";
import { decimalInput, parseDecimal } from "@/lib/products-api";
import { errorMessage } from "@/lib/errors";
import { CompanyPicker, ProductPicker } from "@/components/pickers";
import { Button } from "@/components/ui/button";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SUPPLIER_RETURN_KIND } from "./supplier-return-ui";

/** Linha de uma devolução de cliente que não voltou ao stock (o que ainda falta mandar). */
export interface CustomerLineChoice {
  customerReturnLineId: string;
  description: string;
  sku: string | null;
  /** O que ainda falta mandar ao fornecedor. */
  left: number;
}

type StockLine = { key: number; productId: string; product: Product | null; quantity: string };

const qty = (n: number) => n.toLocaleString("pt-PT", { maximumFractionDigits: 2 });

/**
 * Nova devolução ao fornecedor (Fase 9j2): o fornecedor, o tipo, o motivo, o RMA e as linhas — do stock (produto e
 * quantidade, com o disponível à vista) ou, vinda da ficha de uma devolução de cliente, as linhas que não voltaram ao
 * stock. Ao criar, abre a ficha.
 */
export function NewSupplierReturnDialog({
  onClose,
  supplierId: initialSupplier,
  customerLines,
  customerReturnCode,
}: {
  onClose: () => void;
  supplierId?: string;
  customerLines?: CustomerLineChoice[];
  customerReturnCode?: string;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [supplierId, setSupplierId] = useState(initialSupplier ?? "");
  const [kind, setKind] = useState<SupplierReturnKind>("RETURN");
  const [reason, setReason] = useState("");
  const [rmaNumber, setRmaNumber] = useState("");
  const [fromCustomer, setFromCustomer] = useState<Record<string, string>>(() => Object.fromEntries((customerLines ?? []).map((l) => [l.customerReturnLineId, decimalInput(l.left)])));
  const [stockLines, setStockLines] = useState<StockLine[]>(customerLines?.length ? [] : [{ key: 1, productId: "", product: null, quantity: "1" }]);
  const [nextKey, setNextKey] = useState(2);

  const lines: SupplierReturnLineInput[] = [
    ...Object.entries(fromCustomer).flatMap(([customerReturnLineId, q]) => {
      const quantity = parseDecimal(q);
      return quantity && quantity > 0 ? [{ customerReturnLineId, quantity }] : [];
    }),
    ...stockLines.flatMap((l) => {
      const quantity = parseDecimal(l.quantity);
      return l.productId && quantity && quantity > 0 ? [{ productId: l.productId, quantity }] : [];
    }),
  ];
  const tooMuch = (customerLines ?? []).find((l) => (parseDecimal(fromCustomer[l.customerReturnLineId] ?? "") ?? 0) > l.left);
  const repeated = new Set(stockLines.map((l) => l.productId).filter(Boolean)).size !== stockLines.filter((l) => l.productId).length;
  const problem = !supplierId
    ? "Escolhe o fornecedor."
    : tooMuch
      ? `${tooMuch.description}: só falta mandar ${qty(tooMuch.left)}.`
      : repeated
        ? "Cada produto aparece uma vez."
        : !lines.length
          ? "Indica o que segue para o fornecedor."
          : !reason.trim()
            ? "Indica o motivo."
            : null;

  const create = useMutation({
    mutationFn: () => createSupplierReturn({ supplierId, kind, reason: reason.trim(), rmaNumber: rmaNumber.trim() || null, lines }),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["supplier-returns"] });
      queryClient.invalidateQueries({ queryKey: ["returns"] });
      navigate(`/devolucoes-fornecedor/${created.id}`);
    },
  });
  const setLine = (key: number, patch: Partial<StockLine>) => setStockLines(stockLines.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  return (
    <Dialog open onClose={onClose} className="max-w-2xl">
      <DialogHeader>
        <DialogTitle>{customerReturnCode ? `Devolver ao fornecedor (${customerReturnCode})` : "Nova devolução ao fornecedor"}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!problem) create.mutate();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="sr-supplier">Fornecedor</Label>
            <CompanyPicker id="sr-supplier" suppliersOnly value={supplierId} onChange={setSupplierId} emptyLabel="Escolher..." />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sr-kind">Tipo</Label>
            <Select id="sr-kind" value={kind} onChange={(e) => setKind(e.target.value as SupplierReturnKind)}>
              {(Object.keys(SUPPLIER_RETURN_KIND) as SupplierReturnKind[]).map((k) => (
                <option key={k} value={k}>
                  {SUPPLIER_RETURN_KIND[k]}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {!!customerLines?.length && (
          <div className="space-y-1">
            <p className="text-sm font-medium">Do que o cliente devolveu (não voltou ao stock)</p>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="pb-1 font-medium">Linha</th>
                  <th className="pb-1 text-right font-medium">Falta mandar</th>
                  <th className="pb-1 text-right font-medium">Segue</th>
                </tr>
              </thead>
              <tbody>
                {customerLines.map((l) => (
                  <tr key={l.customerReturnLineId} className="border-t border-border">
                    <td className="py-1.5 pr-2">
                      {l.description}
                      {l.sku && <span className="ml-2 font-mono text-xs text-muted-foreground">{l.sku}</span>}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{qty(l.left)}</td>
                    <td className="py-1.5 pl-2 text-right">
                      <Input
                        aria-label={`Quantidade que segue de ${l.description}`}
                        inputMode="decimal"
                        className="ml-auto h-8 w-24 text-right"
                        value={fromCustomer[l.customerReturnLineId] ?? ""}
                        onChange={(e) => setFromCustomer({ ...fromCustomer, [l.customerReturnLineId]: e.target.value })}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="space-y-2">
          <p className="text-sm font-medium">Do stock</p>
          {stockLines.length === 0 && <p className="text-xs text-muted-foreground">Nenhuma linha do stock.</p>}
          {stockLines.map((l) => (
            <div key={l.key} className="flex flex-wrap items-center gap-2">
              <ProductPicker aria-label="Produto" showStock value={l.productId} onChange={(id, product) => setLine(l.key, { productId: id, product })} emptyLabel="Escolher produto..." className="min-w-0 flex-1" />
              <Input aria-label="Quantidade" inputMode="decimal" className="h-9 w-24 text-right" value={l.quantity} onChange={(e) => setLine(l.key, { quantity: e.target.value })} />
              <Button type="button" variant="outline" size="sm" aria-label="Tirar a linha" onClick={() => setStockLines(stockLines.filter((x) => x.key !== l.key))}>
                ×
              </Button>
              {l.product?.tracksStock && <span className="w-full text-xs text-muted-foreground">Disponível: {qty(l.product.available)} (o reservado para encomendas não sai)</span>}
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setStockLines([...stockLines, { key: nextKey, productId: "", product: null, quantity: "1" }]);
              setNextKey(nextKey + 1);
            }}
          >
            Acrescentar produto do stock
          </Button>
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
          <div className="space-y-1">
            <Label htmlFor="sr-reason">Motivo</Label>
            <Textarea id="sr-reason" rows={2} maxLength={2000} placeholder="Ex.: toner com defeito, avaria na garantia..." value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sr-rma">N.º RMA (opcional)</Label>
            <Input id="sr-rma" maxLength={100} value={rmaNumber} onChange={(e) => setRmaNumber(e.target.value)} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">O stock só sai quando a devolução for enviada; ao fechar, escolhe-se o que o fornecedor fez a cada linha.</p>
        {(create.error || problem) && <p className="text-sm text-amber-700">{create.error ? errorMessage(create.error, "Não foi possível criar.") : problem}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Voltar
          </Button>
          <Button type="submit" disabled={!!problem || create.isPending}>
            {create.isPending ? "A criar..." : "Criar devolução"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
