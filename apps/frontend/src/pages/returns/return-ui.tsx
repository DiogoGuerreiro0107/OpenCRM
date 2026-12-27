import type { CustomerReturnStatus } from "@opencrm/shared-types";
import { Badge } from "@/components/ui/badge";

export const RETURN_STATUS: Record<CustomerReturnStatus, { label: string; className: string }> = {
  REQUESTED: { label: "Pedida", className: "border-amber-300 bg-amber-100 text-amber-900" },
  RECEIVED: { label: "Recebida", className: "border-green-200 bg-green-100 text-green-800" },
  CANCELLED: { label: "Cancelada", className: "" },
};

export function ReturnStatusBadge({ status }: { status: CustomerReturnStatus }) {
  return <Badge className={RETURN_STATUS[status].className}>{RETURN_STATUS[status].label}</Badge>;
}

export const qty = (n: number) => n.toLocaleString("pt-PT", { maximumFractionDigits: 2 });
export const dateTime = (v: string | null) => (v ? new Date(v).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" }) : "");
export const day = (v: string | null) => (v ? new Date(v).toLocaleDateString("pt-PT") : "");
