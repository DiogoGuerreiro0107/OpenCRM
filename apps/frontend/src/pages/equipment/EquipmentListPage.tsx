import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Equipment, WarrantyState } from "@opencrm/shared-types";
import {
  createEquipment,
  equipmentLabel,
  formatDay,
  listEquipment,
  ownerName,
  WARRANTY_STATE_CLASSES,
  WARRANTY_STATE_LABELS,
  type EquipmentFilters,
  type EquipmentInput,
} from "@/lib/equipment-api";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { useModuleEnabled } from "@/lib/useModules";
import { errorMessage } from "@/lib/errors";
import { CompanyPicker, ContactPicker, ProductPicker } from "@/components/pickers";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

/** «Em garantia até 31/12/2027», «Fora de garantia (31/12/2025)» ou «Garantia sem data». */
export function WarrantyBadge({ state, until }: { state: WarrantyState; until: string | null }) {
  const day = formatDay(until);
  const text = state === "valid" ? `Em garantia até ${day}` : state === "expired" ? `${WARRANTY_STATE_LABELS.expired} (${day})` : WARRANTY_STATE_LABELS.none;
  return <Badge className={WARRANTY_STATE_CLASSES[state]}>{text}</Badge>;
}

export function RetiredBadge() {
  return <Badge className="border-border bg-muted text-muted-foreground">Retirado</Badge>;
}

/** Campos da ficha (criar e editar). Datas AAAA-MM-DD; texto vazio = nada. */
export interface EquipmentForm {
  companyId: string;
  contactId: string;
  productId: string;
  name: string;
  brand: string;
  model: string;
  serialNumber: string;
  location: string;
  purchaseDate: string;
  warrantyUntil: string;
  notes: string;
}

export function equipmentFormOf(e: Partial<Equipment> | null | undefined): EquipmentForm {
  return {
    companyId: e?.companyId ?? "",
    contactId: e?.contactId ?? "",
    productId: e?.productId ?? "",
    name: e?.name ?? "",
    brand: e?.brand ?? "",
    model: e?.model ?? "",
    serialNumber: e?.serialNumber ?? "",
    location: e?.location ?? "",
    purchaseDate: e?.purchaseDate ?? "",
    warrantyUntil: e?.warrantyUntil ?? "",
    notes: e?.notes ?? "",
  };
}

/** Para o servidor: ao criar, os vazios não vão; ao editar, vão como `null` (apagam). */
export function equipmentInputOf(form: EquipmentForm, editing: boolean): EquipmentInput {
  const empty = editing ? null : undefined;
  const value = (v: string) => v.trim() || empty;
  return {
    companyId: form.companyId || empty,
    contactId: form.contactId || empty,
    productId: form.productId || empty,
    name: value(form.name),
    brand: value(form.brand),
    model: value(form.model),
    serialNumber: value(form.serialNumber),
    location: value(form.location),
    purchaseDate: form.purchaseDate || empty,
    warrantyUntil: form.warrantyUntil || empty,
    notes: value(form.notes),
  };
}

export const hasCustomer = (form: EquipmentForm) => !!form.companyId || !!form.contactId;

/** Os campos da ficha, num formulário de quem os usa. */
export function EquipmentFields({ form, onChange, idPrefix }: { form: EquipmentForm; onChange: (form: EquipmentForm) => void; idPrefix: string }) {
  const productsOn = useModuleEnabled("produtos");
  const text = (name: keyof EquipmentForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange({ ...form, [name]: e.target.value });
  const id = (name: string) => `${idPrefix}-${name}`;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={id("company")}>Empresa</Label>
          <CompanyPicker id={id("company")} value={form.companyId} onChange={(companyId) => onChange({ ...form, companyId, contactId: "" })} emptyLabel="Sem empresa" />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("contact")}>Contacto</Label>
          <ContactPicker id={id("contact")} value={form.contactId} companyId={form.companyId || null} onChange={(contactId) => onChange({ ...form, contactId })} emptyLabel="Sem contacto" />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">O dono do equipamento: a empresa, o contacto ou os dois.</p>
      <div className="space-y-1">
        <Label htmlFor={id("name")}>Nome</Label>
        <Input id={id("name")} value={form.name} maxLength={200} onChange={text("name")} placeholder="Ex.: Multifunções da receção" />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor={id("brand")}>Marca</Label>
          <Input id={id("brand")} value={form.brand} maxLength={120} onChange={text("brand")} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("model")}>Modelo</Label>
          <Input id={id("model")} value={form.model} maxLength={120} onChange={text("model")} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("serial")}>N.º de série</Label>
          <Input id={id("serial")} value={form.serialNumber} maxLength={120} onChange={text("serialNumber")} />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor={id("purchase")}>Data de compra</Label>
          <Input id={id("purchase")} type="date" value={form.purchaseDate} onChange={text("purchaseDate")} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("warranty")}>Garantia até</Label>
          <Input id={id("warranty")} type="date" value={form.warrantyUntil} min={form.purchaseDate || undefined} onChange={text("warrantyUntil")} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("location")}>Local</Label>
          <Input id={id("location")} value={form.location} maxLength={200} onChange={text("location")} placeholder="Ex.: 1.º piso" />
        </div>
      </div>
      {productsOn && (
        <div className="space-y-1">
          <Label htmlFor={id("product")}>Produto do catálogo</Label>
          <ProductPicker id={id("product")} value={form.productId} onChange={(productId) => onChange({ ...form, productId })} emptyLabel="Nenhum" />
        </div>
      )}
      <div className="space-y-1">
        <Label htmlFor={id("notes")}>Notas</Label>
        <Textarea id={id("notes")} value={form.notes} maxLength={5000} onChange={text("notes")} />
      </div>
    </>
  );
}

/** Equipamento novo; vindo de uma empresa ou de um contacto, já com o dono. Abre a ficha ao gravar. */
export function NewEquipmentDialog({ onClose, companyId, contactId }: { onClose: () => void; companyId?: string; contactId?: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [form, setForm] = useState<EquipmentForm>(() => equipmentFormOf({ companyId: companyId ?? null, contactId: contactId ?? null }));
  const save = useMutation({
    mutationFn: () => createEquipment(equipmentInputOf(form, false)),
    onSuccess: (e) => {
      queryClient.invalidateQueries({ queryKey: ["equipment"] });
      onClose();
      navigate(`/equipamentos/${e.id}`);
    },
  });
  return (
    <Dialog open onClose={onClose} className="max-w-xl">
      <DialogHeader>
        <DialogTitle>Novo equipamento</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (hasCustomer(form)) save.mutate();
        }}
      >
        <EquipmentFields form={form} onChange={setForm} idPrefix="ne" />
        {save.isError && <p className="text-sm text-red-600">{errorMessage(save.error, "Não foi possível criar o equipamento.")}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={save.isPending || !hasCustomer(form)}>
            {save.isPending ? "A criar..." : "Criar equipamento"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Equipamentos dos clientes (Fase 9a): mais recentes primeiro; pesquisa, filtros por cliente, garantia e retirados. */
export function EquipmentListPage() {
  const navigate = useNavigate();
  const canWrite = useCanWrite("equipment");
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const [filters, setFilters] = useState<EquipmentFilters>({});
  const list = usePagedList(["equipment", "list", term, filters], (cursor) => listEquipment({ ...filters, search: term || undefined, cursor }));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Equipamentos</h1>
        {canWrite && <Button onClick={() => setCreating(true)}>Novo equipamento</Button>}
      </div>
      <p className="text-sm text-muted-foreground">Os equipamentos dos clientes, com a garantia e o histórico das assistências.</p>

      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Pesquisar equipamentos" placeholder="Número, nome, marca, modelo, série ou cliente..." value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" />
        <CompanyPicker aria-label="Empresa" value={filters.companyId ?? ""} onChange={(id) => setFilters({ ...filters, companyId: id || undefined })} emptyLabel="Todas as empresas" className="w-56" />
        <Select aria-label="Garantia" value={filters.warranty ?? ""} onChange={(e) => setFilters({ ...filters, warranty: (e.target.value || undefined) as WarrantyState | undefined })} className="w-48">
          <option value="">Qualquer garantia</option>
          {(Object.keys(WARRANTY_STATE_LABELS) as WarrantyState[]).map((w) => (
            <option key={w} value={w}>
              {WARRANTY_STATE_LABELS[w]}
            </option>
          ))}
        </Select>
        <Select aria-label="Ativos ou retirados" value={filters.active ?? "true"} onChange={(e) => setFilters({ ...filters, active: e.target.value as EquipmentFilters["active"] })} className="w-40">
          <option value="true">Ativos</option>
          <option value="false">Retirados</option>
          <option value="all">Todos</option>
        </Select>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-background">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Número</th>
              <th className="px-4 py-2 font-medium">Equipamento</th>
              <th className="px-4 py-2 font-medium">N.º de série</th>
              <th className="px-4 py-2 font-medium">Cliente</th>
              <th className="px-4 py-2 font-medium">Garantia</th>
              <th className="px-4 py-2 text-right font-medium">Assistências</th>
            </tr>
          </thead>
          <tbody>
            {list.isLoading && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">
                  A carregar...
                </td>
              </tr>
            )}
            {!list.isLoading && list.items.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-muted-foreground">
                  Nenhum equipamento.
                </td>
              </tr>
            )}
            {list.items.map((e) => (
              <tr key={e.id} className="cursor-pointer border-b border-border align-top last:border-0 hover:bg-muted/30" onClick={() => navigate(`/equipamentos/${e.id}`)}>
                <td className="whitespace-nowrap px-4 py-2 font-mono text-xs">
                  <Link to={`/equipamentos/${e.id}`} onClick={(ev) => ev.stopPropagation()} className="hover:underline">
                    {e.code}
                  </Link>
                </td>
                <td className="px-4 py-2">
                  <span className="font-medium">{equipmentLabel(e)}</span>
                  {!e.active && (
                    <span className="ml-2">
                      <RetiredBadge />
                    </span>
                  )}
                  {e.location && <div className="text-xs text-muted-foreground">{e.location}</div>}
                </td>
                <td className="px-4 py-2 font-mono text-xs">{e.serialNumber ?? "—"}</td>
                <td className="px-4 py-2">{ownerName(e)}</td>
                <td className="px-4 py-2">
                  <WarrantyBadge state={e.warranty} until={e.warrantyUntil} />
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{e.serviceCaseCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["equipamento", "equipamentos"]} />
      {creating && <NewEquipmentDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
