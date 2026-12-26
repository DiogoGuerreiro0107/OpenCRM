import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CollectionChannel, CollectionEntryKind, ReceivableDetail } from "@opencrm/shared-types";
import { addCollectionEntry, CHANNEL_LABELS, getReceivable, removeCollectionEntry, updateReceivable, type CollectionEntryInput } from "@/lib/receivables-api";
import { formatDay } from "@/lib/contracts-api";
import { formatMoney } from "@/lib/products-api";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { CompanyPicker, ContactPicker, UserPicker } from "@/components/pickers";
import { CustomFieldsSection } from "@/components/CustomFieldsSection";
import { ReadOnlyFieldset } from "@/components/ReadOnly";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { dueText, PromiseBadge } from "./ReceivablesListPage";

const orderCode = (n: number) => `EN-${String(n).padStart(4, "0")}`;
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const parseAmount = (text: string) => (text.trim() ? Number(text.trim().replace(/\s/g, "").replace(",", ".")) : undefined);

/** Registar um contacto com o cliente, ou uma promessa de pagamento. */
function NewEntryForm({ receivable }: { receivable: ReceivableDetail }) {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<CollectionEntryKind>("CONTACT");
  const [channel, setChannel] = useState<CollectionChannel | "">("TELEFONE");
  const [summary, setSummary] = useState("");
  const [promisedDate, setPromisedDate] = useState("");
  const [promisedAmount, setPromisedAmount] = useState("");
  const add = useMutation({
    mutationFn: (input: CollectionEntryInput) => addCollectionEntry(receivable.id, input),
    onSuccess: (data) => {
      queryClient.setQueryData(["receivables", "detail", receivable.id], data);
      queryClient.invalidateQueries({ queryKey: ["receivables"] });
      queryClient.invalidateQueries({ queryKey: ["timeline"] });
      setSummary("");
      setPromisedDate("");
      setPromisedAmount("");
    },
  });
  const amount = parseAmount(promisedAmount);
  const problem =
    kind === "CONTACT"
      ? !summary.trim()
        ? "Escreve o que se falou com o cliente."
        : null
      : !promisedDate
        ? "Indica o dia em que o cliente promete pagar."
        : amount !== undefined && (!Number.isFinite(amount) || amount <= 0)
          ? "O valor prometido tem de ser um número positivo."
          : amount !== undefined && amount > receivable.openAmount
            ? `O valor prometido não pode passar do que está em dívida (${formatMoney(receivable.openAmount)}).`
            : null;

  return (
    <form
      className="space-y-3"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (problem) return;
        add.mutate({
          kind,
          channel: channel || undefined,
          summary: summary.trim() || undefined,
          ...(kind === "PROMISE" ? { promisedDate, promisedAmount: amount } : {}),
        });
      }}
    >
      <div className="flex flex-wrap gap-4 text-sm" role="radiogroup" aria-label="Tipo de registo">
        <label className="flex items-center gap-1">
          <input type="radio" name="entry-kind" checked={kind === "CONTACT"} onChange={() => setKind("CONTACT")} /> Contacto
        </label>
        <label className="flex items-center gap-1">
          <input type="radio" name="entry-kind" checked={kind === "PROMISE"} onChange={() => setKind("PROMISE")} /> Promessa de pagamento
        </label>
      </div>
      <div className={cn("grid gap-3", kind === "PROMISE" ? "sm:grid-cols-3" : "sm:grid-cols-[1fr_2fr]")}>
        <div className="space-y-1">
          <Label htmlFor="entry-channel">Canal</Label>
          <Select id="entry-channel" value={channel} onChange={(e) => setChannel(e.target.value as CollectionChannel | "")}>
            <option value="">—</option>
            {(Object.keys(CHANNEL_LABELS) as CollectionChannel[]).map((c) => (
              <option key={c} value={c}>
                {CHANNEL_LABELS[c]}
              </option>
            ))}
          </Select>
        </div>
        {kind === "PROMISE" && (
          <>
            <div className="space-y-1">
              <Label htmlFor="entry-date">Paga até</Label>
              <Input id="entry-date" type="date" min={today()} value={promisedDate} onChange={(e) => setPromisedDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="entry-amount">Valor (€)</Label>
              <Input id="entry-amount" inputMode="decimal" value={promisedAmount} onChange={(e) => setPromisedAmount(e.target.value)} placeholder={String(receivable.openAmount).replace(".", ",")} />
            </div>
          </>
        )}
      </div>
      <div className="space-y-1">
        <Label htmlFor="entry-summary">{kind === "CONTACT" ? "O que se falou" : "Notas (opcional)"}</Label>
        <Textarea id="entry-summary" rows={2} maxLength={2000} value={summary} onChange={(e) => setSummary(e.target.value)} />
      </div>
      {kind === "PROMISE" && <p className="text-xs text-muted-foreground">Sem valor, conta como promessa de pagar tudo o que está em dívida. Se no dia seguinte ao prometido o programa ainda não tiver recebido o valor, a promessa conta como falhada.</p>}
      {add.isError && <p className="text-sm text-red-600">{errorMessage(add.error, "Não foi possível registar.")}</p>}
      <div className="flex items-center gap-2">
        <Button type="submit" disabled={add.isPending || !!problem}>
          {add.isPending ? "A registar..." : "Registar"}
        </Button>
        {problem && <span className="text-xs text-muted-foreground">{problem}</span>}
      </div>
    </form>
  );
}

/** O histórico da cobrança: contactos e promessas, mais recentes primeiro. */
function EntriesList({ receivable, canEdit }: { receivable: ReceivableDetail; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState<string | null>(null);
  const remove = useMutation({
    mutationFn: (entryId: string) => removeCollectionEntry(receivable.id, entryId),
    onSuccess: () => {
      setConfirming(null);
      queryClient.invalidateQueries({ queryKey: ["receivables"] });
    },
  });
  if (receivable.entries.length === 0) return <p className="text-sm text-muted-foreground">Ainda não há contactos nem promessas.</p>;
  return (
    <ul className="space-y-3">
      {receivable.entries.map((e) => (
        <li key={e.id} className="border-b border-border pb-2 text-sm last:border-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{e.kind === "PROMISE" ? "Promessa" : "Contacto"}</span>
            {e.channel && <span className="text-muted-foreground">por {CHANNEL_LABELS[e.channel].toLowerCase()}</span>}
            {e.state && <PromiseBadge state={e.state} />}
            <span className="text-xs text-muted-foreground">
              {new Date(e.createdAt).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" })}
              {e.user && ` · ${e.user.name}`}
            </span>
            {canEdit &&
              (confirming === e.id ? (
                <span className="ml-auto flex items-center gap-1 text-xs">
                  Apagar?
                  <Button variant="outline" size="sm" className="text-red-700" disabled={remove.isPending} onClick={() => remove.mutate(e.id)}>
                    Apagar
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setConfirming(null)}>
                    Não
                  </Button>
                </span>
              ) : (
                <Button variant="outline" size="sm" className="ml-auto text-xs" onClick={() => setConfirming(e.id)}>
                  Apagar
                </Button>
              ))}
          </div>
          {e.kind === "PROMISE" && e.promisedAmount !== null && e.promisedDate && (
            <p>
              Pagar {formatMoney(e.promisedAmount)} até {formatDay(e.promisedDate)}
              <span className="text-xs text-muted-foreground"> (em dívida nesse momento: {formatMoney(e.openAmountAtEntry)})</span>
            </p>
          )}
          {e.summary && <p className="whitespace-pre-wrap">{e.summary}</p>}
        </li>
      ))}
      {remove.isError && <p className="text-sm text-red-600">{errorMessage(remove.error, "Não foi possível apagar.")}</p>}
    </ul>
  );
}

interface LinkForm {
  companyId: string;
  contactId: string;
  assigneeId: string;
  notes: string;
}

const formOf = (r: ReceivableDetail): LinkForm => ({ companyId: r.company?.id ?? "", contactId: r.contact?.id ?? "", assigneeId: r.assignee?.id ?? "", notes: r.notes ?? "" });

/** Documento em dívida (Fase 9g): os dados do programa, o cliente no CRM, o responsável e o histórico da cobrança. */
export function ReceivableDetailPage() {
  const { id = "" } = useParams();
  const queryClient = useQueryClient();
  const canEdit = useCanWrite("collections");
  const query = useQuery({ queryKey: ["receivables", "detail", id], queryFn: () => getReceivable(id) });
  const r = query.data;
  const [form, setForm] = useState<LinkForm | null>(null);
  useEffect(() => {
    if (r) setForm(formOf(r));
  }, [r]);
  const save = useMutation({
    mutationFn: (f: LinkForm) => updateReceivable(id, { companyId: f.companyId || null, contactId: f.contactId || null, assigneeId: f.assigneeId || null, notes: f.notes.trim() || null }),
    onSuccess: (data) => {
      queryClient.setQueryData(["receivables", "detail", id], data);
      queryClient.invalidateQueries({ queryKey: ["receivables"] });
    },
  });

  if (query.isLoading) return <p className="text-sm text-muted-foreground">A carregar...</p>;
  if (query.isError || !r || !form) return <p className="text-sm text-red-600">{errorMessage(query.error, "Documento não encontrado.")}</p>;
  const open = r.status === "OPEN";

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <Link to="/cobrancas" className="text-xs text-muted-foreground hover:underline">
          ← Cobranças
        </Link>
        <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold">
          {r.documentNumber}
          {open ? r.overdue ? <Badge className="bg-red-100 text-red-800">Vencida</Badge> : <Badge className="bg-amber-100 text-amber-800">Em aberto</Badge> : <Badge className="bg-green-100 text-green-800">Paga</Badge>}
          {open && r.promise && <PromiseBadge state={r.promise.state} />}
        </h1>
        <p className="text-sm">
          {r.company && (
            <Link to={`/empresas/${r.company.id}`} className="hover:underline">
              {r.company.name}
            </Link>
          )}
          {r.company && r.contact && " · "}
          {r.contact && (
            <Link to={`/contactos/${r.contact.id}`} className="hover:underline">
              {r.contact.name}
            </Link>
          )}
          {!r.company && !r.contact && <span className="text-amber-700">Sem cliente no CRM</span>}
          <span className="text-muted-foreground"> · {dueText(r)}</span>
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-border bg-background p-3">
          <div className="text-xs text-muted-foreground">Em dívida</div>
          <div className={cn("text-xl font-semibold tabular-nums", open && r.overdue && "text-red-700")}>{formatMoney(r.openAmount)}</div>
          <div className="text-xs text-muted-foreground">de {formatMoney(r.total)}</div>
        </div>
        <div className="rounded-lg border border-border bg-background p-3">
          <div className="text-xs text-muted-foreground">Vencimento</div>
          <div className="text-xl font-semibold">{formatDay(r.dueDate)}</div>
          <div className="text-xs text-muted-foreground">{r.issueDate ? `emitido a ${formatDay(r.issueDate)}` : "data de emissão desconhecida"}</div>
        </div>
        <div className="rounded-lg border border-border bg-background p-3">
          <div className="text-xs text-muted-foreground">{open ? "Último registo" : "Pago em"}</div>
          <div className="text-xl font-semibold">
            {open ? (r.lastContactAt ? new Date(r.lastContactAt).toLocaleDateString("pt-PT") : "—") : r.settledAt ? new Date(r.settledAt).toLocaleDateString("pt-PT") : "—"}
          </div>
          <div className="text-xs text-muted-foreground">{r.assignee ? `responsável: ${r.assignee.name}` : "sem responsável"}</div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Cobrança</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {canEdit && open && <NewEntryForm receivable={r} />}
              {!open && <p className="text-sm text-muted-foreground">O documento está pago: já não leva registos novos.</p>}
              <EntriesList receivable={r} canEdit={canEdit} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Cliente e responsável</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                className="space-y-3"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  save.mutate(form);
                }}
              >
                <ReadOnlyFieldset disabled={!canEdit}>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="rc-company">Empresa</Label>
                      <CompanyPicker id="rc-company" value={form.companyId} onChange={(companyId) => setForm({ ...form, companyId, contactId: "" })} emptyLabel="Sem empresa" />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="rc-contact">Contacto</Label>
                      <ContactPicker id="rc-contact" value={form.contactId} companyId={form.companyId || null} onChange={(contactId) => setForm({ ...form, contactId })} emptyLabel="Sem contacto" />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="rc-assignee">Responsável pela cobrança</Label>
                    <UserPicker id="rc-assignee" value={form.assigneeId} onChange={(assigneeId) => setForm({ ...form, assigneeId })} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="rc-notes">Observações</Label>
                    <Textarea id="rc-notes" rows={3} maxLength={5000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
                  </div>
                </ReadOnlyFieldset>
                {save.isError && <p className="text-sm text-red-600">{errorMessage(save.error, "Não foi possível guardar.")}</p>}
                {save.isSuccess && !save.isPending && <p className="text-sm text-green-700">Guardado.</p>}
                {canEdit && (
                  <Button type="submit" disabled={save.isPending}>
                    {save.isPending ? "A guardar..." : "Guardar"}
                  </Button>
                )}
              </form>
            </CardContent>
          </Card>
        </div>
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>No programa de faturação</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                <dt className="text-muted-foreground">Cliente</dt>
                <dd>{r.customerName ?? "—"}</dd>
                <dt className="text-muted-foreground">NIF</dt>
                <dd>{r.customerTaxId ?? "—"}</dd>
                <dt className="text-muted-foreground">Referência</dt>
                <dd>{r.reference ?? "—"}</dd>
                <dt className="text-muted-foreground">Encomenda</dt>
                <dd>
                  {r.order ? (
                    <Link to={`/encomendas/${r.order.id}`} className="hover:underline">
                      {orderCode(r.order.number)}
                    </Link>
                  ) : (
                    "—"
                  )}
                </dd>
                <dt className="text-muted-foreground">Visto pela 1.ª vez</dt>
                <dd>{new Date(r.firstSeenAt).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" })}</dd>
                <dt className="text-muted-foreground">Última atualização</dt>
                <dd>{new Date(r.lastSeenAt).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" })}</dd>
              </dl>
              <p className="mt-2 text-xs text-muted-foreground">Os valores e as datas mudam só no programa de faturação; o CRM vai buscá-los em cada atualização.</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Campos personalizados</CardTitle>
            </CardHeader>
            <CardContent>
              <CustomFieldsSection entityType="RECEIVABLE" entityId={r.id} />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
