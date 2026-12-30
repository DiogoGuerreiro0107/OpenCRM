import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { Hash, Lock } from "lucide-react";
import { conversationName, joinChannel, listLinked } from "@/lib/chat-api";
import { errorMessage } from "@/lib/errors";
import { LoadMore, usePagedList } from "@/lib/pagination";
import { Button } from "@/components/ui/button";
import type { RecordPanelProps } from "@/modules/types";
import { NewChannelDialog } from "./ChatDialogs";

/**
 * Cartão «Conversas» nas fichas da empresa e do negócio (Fase 10f2): os canais do chat ligados ao registo que a pessoa
 * encontra (os públicos e os privados onde está; os outros privados não aparecem), com «Novo canal» já ligado.
 */
export function ChatLinkedPanel({ companyId, dealId }: RecordPanelProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  // No negócio a ficha também passa a empresa do negócio: o cartão é do negócio.
  const scope = dealId ? { dealId } : { companyId: companyId! };
  const list = usePagedList(["chat", "linked", dealId ?? null, dealId ? null : (companyId ?? null)], (cursor) => listLinked({ ...scope, cursor, limit: 5 }));
  const join = useMutation({
    mutationFn: (id: string) => joinChannel(id),
    onSuccess: (c) => {
      void queryClient.invalidateQueries({ queryKey: ["chat"] });
      navigate(`/chat/${c.id}`);
    },
  });
  return (
    <div className="space-y-2">
      {list.items.length === 0 && !list.isLoading && <p className="text-sm text-muted-foreground">Sem conversas ligadas.</p>}
      <ul className="space-y-1">
        {list.items.map((c) => {
          const Icon = c.kind === "PRIVATE" ? Lock : Hash;
          return (
            <li key={c.id} className="flex items-center gap-2 text-sm">
              <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <Link to={`/chat/${c.id}`} className="min-w-0 truncate hover:underline">
                {conversationName(c)}
              </Link>
              {c.archivedAt && <span className="text-xs text-muted-foreground">arquivado</span>}
              <span className="text-xs text-muted-foreground">{c.memberCount === 1 ? "1 pessoa" : `${c.memberCount} pessoas`}</span>
              {c.unread > 0 && (
                <span className="rounded-full bg-red-600 px-1.5 text-xs font-semibold text-white" aria-label={`${c.unread} por ler`}>
                  {c.unread > 99 ? "99+" : c.unread}
                </span>
              )}
              {c.can.join && (
                <Button type="button" size="sm" variant="outline" className="ml-auto h-7" disabled={join.isPending} onClick={() => join.mutate(c.id)}>
                  Entrar
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {join.isError && <p className="text-xs text-red-700">{errorMessage(join.error, "Não foi possível entrar.")}</p>}
      <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["conversa", "conversas"]} />
      <Button type="button" variant="outline" size="sm" onClick={() => setCreating(true)}>
        Novo canal
      </Button>
      {creating && (
        <NewChannelDialog
          onClose={() => setCreating(false)}
          link={dealId ? { companyId: null, dealId, label: "este negócio" } : { companyId: companyId!, dealId: null, label: "esta empresa" }}
        />
      )}
    </div>
  );
}
