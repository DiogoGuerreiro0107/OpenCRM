import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PriceList, PriceListItem } from "@opencrm/shared-types";
import {
  addPriceListItem,
  deletePriceList,
  getPriceList,
  listPriceListCompanies,
  listPriceListItems,
  removePriceListItem,
  updatePriceList,
  updatePriceListItem,
} from "@/lib/price-lists-api";
import { decimalInput, formatMoney, listProductCategories, parseDecimal } from "@/lib/products-api";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { ProductPicker } from "@/components/pickers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ruleText } from "./price-list-ui";

type Mode = "price" | "discount";

/** O valor escrito, validado como o servidor: preço ≥ 0; desconto entre 0 (exclusive) e 100. */
function valueOf(mode: Mode, text: string): { fixedPrice: number | null; discountPct: number | null } | { error: string } {
  const n = parseDecimal(text);
  if (n === null || Number.isNaN(n)) return { error: mode === "price" ? "Indica o preço." : "Indica o desconto." };
  if (mode === "price") return n < 0 ? { error: "O preço não pode ser negativo." } : { fixedPrice: n, discountPct: null };
  return n <= 0 || n > 100 ? { error: "O desconto tem de ser maior que 0 e no máximo 100 %." } : { fixedPrice: null, discountPct: n };
}

function useRefresh() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["price-lists"] });
}

/** Nome, ativa, observações; apagar (os clientes ficam sem lista). */
function ListHeader({ list, canWrite }: { list: PriceList; canWrite: boolean }) {
  const refresh = useRefresh();
  const navigate = useNavigate();
  const [name, setName] = useState(list.name);
  const [notes, setNotes] = useState(list.notes ?? "");
  useEffect(() => {
    setName(list.name);
    setNotes(list.notes ?? "");
  }, [list.name, list.notes]);
  const save = useMutation({ mutationFn: (input: Parameters<typeof updatePriceList>[1]) => updatePriceList(list.id, input), onSuccess: refresh });
  const remove = useMutation({
    mutationFn: () => deletePriceList(list.id),
    onSuccess: () => {
      refresh();
      navigate("/configuracoes/listas-precos");
    },
  });
  const changed = name.trim() !== list.name || (notes.trim() || null) !== list.notes;

  if (!canWrite) {
    return (
      <div className="space-y-1">
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          {list.name} {!list.active && <Badge>Desativada</Badge>}
        </h1>
        {list.notes && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{list.notes}</p>}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Nome da lista" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className="w-72 text-lg font-semibold" />
        {list.active ? <Badge className="border-green-200 bg-green-100 text-green-800">Ativa</Badge> : <Badge>Desativada</Badge>}
        <Button variant="outline" size="sm" disabled={save.isPending} onClick={() => save.mutate({ active: !list.active })}>
          {list.active ? "Desativar" : "Ativar"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="text-red-700"
          disabled={remove.isPending}
          onClick={() => {
            const who = list.companyCount === 0 ? "" : list.companyCount === 1 ? " O cliente com esta lista fica sem lista." : ` Os ${list.companyCount} clientes com esta lista ficam sem lista.`;
            if (confirm(`Apagar a lista «${list.name}» e as suas regras?${who} As propostas e encomendas já feitas não mudam.`)) remove.mutate();
          }}
        >
          Apagar
        </Button>
      </div>
      <Textarea aria-label="Observações" placeholder="Observações (a quem se aplica, condições...)" maxLength={2000} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      {changed && (
        <Button size="sm" disabled={!name.trim() || save.isPending} onClick={() => save.mutate({ name: name.trim(), notes: notes.trim() || null })}>
          Guardar
        </Button>
      )}
      {!list.active && <p className="text-sm text-amber-700">Desativada: os clientes com esta lista ficam com o preço de venda do catálogo.</p>}
      {(save.isError || remove.isError) && <p className="text-sm text-red-600">{errorMessage(save.error ?? remove.error, "Não foi possível.")}</p>}
    </div>
  );
}

/** Regra nova: um produto (preço fixo ou desconto) ou uma categoria (desconto). */
function AddRule({ listId }: { listId: string }) {
  const refresh = useRefresh();
  const [kind, setKind] = useState<"product" | "category">("product");
  const [productId, setProductId] = useState("");
  const [productLabel, setProductLabel] = useState<{ name: string; salePrice: number | null } | null>(null);
  const [categoryId, setCategoryId] = useState("");
  const [mode, setMode] = useState<Mode>("price");
  const [value, setValue] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const categories = useQuery({ queryKey: ["product-categories"], queryFn: listProductCategories });
  const add = useMutation({
    mutationFn: (input: Parameters<typeof addPriceListItem>[1]) => addPriceListItem(listId, input),
    onSuccess: () => {
      setValue("");
      setProductId("");
      setProductLabel(null);
      setCategoryId("");
      refresh();
    },
  });
  const effectiveMode: Mode = kind === "category" ? "discount" : mode;
  const target = kind === "product" ? productId : categoryId;

  return (
    <form
      className="space-y-2 rounded-md border border-border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        const v = valueOf(effectiveMode, value);
        if ("error" in v) return setLocalError(v.error);
        if (!target) return setLocalError(kind === "product" ? "Escolhe o produto." : "Escolhe a categoria.");
        setLocalError(null);
        add.mutate({ ...(kind === "product" ? { productId } : { categoryId }), ...v });
      }}
    >
      <p className="text-sm font-medium">Regra nova</p>
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="Aplica-se a" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className="w-36">
          <option value="product">Produto</option>
          <option value="category">Categoria</option>
        </Select>
        {kind === "product" ? (
          <ProductPicker
            aria-label="Produto"
            value={productId}
            selectedLabel={productLabel?.name}
            onChange={(id, item) => {
              setProductId(id);
              setProductLabel(item ? { name: item.name, salePrice: item.salePrice ?? null } : null);
            }}
            emptyLabel="Escolher produto..."
            className="w-80"
          />
        ) : (
          <Select aria-label="Categoria" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="w-56">
            <option value="">Escolher categoria...</option>
            {(categories.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.active ? "" : " (desativada)"}
              </option>
            ))}
          </Select>
        )}
        {kind === "product" && (
          <Select aria-label="Tipo de regra" value={mode} onChange={(e) => setMode(e.target.value as Mode)} className="w-36">
            <option value="price">Preço fixo</option>
            <option value="discount">Desconto %</option>
          </Select>
        )}
        <Input aria-label={effectiveMode === "price" ? "Preço sem IVA" : "Desconto %"} inputMode="decimal" placeholder={effectiveMode === "price" ? "Preço sem IVA" : "Desconto %"} value={value} onChange={(e) => setValue(e.target.value)} className="w-32" />
        <Button type="submit" disabled={add.isPending}>
          Acrescentar
        </Button>
      </div>
      {kind === "product" && productLabel && <p className="text-xs text-muted-foreground">Preço de venda: {productLabel.salePrice === null ? "sob consulta" : formatMoney(productLabel.salePrice)}</p>}
      {(localError || add.isError) && <p className="text-sm text-red-600">{localError ?? errorMessage(add.error, "Não foi possível acrescentar a regra.")}</p>}
    </form>
  );
}

function RuleRow({ item, canWrite }: { item: PriceListItem; canWrite: boolean }) {
  const refresh = useRefresh();
  const initialMode: Mode = item.fixedPrice !== null ? "price" : "discount";
  const initialValue = decimalInput(item.fixedPrice ?? item.discountPct);
  const [mode, setMode] = useState<Mode>(initialMode);
  const [value, setValue] = useState(initialValue);
  const [localError, setLocalError] = useState<string | null>(null);
  const save = useMutation({ mutationFn: (input: { fixedPrice: number | null; discountPct: number | null }) => updatePriceListItem(item.priceListId, item.id, input), onSuccess: refresh });
  const remove = useMutation({ mutationFn: () => removePriceListItem(item.priceListId, item.id), onSuccess: refresh });
  const changed = mode !== initialMode || value.trim() !== initialValue;
  const salePrice = item.product?.salePrice;

  return (
    <tr className="border-t border-border align-top">
      <td className="py-2 pr-2">
        {item.product ? (
          <>
            <span className="font-medium">{item.product.name}</span>
            <span className="ml-1 text-xs text-muted-foreground">{item.product.sku}</span>
            {!item.product.active && <Badge className="ml-1">Desativado</Badge>}
          </>
        ) : (
          <>
            <span className="text-xs text-muted-foreground">Categoria </span>
            <span className="font-medium">{item.category?.name}</span>
            {item.category && !item.category.active && <Badge className="ml-1">Desativada</Badge>}
          </>
        )}
      </td>
      <td className="py-2 pr-2 text-right tabular-nums text-muted-foreground">{item.product ? (salePrice === null ? "sob consulta" : formatMoney(salePrice)) : "—"}</td>
      <td className="py-2 pr-2">
        {canWrite ? (
          <div className="flex flex-wrap items-center gap-1">
            {item.kind === "product" ? (
              <Select aria-label="Tipo de regra" value={mode} onChange={(e) => setMode(e.target.value as Mode)} className="h-8 w-32 text-xs">
                <option value="price">Preço fixo</option>
                <option value="discount">Desconto %</option>
              </Select>
            ) : (
              <span className="text-xs text-muted-foreground">Desconto %</span>
            )}
            <Input aria-label="Valor da regra" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} className="h-8 w-24 text-right" />
            {!changed && <span className="text-xs text-muted-foreground">{ruleText(item, salePrice)}</span>}
          </div>
        ) : (
          <span className="tabular-nums">{ruleText(item, salePrice)}</span>
        )}
        {(localError || save.isError || remove.isError) && <p className="text-xs text-red-600">{localError ?? errorMessage(save.error ?? remove.error, "Não foi possível.")}</p>}
      </td>
      {canWrite && (
        <td className="py-2 text-right">
          <div className="flex justify-end gap-1">
            {changed && (
              <Button
                size="sm"
                className="h-8 px-2 text-xs"
                disabled={save.isPending}
                onClick={() => {
                  const v = valueOf(mode, value);
                  if ("error" in v) return setLocalError(v.error);
                  setLocalError(null);
                  save.mutate(v);
                }}
              >
                Guardar
              </Button>
            )}
            <Button size="sm" variant="outline" className="h-8 px-2 text-xs text-red-700" disabled={remove.isPending} onClick={() => remove.mutate()}>
              Tirar
            </Button>
          </div>
        </td>
      )}
    </tr>
  );
}

function Rules({ listId, canWrite }: { listId: string; canWrite: boolean }) {
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<"" | "product" | "category">("");
  const term = useDebounced(search.trim());
  const filters = { search: term || undefined, kind: kind || undefined };
  const items = usePagedList(["price-lists", "items", listId, filters], (cursor) => listPriceListItems(listId, { ...filters, cursor }));
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">Regras</h2>
      {canWrite && <AddRule listId={listId} />}
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Pesquisar regras" placeholder="Produto, referência ou categoria..." value={search} onChange={(e) => setSearch(e.target.value)} className="w-72" />
        <Select aria-label="Tipo" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className="w-40">
          <option value="">Todas</option>
          <option value="product">Por produto</option>
          <option value="category">Por categoria</option>
        </Select>
      </div>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            <th className="py-1 pr-2 font-medium">Produto ou categoria</th>
            <th className="py-1 pr-2 text-right font-medium">Preço de venda</th>
            <th className="py-1 pr-2 font-medium">Na lista</th>
            {canWrite && <th />}
          </tr>
        </thead>
        <tbody>
          {items.items.map((i) => (
            <RuleRow key={`${i.id}:${i.updatedAt}`} item={i} canWrite={canWrite} />
          ))}
        </tbody>
      </table>
      {items.items.length === 0 && !items.isLoading && <p className="text-sm text-muted-foreground">{term || kind ? "Nenhuma regra encontrada." : "Ainda sem regras: os clientes desta lista têm o preço de venda."}</p>}
      <LoadMore shown={items.items.length} hasMore={items.hasNextPage} loading={items.isFetchingNextPage} onMore={() => items.fetchNextPage()} noun={["regra", "regras"]} />
    </section>
  );
}

function Companies({ listId }: { listId: string }) {
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const companies = usePagedList(["price-lists", "companies", listId, term], (cursor) => listPriceListCompanies(listId, { search: term || undefined, cursor }));
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">Clientes com esta lista</h2>
      <p className="text-sm text-muted-foreground">A lista de cada cliente escolhe-se na ficha da empresa (cartão «Lista de preços»).</p>
      <Input aria-label="Pesquisar clientes" placeholder="Pesquisar pelo nome..." value={search} onChange={(e) => setSearch(e.target.value)} className="w-64" />
      <ul className="space-y-1 text-sm">
        {companies.items.map((c) => (
          <li key={c.id}>
            <Link to={`/empresas/${c.id}`} className="text-primary hover:underline">
              {c.name}
            </Link>
            {(c.taxId || c.city) && <span className="ml-1 text-xs text-muted-foreground">{[c.taxId, c.city].filter(Boolean).join(" · ")}</span>}
          </li>
        ))}
      </ul>
      {companies.items.length === 0 && !companies.isLoading && <p className="text-sm text-muted-foreground">{term ? "Nenhum cliente com esse nome." : "Nenhum cliente tem esta lista."}</p>}
      <LoadMore shown={companies.items.length} hasMore={companies.hasNextPage} loading={companies.isFetchingNextPage} onMore={() => companies.fetchNextPage()} noun={["cliente", "clientes"]} />
    </section>
  );
}

/** Ficha de uma lista de preços (Fase 9i): a lista, as regras e os clientes. */
export function PriceListDetailPage() {
  const { id = "" } = useParams();
  const canWrite = useCanWrite("priceLists");
  const list = useQuery({ queryKey: ["price-lists", "one", id], queryFn: () => getPriceList(id) });
  if (list.isLoading) return <p className="text-sm text-muted-foreground">A carregar...</p>;
  if (!list.data) return <p className="text-sm text-red-600">{errorMessage(list.error, "Lista de preços não encontrada.")}</p>;
  return (
    <div className="max-w-5xl space-y-6">
      <Link to="/configuracoes/listas-precos" className="text-sm text-muted-foreground hover:underline">
        ← Listas de preços
      </Link>
      <ListHeader list={list.data} canWrite={canWrite} />
      <Rules listId={id} canWrite={canWrite} />
      <Companies listId={id} />
    </div>
  );
}
