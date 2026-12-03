import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ProposalStatus } from "@opencrm/shared-types";
import {
  createProposal,
  customerName,
  formatDay,
  formatPct,
  isExpired,
  listProposals,
  PROPOSAL_STATUS_CLASSES,
  PROPOSAL_STATUS_LABELS,
  type ProposalFilters,
} from "@/lib/proposals-api";
import { formatMoney } from "@/lib/products-api";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { CompanyPicker, ContactPicker, UserPicker } from "@/components/pickers";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";

/**
 * Proposta nova: título e cliente (empresa e/ou contacto); vinda de um negócio, já ligada a ele. Cria o rascunho e abre
 * a ficha, onde se acrescentam as linhas.
 */
export function NewProposalDialog({
  onClose,
  companyId: initialCompany,
  contactId: initialContact,
  dealId,
  title: initialTitle,
}: {
  onClose: () => void;
  companyId?: string;
  contactId?: string;
  dealId?: string;
  title?: string;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [title, setTitle] = useState(initialTitle ?? "");
  const [companyId, setCompanyId] = useState(initialCompany ?? "");
  const [contactId, setContactId] = useState(initialContact ?? "");
  const save = useMutation({
    mutationFn: () => createProposal({ title: title.trim(), companyId: companyId || undefined, contactId: contactId || undefined, dealId }),
    onSuccess: (p) => {
      queryClient.invalidateQueries({ queryKey: ["proposals"] });
      onClose();
      navigate(`/propostas/${p.id}`);
    },
  });
  const ready = !!title.trim() && (!!companyId || !!contactId);
  return (
    <Dialog open onClose={onClose} className="max-w-md">
      <DialogHeader>
        <DialogTitle>Nova proposta</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) save.mutate();
        }}
      >
        <div className="space-y-1">
          <Label htmlFor="np-title">Título *</Label>
          <Input id="np-title" value={title} maxLength={200} autoFocus onChange={(e) => setTitle(e.target.value)} placeholder="Ex.: Renting de 3 multifunções" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="np-company">Empresa</Label>
          <CompanyPicker
            id="np-company"
            value={companyId}
            disabled={!!dealId}
            onChange={(id) => {
              setCompanyId(id);
              setContactId("");
            }}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="np-contact">Contacto</Label>
          <ContactPicker id="np-contact" value={contactId} disabled={!!dealId} onChange={setContactId} companyId={companyId || null} />
          <p className="text-xs text-muted-foreground">{dealId ? "O cliente do negócio." : "Indica a empresa, o contacto ou os dois."}</p>
        </div>
        {dealId && !initialCompany && !initialContact && <p className="text-sm text-amber-700">Este negócio não tem cliente: indica-o no negócio primeiro.</p>}
        {save.isError && <p className="text-sm text-red-600">{errorMessage(save.error, "Não foi possível criar a proposta.")}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={save.isPending || !ready}>
            {save.isPending ? "A criar..." : "Criar rascunho"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function ProposalStatusBadge({ status }: { status: ProposalStatus }) {
  return <Badge className={PROPOSAL_STATUS_CLASSES[status]}>{PROPOSAL_STATUS_LABELS[status]}</Badge>;
}

/** Validade passada sem resposta do cliente. */
export function ExpiredBadge() {
  return <Badge className="border-orange-200 bg-orange-50 text-orange-800">Validade passada</Badge>;
}

/** «45,00 €» e/ou «30,00 €/mês»: o valor sem IVA de cada periodicidade que a proposta tem. */
export function ProposalValue({ oneOff, monthly }: { oneOff: number; monthly: number }) {
  if (!oneOff && !monthly) return <>{formatMoney(0)}</>;
  return (
    <span className="flex flex-col items-end">
      {!!oneOff && <span>{formatMoney(oneOff)}</span>}
      {!!monthly && <span>{formatMoney(monthly)}/mês</span>}
    </span>
  );
}

const STATUSES = Object.keys(PROPOSAL_STATUS_LABELS) as ProposalStatus[];

/** Propostas internas (Fase 8a): mais recentes primeiro; pesquisa (número, título, referência, cliente) e filtros. */
export function ProposalsListPage() {
  const navigate = useNavigate();
  const canWrite = useCanWrite("proposals");
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const [filters, setFilters] = useState<ProposalFilters>({});
  const list = usePagedList(["proposals", "list", term, filters], (cursor) => listProposals({ ...filters, search: term || undefined, cursor }));
  const seesCosts = list.items[0]?.seesCosts ?? false;
  const columns = seesCosts ? 8 : 7;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Propostas</h1>
        {canWrite && <Button onClick={() => setCreating(true)}>Nova proposta</Button>}
      </div>
      <p className="text-sm text-muted-foreground">
        Versão interna das propostas: linhas, valores, margem e estado. O documento enviado ao cliente é emitido noutro programa.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Pesquisar propostas" placeholder="Número, título, referência ou cliente..." value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" />
        <Select aria-label="Estado" value={filters.status ?? ""} onChange={(e) => setFilters({ ...filters, status: (e.target.value || undefined) as ProposalStatus | undefined })} className="w-44">
          <option value="">Todos os estados</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {PROPOSAL_STATUS_LABELS[s]}
            </option>
          ))}
        </Select>
        <CompanyPicker aria-label="Empresa" value={filters.companyId ?? ""} onChange={(id) => setFilters({ ...filters, companyId: id || undefined })} emptyLabel="Todas as empresas" className="w-56" />
        <UserPicker aria-label="Responsável" value={filters.assigneeId ?? ""} onChange={(id) => setFilters({ ...filters, assigneeId: id || undefined })} emptyLabel="Todos os responsáveis" className="w-52" />
        <Select
          aria-label="Validade"
          value={filters.validity ?? ""}
          onChange={(e) => setFilters({ ...filters, validity: (e.target.value || undefined) as ProposalFilters["validity"] })}
          className="w-56"
        >
          <option value="">Qualquer validade</option>
          <option value="ending">Enviadas a terminar (7 dias)</option>
          <option value="expired">Enviadas com a validade passada</option>
        </Select>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-background">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Número</th>
              <th className="px-4 py-2 font-medium">Título</th>
              <th className="px-4 py-2 font-medium">Cliente</th>
              <th className="px-4 py-2 font-medium">Estado</th>
              <th className="px-4 py-2 text-right font-medium">Valor s/ IVA</th>
              {seesCosts && <th className="px-4 py-2 text-right font-medium">Margem</th>}
              <th className="px-4 py-2 font-medium">Válida até</th>
              <th className="px-4 py-2 font-medium">Responsável</th>
            </tr>
          </thead>
          <tbody>
            {list.isLoading && (
              <tr>
                <td colSpan={columns} className="px-4 py-6 text-center text-muted-foreground">
                  A carregar...
                </td>
              </tr>
            )}
            {!list.isLoading && list.items.length === 0 && (
              <tr>
                <td colSpan={columns} className="px-4 py-6 text-center text-muted-foreground">
                  Nenhuma proposta.
                </td>
              </tr>
            )}
            {list.items.map((p) => (
              <tr key={p.id} className="cursor-pointer border-b border-border align-top last:border-0 hover:bg-muted/30" onClick={() => navigate(`/propostas/${p.id}`)}>
                <td className="whitespace-nowrap px-4 py-2 font-mono text-xs">
                  <Link to={`/propostas/${p.id}`} onClick={(e) => e.stopPropagation()} className="hover:underline">
                    {p.code}
                  </Link>
                  {p.externalReference && <div className="text-muted-foreground">{p.externalReference}</div>}
                </td>
                <td className="px-4 py-2 font-medium">{p.title}</td>
                <td className="px-4 py-2">{customerName(p)}</td>
                <td className="px-4 py-2">
                  <span className="flex flex-wrap gap-1">
                    <ProposalStatusBadge status={p.status} />
                    {isExpired(p) && <ExpiredBadge />}
                  </span>
                </td>
                <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">
                  <ProposalValue oneOff={p.oneOff.subtotal} monthly={p.monthly.subtotal} />
                </td>
                {seesCosts && (
                  <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums text-muted-foreground">
                    {p.contract ? (
                      <span title={`Contrato de ${p.contract.termMonths} meses`}>{formatPct(p.contract.marginPct)}</span>
                    ) : (
                      <span className="flex flex-col items-end">
                        {!!p.oneOff.subtotal && <span>{formatPct(p.oneOff.marginPct)}</span>}
                        {!!p.monthly.subtotal && <span>{formatPct(p.monthly.marginPct)}/mês</span>}
                        {!p.oneOff.subtotal && !p.monthly.subtotal && "—"}
                      </span>
                    )}
                  </td>
                )}
                <td className="whitespace-nowrap px-4 py-2 text-muted-foreground">{formatDay(p.validUntil) ?? "—"}</td>
                <td className="px-4 py-2 text-muted-foreground">{p.assignee?.name ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["proposta", "propostas"]} />
      {creating && <NewProposalDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
