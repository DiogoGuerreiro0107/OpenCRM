import { useState } from "react";
import { Link } from "react-router-dom";
import type { SupplierReturnKind, SupplierReturnStatus } from "@opencrm/shared-types";
import { listSupplierReturns } from "@/lib/supplier-returns-api";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { CompanyPicker } from "@/components/pickers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { NewSupplierReturnDialog } from "./NewSupplierReturnDialog";
import { SUPPLIER_RETURN_KIND, SUPPLIER_RETURN_STATUS, SupplierReturnStatusBadge } from "./supplier-return-ui";

const qty = (n: number) => n.toLocaleString("pt-PT", { maximumFractionDigits: 2 });
const day = (v: string) => new Date(v).toLocaleDateString("pt-PT");

/**
 * Devoluções ao fornecedor (Fase 9j2): devoluções e reparações (RMA), com pesquisa pelo código, pelo RMA, pelo
 * fornecedor ou pelo motivo. Criam-se aqui (do stock) ou na ficha de uma devolução de cliente.
 */
export function SupplierReturnsListPage() {
  const canWrite = useCanWrite("purchases");
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<SupplierReturnStatus | "">("");
  const [kind, setKind] = useState<SupplierReturnKind | "">("");
  const [supplierId, setSupplierId] = useState("");
  const term = useDebounced(search.trim());
  const filters = { search: term || undefined, status: status || undefined, kind: kind || undefined, supplierId: supplierId || undefined };
  const list = usePagedList(["supplier-returns", "list", filters], (cursor) => listSupplierReturns({ ...filters, cursor }));
  const filtered = !!(term || status || kind || supplierId);

  return (
    <div className="max-w-5xl space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">Devoluções a fornecedores</h1>
          <p className="text-sm text-muted-foreground">
            O que segue para os fornecedores, por defeito, troca ou reparação. O stock sai no envio; ao fechar, o que volta (trocado, reparado ou recusado) dá entrada.
          </p>
        </div>
        {canWrite && <Button onClick={() => setCreating(true)}>Nova devolução</Button>}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Pesquisar devoluções a fornecedores" placeholder="Código, RMA, fornecedor ou motivo..." value={search} onChange={(e) => setSearch(e.target.value)} className="w-72" />
        <Select aria-label="Estado" value={status} onChange={(e) => setStatus(e.target.value as SupplierReturnStatus | "")} className="w-36">
          <option value="">Todas</option>
          {(Object.keys(SUPPLIER_RETURN_STATUS) as SupplierReturnStatus[]).map((s) => (
            <option key={s} value={s}>
              {SUPPLIER_RETURN_STATUS[s].label}
            </option>
          ))}
        </Select>
        <Select aria-label="Tipo" value={kind} onChange={(e) => setKind(e.target.value as SupplierReturnKind | "")} className="w-40">
          <option value="">Todos os tipos</option>
          {(Object.keys(SUPPLIER_RETURN_KIND) as SupplierReturnKind[]).map((k) => (
            <option key={k} value={k}>
              {SUPPLIER_RETURN_KIND[k]}
            </option>
          ))}
        </Select>
        <CompanyPicker aria-label="Fornecedor" suppliersOnly value={supplierId} onChange={setSupplierId} emptyLabel="Todos os fornecedores" className="w-56" />
      </div>

      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            <th className="py-1 pr-2 font-medium">Devolução</th>
            <th className="py-1 pr-2 font-medium">Fornecedor</th>
            <th className="py-1 pr-2 font-medium">Tipo</th>
            <th className="py-1 pr-2 font-medium">Motivo</th>
            <th className="py-1 pr-2 font-medium">RMA</th>
            <th className="py-1 pr-2 text-right font-medium">Quantidade</th>
            <th className="py-1 font-medium">Estado</th>
          </tr>
        </thead>
        <tbody>
          {list.items.map((r) => (
            <tr key={r.id} className="border-t border-border align-top">
              <td className="py-2 pr-2">
                <Link to={`/devolucoes-fornecedor/${r.id}`} className="font-mono font-medium text-primary hover:underline">
                  {r.code}
                </Link>
                <div className="text-xs text-muted-foreground">{day(r.createdAt)}</div>
              </td>
              <td className="py-2 pr-2">
                <Link to={`/empresas/${r.supplier.id}`} className="hover:underline">
                  {r.supplier.name}
                </Link>
              </td>
              <td className="py-2 pr-2">{SUPPLIER_RETURN_KIND[r.kind]}</td>
              <td className="max-w-xs truncate py-2 pr-2">{r.reason}</td>
              <td className="whitespace-nowrap py-2 pr-2 font-mono text-xs">{r.rmaNumber ?? "—"}</td>
              <td className="py-2 pr-2 text-right tabular-nums">
                {qty(r.quantity)}
                <div className="text-xs text-muted-foreground">{r.lineCount === 1 ? "1 linha" : `${r.lineCount} linhas`}</div>
              </td>
              <td className="py-2">
                <SupplierReturnStatusBadge status={r.status} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.items.length === 0 && !list.isLoading && <p className="text-sm text-muted-foreground">{filtered ? "Nenhuma devolução encontrada." : "Ainda não há devoluções a fornecedores."}</p>}
      <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["devolução", "devoluções"]} />
      {creating && <NewSupplierReturnDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
