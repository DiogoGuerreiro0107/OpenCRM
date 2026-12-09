import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Contract, ContractBillingPeriod, ContractDetail, ContractPeriodStatus, ContractState } from "@opencrm/shared-types";
import {
  BILLING_PERIOD_LABELS,
  CONTRACT_STATE_CLASSES,
  CONTRACT_STATE_LABELS,
  createContract,
  customerName,
  formatCount,
  formatDay,
  listBillingPeriods,
  listContracts,
  PERIOD_STATUS_CLASSES,
  PERIOD_STATUS_LABELS,
  type ContractFilters,
  type ContractInput,
} from "@/lib/contracts-api";
import { formatMoney } from "@/lib/products-api";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { CompanyPicker, ContactPicker, SlaPolicyPicker, UserPicker } from "@/components/pickers";
import { useModuleEnabled } from "@/lib/useModules";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export function ContractStateBadge({ state }: { state: ContractState }) {
  return <Badge className={CONTRACT_STATE_CLASSES[state]}>{CONTRACT_STATE_LABELS[state]}</Badge>;
}

export function PeriodStatusBadge({ status }: { status: ContractPeriodStatus }) {
  return <Badge className={PERIOD_STATUS_CLASSES[status]}>{PERIOD_STATUS_LABELS[status]}</Badge>;
}

/** «01/01/2027 a 31/12/2027» ou «desde 01/01/2027». */
export const contractDates = (c: Pick<Contract, "startDate" | "endDate">) => (c.endDate ? `${formatDay(c.startDate)} a ${formatDay(c.endDate)}` : `desde ${formatDay(c.startDate)}`);

/** Campos da ficha (criar e editar). Números como texto (aceitam vírgula); vazio = 0. */
export interface ContractForm {
  companyId: string;
  contactId: string;
  title: string;
  assigneeId: string;
  startDate: string;
  endDate: string;
  billingPeriod: ContractBillingPeriod;
  fee: string;
  includedMono: string;
  includedColor: string;
  priceMono: string;
  priceColor: string;
  notes: string;
  /** Fase 9c; "" = a política geral. */
  slaPolicyId: string;
}

const numberText = (n: number | undefined | null) => (n ? String(n).replace(".", ",") : "");

export function contractFormOf(c: Partial<ContractDetail> | null | undefined): ContractForm {
  return {
    companyId: c?.companyId ?? "",
    contactId: c?.contactId ?? "",
    title: c?.title ?? "",
    assigneeId: c?.assigneeId ?? "",
    startDate: c?.startDate ?? "",
    endDate: c?.endDate ?? "",
    billingPeriod: c?.billingPeriod ?? "MONTHLY",
    fee: numberText(c?.fee),
    includedMono: numberText(c?.includedMono),
    includedColor: numberText(c?.includedColor),
    priceMono: numberText(c?.priceMono),
    priceColor: numberText(c?.priceColor),
    notes: c?.notes ?? "",
    slaPolicyId: c?.slaPolicyId ?? "",
  };
}

const parseNumber = (text: string) => (text.trim() ? Number(text.trim().replace(/\s/g, "").replace(",", ".")) : 0);

/**
 * Para o servidor: ao criar, os vazios não vão; ao editar, vão como `null` (apagam). A política de SLA só vai com o
 * módulo ligado (desligado, o servidor recusa-a e a do contrato fica como está).
 */
export function contractInputOf(form: ContractForm, editing: boolean, withSla = false): ContractInput {
  const empty = editing ? null : undefined;
  return {
    companyId: form.companyId || empty,
    contactId: form.contactId || empty,
    title: form.title.trim(),
    assigneeId: form.assigneeId || empty,
    startDate: form.startDate,
    endDate: form.endDate || empty,
    billingPeriod: form.billingPeriod,
    fee: parseNumber(form.fee),
    includedMono: parseNumber(form.includedMono),
    includedColor: parseNumber(form.includedColor),
    priceMono: parseNumber(form.priceMono),
    priceColor: parseNumber(form.priceColor),
    notes: form.notes.trim() || empty,
    ...(withSla ? { slaPolicyId: form.slaPolicyId || empty } : {}),
  };
}

/** Falta alguma coisa obrigatória, ou um número inválido? (o servidor valida o resto) */
export function contractFormProblem(form: ContractForm): string | null {
  if (!form.companyId && !form.contactId) return "Indica o cliente (empresa ou contacto).";
  if (!form.title.trim()) return "Indica o título.";
  if (!form.startDate) return "Indica o início.";
  for (const key of ["fee", "includedMono", "includedColor", "priceMono", "priceColor"] as const) {
    const n = parseNumber(form[key]);
    if (!Number.isFinite(n) || n < 0) return "Os valores têm de ser números não negativos.";
  }
  return null;
}

/** Os campos do contrato. O cliente fica preso quando o contrato já tem equipamentos. */
export function ContractFields({ form, onChange, idPrefix, customerLocked }: { form: ContractForm; onChange: (form: ContractForm) => void; idPrefix: string; customerLocked?: boolean }) {
  const set = (patch: Partial<ContractForm>) => onChange({ ...form, ...patch });
  const text = (name: keyof ContractForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set({ [name]: e.target.value });
  const id = (name: string) => `${idPrefix}-${name}`;
  const slaOn = useModuleEnabled("sla");
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={id("company")}>Empresa</Label>
          <CompanyPicker id={id("company")} value={form.companyId} onChange={(companyId) => set({ companyId, contactId: "" })} emptyLabel="Sem empresa" disabled={customerLocked} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("contact")}>Contacto</Label>
          <ContactPicker id={id("contact")} value={form.contactId} companyId={form.companyId || null} onChange={(contactId) => set({ contactId })} emptyLabel="Sem contacto" disabled={customerLocked} />
        </div>
      </div>
      {customerLocked && <p className="text-xs text-muted-foreground">Para mudar o cliente, tira primeiro os equipamentos do contrato.</p>}
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        <div className="space-y-1">
          <Label htmlFor={id("title")}>Título</Label>
          <Input id={id("title")} value={form.title} maxLength={200} onChange={text("title")} placeholder="Ex.: Impressão gerida — sede" />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("assignee")}>Responsável</Label>
          <UserPicker id={id("assignee")} value={form.assigneeId} onChange={(assigneeId) => set({ assigneeId })} />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor={id("start")}>Início</Label>
          <Input id={id("start")} type="date" value={form.startDate} onChange={text("startDate")} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("end")}>Fim</Label>
          <Input id={id("end")} type="date" value={form.endDate} min={form.startDate || undefined} onChange={text("endDate")} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("period")}>Periodicidade</Label>
          <Select id={id("period")} value={form.billingPeriod} onChange={(e) => set({ billingPeriod: e.target.value as ContractBillingPeriod })}>
            {(Object.keys(BILLING_PERIOD_LABELS) as ContractBillingPeriod[]).map((p) => (
              <option key={p} value={p}>
                {BILLING_PERIOD_LABELS[p]}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">Os períodos contam-se a partir do início (início a 1 = meses do calendário). Sem fim, o contrato continua.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor={id("fee")}>Renda por período (€)</Label>
          <Input id={id("fee")} inputMode="decimal" value={form.fee} onChange={text("fee")} placeholder="0,00" />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("inc-mono")}>Páginas incluídas a preto</Label>
          <Input id={id("inc-mono")} inputMode="numeric" value={form.includedMono} onChange={text("includedMono")} placeholder="0" />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("inc-color")}>Páginas incluídas a cores</Label>
          <Input id={id("inc-color")} inputMode="numeric" value={form.includedColor} onChange={text("includedColor")} placeholder="0" />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1 sm:col-start-2">
          <Label htmlFor={id("price-mono")}>Preço por página a mais, preto (€)</Label>
          <Input id={id("price-mono")} inputMode="decimal" value={form.priceMono} onChange={text("priceMono")} placeholder="0,0085" />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("price-color")}>Preço por página a mais, cores (€)</Label>
          <Input id={id("price-color")} inputMode="decimal" value={form.priceColor} onChange={text("priceColor")} placeholder="0,05" />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">Valores sem IVA. As páginas incluídas são do contrato todo (somam-se as de todos os equipamentos).</p>
      {slaOn && (
        <div className="space-y-1">
          <Label htmlFor={id("sla")}>SLA das assistências</Label>
          <SlaPolicyPicker id={id("sla")} value={form.slaPolicyId} onChange={(slaPolicyId) => set({ slaPolicyId })} emptyLabel="A política geral" className="max-w-md" />
          <p className="text-xs text-muted-foreground">Vale para as assistências novas dos equipamentos do contrato enquanto estiver em vigor.</p>
        </div>
      )}
      <div className="space-y-1">
        <Label htmlFor={id("notes")}>Notas</Label>
        <Textarea id={id("notes")} value={form.notes} maxLength={5000} onChange={text("notes")} />
      </div>
    </>
  );
}

/** Contrato novo; vindo de uma empresa ou de um contacto, já com o cliente. Abre a ficha ao gravar. */
export function NewContractDialog({ onClose, companyId, contactId }: { onClose: () => void; companyId?: string; contactId?: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [form, setForm] = useState<ContractForm>(() => contractFormOf({ companyId: companyId ?? null, contactId: contactId ?? null }));
  const problem = contractFormProblem(form);
  const slaOn = useModuleEnabled("sla");
  const save = useMutation({
    mutationFn: () => createContract(contractInputOf(form, false, slaOn)),
    onSuccess: (c) => {
      queryClient.invalidateQueries({ queryKey: ["contracts"] });
      onClose();
      navigate(`/contratos/${c.id}`);
    },
  });
  return (
    <Dialog open onClose={onClose} className="max-w-2xl">
      <DialogHeader>
        <DialogTitle>Novo contrato</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!problem) save.mutate();
        }}
      >
        <ContractFields form={form} onChange={setForm} idPrefix="nc" />
        {save.isError && <p className="text-sm text-red-600">{errorMessage(save.error, "Não foi possível criar o contrato.")}</p>}
        <div className="flex items-center justify-end gap-2">
          {problem && <span className="mr-auto text-xs text-muted-foreground">{problem}</span>}
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={save.isPending || !!problem}>
            {save.isPending ? "A criar..." : "Criar contrato"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

type Tab = "contracts" | "CLOSED" | "INVOICED";
const TABS: Array<{ value: Tab; label: string }> = [
  { value: "contracts", label: "Contratos" },
  { value: "CLOSED", label: "Por faturar" },
  { value: "INVOICED", label: "Faturados" },
];

/** Períodos fechados de todos os contratos: por faturar (os mais antigos primeiro) ou faturados. */
function BillingPeriodsTable({ status }: { status: "CLOSED" | "INVOICED" }) {
  const list = usePagedList(["contract-periods", status], (cursor) => listBillingPeriods({ status, cursor }));
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {status === "CLOSED"
          ? "Períodos fechados que ainda não foram faturados: a renda e as páginas a mais de cada um. Marcam-se como faturados na ficha do contrato."
          : "Períodos já faturados, os mais recentes primeiro."}
      </p>
      <div className="overflow-x-auto rounded-lg border border-border bg-background">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Contrato</th>
              <th className="px-4 py-2 font-medium">Cliente</th>
              <th className="px-4 py-2 font-medium">Período</th>
              <th className="px-4 py-2 text-right font-medium">Páginas a mais</th>
              <th className="px-4 py-2 text-right font-medium">Renda</th>
              <th className="px-4 py-2 text-right font-medium">Excedente</th>
              <th className="px-4 py-2 text-right font-medium">Total</th>
              {status === "INVOICED" && <th className="px-4 py-2 font-medium">Documento</th>}
            </tr>
          </thead>
          <tbody>
            {list.isLoading && (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-center text-muted-foreground">
                  A carregar...
                </td>
              </tr>
            )}
            {!list.isLoading && list.items.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-center text-muted-foreground">
                  {status === "CLOSED" ? "Nada por faturar." : "Nenhum período faturado."}
                </td>
              </tr>
            )}
            {list.items.map((p) => (
              <tr key={p.id} className="border-b border-border align-top last:border-0">
                <td className="px-4 py-2">
                  <Link to={`/contratos/${p.contract.id}`} className="hover:underline">
                    <span className="mr-1 font-mono text-xs text-muted-foreground">{p.contract.code}</span>
                    {p.contract.title}
                  </Link>
                </td>
                <td className="px-4 py-2">{customerName(p.contract)}</td>
                <td className="whitespace-nowrap px-4 py-2">
                  {formatDay(p.start)} a {formatDay(p.end)}
                </td>
                <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">
                  {formatCount(p.excessMono)} preto · {formatCount(p.excessColor)} cores
                </td>
                <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">{formatMoney(p.fee)}</td>
                <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">{formatMoney(p.excessAmount)}</td>
                <td className="whitespace-nowrap px-4 py-2 text-right font-medium tabular-nums">{formatMoney(p.total)}</td>
                {status === "INVOICED" && (
                  <td className="px-4 py-2">
                    {p.documentNumber ?? "—"}
                    <div className="text-xs text-muted-foreground">
                      {p.invoicedAt && new Date(p.invoicedAt).toLocaleDateString("pt-PT")}
                      {p.invoicedBy && ` · ${p.invoicedBy.name}`}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["período", "períodos"]} />
    </>
  );
}

/** Contratos de impressão gerida (Fase 9b): lista com pesquisa e filtros, e os períodos por faturar. */
export function ContractsListPage() {
  const navigate = useNavigate();
  const canWrite = useCanWrite("contracts");
  const [creating, setCreating] = useState(false);
  const [tab, setTab] = useState<Tab>("contracts");
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const [filters, setFilters] = useState<ContractFilters>({});
  const list = usePagedList(["contracts", "list", term, filters], (cursor) => listContracts({ ...filters, search: term || undefined, cursor }), { enabled: tab === "contracts" });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Contratos</h1>
        {canWrite && <Button onClick={() => setCreating(true)}>Novo contrato</Button>}
      </div>

      <div className="flex flex-wrap gap-2 border-b border-border" role="tablist">
        {TABS.map((t) => (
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

      {tab !== "contracts" ? (
        <BillingPeriodsTable status={tab} />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">Contratos de impressão gerida: equipamentos cobertos, renda e páginas incluídas, preço das páginas a mais.</p>
          <div className="flex flex-wrap items-center gap-2">
            <Input aria-label="Pesquisar contratos" placeholder="Número, título ou cliente..." value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" />
            <CompanyPicker aria-label="Empresa" value={filters.companyId ?? ""} onChange={(id) => setFilters({ ...filters, companyId: id || undefined })} emptyLabel="Todas as empresas" className="w-56" />
            <Select aria-label="Estado" value={filters.state ?? ""} onChange={(e) => setFilters({ ...filters, state: (e.target.value || undefined) as ContractState | undefined })} className="w-44">
              <option value="">Qualquer estado</option>
              {(Object.keys(CONTRACT_STATE_LABELS) as ContractState[]).map((s) => (
                <option key={s} value={s}>
                  {CONTRACT_STATE_LABELS[s]}
                </option>
              ))}
            </Select>
          </div>

          <div className="overflow-x-auto rounded-lg border border-border bg-background">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">Número</th>
                  <th className="px-4 py-2 font-medium">Contrato</th>
                  <th className="px-4 py-2 font-medium">Cliente</th>
                  <th className="px-4 py-2 font-medium">Datas</th>
                  <th className="px-4 py-2 font-medium">Estado</th>
                  <th className="px-4 py-2 text-right font-medium">Renda</th>
                  <th className="px-4 py-2 text-right font-medium">Equipamentos</th>
                </tr>
              </thead>
              <tbody>
                {list.isLoading && (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">
                      A carregar...
                    </td>
                  </tr>
                )}
                {!list.isLoading && list.items.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">
                      Nenhum contrato.
                    </td>
                  </tr>
                )}
                {list.items.map((c) => (
                  <tr key={c.id} className="cursor-pointer border-b border-border align-top last:border-0 hover:bg-muted/30" onClick={() => navigate(`/contratos/${c.id}`)}>
                    <td className="whitespace-nowrap px-4 py-2 font-mono text-xs">
                      <Link to={`/contratos/${c.id}`} onClick={(ev) => ev.stopPropagation()} className="hover:underline">
                        {c.code}
                      </Link>
                    </td>
                    <td className="px-4 py-2">
                      <span className="font-medium">{c.title}</span>
                      <div className="text-xs text-muted-foreground">
                        {BILLING_PERIOD_LABELS[c.billingPeriod]}
                        {c.assignee && ` · ${c.assignee.name}`}
                      </div>
                    </td>
                    <td className="px-4 py-2">{customerName(c)}</td>
                    <td className="whitespace-nowrap px-4 py-2">{contractDates(c)}</td>
                    <td className="px-4 py-2">
                      <ContractStateBadge state={c.state} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">{formatMoney(c.fee)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{c.equipmentCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["contrato", "contratos"]} />
        </>
      )}
      {creating && <NewContractDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
