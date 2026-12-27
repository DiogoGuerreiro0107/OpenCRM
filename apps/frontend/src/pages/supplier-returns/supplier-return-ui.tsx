import type { SupplierReturnKind, SupplierReturnOutcome, SupplierReturnStatus } from "@opencrm/shared-types";
import { Badge } from "@/components/ui/badge";

export const SUPPLIER_RETURN_STATUS: Record<SupplierReturnStatus, { label: string; className: string }> = {
  OPEN: { label: "Aberta", className: "border-amber-300 bg-amber-100 text-amber-900" },
  SENT: { label: "Enviada", className: "border-blue-200 bg-blue-100 text-blue-800" },
  CLOSED: { label: "Fechada", className: "border-green-200 bg-green-100 text-green-800" },
  CANCELLED: { label: "Cancelada", className: "" },
};

export const SUPPLIER_RETURN_KIND: Record<SupplierReturnKind, string> = { RETURN: "Devolução", REPAIR: "Reparação" };

/** O que o fornecedor fez; `back`: volta (e entra no stock). */
export const OUTCOMES: Record<SupplierReturnOutcome, { label: string; back: boolean }> = {
  REPLACED: { label: "Trocado", back: true },
  REPAIRED: { label: "Reparado", back: true },
  CREDITED: { label: "Creditado", back: false },
  REJECTED: { label: "Recusado e devolvido", back: true },
  WRITTEN_OFF: { label: "Abatido", back: false },
};

export function SupplierReturnStatusBadge({ status }: { status: SupplierReturnStatus }) {
  return <Badge className={SUPPLIER_RETURN_STATUS[status].className}>{SUPPLIER_RETURN_STATUS[status].label}</Badge>;
}
