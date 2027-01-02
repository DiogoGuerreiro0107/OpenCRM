import { useState } from "react";
import type { ServiceSlaMeasure } from "@opencrm/shared-types";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

/** Peças comuns às páginas de indicadores (das assistências, Fase 4c, e do atendimento, Fase 10h4). */

export type Preset = "thisMonth" | "lastMonth" | "last30" | "thisYear" | "custom";

export const PRESETS: Array<{ value: Preset; label: string }> = [
  { value: "thisMonth", label: "Este mês" },
  { value: "lastMonth", label: "Mês passado" },
  { value: "last30", label: "Últimos 30 dias" },
  { value: "thisYear", label: "Este ano" },
  { value: "custom", label: "Datas à escolha" },
];

/** «AAAA-MM-DD» no fuso do browser. */
export const dayInput = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Período [from, to) em hora local: dias inteiros, o último incluído. */
export function periodOf(preset: Preset, custom: { from: string; to: string }) {
  const now = new Date();
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  switch (preset) {
    case "thisMonth":
      return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: new Date(now.getFullYear(), now.getMonth() + 1, 1) };
    case "lastMonth":
      return { from: new Date(now.getFullYear(), now.getMonth() - 1, 1), to: new Date(now.getFullYear(), now.getMonth(), 1) };
    case "last30": {
      const to = new Date(startOfDay(now).getTime());
      to.setDate(to.getDate() + 1);
      const from = new Date(to);
      from.setDate(from.getDate() - 30);
      return { from, to };
    }
    case "thisYear":
      return { from: new Date(now.getFullYear(), 0, 1), to: new Date(now.getFullYear() + 1, 0, 1) };
    case "custom": {
      const from = custom.from ? new Date(`${custom.from}T00:00`) : null;
      const to = custom.to ? new Date(`${custom.to}T00:00`) : null;
      if (!from || !to) return null;
      to.setDate(to.getDate() + 1); // o último dia conta inteiro
      return to > from ? { from, to } : null;
    }
  }
}

export const hours = (h: number | null) => (h === null ? "—" : h < 24 ? `${h.toLocaleString("pt-PT")} h` : `${(h / 24).toLocaleString("pt-PT", { maximumFractionDigits: 1 })} dias`);

/** Número em destaque. */
export function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-lg border border-border bg-background p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Percentagem cumprida no prazo. */
export const slaPercent = (m: ServiceSlaMeasure) => (m.percent === null ? "—" : `${m.percent.toLocaleString("pt-PT", { maximumFractionDigits: 1 })}%`);

/** Barra fina de uma só série, com o valor escrito ao lado (sem legenda; a tabela é a vista acessível). */
export function Bar({ value, max, label }: { value: number; max: number; label: string }) {
  const width = max > 0 && value > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="flex items-center gap-2" title={label}>
      <div className="h-2 flex-1 rounded-r bg-muted">
        <div className="h-2 rounded-r bg-primary" style={{ width: `${width}%` }} />
      </div>
      <span className="w-20 shrink-0 text-right tabular-nums">{label}</span>
    </div>
  );
}

/** O período escolhido: um atalho ou datas à escolha (o último dia conta inteiro); null enquanto as datas não servem. */
export function usePeriod() {
  const [preset, setPreset] = useState<Preset>("thisMonth");
  const [custom, setCustom] = useState(() => ({ from: dayInput(new Date(new Date().getFullYear(), new Date().getMonth(), 1)), to: dayInput(new Date()) }));
  return { preset, setPreset, custom, setCustom, period: periodOf(preset, custom) };
}

/** Os controlos do período: o atalho e, em «Datas à escolha», o início e o fim. */
export function PeriodControls({ state }: { state: ReturnType<typeof usePeriod> }) {
  const { preset, setPreset, custom, setCustom } = state;
  return (
    <>
      <Select aria-label="Período" value={preset} onChange={(e) => setPreset(e.target.value as Preset)} className="w-44">
        {PRESETS.map((p) => (
          <option key={p.value} value={p.value}>{p.label}</option>
        ))}
      </Select>
      {preset === "custom" && (
        <>
          <Input aria-label="De" type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} className="w-40" />
          <span className="text-sm text-muted-foreground">a</span>
          <Input aria-label="Até" type="date" value={custom.to} min={custom.from} onChange={(e) => setCustom({ ...custom, to: e.target.value })} className="w-40" />
        </>
      )}
    </>
  );
}
