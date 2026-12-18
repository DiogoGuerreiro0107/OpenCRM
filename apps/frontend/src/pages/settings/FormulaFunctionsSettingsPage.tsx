import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { signature, type FunctionDef } from "@opencrm/formulas";
import type { FormulaFunction, FormulaFunctionUsage } from "@opencrm/shared-types";
import { CATEGORY_ORDER, deleteFormulaFunction, formulaFunctionUsage, listFormulaFunctions, useFormulaFunctions, useUnavailableFunctions } from "@/lib/formula-functions-api";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { errorMessage } from "@/lib/errors";
import { FormulaFunctionDialog } from "./FormulaFunctionDialog";

const PAGE_SIZE = 20;
const USE_LABELS: Record<string, string> = { transform: "transformar", default: "valor por omissão", compute: "calcular", validate: "validar" };

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/**
 * Configurações › Funções (Fase F3a): o catálogo de todas as funções das fórmulas — as pré-definidas, as das extensões
 * ligadas (F3b) e as do utilizador — com a documentação e onde se usa cada uma. As do utilizador criam-se, editam-se e
 * apagam-se aqui (só quando não estão em uso). Lista na página: são cerca de 90 pré-definidas, até 50 por extensão e
 * até 200 do utilizador. Em cima, as funções de extensões que as fórmulas usam e já não estão disponíveis.
 */
export function FormulaFunctionsSettingsPage() {
  const queryClient = useQueryClient();
  const functions = useFormulaFunctions();
  const { data: list, isLoading } = useQuery({ queryKey: ["formula-functions"], queryFn: listFormulaFunctions });
  const { data: usage = {} } = useQuery({ queryKey: ["formula-functions", "usage"], queryFn: formulaFunctionUsage });
  const unavailable = useUnavailableFunctions();
  const [term, setTerm] = useState("");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ fn: FormulaFunction | null } | null>(null);

  const userByName = useMemo(() => new Map((list?.items ?? []).map((f) => [f.name, f])), [list]);
  const t = fold(term.trim());
  const rows = useMemo(() => {
    const all = [...functions.values()];
    // As do utilizador que ficaram fora do catálogo por um erro também aparecem (para se corrigirem).
    for (const f of list?.items ?? []) if (!functions.has(f.name)) all.push({ name: f.name, category: "Do utilizador", params: f.params, returns: f.returns, description: f.description, example: f.example ?? "", impl: () => null });
    return all
      .filter((d) => !category || d.category === category)
      .filter((d) => !t || fold(d.name).includes(t) || fold(d.description).includes(t))
      .sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || a.name.localeCompare(b.name));
  }, [functions, list, category, t]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const shown = rows.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

  const remove = useMutation({
    mutationFn: (id: string) => deleteFormulaFunction(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["formula-functions"] }),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Funções</h1>
        <Button onClick={() => setDialog({ fn: null })}>Nova função</Button>
      </div>
      <p className="text-sm text-muted-foreground">
        As funções que se podem usar nas fórmulas dos campos (Configurações › Campos). As funções do utilizador escrevem-se como uma fórmula que recebe parâmetros,
        por exemplo <span className="font-mono">PRECO_COM_IVA(preco; taxa)</span> = <span className="font-mono">ARREDONDAR(preco * (1 + taxa); 2)</span>, e ficam
        disponíveis em todos os campos de todos os módulos. As extensões instaladas também podem dar funções (com o nome da extensão à frente, por exemplo{" "}
        <span className="font-mono">OLA_MUNDO.SAUDAR</span>).
      </p>

      {unavailable.length > 0 && (
        <section role="alert" className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <h2 className="font-medium">Funções indisponíveis</h2>
          <p>
            Estas funções de extensões são usadas em fórmulas mas já não estão disponíveis (a extensão foi desligada ou já não as tem). As fórmulas que as usam dão erro: liga a
            extensão em Configurações › Módulos e extensões, ou muda as fórmulas.
          </p>
          <ul className="space-y-2">
            {unavailable.map((u) => (
              <li key={u.name}>
                <span className="font-mono font-medium">{u.name}</span>
                <UsageList usage={u.usage} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap gap-2">
        <Input
          aria-label="Pesquisar funções"
          placeholder="Pesquisar pelo nome ou pela descrição"
          value={term}
          onChange={(e) => {
            setTerm(e.target.value);
            setPage(0);
          }}
          className="max-w-sm"
        />
        <Select
          aria-label="Categoria"
          value={category}
          onChange={(e) => {
            setCategory(e.target.value);
            setPage(0);
          }}
          className="w-52"
        >
          <option value="">Todas as categorias</option>
          {CATEGORY_ORDER.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
      </div>

      {remove.isError && <p className="text-sm text-red-600">{errorMessage(remove.error, "Não foi possível apagar a função.")}</p>}

      <div className="overflow-hidden rounded-lg border border-border bg-background">
        {isLoading && <p className="px-4 py-6 text-center text-sm text-muted-foreground">A carregar...</p>}
        {!isLoading && rows.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted-foreground">Nenhuma função encontrada.</p>}
        <ul>
          {shown.map((d) => (
            <FunctionRow
              key={d.name}
              def={d}
              user={userByName.get(d.name)}
              usage={usage[d.name] ?? []}
              open={open === d.name}
              onToggle={() => setOpen((o) => (o === d.name ? null : d.name))}
              onEdit={(fn) => setDialog({ fn })}
              onDelete={(fn) => {
                if (confirm(`Apagar a função ${fn.name}?`)) remove.mutate(fn.id);
              }}
            />
          ))}
        </ul>
      </div>

      {pages > 1 && (
        <nav className="flex items-center justify-between text-sm" aria-label="Páginas">
          <span className="text-muted-foreground">
            {rows.length} funções — página {current + 1} de {pages}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={current === 0} onClick={() => setPage(current - 1)}>
              Anterior
            </Button>
            <Button variant="outline" size="sm" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
              Seguinte
            </Button>
          </div>
        </nav>
      )}

      {dialog && <FormulaFunctionDialog fn={dialog.fn} onClose={() => setDialog(null)} />}
    </div>
  );
}

function FunctionRow({
  def,
  user,
  usage,
  open,
  onToggle,
  onEdit,
  onDelete,
}: {
  def: FunctionDef;
  user?: FormulaFunction;
  usage: FormulaFunctionUsage[];
  open: boolean;
  onToggle: () => void;
  onEdit: (fn: FormulaFunction) => void;
  onDelete: (fn: FormulaFunction) => void;
}) {
  const usageId = `usage-${def.name}`;
  return (
    <li className="space-y-1 border-b border-border px-4 py-3 last:border-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-medium">{signature(def)}</span>
            <Badge>{def.category}</Badge>
            {def.sourceLabel && <Badge title={`Extensão ${def.source}`}>{def.sourceLabel}</Badge>}
            {def.volatile && <Badge title="O resultado depende do momento: os campos calculados com ela recalculam-se todas as noites">muda com o tempo</Badge>}
            {user?.error && <Badge className="border-red-200 bg-red-100 text-red-800">com erro</Badge>}
          </p>
          <p className="text-sm text-muted-foreground">{def.description}</p>
          {def.example && <p className="font-mono text-xs text-muted-foreground">{def.example}</p>}
          {user && (
            <p className="font-mono text-xs">
              = {user.body}
            </p>
          )}
          {user?.error && <p className="text-xs text-red-600">{user.error}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="outline" size="sm" aria-expanded={open} aria-controls={usageId} onClick={onToggle} disabled={usage.length === 0}>
            {usage.length === 0 ? "Não usada" : `Usada em ${usage.length}`}
          </Button>
          {user && (
            <>
              <Button variant="outline" size="sm" onClick={() => onEdit(user)}>
                Editar
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => onDelete(user)}
                disabled={usage.length > 0}
                title={usage.length > 0 ? "Está em uso: tira-a primeiro das fórmulas que a usam" : undefined}
              >
                Apagar
              </Button>
            </>
          )}
        </div>
      </div>
      {open && usage.length > 0 && <UsageList id={usageId} usage={usage} />}
    </li>
  );
}

/** Onde se usa uma função: os campos (com a ligação) e as funções do utilizador. */
function UsageList({ usage, id }: { usage: FormulaFunctionUsage[]; id?: string }) {
  return (
    <ul id={id} className="list-disc space-y-0.5 pl-5 text-sm">
      {usage.map((u, i) =>
        u.kind === "function" ? (
          <li key={`f:${u.name}:${i}`}>
            Na função <span className="font-mono">{u.name}</span>
          </li>
        ) : (
          <li key={`c:${u.entityType}:${u.field}`}>
            <Link
              className="text-primary hover:underline"
              to={`/configuracoes/campos-personalizados?${new URLSearchParams(u.entityType === "COMPANY" ? {} : u.scopeId ? { entidade: u.entityType, ambito: u.scopeId } : { entidade: u.entityType }).toString()}`}
            >
              {u.entityLabel} › {u.label}
            </Link>{" "}
            <span className="text-muted-foreground">({u.uses.map((x) => USE_LABELS[x]).join(", ")})</span>
          </li>
        ),
      )}
    </ul>
  );
}
