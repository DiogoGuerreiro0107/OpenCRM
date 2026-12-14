import { useEffect, useState } from "react";
import type { CustomFieldEntityType, FieldKind, FieldRules, FieldRulesTryResult } from "@opencrm/shared-types";
import { tryFieldRules } from "@/lib/field-rules-api";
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

/**
 * «Experimentar» (Fase F1): mostra o que fica gravado (ou porque é recusado) com as regras que estão no ecrã, antes de
 * as gravar. Precisa de um campo que já exista (de base, ou personalizado já criado).
 */
export function FieldRulesTry({ entityType, field, kind, rules }: { entityType: CustomFieldEntityType; field: string; kind: FieldKind; rules: FieldRules }) {
  const [text, setText] = useState("");
  const [result, setResult] = useState<FieldRulesTryResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const rulesKey = JSON.stringify(rules);
  useEffect(() => {
    if (text === "") {
      setResult(null);
      setFailure(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      tryFieldRules({ entityType, field, rules, value: input(kind, text) })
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
  }, [text, rulesKey, entityType, field, kind]);

  const type = kind === "DATETIME" ? "datetime-local" : kind === "DATE" ? "date" : "text";
  return (
    <div className="space-y-1 rounded-md border border-dashed border-border p-3">
      <Label htmlFor={`try-${field}`}>Experimentar</Label>
      <Input id={`try-${field}`} type={type} value={text} placeholder="Escreve um valor para ver como fica" onChange={(e) => setText(e.target.value)} />
      <p className="min-h-5 text-sm" aria-live="polite">
        {failure && <span className="text-red-600">{failure}</span>}
        {result?.error && <span className="text-red-600">Recusado: {result.error}</span>}
        {result && !result.error && <span className="text-muted-foreground">Fica: {shown(kind, result.value)}</span>}
      </p>
    </div>
  );
}
