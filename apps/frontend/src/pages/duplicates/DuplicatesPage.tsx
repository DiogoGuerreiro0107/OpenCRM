import { scrollToTop } from "@/lib/utils";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { DuplicateGroupPage, DuplicateType } from "@opencrm/shared-types";
import { dismissDuplicates, listDuplicates } from "@/lib/duplicates-api";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { useModuleEnabled } from "@/lib/useModules";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { MergeDialog } from "./MergeDialog";

const TYPES: Array<{ type: DuplicateType; param: string; label: string; detail: string; noun: [string, string]; none: string; keys: string }> = [
  { type: "companies", param: "empresas", label: "Empresas", detail: "/empresas", noun: ["empresa", "empresas"], none: "Não há empresas duplicadas.", keys: "o mesmo NIF, nome (sem «Lda», «S.A.»), email ou telefone" },
  { type: "contacts", param: "contactos", label: "Contactos", detail: "/contactos", noun: ["contacto", "contactos"], none: "Não há contactos duplicados.", keys: "o mesmo email, telefone ou telemóvel, ou o mesmo nome na mesma empresa" },
  { type: "leads", param: "leads", label: "Leads", detail: "/leads", noun: ["lead", "leads"], none: "Não há leads duplicadas.", keys: "o mesmo email, telefone ou NIF (as convertidas ficam de fora)" },
];
/** O que se atualiza depois de juntar (os registos ligados mudam de dono). */
const AFTER_MERGE = ["duplicates", "companies", "contacts", "leads", "deals", "tasks", "timeline", "dashboard-summary", "custom-field-values"];

/**
 * Duplicados (Fase 9k2): os grupos de registos que parecem o mesmo (com o motivo), para comparar e juntar ou marcar
 * como «não são duplicados». Só para quem pode escrever no tipo.
 */
export function DuplicatesPage() {
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const leadsOn = useModuleEnabled("leads");
  const allowed: Record<DuplicateType, boolean> = { companies: useCanWrite("companies"), contacts: useCanWrite("contacts"), leads: useCanWrite("leads") && leadsOn };
  const choices = TYPES.filter((t) => allowed[t.type]);
  const current = choices.find((t) => t.param === params.get("tipo")) ?? choices[0];
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const [merging, setMerging] = useState<string[] | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const list = usePagedList(["duplicates", current?.type, term], (cursor) => listDuplicates(current!.type, { search: term, cursor }), { enabled: !!current });
  const total = (list.data?.pages[0] as DuplicateGroupPage | undefined)?.total ?? 0;

  const dismiss = useMutation({
    mutationFn: (ids: string[]) => dismissDuplicates(current!.type, ids),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["duplicates"] }),
  });

  if (!current) return <p className="text-sm text-muted-foreground">Não tens permissão para juntar empresas, contactos nem leads.</p>;

  return (
    <div className="max-w-5xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Duplicados</h1>
        <p className="text-sm text-muted-foreground">Registos que parecem o mesmo: {current.keys}. Compara-os e junta-os num só, ou marca-os como «não são duplicados» para não voltarem a aparecer.</p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="dup-type">Procurar em</Label>
          <Select
            id="dup-type"
            className="w-44"
            value={current.param}
            onChange={(e) => {
              setDone(null);
              setParams({ tipo: e.target.value }, { replace: true });
            }}
          >
            {choices.map((c) => (
              <option key={c.param} value={c.param}>
                {c.label}
              </option>
            ))}
          </Select>
        </div>
        <Input aria-label="Pesquisar nos duplicados" className="max-w-sm" placeholder="Pesquisar por nome, NIF, email, telefone..." value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {done && <p className="rounded-md border border-green-300 bg-green-50 p-3 text-sm">{done}</p>}
      {dismiss.isError && <p className="text-sm text-red-600">{errorMessage(dismiss.error, "Não foi possível marcar.")}</p>}
      {list.isLoading && <p className="text-sm text-muted-foreground">A procurar...</p>}
      {list.isError && <p className="text-sm text-red-600">{errorMessage(list.error, "Não foi possível procurar os duplicados.")}</p>}
      {!list.isLoading && list.items.length === 0 && !list.isError && (
        <p className="text-sm text-muted-foreground">{term ? "Nenhum grupo com esta pesquisa." : current.none}</p>
      )}
      {total > 0 && (
        <p className="text-sm text-muted-foreground">
          {total.toLocaleString("pt-PT")} {total === 1 ? "grupo" : "grupos"}
        </p>
      )}

      <div className="space-y-3">
        {list.items.map((g) => {
          const ids = g.records.map((r) => r.id);
          return (
            <Card key={ids.join(",")}>
              <CardContent className="space-y-2 pt-4">
                <ul className="space-y-1 text-sm">
                  {g.records.map((r) => (
                    <li key={r.id}>
                      <Link to={`${current.detail}${current.type === "leads" ? "" : `/${r.id}`}`} className="font-medium hover:underline">
                        {r.name}
                      </Link>
                      <span className="text-muted-foreground">
                        {r.detail.length ? ` · ${r.detail.join(" · ")}` : ""} · criado a {r.createdAt.slice(0, 10)}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap gap-1.5">
                  {g.reasons.map((r) => (
                    <span key={`${r.kind}:${r.label}`} className="rounded-full bg-muted px-2 py-0.5 text-xs">
                      {r.label}
                    </span>
                  ))}
                </div>
                <div className="flex justify-end gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={dismiss.isPending}
                    onClick={() => {
                      if (confirm(`Marcar ${ids.length === 2 ? "os dois" : `os ${ids.length}`} como «não são duplicados»? Deixam de aparecer juntos aqui.`)) dismiss.mutate(ids);
                    }}
                  >
                    Não são duplicados
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setDone(null);
                      setMerging(ids);
                    }}
                  >
                    Comparar e juntar
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
      <LoadMore shown={list.items.length} hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["grupo", "grupos"]} />

      {merging && (
        <MergeDialog
          type={current.type}
          ids={merging}
          noun={current.noun}
          onClose={() => setMerging(null)}
          onMerged={(r, name) => {
            setMerging(null);
            setDone(`Juntado em «${name}»${r.linked.length ? `: passaram para lá ${r.linked.join(", ")}` : ""}.`);
            for (const key of AFTER_MERGE) queryClient.invalidateQueries({ queryKey: [key] });
            scrollToTop();
          }}
        />
      )}
    </div>
  );
}
