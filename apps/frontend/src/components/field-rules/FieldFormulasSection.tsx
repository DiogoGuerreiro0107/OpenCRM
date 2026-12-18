import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { TRANSFORM_KEYS, rulesToTransformFormula, typeOfKind, type EasyTransforms } from "@opencrm/formulas";
import type { CustomFieldEntityType, FieldKind, FieldRules } from "@opencrm/shared-types";
import { getFormulaContext } from "@/lib/field-rules-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FormulaInput } from "./FormulaInput";

/** Onde estão as regras: para saber que campos as fórmulas podem ler. */
export interface FormulaTarget {
  entityType: CustomFieldEntityType;
  /** O campo (`key` de base ou `custom:<id>`); sem ele, um personalizado ainda por criar. */
  field?: string;
  scopeId?: string;
}

/** Os campos personalizados podem ser calculados (Fase F2b); os de base não. */
export const canCompute = (target: FormulaTarget) => !target.field || target.field.startsWith("custom:");

/** As transformações do modo fácil que estão ligadas. */
export const easyTransforms = (rules: FieldRules) => TRANSFORM_KEYS.filter((k) => rules[k as keyof FieldRules] !== undefined);

/**
 * «Fórmulas (avançado)» nas regras de um campo (Fase F2a): transformar, valor por omissão e validar. A fórmula de
 * transformar substitui as transformações do modo fácil («Ver como fórmula» mostra a equivalente e «Passar a fórmula»
 * troca uma pela outra); a do valor por omissão substitui o valor fixo.
 */
export function FieldFormulasSection({
  kind,
  value,
  onChange,
  baseRequired,
  target,
  idPrefix,
}: {
  kind: FieldKind;
  value: FieldRules;
  onChange: (rules: FieldRules) => void;
  baseRequired?: boolean;
  target: FormulaTarget;
  idPrefix: string;
}) {
  const context = useQuery({
    queryKey: ["formula-context", target.entityType, target.field ?? "", target.scopeId ?? ""],
    queryFn: () => getFormulaContext(target.entityType, target.field, target.scopeId),
    staleTime: 30_000,
  });
  const hasFormula = Boolean(value.transformFormula || value.defaultFormula || value.validateFormula || value.computeFormula);
  const computed = Boolean(value.computeFormula);
  const computable = canCompute(target);
  const [open, setOpen] = useState(hasFormula);
  const [showEquivalent, setShowEquivalent] = useState(false);

  function set(key: "transformFormula" | "defaultFormula" | "validateFormula" | "validateMessage" | "computeFormula", text: string) {
    const next: FieldRules = { ...value };
    if (text.trim() === "") delete next[key];
    else next[key] = text;
    onChange(next);
  }

  const easy = easyTransforms(value);
  const equivalent = easy.length > 0 ? rulesToTransformFormula(kind, value as EasyTransforms) : null;
  function toFormula() {
    if (!equivalent) return;
    const next: FieldRules = { ...value, transformFormula: equivalent };
    for (const k of TRANSFORM_KEYS) delete next[k as keyof FieldRules];
    onChange(next);
    setShowEquivalent(false);
  }

  const wanted = typeOfKind(kind);
  const fields = context.data?.fields;
  const self = context.data?.self;
  const id = (name: string) => `${idPrefix}-${name}`;

  return (
    <div className="rounded-md border border-border">
      <button type="button" className="flex w-full items-center justify-between px-3 py-2 text-sm font-medium" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span>Fórmulas (avançado){hasFormula && <span className="ml-2 text-xs font-normal text-muted-foreground">em uso</span>}</span>
        <span aria-hidden>{open ? "−" : "+"}</span>
      </button>
      {open && (
        <div className="space-y-4 border-t border-border p-3">
          <p className="text-xs text-muted-foreground">
            Como no Excel: <span className="font-mono">;</span> entre os argumentos, vírgula decimal, textos entre aspas, os campos entre chavetas (
            <span className="font-mono">{"{nif}"}</span>) e <span className="font-mono">VALOR</span> para o valor deste campo.
            {self && (
              <>
                {" "}
                Este campo chama-se <span className="font-mono">{`{${self}}`}</span> nas fórmulas dos outros.
              </>
            )}
          </p>
          {context.isError && <p className="text-xs text-amber-700">Não foi possível obter os campos: só se verifica a escrita das fórmulas (o servidor verifica tudo ao gravar).</p>}

          {computable && (
            <div className="space-y-1">
              <Label htmlFor={id("computeFormula")}>Calcular (o campo deixa de se escrever)</Label>
              <FormulaInput
                id={id("computeFormula")}
                value={value.computeFormula ?? ""}
                onChange={(t) => set("computeFormula", t)}
                fields={fields}
                self={self}
                valueKind={null}
                expect={wanted}
                placeholder={kind === "TEXT" ? 'ex.: {nome} & " (" & {nif} & ")"' : "ex.: {valor} - {custo}"}
              />
              {computed && (
                <p className="text-xs text-muted-foreground">
                  O valor guarda-se e volta a calcular-se quando muda um campo que a fórmula lê; com HOJE() ou AGORA(), também todas as noites. Gravar a fórmula
                  recalcula todos os registos. Só as transformações do modo fácil se juntam (ex.: arredondar). Se a fórmula der erro, o campo fica vazio e mostra o
                  erro.
                </p>
              )}
            </div>
          )}

          {!computed && (
            <>
              <div className="space-y-1">
                <Label htmlFor={id("transformFormula")}>Transformar (o que fica gravado)</Label>
                {easy.length > 0 && !value.transformFormula ? (
                  <div className="space-y-2 rounded-md bg-muted/50 p-2 text-sm">
                    <p className="text-muted-foreground">As transformações do modo fácil estão ligadas. A fórmula de transformar substitui-as: usa uma ou outra.</p>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" variant="outline" size="sm" onClick={() => setShowEquivalent((s) => !s)}>
                        {showEquivalent ? "Esconder a fórmula" : "Ver como fórmula"}
                      </Button>
                      <Button type="button" variant="outline" size="sm" onClick={toFormula} disabled={!equivalent}>
                        Passar a fórmula
                      </Button>
                    </div>
                    {showEquivalent && equivalent && <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded bg-background px-2 py-1 font-mono text-xs">{equivalent}</pre>}
                  </div>
                ) : (
                  <FormulaInput
                    id={id("transformFormula")}
                    value={value.transformFormula ?? ""}
                    onChange={(t) => set("transformFormula", t)}
                    fields={fields}
                    self={self}
                    valueKind={kind}
                    expect={wanted}
                    placeholder={kind === "TEXT" ? "ex.: NOME_EMPRESA(APARAR(VALOR))" : "ex.: ARREDONDAR(VALOR; 2)"}
                  />
                )}
              </div>

              {!baseRequired && (
                <div className="space-y-1">
                  <Label htmlFor={id("defaultFormula")}>Valor por omissão (ao criar, se vier vazio)</Label>
                  {value.default !== undefined ? (
                    <p className="text-sm text-muted-foreground">Este campo tem um valor por omissão fixo. Para o calcular por fórmula, tira primeiro o valor fixo.</p>
                  ) : (
                    <FormulaInput
                      id={id("defaultFormula")}
                      value={value.defaultFormula ?? ""}
                      onChange={(t) => set("defaultFormula", t)}
                      fields={fields}
                      self={self}
                      valueKind={null}
                      expect={wanted}
                      placeholder={kind === "DATE" || kind === "DATETIME" ? "ex.: SOMAR_DIAS_UTEIS(HOJE(); 2)" : 'ex.: "Cliente " & {nome}'}
                    />
                  )}
                </div>
              )}

              <div className="space-y-1">
                <Label htmlFor={id("validateFormula")}>Validar (VERDADEIRO aceita; FALSO recusa com a mensagem)</Label>
                <FormulaInput
                  id={id("validateFormula")}
                  value={value.validateFormula ?? ""}
                  onChange={(t) => set("validateFormula", t)}
                  fields={fields}
                  self={self}
                  valueKind={kind}
                  expect="boolean"
                  placeholder='ex.: OU(VAZIO(VALOR); {pais} <> "Portugal"; CODIGO_POSTAL_VALIDO(VALOR))'
                />
                {(value.validateFormula || value.validateMessage) && (
                  <div className="space-y-1 pt-1">
                    <Label htmlFor={id("validateMessage")}>Mensagem quando a validação falha</Label>
                    <Input id={id("validateMessage")} maxLength={200} value={value.validateMessage ?? ""} placeholder="ex.: em Portugal, o código postal é 0000-000" onChange={(e) => set("validateMessage", e.target.value)} />
                    {value.validateFormula && !value.validateMessage?.trim() && <p className="text-xs text-red-600">A validação por fórmula precisa da mensagem.</p>}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
