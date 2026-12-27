import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Product, Proposal, ProposalAmounts, ProposalLine, ProposalLineBilling, Task } from "@opencrm/shared-types";
import {
  addProposalLine,
  advanceProposal,
  BILLING_LABELS,
  customerName,
  deleteProposal,
  deleteProposalLine,
  formatDay,
  formatPct,
  getProposal,
  isExpired,
  type ProposalLineInput,
  type ProposalStep,
  rejectProposal,
  updateProposal,
  updateProposalLine,
} from "@/lib/proposals-api";
import { decimalInput, formatMoney, parseDecimal } from "@/lib/products-api";
import { errorMessage } from "@/lib/errors";
import { useCanWrite } from "@/lib/useCanWrite";
import { useModuleEnabled } from "@/lib/useModules";
import { quoteHint, useListPrice } from "@/lib/useListPrice";
import { CompanyPicker, ContactPicker, ProductPicker, UserPicker } from "@/components/pickers";
import { CustomFieldsSection } from "@/components/CustomFieldsSection";
import { TimelineSection } from "@/components/TimelineSection";
import { RecordPanels } from "@/modules/hooks";
import { listTasks } from "@/lib/tasks-api";
import { LoadMore, usePagedList } from "@/lib/pagination";
import { TaskDialog } from "@/pages/tasks/TaskDialog";
import { TASK_STATUS_LABELS } from "@/pages/tasks/task-labels";
import { ReadOnlyFieldset } from "@/components/ReadOnly";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ExpiredBadge, ProposalStatusBadge } from "./ProposalsListPage";

const pct = (n: number) => `${n.toLocaleString("pt-PT", { maximumFractionDigits: 2 })}%`;
const qty = (n: number) => n.toLocaleString("pt-PT", { maximumFractionDigits: 2 });
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" }) : null);
/** Margem negativa em vermelho (vende-se abaixo do custo). */
const marginClass = (m: number | undefined) => (m !== undefined && m < 0 ? "text-red-700" : "");

/** O que se escreve na proposta: em rascunho tudo; depois de preparada, o cabeçalho; aceite ou rejeitada, nada. */
const isClosed = (p: Proposal) => p.status === "ACCEPTED" || p.status === "REJECTED";

// ---- Cabeçalho ----

interface HeaderForm {
  title: string;
  companyId: string;
  contactId: string;
  assigneeId: string;
  validUntil: string;
  termMonths: string;
  externalReference: string;
  notes: string;
}

const headerOf = (p: Proposal): HeaderForm => ({
  title: p.title,
  companyId: p.companyId ?? "",
  contactId: p.contactId ?? "",
  assigneeId: p.assigneeId ?? "",
  validUntil: p.validUntil ?? "",
  termMonths: p.termMonths === null ? "" : String(p.termMonths),
  externalReference: p.externalReference ?? "",
  notes: p.notes ?? "",
});

function HeaderCard({ proposal, canEdit, onSaved }: { proposal: Proposal; canEdit: boolean; onSaved: (p: Proposal) => void }) {
  const [form, setForm] = useState(() => headerOf(proposal));
  const [loadedId, setLoadedId] = useState(proposal.id);
  const [problem, setProblem] = useState<string | null>(null);
  // O formulário copia a proposta só ao abrir (ou ao gravar): o tempo real não apaga o que se está a escrever.
  useEffect(() => {
    if (proposal.id === loadedId) return;
    setForm(headerOf(proposal));
    setLoadedId(proposal.id);
  }, [proposal, loadedId]);
  const draft = proposal.status === "DRAFT";
  const closed = isClosed(proposal);
  const save = useMutation({
    mutationFn: (termMonths: number | null) =>
      updateProposal(proposal.id, {
        title: form.title.trim(),
        ...(draft ? { companyId: form.companyId || null, contactId: form.contactId || null } : {}),
        assigneeId: form.assigneeId || null,
        validUntil: form.validUntil || null,
        termMonths,
        externalReference: form.externalReference.trim() || null,
        notes: form.notes.trim() || null,
      }),
    onSuccess: (p) => {
      setForm(headerOf(p));
      onSaved(p);
    },
  });
  const unlinkDeal = useMutation({ mutationFn: () => updateProposal(proposal.id, { dealId: null }), onSuccess: onSaved });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Dados da proposta</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const term = form.termMonths.trim();
            const months = term === "" ? null : Number(term);
            if (!form.title.trim()) return setProblem("Indica o título da proposta.");
            if (months !== null && (!Number.isInteger(months) || months < 1 || months > 120)) return setProblem("A duração vai de 1 a 120 meses.");
            setProblem(null);
            save.mutate(months);
          }}
        >
          <ReadOnlyFieldset disabled={!canEdit || closed} notice={canEdit && closed ? `A proposta foi ${proposal.status === "ACCEPTED" ? "aceite" : "rejeitada"}: já não se altera.` : undefined}>
            <div className="space-y-1">
              <Label htmlFor="p-title">Título *</Label>
              <Input id="p-title" value={form.title} maxLength={200} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="p-company">Empresa</Label>
                <CompanyPicker
                  id="p-company"
                  value={form.companyId}
                  selectedLabel={proposal.company?.name}
                  disabled={!draft || !!proposal.dealId}
                  onChange={(id) => setForm({ ...form, companyId: id, contactId: "" })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="p-contact">Contacto</Label>
                <ContactPicker
                  id="p-contact"
                  value={form.contactId}
                  selectedLabel={proposal.contact?.name}
                  disabled={!draft || !!proposal.dealId}
                  companyId={form.companyId || null}
                  onChange={(id) => setForm({ ...form, contactId: id })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="p-assignee">Responsável</Label>
                <UserPicker id="p-assignee" value={form.assigneeId} onChange={(id) => setForm({ ...form, assigneeId: id })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="p-valid">Válida até</Label>
                <Input id="p-valid" type="date" value={form.validUntil} onChange={(e) => setForm({ ...form, validUntil: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="p-term">Duração do contrato (meses)</Label>
                <Input id="p-term" inputMode="numeric" value={form.termMonths} placeholder="Ex.: 48" onChange={(e) => setForm({ ...form, termMonths: e.target.value })} />
                <p className="text-xs text-muted-foreground">Com mensalidades: dá o total do contrato.</p>
              </div>
              <div className="space-y-1">
                <Label htmlFor="p-ref">Referência externa</Label>
                <Input id="p-ref" value={form.externalReference} maxLength={100} placeholder="N.º no programa que a emitiu" onChange={(e) => setForm({ ...form, externalReference: e.target.value })} />
              </div>
            </div>
            <div className="mt-3 space-y-1">
              <Label htmlFor="p-notes">Observações</Label>
              <Textarea id="p-notes" rows={3} maxLength={5000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
          </ReadOnlyFieldset>
          {proposal.deal && (
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">Negócio:</span> {proposal.deal.title}
              {canEdit && draft && (
                <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={unlinkDeal.isPending} onClick={() => unlinkDeal.mutate()}>
                  Desligar do negócio
                </Button>
              )}
            </p>
          )}
          {unlinkDeal.isError && <p className="text-sm text-red-600">{errorMessage(unlinkDeal.error, "Não foi possível desligar.")}</p>}
          {draft && proposal.dealId && <p className="text-xs text-muted-foreground">Ligada a um negócio, o cliente é o dele.</p>}
          {!draft && !closed && <p className="text-xs text-muted-foreground">O cliente só se muda enquanto a proposta é rascunho.</p>}
          {problem && <p className="text-sm text-red-600">{problem}</p>}
          {save.isError && <p className="text-sm text-red-600">{errorMessage(save.error, "Não foi possível guardar.")}</p>}
          {save.isSuccess && !save.isPending && <p className="text-sm text-green-700">Guardado.</p>}
          {canEdit && !closed && (
            <div className="flex justify-end">
              <Button type="submit" disabled={save.isPending}>
                {save.isPending ? "A guardar..." : "Guardar"}
              </Button>
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

// ---- Linhas ----

interface LineForm {
  productId?: string;
  description: string;
  sku: string;
  billing: ProposalLineBilling;
  quantity: string;
  unitPrice: string;
  discountPct: string;
  vatRate: string;
  /** Vazio numa linha nova com produto = o custo do fornecedor (servidor). */
  unitCost: string;
  note: string;
}

const emptyLine = (billing: ProposalLineBilling): LineForm => ({ description: "", sku: "", billing, quantity: "1", unitPrice: "", discountPct: "0", vatRate: "23", unitCost: "", note: "" });
const lineFormOf = (l: ProposalLine): LineForm => ({
  description: l.description,
  sku: l.sku ?? "",
  billing: l.billing,
  quantity: decimalInput(l.quantity),
  unitPrice: decimalInput(l.unitPrice),
  discountPct: decimalInput(l.discountPct),
  vatRate: decimalInput(l.vatRate),
  unitCost: decimalInput(l.unitCost),
  note: l.note ?? "",
});

/** Valida e converte; devolve o erro em texto para mostrar junto da linha. */
function lineInputOf(form: LineForm, seesCosts: boolean): { input: ProposalLineInput } | { error: string } {
  const quantity = parseDecimal(form.quantity);
  const unitPrice = parseDecimal(form.unitPrice);
  const discountPct = parseDecimal(form.discountPct) ?? 0;
  const vatRate = parseDecimal(form.vatRate);
  const unitCost = seesCosts ? parseDecimal(form.unitCost) : null;
  if (!form.description.trim()) return { error: "Descreve a linha." };
  if (quantity === null || Number.isNaN(quantity) || quantity <= 0) return { error: "A quantidade tem de ser positiva." };
  if (unitPrice === null || Number.isNaN(unitPrice) || unitPrice < 0) return { error: "Indica o preço sem IVA." };
  if (Number.isNaN(discountPct) || discountPct < 0 || discountPct > 100) return { error: "O desconto vai de 0 a 100%." };
  if (vatRate === null || Number.isNaN(vatRate) || vatRate < 0 || vatRate > 100) return { error: "Indica a taxa de IVA." };
  if (unitCost !== null && (Number.isNaN(unitCost) || unitCost < 0)) return { error: "O custo é um valor positivo (ou vazio)." };
  return {
    input: {
      productId: form.productId,
      description: form.description.trim(),
      sku: form.sku.trim() || null,
      billing: form.billing,
      quantity,
      unitPrice,
      discountPct,
      vatRate,
      ...(unitCost !== null ? { unitCost } : {}),
      note: form.note.trim() || null,
    },
  };
}

function LineEditor({
  initial,
  submitLabel,
  saving,
  error,
  onSave,
  onCancel,
  catalog,
  seesCosts,
  customer = {},
}: {
  initial: LineForm;
  submitLabel: string;
  saving: boolean;
  error: unknown;
  onSave: (input: ProposalLineInput) => void;
  onCancel?: () => void;
  catalog: boolean;
  seesCosts: boolean;
  /** O cliente da proposta, para o preço da lista dele (Fase 9i). */
  customer?: { companyId?: string | null; contactId?: string | null };
}) {
  const [form, setForm] = useState(initial);
  const [product, setProduct] = useState<Product | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [priceHint, setPriceHint] = useState<string | null>(null);
  // O preço e o desconto que a lista deu: se não se mudarem, a linha vai sem eles e o servidor aplica a lista (e diz
  // na timeline de onde veio o preço).
  const [quoted, setQuoted] = useState<{ productId: string; unitPrice: string; discountPct: string } | null>(null);
  const listPrice = useListPrice(customer);
  const pick = (id: string, item: Product | null) => {
    setProduct(item);
    setPriceHint(null);
    setQuoted(null);
    // Escolher preenche a descrição, a referência, o preço e o IVA (editáveis); o custo vem do fornecedor, no servidor.
    // O desconto escrito fica, a menos que viesse da lista do produto anterior.
    setForm(
      item
        ? { ...form, productId: id, description: item.name, sku: item.sku, unitPrice: decimalInput(item.salePrice), discountPct: priceHint ? "0" : form.discountPct, vatRate: decimalInput(item.vatRate), unitCost: "" }
        : { ...form, productId: undefined },
    );
    // O preço e o desconto da lista do cliente, se tiver (chegam depois; só se o produto ainda for o mesmo).
    if (item)
      void listPrice(id).then((q) => {
        if (!q?.source) return;
        setForm((f) => (f.productId === id ? { ...f, unitPrice: q.unitPrice === null ? f.unitPrice : decimalInput(q.unitPrice), discountPct: decimalInput(q.discountPct) } : f));
        setPriceHint(quoteHint(q));
        if (q.unitPrice !== null) setQuoted({ productId: id, unitPrice: decimalInput(q.unitPrice), discountPct: decimalInput(q.discountPct) });
      });
  };
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        const parsed = lineInputOf(form, seesCosts);
        setLocalError("error" in parsed ? parsed.error : null);
        if (!("input" in parsed)) return;
        const fromList = quoted && form.productId === quoted.productId && form.unitPrice.trim() === quoted.unitPrice && form.discountPct.trim() === quoted.discountPct;
        onSave(fromList ? { ...parsed.input, unitPrice: undefined, discountPct: undefined } : parsed.input);
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        {catalog && <ProductPicker aria-label="Produto do catálogo" value={form.productId ?? ""} onChange={pick} selectedLabel={product?.name} emptyLabel="Do catálogo..." className="w-80" />}
        <Select aria-label="Pagamento" value={form.billing} onChange={(e) => setForm({ ...form, billing: e.target.value as ProposalLineBilling })} className="w-44">
          <option value="ONE_OFF">Pagamento único</option>
          <option value="MONTHLY">Mensal</option>
        </Select>
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_10rem]">
        <Input aria-label="Descrição" placeholder="Descrição" maxLength={300} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <Input aria-label="Referência" placeholder="Referência" maxLength={64} value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} />
      </div>
      {/* Os números com o nome por cima: sem ele, «1», «0» e «23» não se distinguem. */}
      <div className={`grid grid-cols-2 gap-2 ${seesCosts ? "sm:grid-cols-5" : "sm:grid-cols-4"}`}>
        <label className="space-y-0.5 text-xs text-muted-foreground">
          Quantidade
          <Input aria-label="Quantidade" inputMode="decimal" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />
        </label>
        <label className="space-y-0.5 text-xs text-muted-foreground">
          Preço sem IVA
          <Input aria-label="Preço sem IVA" inputMode="decimal" value={form.unitPrice} onChange={(e) => setForm({ ...form, unitPrice: e.target.value })} />
        </label>
        <label className="space-y-0.5 text-xs text-muted-foreground">
          Desconto %
          <Input aria-label="Desconto %" inputMode="decimal" value={form.discountPct} onChange={(e) => setForm({ ...form, discountPct: e.target.value })} />
        </label>
        <label className="space-y-0.5 text-xs text-muted-foreground">
          IVA %
          <Input aria-label="IVA %" inputMode="decimal" value={form.vatRate} onChange={(e) => setForm({ ...form, vatRate: e.target.value })} />
        </label>
        {seesCosts && (
          <label className="space-y-0.5 text-xs text-muted-foreground">
            Custo unitário
            <Input
              aria-label="Custo unitário"
              placeholder={form.productId ? "Do fornecedor" : "0"}
              title="Custo unitário sem IVA (até 4 casas decimais). Com produto e vazio, o do fornecedor preferido."
              inputMode="decimal"
              value={form.unitCost}
              onChange={(e) => setForm({ ...form, unitCost: e.target.value })}
            />
          </label>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Nota da linha" placeholder="Nota (ex.: custo por página 0,012 €)" maxLength={500} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className="min-w-0 flex-1" />
        <Button type="submit" size="sm" disabled={saving}>
          {submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" size="sm" variant="outline" onClick={onCancel}>
            Cancelar
          </Button>
        )}
      </div>
      {priceHint && <p className="text-xs text-muted-foreground">{priceHint}</p>}
      {(localError || !!error) && <p className="text-xs text-red-600">{localError ?? errorMessage(error, "Não foi possível guardar a linha.")}</p>}
    </form>
  );
}

/** Linhas de uma periodicidade, com os seus totais (e o custo e a margem, a quem os vê). */
function LinesGroup({
  title,
  suffix,
  lines,
  amounts,
  proposal,
  editable,
  editingId,
  onEdit,
  onSave,
  saving,
  saveError,
  onRemove,
  removing,
}: {
  title: string;
  suffix: string;
  lines: ProposalLine[];
  amounts: ProposalAmounts;
  proposal: Proposal;
  editable: boolean;
  editingId: string | null;
  onEdit: (id: string | null) => void;
  onSave: (id: string, input: ProposalLineInput) => void;
  saving: boolean;
  saveError: unknown;
  onRemove: (id: string) => void;
  removing: boolean;
}) {
  const productsOn = useModuleEnabled("produtos");
  const costs = proposal.seesCosts;
  const columns = 6 + (costs ? 2 : 0) + (editable ? 1 : 0);
  const labelSpan = 5;
  return (
    <div className="overflow-x-auto">
      <h3 className="mb-1 text-sm font-semibold">{title}</h3>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            <th className="pb-1 font-medium">Descrição</th>
            <th className="pb-1 text-right font-medium">Qtd.</th>
            <th className="pb-1 text-right font-medium">Preço</th>
            <th className="pb-1 text-right font-medium">Desc.</th>
            <th className="pb-1 text-right font-medium">IVA</th>
            <th className="pb-1 text-right font-medium">Total s/ IVA</th>
            {costs && <th className="pb-1 text-right font-medium">Custo</th>}
            {costs && <th className="pb-1 text-right font-medium">Margem</th>}
            {editable && <th className="pb-1" />}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) =>
            editingId === l.id ? (
              <tr key={l.id} className="border-t border-border">
                <td colSpan={columns} className="py-2">
                  <LineEditor initial={lineFormOf(l)} submitLabel="Guardar" saving={saving} error={saveError} catalog={false} seesCosts={costs} onSave={(input) => onSave(l.id, input)} onCancel={() => onEdit(null)} />
                </td>
              </tr>
            ) : (
              <tr key={l.id} className="border-t border-border align-top">
                <td className="py-1.5 pr-2">
                  {l.description}
                  {l.sku &&
                    (l.productId && productsOn ? (
                      <Link to={`/produtos/${l.productId}`} className="ml-2 font-mono text-xs text-muted-foreground hover:underline">
                        {l.sku}
                      </Link>
                    ) : (
                      <span className="ml-2 font-mono text-xs text-muted-foreground">{l.sku}</span>
                    ))}
                  {l.note && <div className="text-xs text-muted-foreground">{l.note}</div>}
                </td>
                <td className="py-1.5 text-right tabular-nums">{qty(l.quantity)}</td>
                <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{formatMoney(l.unitPrice)}</td>
                <td className="py-1.5 text-right tabular-nums text-muted-foreground">{l.discountPct ? pct(l.discountPct) : "—"}</td>
                <td className="py-1.5 text-right tabular-nums text-muted-foreground">{pct(l.vatRate)}</td>
                <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{formatMoney(l.lineTotal)}</td>
                {costs && (
                  <td className="whitespace-nowrap py-1.5 text-right tabular-nums text-muted-foreground" title={l.unitCost !== undefined ? `Custo unitário ${formatMoney(l.unitCost, 4)}` : undefined}>
                    {formatMoney(l.lineCost)}
                  </td>
                )}
                {costs && (
                  <td className={`whitespace-nowrap py-1.5 text-right tabular-nums ${marginClass(l.margin)}`}>
                    {formatMoney(l.margin)}
                    <div className="text-xs text-muted-foreground">{formatPct(l.marginPct)}</div>
                  </td>
                )}
                {editable && (
                  <td className="whitespace-nowrap py-1 pl-2 text-right">
                    <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => onEdit(l.id)}>
                      Editar
                    </Button>
                    <Button size="sm" variant="outline" className="ml-1 h-7 px-2 text-xs text-red-700" disabled={removing} onClick={() => onRemove(l.id)}>
                      Retirar
                    </Button>
                  </td>
                )}
              </tr>
            ),
          )}
        </tbody>
        <tfoot className="border-t border-border">
          <tr>
            <td colSpan={labelSpan} className="pt-2 text-right text-muted-foreground">
              Total sem IVA
            </td>
            <td className="whitespace-nowrap pt-2 text-right tabular-nums">
              {formatMoney(amounts.subtotal)}
              {suffix}
            </td>
            {costs && <td className="whitespace-nowrap pt-2 text-right tabular-nums text-muted-foreground">{formatMoney(amounts.cost)}</td>}
            {costs && (
              <td className={`whitespace-nowrap pt-2 text-right font-medium tabular-nums ${marginClass(amounts.margin)}`}>
                {formatMoney(amounts.margin)}
                <div className="text-xs font-normal text-muted-foreground">{formatPct(amounts.marginPct)}</div>
              </td>
            )}
          </tr>
          <tr>
            <td colSpan={labelSpan} className="text-right text-muted-foreground">
              IVA
            </td>
            <td className="whitespace-nowrap text-right tabular-nums">{formatMoney(amounts.vatTotal)}</td>
          </tr>
          <tr>
            <td colSpan={labelSpan} className="text-right font-medium">
              Total
            </td>
            <td className="whitespace-nowrap text-right font-semibold tabular-nums">
              {formatMoney(amounts.total)}
              {suffix}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function LinesCard({ proposal, canEdit, onChanged }: { proposal: Proposal; canEdit: boolean; onChanged: (p: Proposal) => void }) {
  const productsOn = useModuleEnabled("produtos");
  const editable = canEdit && proposal.status === "DRAFT";
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addKey, setAddKey] = useState(0);
  const add = useMutation({
    mutationFn: (input: ProposalLineInput) => addProposalLine(proposal.id, input),
    onSuccess: (p) => {
      setAddKey((k) => k + 1);
      onChanged(p);
    },
  });
  const save = useMutation({
    mutationFn: ({ id, input }: { id: string; input: ProposalLineInput }) => updateProposalLine(proposal.id, id, { ...input, productId: undefined }),
    onSuccess: (p) => {
      setEditingId(null);
      onChanged(p);
    },
  });
  const remove = useMutation({ mutationFn: (id: string) => deleteProposalLine(proposal.id, id), onSuccess: onChanged });
  const oneOff = proposal.lines.filter((l) => l.billing === "ONE_OFF");
  const monthly = proposal.lines.filter((l) => l.billing === "MONTHLY");
  const group = { proposal, editable, editingId, onEdit: setEditingId, onSave: (id: string, input: ProposalLineInput) => save.mutate({ id, input }), saving: save.isPending, saveError: save.error, onRemove: (id: string) => remove.mutate(id), removing: remove.isPending };
  // Uma linha nova abre na periodicidade que a proposta já tem só nas mensais (ex.: renting); senão, pagamento único.
  const defaultBilling: ProposalLineBilling = monthly.length > 0 && oneOff.length === 0 ? "MONTHLY" : "ONE_OFF";
  const contract = proposal.contract;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Linhas</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {proposal.lines.length === 0 && <p className="text-sm text-muted-foreground">Sem linhas.</p>}
        {oneOff.length > 0 && <LinesGroup title="Pagamento único" suffix="" lines={oneOff} amounts={proposal.oneOff} {...group} />}
        {monthly.length > 0 && <LinesGroup title="Mensalidades" suffix="/mês" lines={monthly} amounts={proposal.monthly} {...group} />}
        {remove.isError && <p className="text-xs text-red-600">{errorMessage(remove.error, "Não foi possível retirar.")}</p>}
        {contract && monthly.length > 0 && (
          <div className="flex flex-wrap items-baseline justify-end gap-x-6 gap-y-1 rounded-md bg-muted/40 px-3 py-2 text-sm">
            <span className="text-muted-foreground">
              Contrato de {contract.termMonths} meses (únicos + mensalidades × {contract.termMonths}, sem IVA)
            </span>
            <span className="font-semibold tabular-nums">{formatMoney(contract.subtotal)}</span>
            {proposal.seesCosts && (
              <span className={`tabular-nums ${marginClass(contract.margin)}`}>
                Margem {formatMoney(contract.margin)} ({formatPct(contract.marginPct)})
              </span>
            )}
          </div>
        )}
        {editable && (
          <div className="rounded-md border border-dashed border-border p-3">
            <p className="mb-2 text-xs font-medium text-muted-foreground">Acrescentar linha</p>
            <LineEditor
              key={`${addKey}-${defaultBilling}`}
              initial={emptyLine(defaultBilling)}
              submitLabel="Acrescentar"
              saving={add.isPending}
              error={add.error}
              catalog={productsOn}
              seesCosts={proposal.seesCosts}
              customer={{ companyId: proposal.companyId, contactId: proposal.contactId }}
              onSave={(input) => add.mutate(input)}
            />
          </div>
        )}
        {!editable && canEdit && proposal.status === "READY" && <p className="text-xs text-muted-foreground">Para mudar as linhas, reabre a proposta (volta a rascunho).</p>}
      </CardContent>
    </Card>
  );
}

// ---- Estado ----

function RejectDialog({ proposal, onClose, onDone }: { proposal: Proposal; onClose: () => void; onDone: (p: Proposal) => void }) {
  const [reason, setReason] = useState("");
  const reject = useMutation({ mutationFn: () => rejectProposal(proposal.id, reason.trim()), onSuccess: onDone });
  return (
    <Dialog open onClose={onClose} className="max-w-md">
      <DialogHeader>
        <DialogTitle>Rejeitada: {proposal.code}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (reason.trim()) reject.mutate();
        }}
      >
        <div className="space-y-1">
          <Label htmlFor="reject-reason">Motivo *</Label>
          <Input id="reject-reason" value={reason} maxLength={500} autoFocus onChange={(e) => setReason(e.target.value)} placeholder="Ex.: preço acima da concorrência" />
        </div>
        <p className="text-xs text-muted-foreground">Uma proposta rejeitada não volta atrás; para tentar de novo, cria outra.</p>
        {reject.isError && <p className="text-sm text-red-600">{errorMessage(reject.error, "Não foi possível registar.")}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Voltar
          </Button>
          <Button type="submit" className="bg-red-700 hover:bg-red-800" disabled={reject.isPending || !reason.trim()}>
            {reject.isPending ? "A registar..." : "Marcar como rejeitada"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Os passos de cada estado (botões da ficha); a rejeição tem o seu diálogo. */
const STEPS: Partial<Record<Proposal["status"], Array<{ step: ProposalStep; label: string; primary?: boolean }>>> = {
  DRAFT: [{ step: "prepare", label: "Dar como preparada", primary: true }],
  READY: [
    { step: "send", label: "Marcar como enviada", primary: true },
    { step: "reopen", label: "Reabrir (rascunho)" },
  ],
  SENT: [{ step: "accept", label: "Aceite pelo cliente", primary: true }],
};

/** Tarefas ligadas à proposta (Fase 8c): a de acompanhamento criada ao enviá-la e as que se criem aqui. */
function TasksCard({ proposal }: { proposal: Proposal }) {
  const canCreate = useCanWrite("dailyWork");
  const list = usePagedList(["tasks", "proposal", proposal.id], (cursor) => listTasks({ proposalId: proposal.id, limit: 10, cursor }));
  const [open, setOpen] = useState<Task | "new" | null>(null);
  // Estável entre renders: o diálogo repõe o formulário quando isto muda.
  const fromProposal = useMemo(
    () => ({ id: proposal.id, number: proposal.number, title: proposal.title, company: proposal.company, contact: proposal.contact }),
    [proposal.id, proposal.number, proposal.title, proposal.company, proposal.contact],
  );
  const due = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("pt-PT") : null);
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle>Tarefas</CardTitle>
        {canCreate && (
          <Button variant="outline" size="sm" onClick={() => setOpen("new")}>
            Nova tarefa
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {list.isLoading ? (
          <p className="text-sm text-muted-foreground">A carregar...</p>
        ) : list.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sem tarefas. Ao enviar a proposta cria-se a de acompanhamento.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {list.items.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-2">
                <button type="button" className="text-left font-medium hover:underline" onClick={() => setOpen(t)}>
                  {t.title}
                </button>
                <span className="text-xs text-muted-foreground">
                  {TASK_STATUS_LABELS[t.status]} · {t.assignee.name}
                  {t.dueDate && ` · até ${due(t.dueDate)}`}
                </span>
              </li>
            ))}
          </ul>
        )}
        <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["tarefa", "tarefas"]} />
        {open && (
          <TaskDialog open task={open === "new" ? null : open} fromProposal={open === "new" ? fromProposal : undefined} onClose={() => setOpen(null)} />
        )}
      </CardContent>
    </Card>
  );
}

export function ProposalDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canEdit = useCanWrite("proposals");
  const { data: proposal, isLoading, isError } = useQuery({ queryKey: ["proposals", "one", id], queryFn: () => getProposal(id) });
  const [rejecting, setRejecting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const changed = (p: Proposal) => {
    queryClient.setQueryData(["proposals", "one", id], p);
    queryClient.invalidateQueries({ queryKey: ["proposals", "list"] });
    queryClient.invalidateQueries({ queryKey: ["timeline"] });
    // Enviar cria a tarefa de acompanhamento (Fase 8c).
    queryClient.invalidateQueries({ queryKey: ["tasks"] });
    // Preparar pede a aprovação; mudar as linhas ou o prazo muda o que se aprova (Fase 9h).
    queryClient.invalidateQueries({ queryKey: ["approvals"] });
  };
  const advance = useMutation({ mutationFn: (step: ProposalStep) => advanceProposal(id, step), onSuccess: changed });
  const remove = useMutation({
    mutationFn: () => deleteProposal(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["proposals"] });
      navigate("/propostas");
    },
  });

  if (isLoading) return <p className="text-muted-foreground">A carregar...</p>;
  if (isError || !proposal) {
    return (
      <div className="space-y-2">
        <p className="text-muted-foreground">Proposta não encontrada.</p>
        <Link to="/propostas" className="text-sm text-primary hover:underline">
          Voltar às propostas
        </Link>
      </div>
    );
  }
  const steps = STEPS[proposal.status] ?? [];
  const dates = [
    ["Criada", when(proposal.createdAt)],
    ["Preparada", when(proposal.preparedAt)],
    ["Enviada", when(proposal.sentAt)],
    ["Aceite", when(proposal.acceptedAt)],
    ["Rejeitada", when(proposal.rejectedAt)],
  ].filter(([, v]) => v) as Array<[string, string]>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <Link to="/propostas" className="text-xs text-muted-foreground hover:underline">
            ← Propostas
          </Link>
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold">
            <span className="font-mono text-base text-muted-foreground">{proposal.code}</span>
            {proposal.title}
            <ProposalStatusBadge status={proposal.status} />
            {isExpired(proposal) && <ExpiredBadge />}
          </h1>
          <p className="text-sm">
            {proposal.company ? (
              <Link to={`/empresas/${proposal.company.id}`} className="hover:underline">
                {proposal.company.name}
              </Link>
            ) : null}
            {proposal.company && proposal.contact ? " · " : null}
            {proposal.contact ? (
              <Link to={`/contactos/${proposal.contact.id}`} className="hover:underline">
                {proposal.contact.name}
              </Link>
            ) : null}
            {!proposal.company && !proposal.contact && customerName(proposal)}
            {proposal.validUntil && <span className="text-muted-foreground"> · válida até {formatDay(proposal.validUntil)}</span>}
            {proposal.externalReference && <span className="text-muted-foreground"> · referência {proposal.externalReference}</span>}
          </p>
          <p className="text-sm text-muted-foreground">
            {dates.map(([label, value]) => `${label} ${value}`).join(" · ")}
            {proposal.createdBy && ` · por ${proposal.createdBy.name}`}
          </p>
          {proposal.status === "REJECTED" && proposal.rejectReason && <p className="text-sm text-red-700">Motivo da rejeição: {proposal.rejectReason}</p>}
        </div>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            {steps.map((s) => (
              <Button key={s.step} variant={s.primary ? "default" : "outline"} disabled={advance.isPending} onClick={() => advance.mutate(s.step)}>
                {s.label}
              </Button>
            ))}
            {proposal.status === "SENT" && (
              <Button variant="outline" className="text-red-700" onClick={() => setRejecting(true)}>
                Rejeitada
              </Button>
            )}
            {proposal.status === "DRAFT" &&
              (confirmDelete ? (
                <span className="flex items-center gap-1 text-sm">
                  Apagar o rascunho?
                  <Button variant="outline" className="text-red-700" disabled={remove.isPending} onClick={() => remove.mutate()}>
                    Apagar
                  </Button>
                  <Button variant="outline" onClick={() => setConfirmDelete(false)}>
                    Não
                  </Button>
                </span>
              ) : (
                <Button variant="outline" onClick={() => setConfirmDelete(true)}>
                  Apagar
                </Button>
              ))}
          </div>
        )}
      </div>
      {advance.isError && <p className="text-sm text-red-600">{errorMessage(advance.error, "Não foi possível mudar o estado.")}</p>}
      {remove.isError && <p className="text-sm text-red-600">{errorMessage(remove.error, "Não foi possível apagar.")}</p>}
      <div role="note" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
        Documento interno, sem valor comercial nem fiscal: a proposta enviada ao cliente é emitida noutro programa. Regista aqui a referência dela.
        {proposal.seesCosts && " Os custos e as margens só aparecem a quem tem as áreas «Propostas» ou «Catálogo de produtos»."}
      </div>

      {(proposal.status === "DRAFT" || proposal.status === "READY") && <RecordPanels entity="proposal" proposalId={proposal.id} recordCode={proposal.code} />}
      <LinesCard proposal={proposal} canEdit={canEdit} onChanged={changed} />
      <div className="grid gap-4 lg:grid-cols-2">
        <HeaderCard proposal={proposal} canEdit={canEdit} onSaved={changed} />
        <div className="space-y-4">
          <TasksCard proposal={proposal} />
          <Card>
            <CardHeader>
              <CardTitle>Campos personalizados</CardTitle>
            </CardHeader>
            <CardContent>
              <CustomFieldsSection entityType="PROPOSAL" entityId={proposal.id} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Atividade</CardTitle>
            </CardHeader>
            <CardContent>
              <TimelineSection entityType="PROPOSAL" entityId={proposal.id} />
            </CardContent>
          </Card>
        </div>
      </div>
      {rejecting && (
        <RejectDialog
          proposal={proposal}
          onClose={() => setRejecting(false)}
          onDone={(p) => {
            setRejecting(false);
            changed(p);
          }}
        />
      )}
    </div>
  );
}
