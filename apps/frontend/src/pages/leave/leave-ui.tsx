import type { LeaveRequest, LeaveStatus } from "@opencrm/shared-types";
import { LEAVE_STATUS_LABEL } from "@/lib/leave-api";
import { useAuth } from "@/lib/AuthContext";
import { useCanWrite } from "@/lib/useCanWrite";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

/** Férias e ausências (Fase 10d1): peças comuns à página, ao detalhe e aos saldos. */

const STATUS_CLASS: Record<LeaveStatus, string> = {
  PENDING: "border-amber-300 bg-amber-50 text-amber-800",
  APPROVED: "border-green-300 bg-green-50 text-green-800",
  REJECTED: "border-red-300 bg-red-50 text-red-800",
  CANCELLED: "",
};

export function LeaveStatusBadge({ status }: { status: LeaveStatus }) {
  return <Badge className={cn(STATUS_CLASS[status])}>{LEAVE_STATUS_LABEL[status]}</Badge>;
}

/** O tipo com a cor; sem tipo (reservado, visto pela equipa), só «Ausência». */
export function LeaveTypeLabel({ type }: { type: LeaveRequest["type"] }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-border" style={{ backgroundColor: type?.color ?? "#94a3b8" }} />
      {type?.name ?? "Ausência"}
    </span>
  );
}

/** A gestão das férias: o Administrador ou quem tem a área «Férias: gestão». O backend decide de verdade. */
export function useManagesLeave() {
  const { user } = useAuth();
  const canWrite = useCanWrite("leave");
  return user?.role === "ADMINISTRADOR" || canWrite;
}

/** O ano de hoje (em Lisboa). */
export function currentYear() {
  return Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon", year: "numeric" }).format(new Date()));
}

/** Hoje em Lisboa, AAAA-MM-DD. */
export function today() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon" }).format(new Date());
}

/** Este ano, o anterior e o seguinte. */
export function yearOptions() {
  const y = currentYear();
  return [y + 1, y, y - 1];
}
