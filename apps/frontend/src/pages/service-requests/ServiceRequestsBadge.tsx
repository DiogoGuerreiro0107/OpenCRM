import { useQuery } from "@tanstack/react-query";
import { getServiceRequestCounts } from "@/lib/service-requests-api";

/** No menu (Fase 10h1): os meus pedidos em aberto à espera de resposta nossa. */
export function ServiceRequestsBadge() {
  const { data: count = 0 } = useQuery({ queryKey: ["service-requests", "counts"], queryFn: getServiceRequestCounts });
  if (count === 0) return null;
  return (
    <span className="ml-auto rounded-full bg-red-600 px-1.5 text-xs font-semibold text-white" aria-label={`${count} à espera de resposta`}>
      {count > 99 ? "99+" : count}
    </span>
  );
}
