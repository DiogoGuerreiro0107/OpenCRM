import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { DuplicateComparison, DuplicateType, MergeResult } from "@opencrm/shared-types";
import { compareDuplicates, mergeDuplicates } from "@/lib/duplicates-api";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/** Avisos por campo (o que o servidor faz sozinho). */
const HINTS: Record<string, string> = {
  notes: "Juntam-se todas, a não ser que escolhas uma.",
  isSupplier: "Fica «Sim» se algum for fornecedor: as compras passam para o que fica.",
};

type Field = DuplicateComparison["fields"][number];

/**
 * O valor que fica em cada campo, como o servidor o decide: o escolhido; sem escolha, o do registo que fica ou, se
 * estiver vazio, o primeiro preenchido dos outros. Os campos que se juntam (observações) não têm escolha por omissão.
 */
function chosenFor(field: Field, targetId: string, included: string[], choices: Record<string, string>): string | null {
  if (choices[field.key] && included.includes(choices[field.key])) return choices[field.key];
  if (field.joined) return null;
  const target = field.values.find((v) => v.id === targetId);
  if (target?.display !== null && target?.display !== undefined) return targetId;
  return field.values.find((v) => v.id !== targetId && included.includes(v.id) && v.display !== null)?.id ?? targetId;
}

/**
 * Comparar e juntar (Fase 9k2): os registos lado a lado; escolhe-se o que fica, os que entram e, em cada campo que
 * difere, de qual vem o valor. Juntar pede confirmação: não se desfaz.
 */
export function MergeDialog({ type, ids, noun, onClose, onMerged }: { type: DuplicateType; ids: string[]; noun: [string, string]; onClose: () => void; onMerged: (r: MergeResult, name: string) => void }) {
  const compare = useQuery({ queryKey: ["duplicates", type, "compare", ids], queryFn: () => compareDuplicates(type, ids) });
  const [targetId, setTargetId] = useState(ids[0]);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [showAll, setShowAll] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const data = compare.data;
  const included = useMemo(() => ids.filter((id) => id === targetId || !excluded.includes(id)), [ids, targetId, excluded]);
  const sources = included.filter((id) => id !== targetId);
  const records = data?.records ?? [];
  const target = records.find((r) => r.id === targetId);

  const merge = useMutation({
    mutationFn: () => {
      const values: Record<string, string> = {};
      for (const f of data!.fields) {
        const from = chosenFor(f, targetId, included, choices);
        // Envia o que se vê: o servidor decidiria o mesmo, mas assim não há surpresas.
        if (from && (f.differs || choices[f.key])) values[f.key] = from;
      }
      return mergeDuplicates(type, { targetId, sourceIds: sources, values });
    },
    onSuccess: (r) => onMerged(r, target?.name ?? ""),
  });

  const fields = (data?.fields ?? []).filter((f) => showAll || f.values.filter((v) => included.includes(v.id)).some((v, _, all) => v.display !== all[0].display));

  return (
    <Dialog open onClose={onClose} className="max-w-6xl">
      <DialogHeader>
        <DialogTitle>Comparar e juntar</DialogTitle>
        <p className="text-sm text-muted-foreground">
          Escolhe o registo que fica e, em cada campo que difere, de qual vem o valor. Tudo o que está ligado aos outros (negócios, tarefas, a timeline...) passa para o que fica, e os outros
          desaparecem.
        </p>
      </DialogHeader>

      {compare.isLoading && <p className="text-sm text-muted-foreground">A carregar...</p>}
      {compare.isError && <p className="text-sm text-red-600">{errorMessage(compare.error, "Não foi possível comparar os registos.")}</p>}

      {data && (
        <div className="space-y-4">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="align-top">
                  <th className="w-44 pb-2" />
                  {records.map((r) => {
                    const isTarget = r.id === targetId;
                    const out = !included.includes(r.id);
                    return (
                      <th key={r.id} className={cn("min-w-48 px-2 pb-2 text-left font-normal", out && "opacity-50")}>
                        <div className="font-semibold">{r.name}</div>
                        <div className="text-xs text-muted-foreground">criado a {r.createdAt.slice(0, 10)}</div>
                        <label className="mt-1 flex items-center gap-1.5 text-xs">
                          <input
                            type="radio"
                            name="merge-target"
                            checked={isTarget}
                            onChange={() => {
                              setTargetId(r.id);
                              setExcluded((e) => e.filter((x) => x !== r.id));
                              setConfirming(false);
                            }}
                          />
                          Fica este
                        </label>
                        {!isTarget && records.length > 2 && (
                          <label className="flex items-center gap-1.5 text-xs">
                            <input
                              type="checkbox"
                              checked={!out}
                              onChange={(e) => {
                                setExcluded((x) => (e.target.checked ? x.filter((id) => id !== r.id) : [...x, r.id]));
                                setConfirming(false);
                              }}
                            />
                            Juntar este
                          </label>
                        )}
                        <div className="mt-1 text-xs text-muted-foreground">{r.linked.length ? r.linked.join(", ") : "Nada ligado"}</div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {fields.map((f) => {
                  const from = chosenFor(f, targetId, included, choices);
                  return (
                    <tr key={f.key} className="border-t border-border align-top">
                      <td className="py-1.5 pr-2">
                        <div className="font-medium">{f.label}</div>
                        {HINTS[f.key] && <div className="text-xs text-muted-foreground">{HINTS[f.key]}</div>}
                      </td>
                      {f.values.map((v) => {
                        const out = !included.includes(v.id);
                        const selected = from === v.id || (from === null && f.joined && v.display !== null && !out);
                        return (
                          <td key={v.id} className={cn("px-2 py-1.5", out && "opacity-50")}>
                            <label className={cn("flex cursor-pointer items-start gap-1.5 rounded px-1 py-0.5", selected && "bg-primary/10")}>
                              <input
                                type="radio"
                                name={`field-${f.key}`}
                                className="mt-1"
                                disabled={out}
                                checked={from === v.id}
                                onChange={() => {
                                  setChoices((c) => ({ ...c, [f.key]: v.id }));
                                  setConfirming(false);
                                }}
                              />
                              <span className={cn("whitespace-pre-line break-words", v.display === null && "text-muted-foreground")}>{v.display ?? "(vazio)"}</span>
                            </label>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
                {fields.length === 0 && (
                  <tr>
                    <td colSpan={records.length + 1} className="py-2 text-muted-foreground">
                      Os campos são iguais em todos.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
            Mostrar também os campos iguais
          </label>

          {merge.isError && <p className="text-sm text-red-600">{errorMessage(merge.error, "Não foi possível juntar.")}</p>}
          {confirming ? (
            <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
              <p>
                {sources.length === 1 ? "O outro registo desaparece" : `Os outros ${sources.length} registos desaparecem`} e tudo o que estava ligado passa para «{target?.name}». <strong>Não se desfaz.</strong>
              </p>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setConfirming(false)} disabled={merge.isPending}>
                  Voltar
                </Button>
                <Button onClick={() => merge.mutate()} disabled={merge.isPending}>
                  {merge.isPending ? "A juntar..." : "Sim, juntar"}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={onClose}>
                Cancelar
              </Button>
              <Button onClick={() => setConfirming(true)} disabled={sources.length === 0}>
                Juntar {sources.length + 1} {noun[1]}
              </Button>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
