import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ContractDetail, ContractPeriod, ReadingRef } from "@opencrm/shared-types";
import {
  addContractEquipment,
  BILLING_PERIOD_LABELS,
  closeContractPeriod,
  deleteContract,
  formatCount,
  formatDay,
  formatPrice,
  getContract,
  invoiceContractPeriod,
  listContractPeriods,
  removeContractEquipment,
  reopenContractPeriod,
  uninvoiceContractPeriod,
  updateContract,
} from "@/lib/contracts-api";
import { equipmentLabel } from "@/lib/equipment-api";
import { formatMoney } from "@/lib/products-api";
import { LoadMore, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { CustomFieldsSection } from "@/components/CustomFieldsSection";
import { TimelineSection } from "@/components/TimelineSection";
import { ReadOnlyFieldset } from "@/components/ReadOnly";
import { EquipmentPicker } from "@/components/pickers";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useModuleEnabled } from "@/lib/useModules";
import { ContractFields, ContractStateBadge, contractDates, contractFormOf, contractFormProblem, contractInputOf, PeriodStatusBadge, type ContractForm } from "./ContractsListPage";

const pages = (mono: number, color: number) => `${formatCount(mono)} preto · ${formatCount(color)} cores`;
const readingText = (r: ReadingRef | null) => (r ? `${formatDay(r.day)}: ${formatCount(r.mono)}${r.color !== null ? ` / ${formatCount(r.color)}` : ""}` : "—");

/** Equipamentos cobertos: juntar (os ativos do cliente, com pesquisa) e tirar. */
function EquipmentCard({ contract, canEdit }: { contract: ContractDetail; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState("");
  const changed = (c: ContractDetail) => {
    queryClient.setQueryData(["contracts", "one", contract.id], c);
    queryClient.invalidateQueries({ queryKey: ["contracts"] });
    queryClient.invalidateQueries({ queryKey: ["timeline"] });
  };
  const add = useMutation({ mutationFn: (equipmentId: string) => addContractEquipment(contract.id, equipmentId), onSuccess: (c) => { setAdding(""); changed(c); } });
  const remove = useMutation({ mutationFn: (equipmentId: string) => removeContractEquipment(contract.id, equipmentId), onSuccess: changed });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Equipamentos</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {contract.equipment.length === 0 && <p className="text-sm text-muted-foreground">Sem equipamentos: o contrato só conta a renda.</p>}
        <ul className="space-y-1">
          {contract.equipment.map((e) => (
            <li key={e.id} className="flex items-start justify-between gap-2 text-sm">
              <Link to={`/equipamentos/${e.id}`} className="hover:underline">
                <span className="mr-1 font-mono text-xs text-muted-foreground">{e.code}</span>
                {equipmentLabel(e)}
                {e.serialNumber && <span className="block text-xs text-muted-foreground">série {e.serialNumber}</span>}
              </Link>
              {canEdit && (
                <Button type="button" variant="outline" size="sm" disabled={remove.isPending} onClick={() => remove.mutate(e.id)} aria-label={`Tirar ${e.code} do contrato`}>
                  Tirar
                </Button>
              )}
            </li>
          ))}
        </ul>
        {canEdit && (
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <EquipmentPicker aria-label="Equipamento a juntar" value={adding} onChange={setAdding} companyId={contract.companyId} contactId={contract.contactId} emptyLabel="Escolher equipamento..." />
            </div>
            <Button type="button" size="sm" disabled={!adding || add.isPending} onClick={() => add.mutate(adding)}>
              Juntar
            </Button>
          </div>
        )}
        {add.isError && <p className="text-sm text-red-600">{errorMessage(add.error, "Não foi possível juntar o equipamento.")}</p>}
        {remove.isError && <p className="text-sm text-red-600">{errorMessage(remove.error, "Não foi possível tirar o equipamento.")}</p>}
      </CardContent>
    </Card>
  );
}

/** Um período: valores, estado, detalhe por equipamento e as ações (fechar, reabrir, faturar). */
function PeriodRow({ contractId, period, canEdit }: { contractId: string; period: ContractPeriod; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(period.status === "MISSING" || period.status === "OPEN");
  const [invoicing, setInvoicing] = useState(false);
  const [documentNumber, setDocumentNumber] = useState("");
  const done = () => {
    queryClient.invalidateQueries({ queryKey: ["contracts"] });
    queryClient.invalidateQueries({ queryKey: ["contract-periods"] });
    queryClient.invalidateQueries({ queryKey: ["meter-readings"] });
    queryClient.invalidateQueries({ queryKey: ["timeline"] });
  };
  const action = useMutation({
    mutationFn: (kind: "close" | "reopen" | "invoice" | "uninvoice") =>
      kind === "close"
        ? closeContractPeriod(contractId, period.start)
        : kind === "reopen"
          ? reopenContractPeriod(contractId, period.id!)
          : kind === "invoice"
            ? invoiceContractPeriod(contractId, period.id!, documentNumber)
            : uninvoiceContractPeriod(contractId, period.id!),
    onSuccess: () => {
      setInvoicing(false);
      setDocumentNumber("");
      done();
    },
  });
  const p = period;
  return (
    <li className="rounded-md border border-border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <button type="button" className="text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className="font-medium">
            {formatDay(p.start)} a {formatDay(p.end)}
          </span>{" "}
          <PeriodStatusBadge status={p.status} />
          <span className="block text-xs text-muted-foreground">
            {pages(p.monoPages, p.colorPages)} · a mais: {pages(p.excessMono, p.excessColor)}
          </span>
        </button>
        <div className="text-right">
          <div className="font-medium tabular-nums">{formatMoney(p.total)}</div>
          <div className="text-xs text-muted-foreground tabular-nums">
            renda {formatMoney(p.fee)} + excedente {formatMoney(p.excessAmount)}
          </div>
        </div>
      </div>
      {(p.status === "CLOSED" || p.status === "INVOICED") && (
        <p className="mt-1 text-xs text-muted-foreground">
          Fechado a {new Date(p.closedAt!).toLocaleDateString("pt-PT")}
          {p.closedBy && ` por ${p.closedBy.name}`}
          {p.status === "INVOICED" && ` · faturado a ${new Date(p.invoicedAt!).toLocaleDateString("pt-PT")}${p.invoicedBy ? ` por ${p.invoicedBy.name}` : ""}${p.documentNumber ? ` (${p.documentNumber})` : ""}`}
        </p>
      )}
      {open && (
        <div className="mt-2 space-y-2">
          {p.lines.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-2 font-medium">Equipamento</th>
                    <th className="py-1 pr-2 font-medium">Leitura inicial</th>
                    <th className="py-1 pr-2 font-medium">Leitura final</th>
                    <th className="py-1 text-right font-medium">Páginas</th>
                  </tr>
                </thead>
                <tbody>
                  {p.lines.map((line) => (
                    <tr key={line.equipment.id} className="border-t border-border align-top">
                      <td className="py-1 pr-2">
                        <Link to={`/equipamentos/${line.equipment.id}`} className="hover:underline">
                          <span className="mr-1 font-mono text-muted-foreground">{line.equipment.code}</span>
                          {equipmentLabel(line.equipment)}
                        </Link>
                      </td>
                      <td className="py-1 pr-2 tabular-nums">
                        {readingText(line.start)}
                        {line.state === "FIRST" && <span className="block text-muted-foreground">primeira leitura do equipamento</span>}
                      </td>
                      <td className="py-1 pr-2 tabular-nums">{line.state === "MISSING" ? <span className="text-red-700">Sem leitura no período</span> : readingText(line.end)}</td>
                      <td className="py-1 text-right tabular-nums">{line.state === "MISSING" ? "—" : pages(line.monoPages, line.colorPages)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Sem equipamentos neste período.</p>
          )}
          <p className="text-xs text-muted-foreground">
            Incluídas: {pages(p.includedMono, p.includedColor)} · preço por página a mais: {formatPrice(p.priceMono)} preto, {formatPrice(p.priceColor)} cores
          </p>
          {p.status === "OPEN" && !p.closable && <p className="text-xs text-muted-foreground">Há um período fechado depois deste: os períodos fecham-se por ordem.</p>}
          {canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              {p.closable && (
                <Button type="button" size="sm" disabled={action.isPending} onClick={() => action.mutate("close")}>
                  Fechar o período
                </Button>
              )}
              {p.reopenable && (
                <Button type="button" variant="outline" size="sm" disabled={action.isPending} onClick={() => action.mutate("reopen")}>
                  Reabrir
                </Button>
              )}
              {p.status === "CLOSED" &&
                (invoicing ? (
                  <span className="flex flex-wrap items-center gap-2">
                    <Input aria-label="N.º do documento" placeholder="N.º do documento (opcional)" value={documentNumber} maxLength={100} onChange={(e) => setDocumentNumber(e.target.value)} className="h-8 w-56" />
                    <Button type="button" size="sm" disabled={action.isPending} onClick={() => action.mutate("invoice")}>
                      Marcar como faturado
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => setInvoicing(false)}>
                      Cancelar
                    </Button>
                  </span>
                ) : (
                  <Button type="button" variant="outline" size="sm" onClick={() => setInvoicing(true)}>
                    Faturado...
                  </Button>
                ))}
              {p.status === "INVOICED" && (
                <Button type="button" variant="outline" size="sm" disabled={action.isPending} onClick={() => action.mutate("uninvoice")}>
                  Desmarcar faturado
                </Button>
              )}
            </div>
          )}
          {action.isError && <p className="text-sm text-red-600">{errorMessage(action.error, "Não foi possível.")}</p>}
        </div>
      )}
    </li>
  );
}

function PeriodsCard({ contract, canEdit }: { contract: ContractDetail; canEdit: boolean }) {
  const list = usePagedList(["contracts", "periods", contract.id], (cursor) => listContractPeriods(contract.id, { cursor }));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Períodos</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-xs text-muted-foreground">
          As páginas de cada período vêm das leituras dos contadores (a última leitura dentro do período menos a anterior). Fechar guarda os valores e prende as leituras usadas.
        </p>
        {list.items.length === 0 && !list.isLoading && <p className="text-sm text-muted-foreground">O contrato ainda não começou.</p>}
        <ul className="space-y-2">
          {list.items.map((p) => (
            <PeriodRow key={`${p.start}-${p.status}`} contractId={contract.id} period={p} canEdit={canEdit} />
          ))}
        </ul>
        <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["período", "períodos"]} />
      </CardContent>
    </Card>
  );
}

/**
 * Ficha do contrato (Fase 9b): dados (editáveis), equipamentos, períodos (calculados pelas leituras; fechar, reabrir,
 * faturar), campos personalizados e atividade.
 */
export function ContractDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canEdit = useCanWrite("contracts");
  const { data: contract, isLoading, isError } = useQuery({ queryKey: ["contracts", "one", id], queryFn: () => getContract(id) });
  const [form, setForm] = useState<ContractForm>(() => contractFormOf(null));
  // O formulário copia a ficha só ao abri-la (ou ao gravar): o tempo real atualiza o resto sem apagar o que se escreve.
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!contract || contract.id === loadedId) return;
    setForm(contractFormOf(contract));
    setLoadedId(contract.id);
  }, [contract, loadedId]);

  const slaOn = useModuleEnabled("sla");
  const save = useMutation({
    mutationFn: () => updateContract(id, contractInputOf(form, true, slaOn)),
    onSuccess: (c) => {
      queryClient.setQueryData(["contracts", "one", id], c);
      setForm(contractFormOf(c));
      queryClient.invalidateQueries({ queryKey: ["contracts"] });
      queryClient.invalidateQueries({ queryKey: ["timeline"] });
    },
  });
  const remove = useMutation({
    mutationFn: () => deleteContract(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["contracts"] });
      navigate("/contratos");
    },
  });

  if (isLoading) return <p className="text-muted-foreground">A carregar...</p>;
  if (isError || !contract) {
    return (
      <div className="space-y-2">
        <p className="text-muted-foreground">Contrato não encontrado.</p>
        <Link to="/contratos" className="text-sm text-primary hover:underline">
          Voltar aos contratos
        </Link>
      </div>
    );
  }
  const c = contract;
  const problem = contractFormProblem(form);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <Link to="/contratos" className="text-xs text-muted-foreground hover:underline">
            ← Contratos
          </Link>
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold">
            <span className="font-mono text-base text-muted-foreground">{c.code}</span>
            {c.title}
            <ContractStateBadge state={c.state} />
          </h1>
          <p className="text-sm">
            {c.company && (
              <Link to={`/empresas/${c.company.id}`} className="hover:underline">
                {c.company.name}
              </Link>
            )}
            {c.company && c.contact && " · "}
            {c.contact && (
              <Link to={`/contactos/${c.contact.id}`} className="hover:underline">
                {c.contact.name}
              </Link>
            )}
            <span className="text-muted-foreground">
              {" "}
              · {BILLING_PERIOD_LABELS[c.billingPeriod]} · {contractDates(c)}
              {c.assignee && ` · ${c.assignee.name}`}
            </span>
          </p>
          <p className="text-sm text-muted-foreground">
            Renda {formatMoney(c.fee)} · incluídas {pages(c.includedMono, c.includedColor)} · a mais {formatPrice(c.priceMono)} preto, {formatPrice(c.priceColor)} cores
          </p>
        </div>
        {canEdit && !c.lastClosedEnd && (
          <div className="flex flex-wrap items-center gap-2">
            {confirmDelete ? (
              <span className="flex items-center gap-1 text-sm">
                Apagar o contrato?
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
            )}
          </div>
        )}
      </div>
      {remove.isError && <p className="text-sm text-red-600">{errorMessage(remove.error, "Não foi possível apagar.")}</p>}

      <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <div className="space-y-4">
          <PeriodsCard contract={c} canEdit={canEdit} />
          <Card>
            <CardHeader>
              <CardTitle>Dados</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                className="space-y-3"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  if (!problem) save.mutate();
                }}
              >
                <ReadOnlyFieldset disabled={!canEdit}>
                  <ContractFields form={form} onChange={setForm} idPrefix="ct" customerLocked={c.equipment.length > 0} />
                </ReadOnlyFieldset>
                {c.lastClosedEnd && (
                  <p className="text-xs text-muted-foreground">
                    Com períodos fechados (até {formatDay(c.lastClosedEnd)}), o início e a periodicidade já não mudam; as condições novas contam para os períodos por fechar.
                  </p>
                )}
                {save.isError && <p className="text-sm text-red-600">{errorMessage(save.error, "Não foi possível guardar.")}</p>}
                {save.isSuccess && !save.isPending && <p className="text-sm text-green-700">Guardado.</p>}
                {canEdit && (
                  <div className="flex items-center gap-2">
                    <Button type="submit" disabled={save.isPending || !!problem}>
                      {save.isPending ? "A guardar..." : "Guardar"}
                    </Button>
                    {problem && <span className="text-xs text-muted-foreground">{problem}</span>}
                  </div>
                )}
              </form>
            </CardContent>
          </Card>
        </div>
        <div className="space-y-4">
          <EquipmentCard contract={c} canEdit={canEdit} />
          <Card>
            <CardHeader>
              <CardTitle>Campos personalizados</CardTitle>
            </CardHeader>
            <CardContent>
              <CustomFieldsSection entityType="CONTRACT" entityId={c.id} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Atividade</CardTitle>
            </CardHeader>
            <CardContent>
              <TimelineSection entityType="CONTRACT" entityId={c.id} />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
