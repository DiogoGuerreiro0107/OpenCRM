import type { FieldKind, FieldRules } from "@opencrm/shared-types";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { FieldFormulasSection, type FormulaTarget } from "./FieldFormulasSection";

/**
 * Editor das regras de um campo (Fase F1): as opções que o tipo do campo aceita. O servidor valida tudo de novo ao
 * gravar; aqui só se oferecem as combinações que fazem sentido.
 */
interface FieldRulesEditorProps {
  kind: FieldKind;
  value: FieldRules;
  onChange: (rules: FieldRules) => void;
  /** Obrigatório de base (campos como o nome): «obrigatório» sempre ligado, sem valor por omissão. */
  baseRequired?: boolean;
  /** Nos personalizados, «obrigatório» é uma propriedade do campo (não aparece aqui). */
  showRequired?: boolean;
  /** Casas decimais da coluna (o máximo que se pode pedir). */
  scale?: number | null;
  storage?: "int" | "float" | "decimal" | null;
  /** Opções das listas (valor por omissão). */
  options?: string[];
  idPrefix?: string;
  /** Onde está o campo: com isto aparece a secção «Fórmulas (avançado)» (Fase F2a). */
  formulas?: FormulaTarget;
}

export const CASE_LABELS: Record<string, string> = {
  TITLE: "Iniciais Maiúsculas",
  COMPANY: "Nome de empresa",
  UPPER: "MAIÚSCULAS",
  LOWER: "minúsculas",
  FIRST: "Só a primeira letra",
  SENTENCES: "Início das frases",
};
export const FORMAT_LABELS: Record<string, string> = {
  NIF: "NIF",
  POSTAL_CODE: "Código postal",
  IBAN: "IBAN",
  PLATE: "Matrícula",
  MASK: "Máscara",
};

/** Texto → número (aceita vírgula decimal); vazio → sem valor. */
const toNumber = (text: string) => {
  const t = text.trim().replace(",", ".");
  if (t === "") return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
};
const numberText = (n: number | undefined) => (n === undefined ? "" : String(n).replace(".", ","));

/** As regras que transformam (desligadas quando a transformação é por fórmula). */
const TRANSFORMS = new Set<keyof FieldRules>(["trim", "collapseSpaces", "stripAccents", "case", "format", "mask", "decimals", "roundMode", "multiple", "roundMinutes", "lowercase", "phoneFormat", "addHttps"]);

export function FieldRulesEditor({ kind, value, onChange, baseRequired, showRequired = true, scale, storage, options = [], idPrefix = "rules", formulas }: FieldRulesEditorProps) {
  // Com a fórmula de transformar, as transformações do modo fácil ficam desligadas (uma ou outra).
  const viaFormula = Boolean(value.transformFormula);
  // Campo calculado (Fase F2b): não se escreve; ficam só as transformações (aplicadas ao resultado).
  const computed = Boolean(value.computeFormula);
  const off = (key: keyof FieldRules) => (viaFormula && TRANSFORMS.has(key)) || (computed && !TRANSFORMS.has(key));
  function set<K extends keyof FieldRules>(key: K, v: FieldRules[K] | undefined | "" | false) {
    const next: FieldRules = { ...value };
    if (v === undefined || v === "" || v === false || (Array.isArray(v) && v.length === 0)) delete next[key];
    else next[key] = v as FieldRules[K];
    onChange(next);
  }
  const id = (name: string) => `${idPrefix}-${name}`;
  const check = (key: keyof FieldRules, label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={Boolean(value[key])} disabled={off(key)} onChange={(e) => set(key, e.target.checked)} />
      {label}
    </label>
  );
  const numberInput = (key: "minLength" | "maxLength" | "min" | "max" | "multiple" | "maxDaysAhead" | "maxChoices", label: string, placeholder = "") => (
    <div className="space-y-1">
      <Label htmlFor={id(key)}>{label}</Label>
      <Input
        id={id(key)}
        inputMode="decimal"
        placeholder={placeholder}
        disabled={off(key)}
        value={numberText(value[key] as number | undefined)}
        onChange={(e) => set(key, toNumber(e.target.value))}
      />
    </div>
  );

  const isText = kind === "TEXT";
  const isLong = kind === "TEXTAREA";
  const isNumber = kind === "NUMBER" || kind === "CURRENCY";
  const isDate = kind === "DATE" || kind === "DATETIME";
  const maxDecimals = storage === "int" ? 0 : (scale ?? 6);
  const canDefault = !baseRequired && !isDate;

  return (
    <div className="space-y-4">
      {viaFormula && <p className="rounded-md bg-muted/50 px-3 py-2 text-sm text-muted-foreground">As transformações estão na fórmula de transformar (em «Fórmulas», mais abaixo).</p>}
      {computed && (
        <p className="rounded-md bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
          Campo calculado (em «Fórmulas», mais abaixo): as transformações aplicam-se ao resultado; as validações, o obrigatório e o valor por omissão não se usam.
        </p>
      )}
      {(isText || isLong || kind === "EMAIL" || kind === "URL") && (
        <div className="grid grid-cols-2 gap-2">
          {check("trim", "Aparar os espaços")}
          {isText && check("collapseSpaces", "Juntar os espaços seguidos")}
          {isText && check("stripAccents", "Tirar os acentos")}
          {isLong && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={value.case === "SENTENCES"} disabled={viaFormula} onChange={(e) => set("case", e.target.checked ? "SENTENCES" : undefined)} />
              Maiúscula no início de cada frase
            </label>
          )}
          {kind === "EMAIL" && check("lowercase", "Em minúsculas")}
          {kind === "URL" && check("addHttps", "Acrescentar https:// se faltar")}
        </div>
      )}

      {isText && (
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label htmlFor={id("case")}>Maiúsculas</Label>
            <Select id={id("case")} value={value.case ?? ""} disabled={viaFormula} onChange={(e) => set("case", (e.target.value || undefined) as FieldRules["case"])}>
              <option value="">Como se escreveu</option>
              {["TITLE", "COMPANY", "UPPER", "LOWER", "FIRST"].map((c) => (
                <option key={c} value={c}>
                  {CASE_LABELS[c]}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor={id("format")}>Formato</Label>
            <Select
              id={id("format")}
              value={value.format ?? ""}
              disabled={viaFormula}
              onChange={(e) => {
                const format = (e.target.value || undefined) as FieldRules["format"];
                const next: FieldRules = { ...value, format };
                if (!format) delete next.format;
                if (format !== "MASK") delete next.mask;
                onChange(next);
              }}
            >
              <option value="">Livre</option>
              {Object.entries(FORMAT_LABELS).map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </Select>
          </div>
          {value.format === "MASK" && (
            <div className="col-span-2 space-y-1">
              <Label htmlFor={id("mask")}>Máscara</Label>
              <Input id={id("mask")} value={value.mask ?? ""} disabled={viaFormula} maxLength={50} placeholder="ex.: 999-AA (9 dígito, A letra, # letra ou dígito)" onChange={(e) => set("mask", e.target.value)} />
            </div>
          )}
        </div>
      )}

      {(isText || isLong) && (
        <div className="grid grid-cols-2 gap-3">
          {numberInput("minLength", "Comprimento mínimo")}
          {numberInput("maxLength", "Comprimento máximo")}
        </div>
      )}

      {isNumber && (
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label htmlFor={id("decimals")}>Casas decimais</Label>
            <Select id={id("decimals")} value={value.decimals ?? ""} disabled={viaFormula} onChange={(e) => set("decimals", e.target.value === "" ? undefined : Number(e.target.value))}>
              <option value="">Não arredondar</option>
              {Array.from({ length: maxDecimals + 1 }, (_, n) => (
                <option key={n} value={n}>
                  {n === 0 ? "Inteiro" : `${n} casa${n > 1 ? "s" : ""}`}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor={id("roundMode")}>Arredondar</Label>
            <Select id={id("roundMode")} value={value.roundMode ?? ""} disabled={viaFormula} onChange={(e) => set("roundMode", (e.target.value || undefined) as FieldRules["roundMode"])}>
              <option value="">Ao mais próximo</option>
              <option value="UP">Para cima</option>
              <option value="DOWN">Para baixo</option>
            </Select>
          </div>
          {numberInput("multiple", "Ao múltiplo de", "ex.: 0,05 ou 5")}
          <div />
          {numberInput("min", "Mínimo")}
          {numberInput("max", "Máximo")}
        </div>
      )}

      {isDate && (
        <div className="grid grid-cols-2 gap-3">
          {check("notPast", "Não no passado")}
          {check("notFuture", "Não no futuro")}
          {check("weekdaysOnly", "Só dias úteis (segunda a sexta)")}
          <div />
          {numberInput("maxDaysAhead", "Até N dias à frente")}
          {kind === "DATETIME" && (
            <div className="space-y-1">
              <Label htmlFor={id("roundMinutes")}>Arredondar a hora</Label>
              <Select id={id("roundMinutes")} value={value.roundMinutes ?? ""} disabled={viaFormula} onChange={(e) => set("roundMinutes", e.target.value ? (Number(e.target.value) as FieldRules["roundMinutes"]) : undefined)}>
                <option value="">Não arredondar</option>
                {[5, 10, 15, 30, 60].map((m) => (
                  <option key={m} value={m}>
                    Aos {m} minutos
                  </option>
                ))}
              </Select>
            </div>
          )}
        </div>
      )}

      {kind === "EMAIL" && (
        <div className="space-y-1">
          <Label htmlFor={id("blockedDomains")}>Domínios recusados (separados por vírgula)</Label>
          <Input
            id={id("blockedDomains")}
            disabled={computed}
            placeholder="ex.: gmail.com, hotmail.com"
            value={(value.blockedDomains ?? []).join(", ")}
            onChange={(e) =>
              set(
                "blockedDomains",
                e.target.value
                  .split(",")
                  .map((d) => d.trim())
                  .filter(Boolean),
              )
            }
          />
        </div>
      )}

      {kind === "PHONE" && (
        <div className="space-y-1">
          <Label htmlFor={id("phoneFormat")}>Formato do telefone</Label>
          <Select id={id("phoneFormat")} value={value.phoneFormat ?? ""} disabled={viaFormula} onChange={(e) => set("phoneFormat", (e.target.value || undefined) as FieldRules["phoneFormat"])}>
            <option value="">Como se escreveu</option>
            <option value="INTERNATIONAL">Internacional (+351 912 345 678)</option>
            <option value="DIGITS">Só os dígitos</option>
          </Select>
        </div>
      )}

      {kind === "MULTISELECT" && <div className="grid grid-cols-2 gap-3">{numberInput("maxChoices", "Máximo de escolhas")}</div>}

      {!computed && (
        <div className="grid grid-cols-2 gap-3 border-t border-border pt-3">
          {showRequired && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={Boolean(baseRequired || value.required)} disabled={baseRequired} onChange={(e) => set("required", e.target.checked)} />
              Obrigatório{baseRequired ? " (sempre)" : ""}
            </label>
          )}
          {canDefault && value.defaultFormula && <p className="col-span-2 text-sm text-muted-foreground">O valor por omissão é calculado pela fórmula (em «Fórmulas», mais abaixo).</p>}
          {canDefault && !value.defaultFormula && (
            <div className="col-span-2 space-y-1">
              <Label htmlFor={id("default")}>Valor por omissão (ao criar)</Label>
              {kind === "BOOLEAN" ? (
                <Select id={id("default")} value={value.default === undefined ? "" : String(value.default)} onChange={(e) => set("default", e.target.value === "" ? undefined : e.target.value === "true")}>
                  <option value="">Sem valor</option>
                  <option value="true">Sim</option>
                  <option value="false">Não</option>
                </Select>
              ) : kind === "SELECT" ? (
                <Select id={id("default")} value={(value.default as string) ?? ""} onChange={(e) => set("default", e.target.value || undefined)}>
                  <option value="">Sem valor</option>
                  {options.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </Select>
              ) : kind === "MULTISELECT" ? (
                <div className="flex flex-wrap gap-3">
                  {options.map((o) => {
                    const selected = Array.isArray(value.default) ? value.default : [];
                    return (
                      <label key={o} className="flex items-center gap-1 text-sm">
                        <input type="checkbox" checked={selected.includes(o)} onChange={(e) => set("default", e.target.checked ? [...selected, o] : selected.filter((x) => x !== o))} />
                        {o}
                      </label>
                    );
                  })}
                </div>
              ) : isNumber ? (
                <Input id={id("default")} inputMode="decimal" value={numberText(value.default as number | undefined)} onChange={(e) => set("default", toNumber(e.target.value))} />
              ) : (
                <Input id={id("default")} value={(value.default as string) ?? ""} onChange={(e) => set("default", e.target.value || undefined)} />
              )}
            </div>
          )}
        </div>
      )}

      {formulas && <FieldFormulasSection kind={kind} value={value} onChange={onChange} baseRequired={baseRequired} target={formulas} idPrefix={`${idPrefix}-formula`} />}
    </div>
  );
}

/** Resumo curto das regras (para as tabelas). */
export function rulesSummary(rules: FieldRules, baseRequired = false): string[] {
  const out: string[] = [];
  if (baseRequired || rules.required) out.push("Obrigatório");
  if (rules.case) out.push(CASE_LABELS[rules.case]);
  if (rules.format) out.push(rules.format === "MASK" ? `Máscara ${rules.mask}` : FORMAT_LABELS[rules.format]);
  if (rules.trim || rules.collapseSpaces) out.push("Aparar");
  if (rules.stripAccents) out.push("Sem acentos");
  if (rules.lowercase) out.push("Minúsculas");
  if (rules.minLength || rules.maxLength) out.push(`${rules.minLength ?? 0}–${rules.maxLength ?? "…"} caracteres`);
  if (rules.decimals !== undefined) out.push(rules.decimals === 0 ? "Inteiro" : `${rules.decimals} casas`);
  if (rules.multiple !== undefined) out.push(`Múltiplo de ${numberText(rules.multiple)}`);
  if (rules.min !== undefined || rules.max !== undefined) out.push(`${numberText(rules.min) || "…"} a ${numberText(rules.max) || "…"}`);
  if (rules.notPast) out.push("Não no passado");
  if (rules.notFuture) out.push("Não no futuro");
  if (rules.maxDaysAhead !== undefined) out.push(`Até ${rules.maxDaysAhead} dias`);
  if (rules.weekdaysOnly) out.push("Dias úteis");
  if (rules.roundMinutes) out.push(`Aos ${rules.roundMinutes} min`);
  if (rules.blockedDomains?.length) out.push(`${rules.blockedDomains.length} domínio(s) recusado(s)`);
  if (rules.phoneFormat) out.push(rules.phoneFormat === "INTERNATIONAL" ? "Internacional" : "Só dígitos");
  if (rules.addHttps) out.push("https://");
  if (rules.maxChoices) out.push(`Até ${rules.maxChoices} escolhas`);
  if (rules.default !== undefined) out.push("Valor por omissão");
  if (rules.transformFormula) out.push("Fórmula de transformar");
  if (rules.defaultFormula) out.push("Valor por omissão por fórmula");
  if (rules.validateFormula) out.push("Validação por fórmula");
  if (rules.computeFormula) out.unshift("Calculado");
  return out;
}
