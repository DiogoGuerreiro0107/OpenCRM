/** Regras puras dos indicadores do atendimento (Fase 10h4), testadas em indicator-rules.spec.ts. */

/** Segundos em horas, com uma casa decimal (sem valor: nenhum pedido a medir). */
export function hoursOf(seconds: number | null | undefined): number | null {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return null;
  return Math.round((seconds / 3600) * 10) / 10;
}

/** Dentro e fora do prazo, e a percentagem cumprida (uma casa decimal; sem valor quando não há nenhum). */
export function measureOf(met: bigint | number, missed: bigint | number) {
  const m = Number(met);
  const x = Number(missed);
  const total = m + x;
  return { met: m, missed: x, percent: total === 0 ? null : Math.round((m / total) * 1000) / 10 };
}
