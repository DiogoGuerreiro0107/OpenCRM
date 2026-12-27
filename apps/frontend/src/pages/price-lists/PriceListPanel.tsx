import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getCompanyPriceList, setCompanyPriceList } from "@/lib/price-lists-api";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { PriceListPicker } from "@/components/pickers";
import { Badge } from "@/components/ui/badge";
import type { RecordPanelProps } from "@/modules/types";

/** Cartão «Lista de preços» na ficha da empresa (Fase 9i): a lista do cliente e, para quem tem a área, mudá-la. */
export function PriceListPanel({ companyId }: RecordPanelProps) {
  const canWrite = useCanWrite("priceLists");
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const current = useQuery({ queryKey: ["price-lists", "company", companyId], queryFn: () => getCompanyPriceList(companyId!), enabled: !!companyId });
  const set = useMutation({
    mutationFn: (priceListId: string | null) => setCompanyPriceList(companyId!, priceListId),
    onSuccess: () => {
      setEditing(false);
      queryClient.invalidateQueries({ queryKey: ["price-lists"] });
      queryClient.invalidateQueries({ queryKey: ["timeline"] });
    },
  });
  if (!companyId || !current.data) return null;
  const list = current.data.priceList;

  return (
    <div className="space-y-2 text-sm">
      {list ? (
        <p>
          <Link to={`/configuracoes/listas-precos/${list.id}`} className="font-medium text-primary hover:underline">
            {list.name}
          </Link>
          {!list.active && <Badge className="ml-2">Desativada: preço de venda</Badge>}
        </p>
      ) : (
        <p className="text-muted-foreground">Sem lista: o preço de venda do catálogo.</p>
      )}
      {canWrite &&
        (editing ? (
          <PriceListPicker aria-label="Lista de preços do cliente" value={list?.id ?? ""} selectedLabel={list?.name} onChange={(id) => set.mutate(id || null)} disabled={set.isPending} className="w-full" />
        ) : (
          <button type="button" className="text-xs text-primary hover:underline" onClick={() => setEditing(true)}>
            {list ? "Mudar a lista" : "Escolher uma lista"}
          </button>
        ))}
      {set.isError && <p className="text-xs text-red-600">{errorMessage(set.error, "Não foi possível mudar a lista.")}</p>}
      <p className="text-xs text-muted-foreground">Vale para as linhas novas das propostas e encomendas; as que já existem não mudam.</p>
    </div>
  );
}
