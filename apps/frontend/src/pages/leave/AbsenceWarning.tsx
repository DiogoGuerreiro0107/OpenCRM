import { useQuery } from "@tanstack/react-query";
import { formatDay, getAbsences } from "@/lib/leave-api";
import { useModuleEnabled } from "@/lib/useModules";

/**
 * Aviso ao marcar trabalho a quem está ausente (Fase 10d2): se a pessoa tem uma ausência aprovada no dia, diz-o (não
 * impede de gravar). Só com o módulo das férias ligado; o backend responde sem o tipo da ausência.
 */
export function AbsenceWarning({ userId, day }: { userId: string | null | undefined; day: string | null }) {
  const on = useModuleEnabled("ferias");
  const enabled = on && !!userId && !!day && /^\d{4}-\d{2}-\d{2}$/.test(day);
  const { data } = useQuery({ queryKey: ["leave", "absent", userId, day], queryFn: () => getAbsences(userId!, day!, day!), enabled });
  const absence = enabled ? data?.[0] : undefined;
  if (!absence) return null;
  const part = absence.startHalf && absence.startDate === day ? " à tarde" : absence.endHalf && absence.endDate === day ? " de manhã" : "";
  return (
    <p role="status" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      O responsável está ausente{part} a {formatDay(day!)} (ausência aprovada).
    </p>
  );
}
