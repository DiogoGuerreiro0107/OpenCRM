import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { FormulaError, TYPE_LABELS, compile, signature, type FieldKind as FormulaFieldKind, type FormulaType, type FunctionDef } from "@opencrm/formulas";
import type { FormulaFieldInfo } from "@opencrm/shared-types";
import { Input } from "@/components/ui/input";
import { CATEGORY_ORDER, useFormulaFunctions } from "@/lib/formula-functions-api";
import { cn } from "@/lib/utils";

/**
 * Editor de uma fórmula (Fase F2a): verifica à medida que se escreve (com o mesmo motor do servidor), assinala o sítio
 * do erro, completa os campos (depois de `{`) e as funções (ao escrever letras), mostra a assinatura da função em que
 * se está e tem a ajuda das funções com pesquisa. O servidor volta a verificar tudo ao gravar.
 */
export interface FormulaInputProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** Os campos que a fórmula pode ler; sem eles (ainda a carregar) só se verifica a sintaxe. */
  fields?: FormulaFieldInfo[];
  /** A referência do próprio campo (lê-se com VALOR). */
  self?: string;
  /** Tipo do VALOR; `null` = esta fórmula não tem VALOR (valor por omissão). */
  valueKind: FormulaFieldKind | null;
  /** O tipo que a fórmula tem de dar. */
  expect: FormulaType;
  placeholder?: string;
  disabled?: boolean;
  "aria-describedby"?: string;
  /**
   * Corpo de uma função do utilizador (Fase F3a): os parâmetros, que se escrevem pelo nome. Com isto, a fórmula não lê
   * campos nem VALOR.
   */
  params?: { name: string; type: FormulaType }[];
  /** Uma função que não aparece (a própria, ao editar o corpo dela). */
  exclude?: string;
}

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

type Suggestion = { kind: "field"; field: FormulaFieldInfo } | { kind: "function"; def: FunctionDef } | { kind: "word"; word: string; description: string };

const WORDS = [
  { word: "VALOR", description: "O valor do próprio campo (o que se escreveu)." },
  { word: "VERDADEIRO", description: "Sim." },
  { word: "FALSO", description: "Não." },
];

/** Estado do texto antes do cursor: dentro de aspas, de chavetas ou a escrever uma palavra. */
function contextAt(text: string, caret: number): { type: "field"; start: number; prefix: string } | { type: "word"; start: number; prefix: string } | null {
  const before = text.slice(0, caret);
  let inString = false;
  let braceStart = -1;
  for (let i = 0; i < before.length; i++) {
    const c = before[i];
    if (inString) {
      if (c === '"') inString = false; // "" dentro do texto: fecha e reabre, dá no mesmo
    } else if (c === '"') inString = true;
    else if (c === "{") braceStart = i;
    else if (c === "}") braceStart = -1;
  }
  if (inString) return null;
  if (braceStart >= 0) return { type: "field", start: braceStart, prefix: before.slice(braceStart + 1).trim() };
  const word = /[A-Za-zÀ-ÿ_][A-Za-zÀ-ÿ0-9_]*$/.exec(before);
  if (!word) return null;
  return { type: "word", start: word.index, prefix: word[0] };
}

/** A função em cujos argumentos está o cursor, e qual o argumento (conta os «;» ao mesmo nível). */
function callAt(text: string, caret: number, functions: ReadonlyMap<string, FunctionDef>): { def: FunctionDef; arg: number } | null {
  let depth = 0;
  let arg = 0;
  let inString = false;
  // Percorre para trás; as aspas contam-se de trás para a frente (o texto entre aspas é ignorado).
  for (let i = caret - 1; i >= 0; i--) {
    const c = text[i];
    if (c === '"') inString = !inString;
    if (inString) continue;
    if (c === ")") depth++;
    else if (c === "(") {
      if (depth === 0) {
        const name = /([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(text.slice(0, i));
        const def = name ? functions.get(name[1].toUpperCase()) : undefined;
        return def ? { def, arg } : null;
      }
      depth--;
    } else if (c === ";" && depth === 0) arg++;
  }
  return null;
}

export function FormulaInput({ id, value, onChange, fields, self, valueKind, expect, placeholder, disabled, params, exclude, ...aria }: FormulaInputProps) {
  const listId = useId();
  // As pré-definidas e as do utilizador (Fase F3a).
  const catalog = useFormulaFunctions();
  const functions = useMemo(() => {
    if (!exclude || !catalog.has(exclude)) return catalog;
    const out = new Map(catalog);
    out.delete(exclude);
    return out;
  }, [catalog, exclude]);
  const paramMap = useMemo(() => (params ? new Map(params.filter((p) => p.name.trim()).map((p) => [p.name.trim().toUpperCase(), p.type])) : undefined), [params]);
  const words = useMemo(
    () =>
      params
        ? [
            ...params.filter((p) => p.name.trim()).map((p) => ({ word: p.name.trim(), description: `Parâmetro (${TYPE_LABELS[p.type]}).` })),
            ...WORDS.filter((w) => w.word !== "VALOR"),
          ]
        : WORDS.filter((w) => valueKind !== null || w.word !== "VALOR"),
    [params, valueKind],
  );
  const ref = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  // Onde pôr o cursor depois de completar: aplica-se quando o texto novo chega ao ecrã (o React põe-no no fim).
  const pendingCaret = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (pendingCaret.current === null || !el) return;
    const pos = pendingCaret.current;
    pendingCaret.current = null;
    el.focus();
    el.setSelectionRange(pos, pos);
    setCaret(pos);
  }, [value]);

  const fieldMap = useMemo(() => (fields ? new Map(fields.map((f) => [f.ref, f.kind as FormulaFieldKind])) : undefined), [fields]);
  const result = useMemo(() => {
    if (value.trim() === "") return null;
    try {
      return { type: compile(value, { fields: paramMap ? undefined : fieldMap, self, valueKind, expect, functions, params: paramMap }).type, error: null };
    } catch (err) {
      if (err instanceof FormulaError) return { type: null, error: err };
      return { type: null, error: new FormulaError(String(err), 0, value.length, "syntax") };
    }
  }, [value, fieldMap, self, valueKind, expect, functions, paramMap]);

  const ctx = focused ? contextAt(value, caret) : null;
  const suggestions: Suggestion[] = useMemo(() => {
    if (!ctx) return [];
    const p = fold(ctx.prefix);
    if (ctx.type === "field") {
      return (fields ?? [])
        .filter((f) => fold(f.ref).includes(p) || fold(f.label).includes(p))
        .slice(0, 12)
        .map((field) => ({ kind: "field" as const, field }));
    }
    if (p.length < 1) return [];
    const matching = words.filter((w) => fold(w.word).startsWith(p)).map((w) => ({ kind: "word" as const, ...w }));
    const fns = [...functions.values()]
      .filter((d) => fold(d.name).startsWith(p))
      .slice(0, 12)
      .map((def) => ({ kind: "function" as const, def }));
    // Já escrita por inteiro (e sem mais nenhuma): não há nada a sugerir.
    const all = [...matching, ...fns];
    return all.length === 1 && fold(all[0].kind === "function" ? all[0].def.name : all[0].kind === "word" ? all[0].word : "") === p ? [] : all;
  }, [ctx?.type, ctx?.prefix, fields, words, functions]); // eslint-disable-line react-hooks/exhaustive-deps
  const contextKey = ctx ? `${ctx.type}:${ctx.start}:${ctx.prefix}` : null;
  const open = suggestions.length > 0 && contextKey !== dismissed;
  const call = focused && !open ? callAt(value, caret, functions) : null;

  function syncCaret() {
    const el = ref.current;
    if (el) setCaret(el.selectionStart ?? 0);
  }

  function replace(start: number, end: number, text: string, caretOffset = text.length) {
    const next = value.slice(0, start) + text + value.slice(end);
    onChange(next);
    pendingCaret.current = start + caretOffset;
  }

  function choose(s: Suggestion) {
    if (!ctx) return;
    if (s.kind === "field") {
      // Completa até ao «}» (se já houver um logo a seguir, não o repete).
      const closing = value[caret] === "}" ? 1 : 0;
      replace(ctx.start, caret + closing, `{${s.field.ref}}`);
    } else if (s.kind === "function") {
      const hasParen = value[caret] === "(";
      replace(ctx.start, caret, hasParen ? s.def.name : `${s.def.name}()`, s.def.name.length + 1);
    } else {
      replace(ctx.start, caret, s.word);
    }
    setActive(0);
  }

  function insertFunction(def: FunctionDef) {
    const el = ref.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    replace(start, end, `${def.name}()`, def.name.length + 1);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (!open) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const delta = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + delta + suggestions.length) % suggestions.length);
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      choose(suggestions[Math.min(active, suggestions.length - 1)]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation(); // fecha a lista, não o diálogo
      setDismissed(contextKey);
    }
  }

  const error = result?.error ?? null;
  const errorId = `${id}-error`;
  return (
    <div className="space-y-1">
      <div className="relative">
        <textarea
          ref={ref}
          id={id}
          rows={2}
          spellCheck={false}
          autoComplete="off"
          disabled={disabled}
          placeholder={placeholder}
          value={value}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open ? `${listId}-${active}` : undefined}
          aria-invalid={Boolean(error)}
          aria-describedby={[aria["aria-describedby"], error ? errorId : null].filter(Boolean).join(" ") || undefined}
          onChange={(e) => {
            onChange(e.target.value);
            setCaret(e.target.selectionStart ?? 0);
            setActive(0);
            setDismissed(null);
          }}
          onKeyDown={onKeyDown}
          onKeyUp={(e) => {
            if (!["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key) || !open) syncCaret();
          }}
          onClick={syncCaret}
          onFocus={() => {
            setFocused(true);
            syncCaret();
          }}
          onBlur={() => setFocused(false)}
          className={cn(
            "flex w-full resize-y rounded-md border bg-background px-3 py-2 font-mono text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50",
            error ? "border-red-500" : "border-border",
          )}
        />
        {open && (
          <ul id={listId} role="listbox" className="absolute left-0 right-0 top-full z-50 mt-1 max-h-64 overflow-auto rounded-md border border-border bg-background py-1 text-sm shadow-lg">
            {suggestions.map((s, i) => (
              <li
                key={s.kind === "field" ? `f:${s.field.ref}` : s.kind === "function" ? `fn:${s.def.name}` : `w:${s.word}`}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className={cn("cursor-pointer px-3 py-1.5", i === active && "bg-muted")}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(s)}
              >
                {s.kind === "field" && (
                  <>
                    <span className="font-mono">{`{${s.field.ref}}`}</span> <span className="text-muted-foreground">— {s.field.label}</span>
                    {s.field.source === "custom" && <span className="ml-1 text-xs text-muted-foreground">(personalizado)</span>}
                  </>
                )}
                {s.kind === "function" && (
                  <>
                    <span className="font-mono">{signature(s.def)}</span>
                    <span className="block text-xs text-muted-foreground">{s.def.description}</span>
                  </>
                )}
                {s.kind === "word" && (
                  <>
                    <span className="font-mono">{s.word}</span> <span className="text-xs text-muted-foreground">— {s.description}</span>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {call && <CallHint def={call.def} arg={call.arg} />}

      <div className="min-h-5 text-sm" aria-live="polite">
        {error ? (
          <div id={errorId} className="space-y-1 text-red-600">
            <p>
              {error.message} <span className="text-xs">(na posição {error.start + 1})</span>
            </p>
            <Marked text={value} start={error.start} end={error.end} />
          </div>
        ) : result ? (
          <p className="text-xs text-muted-foreground">Fórmula válida.</p>
        ) : null}
      </div>

      <button type="button" className="text-xs text-primary underline-offset-2 hover:underline" aria-expanded={help} onClick={() => setHelp((h) => !h)}>
        {help ? "Esconder a ajuda das funções" : "Ajuda das funções"}
      </button>
      {help && <FunctionsHelp onInsert={insertFunction} fields={params ? undefined : fields} functions={functions} />}
    </div>
  );
}

/** A fórmula com o sítio do erro assinalado (no fim, quando o erro é «falta…»). */
function Marked({ text, start, end }: { text: string; start: number; end: number }) {
  const s = Math.min(start, text.length);
  const e = Math.max(s, Math.min(end, text.length));
  return (
    <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded bg-muted px-2 py-1 font-mono text-xs text-foreground">
      {text.slice(0, s)}
      <mark className="rounded-sm bg-red-200 text-red-900">{e > s ? text.slice(s, e) : " "}</mark>
      {text.slice(e)}
    </pre>
  );
}

/** Assinatura da função em que está o cursor, com o argumento atual em destaque. */
function CallHint({ def, arg }: { def: FunctionDef; arg: number }) {
  const last = def.params.length - 1;
  const current = def.params[last]?.variadic ? Math.min(arg, last) : arg;
  return (
    <p className="text-xs text-muted-foreground">
      <span className="font-mono">
        {def.name}(
        {def.params.map((p, i) => (
          <span key={p.name}>
            {i > 0 && "; "}
            <span className={cn(i === current && "font-semibold text-foreground")}>{p.variadic ? `${p.name}1; ${p.name}2; …` : p.optional ? `[${p.name}]` : p.name}</span>
          </span>
        ))}
        )
      </span>{" "}
      — {def.description}
    </p>
  );
}

/** Ajuda das funções: todas, por categoria, com pesquisa; e os campos que a fórmula pode ler. */
function FunctionsHelp({ onInsert, fields, functions }: { onInsert: (def: FunctionDef) => void; fields?: FormulaFieldInfo[]; functions: ReadonlyMap<string, FunctionDef> }) {
  const [term, setTerm] = useState("");
  const t = fold(term.trim());
  const defs = [...functions.values()].filter((d) => !t || fold(d.name).includes(t) || fold(d.description).includes(t));
  return (
    <div className="space-y-2 rounded-md border border-border p-2">
      <div className="flex items-center gap-2">
        <Input aria-label="Pesquisar funções" placeholder="Pesquisar funções (ex.: data, arredondar)" value={term} onChange={(e) => setTerm(e.target.value)} />
        <Link to="/configuracoes/funcoes" target="_blank" rel="noreferrer" className="shrink-0 text-xs text-primary hover:underline">
          Funções do utilizador
        </Link>
      </div>
      <div className="max-h-72 space-y-3 overflow-auto pr-1 text-sm">
        {CATEGORY_ORDER.map((category) => {
          const list = defs.filter((d) => d.category === category);
          if (list.length === 0) return null;
          return (
            <section key={category}>
              <h4 className="mb-1 text-xs font-semibold uppercase text-muted-foreground">{category}</h4>
              <ul className="space-y-1.5">
                {list.map((d) => (
                  <li key={d.name} className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-mono">{signature(d)}</span>
                      <span className="block text-xs text-muted-foreground">{d.description}</span>
                      <span className="block font-mono text-xs text-muted-foreground">{d.example}</span>
                    </div>
                    <button type="button" className="shrink-0 text-xs text-primary hover:underline" onMouseDown={(e) => e.preventDefault()} onClick={() => onInsert(d)}>
                      Inserir
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {defs.length === 0 && <p className="text-muted-foreground">Nenhuma função encontrada.</p>}
        {fields && fields.length > 0 && !t && (
          <section>
            <h4 className="mb-1 text-xs font-semibold uppercase text-muted-foreground">Campos que esta fórmula pode ler</h4>
            <p className="text-xs text-muted-foreground">
              {fields.map((f, i) => (
                <span key={f.ref}>
                  {i > 0 && ", "}
                  <span className="font-mono text-foreground">{`{${f.ref}}`}</span> ({f.label})
                </span>
              ))}
            </p>
          </section>
        )}
      </div>
    </div>
  );
}
