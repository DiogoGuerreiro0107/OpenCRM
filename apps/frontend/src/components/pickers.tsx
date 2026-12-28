import { useQuery } from "@tanstack/react-query";
import type { Carrier, CompanySummary, ContactSummary, Equipment, PriceList, Product, SlaPolicy, UserSummary } from "@opencrm/shared-types";
import { listCarriers } from "@/lib/orders-api";
import { getCompany, listCompanies } from "@/lib/companies-api";
import { getContact, listContacts } from "@/lib/contacts-api";
import { equipmentLabel, getEquipment, listEquipment } from "@/lib/equipment-api";
import { getProduct, listProducts } from "@/lib/products-api";
import { getPriceList, listPriceLists } from "@/lib/price-lists-api";
import { formatQty } from "@/lib/stock-api";
import { getSlaPolicy, listSlaPolicies } from "@/lib/sla-api";
import { listUsers } from "@/lib/tasks-api";
import { listManagedUsers } from "@/lib/users-api";
import { ROLE_LABELS } from "@/lib/roles";
import { RecordPicker } from "./RecordPicker";

/**
 * Seletores de empresa, contacto e utilizador, todos com pesquisa (docs/plano-seletores-com-pesquisa.md).
 * Empresas e contactos pesquisam no servidor (no máximo PAGE resultados); utilizadores são poucos e filtram-se aqui.
 */
const PAGE = 20;

interface PickerBase<T> {
  id?: string;
  value: string;
  onChange: (id: string, item: T | null) => void;
  /** Nome já conhecido do registo escolhido (evita pedi-lo ao servidor). */
  selectedLabel?: string | null;
  emptyLabel?: string;
  allowEmpty?: boolean;
  disabled?: boolean;
  "aria-label"?: string;
  className?: string;
}

/** A forma resumida (lista) e a completa (ficha) têm os campos que o seletor usa. */
type CompanyOption = Pick<CompanySummary, "id" | "name" | "taxId">;
type ContactOption = Pick<ContactSummary, "id" | "name" | "email" | "phone" | "mobilePhone" | "jobTitle" | "companyId" | "company">;

/** `suppliersOnly`: só empresas marcadas como fornecedor (Fase 5a). */
export function CompanyPicker({ emptyLabel = "Nenhuma", suppliersOnly, ...props }: PickerBase<CompanyOption> & { suppliersOnly?: boolean }) {
  return (
    <RecordPicker<CompanyOption>
      {...props}
      emptyLabel={emptyLabel}
      placeholder="Nome, NIF ou email..."
      queryKey={["companies", suppliersOnly ? "suppliers" : "all"]}
      search={(search) => listCompanies({ search: search || undefined, limit: PAGE, supplier: suppliersOnly ? "true" : undefined }).then((page) => page.items)}
      resolve={getCompany}
      getId={(c) => c.id}
      getLabel={(c) => c.name}
      getDetail={(c) => (c.taxId ? `NIF ${c.taxId}` : null)}
      pageSize={PAGE}
    />
  );
}

/** `companyId`: só os contactos dessa empresa (ex.: contacto principal de uma lead de empresa). */
export function ContactPicker({ emptyLabel = "Nenhum", companyId, ...props }: PickerBase<ContactOption> & { companyId?: string | null }) {
  return (
    <RecordPicker<ContactOption>
      {...props}
      emptyLabel={emptyLabel}
      placeholder="Nome, email ou telefone..."
      queryKey={["contacts", companyId ?? null]}
      search={(search) => listContacts({ search: search || undefined, companyId: companyId || undefined, limit: PAGE }).then((page) => page.items)}
      resolve={getContact}
      getId={(c) => c.id}
      getLabel={(c) => c.name}
      getDetail={(c) => [companyId ? null : c.company?.name, c.email ?? c.phone ?? c.mobilePhone].filter(Boolean).join(" · ") || null}
      pageSize={PAGE}
    />
  );
}

/**
 * Produtos ativos do catálogo (Fase 5c), pesquisa no servidor (referência, nome, código de barras). `showStock`: mostra
 * o stock atual dos que o controlam.
 */
export function ProductPicker({ emptyLabel = "Nenhum", showStock, ...props }: PickerBase<Product> & { showStock?: boolean }) {
  return (
    <RecordPicker<Product>
      {...props}
      emptyLabel={emptyLabel}
      placeholder="Referência ou nome..."
      queryKey={["products", "picker"]}
      search={(search) => listProducts({ search: search || undefined, active: "true", limit: PAGE }).then((page) => page.items)}
      resolve={getProduct}
      getId={(p) => p.id}
      getLabel={(p) => p.name}
      getDetail={(p) => [p.sku, showStock && p.tracksStock ? `stock ${formatQty(p.stockOnHand)}` : null].filter(Boolean).join(" · ")}
      pageSize={PAGE}
    />
  );
}

/**
 * Equipamentos ativos dos clientes (Fase 9a), pesquisa no servidor (número, nome, marca, modelo, série). Com empresa, só
 * os dela; só com contacto, os desse contacto; sem cliente, todos.
 */
export function EquipmentPicker({ emptyLabel = "Sem equipamento", companyId, contactId, ...props }: PickerBase<Equipment> & { companyId?: string | null; contactId?: string | null }) {
  const owner = companyId ? { companyId } : contactId ? { contactId } : {};
  return (
    <RecordPicker<Equipment>
      {...props}
      emptyLabel={emptyLabel}
      placeholder="Número, nome, marca, modelo ou série..."
      queryKey={["equipment", "picker", companyId ?? null, contactId ?? null]}
      search={(search) => listEquipment({ search: search || undefined, ...owner, active: "true", limit: PAGE }).then((page) => page.items)}
      resolve={getEquipment}
      getId={(e) => e.id}
      getLabel={(e) => `${e.code} · ${equipmentLabel(e)}`}
      getDetail={(e) => [e.serialNumber ? `série ${e.serialNumber}` : null, companyId || contactId ? null : e.company?.name ?? e.contact?.name].filter(Boolean).join(" · ") || null}
      pageSize={PAGE}
    />
  );
}

/** Políticas de SLA ativas (Fase 9c), pesquisadas no servidor. */
export function SlaPolicyPicker({ emptyLabel = "A geral", ...props }: PickerBase<SlaPolicy>) {
  return (
    <RecordPicker<SlaPolicy>
      {...props}
      emptyLabel={emptyLabel}
      placeholder="Pesquisar política"
      queryKey={["sla-policies", "picker"]}
      search={(search) => listSlaPolicies({ search: search || undefined, active: "true", limit: PAGE }).then((page) => page.items)}
      resolve={getSlaPolicy}
      getId={(p) => p.id}
      getLabel={(p) => p.name}
      getDetail={(p) => [p.isDefault ? "geral" : null, p.businessHours ? "horário de trabalho" : "24 horas"].filter(Boolean).join(" · ")}
      pageSize={PAGE}
    />
  );
}

const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/**
 * Utilizadores: lista curta, já carregada; a pesquisa é local (nome ou email, sem acentos).
 * `includeInactive` (só Administrador): também os desativados — ex.: filtro da auditoria, onde o autor pode já ter saído.
 * `excludeId`: tira uma pessoa da lista — ex.: o responsável direto de um utilizador não pode ser ele próprio.
 */
export function UserPicker({
  emptyLabel = "Sem responsável",
  includeInactive = false,
  excludeId,
  ...props
}: PickerBase<UserSummary & { active?: boolean }> & { includeInactive?: boolean; excludeId?: string }) {
  const { data: users } = useQuery<Array<UserSummary & { active?: boolean }>>({
    queryKey: includeInactive ? ["users", "manage"] : ["users"],
    queryFn: includeInactive ? listManagedUsers : listUsers,
    staleTime: 60_000,
  });
  const known = props.value ? users?.find((u) => u.id === props.value)?.name : null;
  return (
    <RecordPicker<UserSummary & { active?: boolean }>
      {...props}
      selectedLabel={props.selectedLabel ?? known}
      emptyLabel={emptyLabel}
      placeholder="Pesquisar utilizador"
      queryKey={["users", includeInactive, excludeId ?? null, users?.length ?? 0]}
      search={async (term) => {
        const list = (users ?? []).filter((u) => u.id !== excludeId);
        const t = fold(term);
        return t ? list.filter((u) => fold(`${u.name} ${u.email}`).includes(t)) : list;
      }}
      getId={(u) => u.id}
      getLabel={(u) => u.name}
      getDetail={(u) => (u.active === false ? `${ROLE_LABELS[u.role]} · desativado` : ROLE_LABELS[u.role])}
      pageSize={Number.POSITIVE_INFINITY}
    />
  );
}

/**
 * Transportadora (Fase 6d): lista curta, filtrada aqui. Só as ativas, mais a já escolhida (mesmo que entretanto
 * desativada), para uma expedição antiga continuar a mostrar a sua.
 */
export function CarrierPicker({ emptyLabel = "Sem transportadora", ...props }: PickerBase<Carrier>) {
  const { data: carriers } = useQuery({ queryKey: ["carriers"], queryFn: listCarriers, staleTime: 60_000 });
  const usable = (carriers ?? []).filter((c) => c.active || c.id === props.value);
  const known = props.value ? carriers?.find((c) => c.id === props.value)?.name : null;
  return (
    <RecordPicker<Carrier>
      {...props}
      selectedLabel={props.selectedLabel ?? known}
      emptyLabel={emptyLabel}
      placeholder="Pesquisar transportadora"
      queryKey={["carriers", props.value, carriers?.length ?? 0, usable.length]}
      search={async (term) => {
        const t = fold(term);
        return t ? usable.filter((c) => fold(c.name).includes(t)) : usable;
      }}
      getId={(c) => c.id}
      getLabel={(c) => c.name}
      getDetail={(c) => (c.active ? null : "desativada")}
      pageSize={Number.POSITIVE_INFINITY}
    />
  );
}

/** Listas de preços ativas (Fase 9i), pesquisa no servidor pelo nome. */
export function PriceListPicker({ emptyLabel = "Sem lista (preço de venda)", ...props }: PickerBase<PriceList>) {
  return (
    <RecordPicker<PriceList>
      {...props}
      emptyLabel={emptyLabel}
      placeholder="Nome da lista..."
      queryKey={["price-lists", "picker"]}
      search={(search) => listPriceLists({ search: search || undefined, active: "true", limit: PAGE }).then((page) => page.items)}
      resolve={getPriceList}
      getId={(l) => l.id}
      getLabel={(l) => l.name}
      getDetail={(l) => (l.companyCount === 1 ? "1 cliente" : `${l.companyCount} clientes`)}
      pageSize={PAGE}
    />
  );
}
