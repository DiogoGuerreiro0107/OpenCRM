import { useState } from "react";
import { NavLink, useNavigate, useParams } from "react-router-dom";
import { Hash, Lock, Users } from "lucide-react";
import type { ChatConversation } from "@opencrm/shared-types";
import { conversationName, listConversations } from "@/lib/chat-api";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { useAuth } from "@/lib/AuthContext";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConversationView } from "./ConversationView";
import { BrowseChannelsDialog, NewChannelDialog, NewDirectDialog } from "./ChatDialogs";
import { PresenceDot } from "./ChatPresence";

const LISBON = "Europe/Lisbon";

/** A hora (hoje) ou o dia (antes), na lista das conversas. */
function whenShort(iso: string) {
  const d = new Date(iso);
  const sameDay = d.toLocaleDateString("sv-SE", { timeZone: LISBON }) === new Date().toLocaleDateString("sv-SE", { timeZone: LISBON });
  return sameDay ? d.toLocaleTimeString("pt-PT", { timeZone: LISBON, hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("pt-PT", { timeZone: LISBON, day: "2-digit", month: "2-digit" });
}

function ConversationRow({ c, myId }: { c: ChatConversation; myId: string | undefined }) {
  const Icon = c.kind === "PUBLIC" ? Hash : c.kind === "PRIVATE" ? Lock : Users;
  const last = c.lastMessage;
  const attached = last && !last.deleted && last.attachments ? (last.attachments === 1 ? "1 anexo" : `${last.attachments} anexos`) : "";
  const text = last ? (last.deleted ? "mensagem apagada" : [last.preview, attached].filter(Boolean).join(" · ")) : "";
  const preview = last ? `${last.author.id === myId ? "Tu" : last.author.name.split(" ")[0]}: ${text}` : c.kind === "DIRECT" ? "Ainda sem mensagens" : (c.description ?? "Ainda sem mensagens");
  const label = `${conversationName(c)}${c.unread ? `, ${c.unread} por ler` : ""}`;
  return (
    <NavLink
      to={`/chat/${c.id}`}
      aria-label={label}
      className={({ isActive }) => cn("flex gap-2 rounded-md p-2 text-sm hover:bg-muted", isActive && "bg-muted")}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={cn("truncate", c.unread > 0 ? "font-semibold" : "font-medium")}>{conversationName(c)}</span>
          {/* Fase 10f3: a presença da outra pessoa numa direta de duas. */}
          {c.kind === "DIRECT" && c.people?.length === 1 && <PresenceDot userId={c.people[0].id} className="self-center" />}
          {c.archivedAt && <span className="text-xs text-muted-foreground">arquivado</span>}
          <span className="ml-auto shrink-0 text-xs text-muted-foreground">{whenShort(c.lastMessageAt)}</span>
        </span>
        <span className="flex items-center gap-2">
          <span className={cn("truncate text-xs", c.unread > 0 ? "text-foreground" : "text-muted-foreground", last?.deleted && "italic")}>{preview}</span>
          {c.unread > 0 && (
            <span className="ml-auto shrink-0 rounded-full bg-red-600 px-1.5 text-xs font-semibold text-white" aria-hidden>
              {c.unread > 99 ? "99+" : c.unread}
            </span>
          )}
        </span>
      </span>
    </NavLink>
  );
}

/**
 * O chat (Fase 10f1): à esquerda as minhas conversas (pela última mensagem, com pesquisa), à direita a conversa aberta
 * (`/chat/:id`). No telemóvel, uma coluna de cada vez.
 */
export function ChatPage() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const [dialog, setDialog] = useState<"channel" | "direct" | "browse" | null>(null);
  const list = usePagedList(["chat", "conversations", term], (cursor) => listConversations({ search: term || undefined, cursor, limit: 30 }));

  return (
    // A altura da área principal (a da moldura, sem as margens): a conversa e a caixa de escrever ficam sempre à vista.
    <div className="-m-6 flex h-[calc(100%+3rem)] min-h-0">
      <section className={cn("flex w-full min-h-0 flex-col border-r border-border bg-background md:w-80", id && "hidden md:flex")} aria-label="Conversas">
        <div className="space-y-2 border-b border-border p-3">
          <h1 className="text-lg font-semibold">Chat</h1>
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Procurar conversa" aria-label="Procurar conversa" />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setDialog("direct")}>
              Mensagem direta
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDialog("channel")}>
              Novo canal
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDialog("browse")}>
              Procurar canais
            </Button>
          </div>
        </div>
        <nav className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2" aria-label="As minhas conversas">
          {list.isLoading ? (
            <p className="p-2 text-sm text-muted-foreground">A carregar...</p>
          ) : list.items.length === 0 ? (
            <p className="p-2 text-sm text-muted-foreground">{term ? "Nenhuma conversa com esse nome." : "Ainda não tens conversas. Começa uma mensagem direta ou entra num canal."}</p>
          ) : (
            list.items.map((c) => <ConversationRow key={c.id} c={c} myId={user?.id} />)
          )}
          <LoadMore shown={list.items.length} hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["conversa", "conversas"]} />
        </nav>
      </section>
      <section className={cn("min-h-0 min-w-0 flex-1 flex-col bg-background", id ? "flex" : "hidden md:flex")} aria-label="Conversa">
        {id ? (
          <ConversationView key={id} id={id} onBack={() => navigate("/chat")} />
        ) : (
          <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">Escolhe uma conversa à esquerda.</div>
        )}
      </section>
      {dialog === "channel" && <NewChannelDialog onClose={() => setDialog(null)} />}
      {dialog === "direct" && <NewDirectDialog onClose={() => setDialog(null)} />}
      {dialog === "browse" && <BrowseChannelsDialog onClose={() => setDialog(null)} />}
    </div>
  );
}
