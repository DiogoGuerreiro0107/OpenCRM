import { useQuery } from "@tanstack/react-query";
import { getServiceRequestCounts } from "@/lib/service-requests-api";

/** No menu (Fase 10h1; 10h3 soma os por atribuir): os meus pedidos em aberto à espera de resposta nossa e os por atribuir. */
export function ServiceRequestsBadge() {
  const { data } = useQuery({ queryKey: ["service-requests", "counts"], queryFn: getServiceRequestCounts });
  const count = (data?.waitingUs ?? 0) + (data?.queued ?? 0);
  if (count === 0) return null;
  const parts = [data?.waitingUs ? `${data.waitingUs} à espera de resposta` : null, data?.queued ? `${data.queued} por atribuir` : null].filter(Boolean);
  return (
    <span className="ml-auto rounded-full bg-red-600 px-1.5 text-xs font-semibold text-white" aria-label={parts.join(", ")} title={parts.join(", ")}>
      {count > 99 ? "99+" : count}
    </span>
  );
}
