import { useEffect, useState } from "react";
import type { CustomFieldEntityType, FieldKind, FieldRules, FieldRulesTryResult, FormulaRecordOption } from "@opencrm/shared-types";
import { searchFormulaRecords, tryFieldRules } from "@/lib/field-rules-api";
import { RecordPicker } from "@/components/RecordPicker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/errors";

/** O valor como o servidor o devolve, para mostrar. */
function shown(kind: FieldKind, value: unknown): string {
  if (value === null || value === undefined || value === "") return "(vazio)";
  if (kind === "DATETIME" && typeof value === "string") return new Date(value).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" });
  if (kind === "DATE" && typeof value === "string") return new Date(value).toLocaleDateString("pt-PT", { timeZone: "UTC" });
  if ((kind === "NUMBER" || kind === "CURRENCY") && value !== null) return String(value).replace(".", ",");
  if (Array.isArray(value)) return value.join(", ");
  return `«${String(value)}»`;
}

/** O que se escreveu → o que se manda ao servidor. */
function input(kind: FieldKind, text: string): unknown {
  if (text === "") return null;
  if (kind === "NUMBER" || kind === "CURRENCY") {
    const n = Number(text.trim().replace(",", "."));
    return Number.isFinite(n) ? n : text;
  }
  if (kind === "DATETIME") return new Date(text).toISOString();
  if (kind === "DATE") return text;
  return text;
}

/** As regras têm fórmulas (que podem ler outros campos ou dar um valor por omissão). */
const usesFormulas = (rules: FieldRules) => Boolean(rules.transformFormula || rules.defaultFormula || rules.validateFormula || rules.computeFormula);

/**
 * «Experimentar» (Fase F1): mostra o que fica gravado (ou porque é recusado) com as regras que estão no ecrã, antes de
 * as gravar. Precisa de um campo que já exista (de base, ou personalizado já criado). Com fórmulas (Fase F2a), pode-se
 * escolher um registo: as fórmulas leem os campos dele (sem registo, os outros campos estão vazios).
 */
export function FieldRulesTry({ entityType, field, kind, rules }: { entityType: CustomFieldEntityType; field: string; kind: FieldKind; rules: FieldRules }) {
  const [text, setText] = useState("");
  const [entityId, setEntityId] = useState("");
  const formulas = usesFormulas(rules);
  // Um calculado (Fase F2b) não se escreve: experimenta-se só com o registo.
  const computed = Boolean(rules.computeFormula);
  // O valor por omissão vê-se com o valor vazio: com uma fórmula de omissão, experimenta-se mesmo sem texto.
  const tryEmpty = computed || Boolean(rules.defaultFormula || rules.default !== undefined);
  const [result, setResult] = useState<FieldRulesTryResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const rulesKey = JSON.stringify(rules);
  useEffect(() => {
    if (text === "" && !tryEmpty) {
      setResult(null);
      setFailure(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      tryFieldRules({ entityType, field, rules, value: input(kind, text), entityId: formulas && entityId ? entityId : undefined })
        .then((r) => {
          if (cancelled) return;
          setResult(r);
          setFailure(null);
        })
        .catch((err) => {
          if (cancelled) return;
          setResult(null);
          setFailure(errorMessage(err, "Não foi possível experimentar estas regras."));
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // As regras entram pela chave (o objeto muda a cada render).
  }, [text, rulesKey, entityType, field, kind, entityId, formulas, tryEmpty]);

  const type = kind === "DATETIME" ? "datetime-local" : kind === "DATE" ? "date" : "text";
  return (
    <div className="space-y-1 rounded-md border border-dashed border-border p-3">
      <Label htmlFor={`try-${field}`}>Experimentar</Label>
      {formulas && (
        <div className="space-y-1">
          <Label htmlFor={`try-${field}-record`} className="text-xs font-normal text-muted-foreground">
            Com os campos do registo
          </Label>
          <RecordPicker<FormulaRecordOption>
            id={`try-${field}-record`}
            value={entityId}
            onChange={(id) => setEntityId(id)}
            search={(term) => searchFormulaRecords(entityType, term)}
            queryKey={["formula-records", entityType]}
            getId={(r) => r.id}
            getLabel={(r) => r.label}
            emptyLabel="Nenhum (os outros campos ficam vazios)"
            placeholder="Pesquisar um registo..."
          />
        </div>
      )}
      {!computed && <Input id={`try-${field}`} type={type} value={text} placeholder="Escreve um valor para ver como fica" onChange={(e) => setText(e.target.value)} />}
      <p className="min-h-5 text-sm" aria-live="polite">
        {failure && <span className="text-red-600">{failure}</span>}
        {result?.error && <span className="text-red-600">{computed ? result.error : `Recusado: ${result.error}`}</span>}
        {result && !result.error && (
          <span className="text-muted-foreground">
            {computed ? "Calcula" : "Fica"}: {shown(kind, result.value)}
            {result.defaulted && " (valor por omissão, ao criar)"}
          </span>
        )}
      </p>
    </div>
  );
}
