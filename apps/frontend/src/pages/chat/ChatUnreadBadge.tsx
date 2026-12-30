import { useQuery } from "@tanstack/react-query";
import { getUnreadChat } from "@/lib/chat-api";

/** O número das não lidas do chat no menu (Fase 10f1), atualizado pelo tempo real. */
export function ChatUnreadBadge() {
  const { data: count = 0 } = useQuery({ queryKey: ["chat", "unread"], queryFn: getUnreadChat });
  if (count === 0) return null;
  return (
    <span className="ml-auto rounded-full bg-red-600 px-1.5 text-xs font-semibold text-white" aria-label={`${count} por ler`}>
      {count > 99 ? "99+" : count}
    </span>
  );
}
