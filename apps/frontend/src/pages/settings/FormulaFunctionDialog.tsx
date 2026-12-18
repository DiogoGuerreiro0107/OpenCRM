import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TYPE_LABELS, USER_TYPES, type FormulaType } from "@opencrm/formulas";
import type {
  FormulaFunction,
  FormulaFunctionComputedField,
  FormulaFunctionInput,
  FormulaFunctionTryResult,
  FormulaFunctionUpdateResult,
  FormulaValueType,
} from "@opencrm/shared-types";
import { createFormulaFunction, recomputeFormulaFunction, tryFormulaFunction, updateFormulaFunction } from "@/lib/formula-functions-api";
import { FormulaInput } from "@/components/field-rules/FormulaInput";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { errorMessage } from "@/lib/errors";

interface Props {
  fn: FormulaFunction | null;
  onClose: () => void;
}

type Param = { key: number; name: string; type: FormulaValueType };

let nextKey = 1;
const withKey = (p: { name: string; type: FormulaValueType }): Param => ({ key: nextKey++, ...p });
const MAX_PARAMS = 10;

/** A chamada para experimentar: o nome e um lugar por parâmetro (`PRECO_COM_IVA(; )`). */
const sampleCall = (name: string, params: Param[]) => `${name || "NOME"}(${params.map(() => "").join("; ")})`;

/**
 * Criar ou editar uma função do utilizador (Fase F3a): nome (só ao criar), parâmetros com tipo, tipo do resultado,
 * corpo (o editor de fórmulas completa os parâmetros e as funções), descrição e exemplo; «Experimentar» avalia uma
 * chamada no servidor com a função como está no diálogo. Depois de mudar uma função usada por calculados, oferece
 * recalculá-los.
 */
export function FormulaFunctionDialog({ fn, onClose }: Props) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(fn?.name ?? "");
  const [params, setParams] = useState<Param[]>(() => (fn?.params ?? []).map(withKey));
  const [returns, setReturns] = useState<FormulaValueType>(fn?.returns ?? "number");
  const [body, setBody] = useState(fn?.body ?? "");
  const [description, setDescription] = useState(fn?.description ?? "");
  const [example, setExample] = useState(fn?.example ?? "");
  const [call, setCall] = useState(() => (fn ? sampleCall(fn.name, (fn.params ?? []).map(withKey)) : ""));
  const [tried, setTried] = useState<FormulaFunctionTryResult | null>(null);
  // Depois de gravar uma mudança: os calculados que usam a função (a oferta de os recalcular).
  const [saved, setSaved] = useState<{ id: string; fields: FormulaFunctionComputedField[] } | null>(null);

  const input = (): FormulaFunctionInput & { name: string } => ({
    name: name.trim().toUpperCase(),
    params: params.map((p) => ({ name: p.name.trim(), type: p.type })),
    returns,
    description: description.trim(),
    example: example.trim() || null,
    body: body.trim(),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["formula-functions"] });

  const save = useMutation({
    mutationFn: (): Promise<FormulaFunction | FormulaFunctionUpdateResult> => (fn ? updateFormulaFunction(fn.id, input()) : createFormulaFunction(input())),
    onSuccess: (result) => {
      invalidate();
      const fields = (result as Partial<FormulaFunctionUpdateResult>).computedFields ?? [];
      if (fields.length > 0) setSaved({ id: result.id, fields });
      else onClose();
    },
  });
  const tryIt = useMutation({
    mutationFn: () => tryFormulaFunction({ formula: call, draft: input(), id: fn?.id }),
    onSuccess: setTried,
    onError: () => setTried(null),
  });
  const recompute = useMutation({
    mutationFn: () => recomputeFormulaFunction(saved!.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["field-rule-runs"] });
      onClose();
    },
  });

  const setParam = (key: number, patch: Partial<Param>) => setParams((list) => list.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  const move = (index: number, delta: number) =>
    setParams((list) => {
      const next = [...list];
      const [item] = next.splice(index, 1);
      next.splice(index + delta, 0, item);
      return next;
    });

  const typeOptions = USER_TYPES.map((t) => (
    <option key={t} value={t}>
      {TYPE_LABELS[t]}
    </option>
  ));
  const bodyParams = params.map((p) => ({ name: p.name, type: p.type as FormulaType }));

  if (saved) {
    return (
      <Dialog open onClose={onClose} className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Função {name.toUpperCase()} gravada</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <p>
            {saved.fields.length === 1 ? "Há um campo calculado que a usa" : `Há ${saved.fields.length} campos calculados que a usam`} (direta ou indiretamente). Os
            valores guardados continuam calculados com a versão anterior até se recalcularem:
          </p>
          <ul className="list-disc pl-5">
            {saved.fields.map((f) => (
              <li key={f.field}>
                {f.entityLabel} › {f.label}
              </li>
            ))}
          </ul>
          {recompute.isError && <p className="text-red-600">{errorMessage(recompute.error, "Não foi possível recalcular.")}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Agora não
            </Button>
            <Button type="button" onClick={() => recompute.mutate()} disabled={recompute.isPending}>
              {recompute.isPending ? "A começar…" : "Recalcular os campos que a usam"}
            </Button>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog open onClose={onClose} className="max-w-2xl">
      <DialogHeader>
        <DialogTitle>{fn ? `Editar a função ${fn.name}` : "Nova função"}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="fn-name">Nome *</Label>
            <Input
              id="fn-name"
              value={name}
              onChange={(e) => setName(e.target.value.toUpperCase())}
              disabled={Boolean(fn)}
              placeholder="PRECO_COM_IVA"
              aria-describedby="fn-name-help"
              className="font-mono"
              required
            />
            <p id="fn-name-help" className="text-xs text-muted-foreground">
              {fn ? "O nome não muda (partia as fórmulas que a usam)." : "Letras sem acentos, algarismos e _. Não muda depois de criada."}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="fn-returns">Dá *</Label>
            <Select id="fn-returns" value={returns} onChange={(e) => setReturns(e.target.value as FormulaValueType)}>
              {typeOptions}
            </Select>
          </div>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Parâmetros</legend>
          {params.length === 0 && <p className="text-xs text-muted-foreground">Sem parâmetros.</p>}
          {params.map((p, i) => (
            <div key={p.key} className="flex items-center gap-2">
              <Input
                aria-label={`Nome do parâmetro ${i + 1}`}
                value={p.name}
                onChange={(e) => setParam(p.key, { name: e.target.value.toLowerCase() })}
                placeholder="preco"
                className="font-mono"
              />
              <Select aria-label={`Tipo do parâmetro ${i + 1}`} value={p.type} onChange={(e) => setParam(p.key, { type: e.target.value as FormulaValueType })} className="w-40 shrink-0">
                {typeOptions}
              </Select>
              <Button type="button" variant="outline" size="sm" aria-label={`Subir o parâmetro ${i + 1}`} disabled={i === 0} onClick={() => move(i, -1)}>
                ↑
              </Button>
              <Button type="button" variant="outline" size="sm" aria-label={`Descer o parâmetro ${i + 1}`} disabled={i === params.length - 1} onClick={() => move(i, 1)}>
                ↓
              </Button>
              <Button type="button" variant="outline" size="sm" aria-label={`Tirar o parâmetro ${i + 1}`} onClick={() => setParams((list) => list.filter((x) => x.key !== p.key))}>
                Tirar
              </Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" disabled={params.length >= MAX_PARAMS} onClick={() => setParams((list) => [...list, withKey({ name: "", type: "number" })])}>
            Acrescentar parâmetro
          </Button>
        </fieldset>

        <div className="space-y-2">
          <Label htmlFor="fn-body">Fórmula *</Label>
          <FormulaInput
            id="fn-body"
            value={body}
            onChange={setBody}
            valueKind={null}
            expect={returns === "any" ? "any" : (returns as FormulaType)}
            params={bodyParams}
            exclude={fn?.name}
            placeholder="ARREDONDAR(preco * (1 + taxa); 2)"
            aria-describedby="fn-body-help"
          />
          <p id="fn-body-help" className="text-xs text-muted-foreground">
            Os parâmetros escrevem-se pelo nome, sem chavetas. A função só lê os parâmetros (não lê campos) e pode chamar as outras funções.
          </p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="fn-description">Descrição *</Label>
          <Input id="fn-description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="fn-example">Exemplo</Label>
          <Input id="fn-example" value={example} onChange={(e) => setExample(e.target.value)} maxLength={200} placeholder="PRECO_COM_IVA(100; 0,23) → 123" className="font-mono" />
        </div>

        <section className="space-y-2 rounded-md border border-border p-3" aria-labelledby="fn-try-title">
          <h3 id="fn-try-title" className="text-sm font-medium">
            Experimentar
          </h3>
          <div className="flex gap-2">
            <Input
              aria-label="Chamada a experimentar"
              value={call}
              onChange={(e) => setCall(e.target.value)}
              onFocus={() => {
                if (!call) setCall(sampleCall(name.trim().toUpperCase(), params));
              }}
              placeholder={sampleCall(name.trim().toUpperCase(), params)}
              className="font-mono"
            />
            <Button type="button" variant="outline" onClick={() => tryIt.mutate()} disabled={tryIt.isPending || !call.trim()}>
              Experimentar
            </Button>
          </div>
          <div aria-live="polite" className="text-sm">
            {tryIt.isError && <p className="text-red-600">{errorMessage(tryIt.error, "Não foi possível experimentar.")}</p>}
            {tried?.ok === true && (
              <p>
                Dá <span className="font-mono font-semibold">{tried.value === "" ? "(vazio)" : tried.value}</span>
              </p>
            )}
            {tried?.ok === false && <p className="text-red-600">{tried.error}</p>}
          </div>
        </section>

        {save.isError && <p className="text-sm text-red-600">{errorMessage(save.error, "Não foi possível gravar a função.")}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={save.isPending || !name.trim() || !body.trim() || !description.trim()}>
            {save.isPending ? "A gravar…" : "Gravar"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
