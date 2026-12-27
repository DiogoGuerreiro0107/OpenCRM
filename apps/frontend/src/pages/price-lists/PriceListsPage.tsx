import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createPriceList, listPriceLists } from "@/lib/price-lists-api";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

/**
 * Configurações > Listas de preços (Fase 9i). Cada lista é um grupo de clientes com os seus preços: preço fixo ou
 * desconto por produto, desconto por categoria. Ver é para todos; criar e alterar, da área «Listas de preços».
 */
export function PriceListsPage() {
  const canWrite = useCanWrite("priceLists");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [active, setActive] = useState<"all" | "true" | "false">("all");
  const term = useDebounced(search.trim());
  const filters = { search: term || undefined, active };
  const lists = usePagedList(["price-lists", "list", filters], (cursor) => listPriceLists({ ...filters, cursor }));
  const [name, setName] = useState("");
  const create = useMutation({
    mutationFn: () => createPriceList({ name: name.trim() }),
    onSuccess: (list) => {
      setName("");
      queryClient.invalidateQueries({ queryKey: ["price-lists"] });
      navigate(`/configuracoes/listas-precos/${list.id}`);
    },
  });

  return (
    <div className="max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Listas de preços</h1>
        <p className="text-sm text-muted-foreground">
          Os preços de um cliente ou grupo de clientes: preço fixo ou desconto por produto e desconto por categoria. Ao escolher o produto numa proposta ou encomenda, o
          preço e o desconto vêm da lista do cliente (escolhe-se na ficha da empresa). O produto ganha à categoria; sem regra, fica o preço de venda.
        </p>
      </div>

      {canWrite && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) create.mutate();
          }}
        >
          <Input aria-label="Nome da lista nova" placeholder="Nome da lista nova (ex.: Revendedores)" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className="w-72" />
          <Button type="submit" disabled={!name.trim() || create.isPending}>
            Criar lista
          </Button>
          {create.isError && <p className="w-full text-sm text-red-600">{errorMessage(create.error, "Não foi possível criar a lista.")}</p>}
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Pesquisar listas" placeholder="Pesquisar pelo nome..." value={search} onChange={(e) => setSearch(e.target.value)} className="w-64" />
        <Select aria-label="Estado" value={active} onChange={(e) => setActive(e.target.value as typeof active)} className="w-40">
          <option value="all">Todas</option>
          <option value="true">Ativas</option>
          <option value="false">Desativadas</option>
        </Select>
      </div>

      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            <th className="py-1 pr-2 font-medium">Lista</th>
            <th className="py-1 pr-2 text-right font-medium">Regras</th>
            <th className="py-1 pr-2 text-right font-medium">Clientes</th>
            <th className="py-1 font-medium">Estado</th>
          </tr>
        </thead>
        <tbody>
          {lists.items.map((l) => (
            <tr key={l.id} className="border-t border-border">
              <td className="py-2 pr-2">
                <Link to={`/configuracoes/listas-precos/${l.id}`} className="font-medium text-primary hover:underline">
                  {l.name}
                </Link>
                {l.notes && <p className="truncate text-xs text-muted-foreground">{l.notes}</p>}
              </td>
              <td className="py-2 pr-2 text-right tabular-nums">{l.itemCount}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{l.companyCount}</td>
              <td className="py-2">{l.active ? <Badge className="border-green-200 bg-green-100 text-green-800">Ativa</Badge> : <Badge>Desativada</Badge>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {lists.items.length === 0 && !lists.isLoading && <p className="text-sm text-muted-foreground">{term ? "Nenhuma lista com esse nome." : "Ainda não há listas de preços."}</p>}
      <LoadMore shown={lists.items.length} hasMore={lists.hasNextPage} loading={lists.isFetchingNextPage} onMore={() => lists.fetchNextPage()} noun={["lista", "listas"]} />
    </div>
  );
}
