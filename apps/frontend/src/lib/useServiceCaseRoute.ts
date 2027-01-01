import { useModuleEnabled } from "@/lib/useModules";
import { SERVICE_TYPE } from "@/lib/service-cases-api";

/** O tipo dos pedidos de atendimento (Fase 10h1). */
export const SERVICE_REQUEST_TYPE = "PEDIDO";

/**
 * Uma tarefa do tipo «Assistência» abre-se na ficha da assistência (Fase 4a), e um «Pedido de atendimento» na conversa
 * do atendimento (Fase 10h1), com o módulo ligado. Dá o caminho, ou `null` para as outras tarefas (que continuam no
 * diálogo da tarefa).
 */
export function useServiceCaseRoute() {
  const enabled = useModuleEnabled("assistencias");
  const requestsOn = useModuleEnabled("atendimento");
  return (task: { id: string; typeId: string }) => {
    if (enabled && task.typeId === SERVICE_TYPE) return `/assistencias/${task.id}`;
    if (requestsOn && task.typeId === SERVICE_REQUEST_TYPE) return `/atendimento/${task.id}`;
    return null;
  };
}
