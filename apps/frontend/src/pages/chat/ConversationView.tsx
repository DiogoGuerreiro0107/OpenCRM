import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Building2, Handshake, Hash, Lock, Paperclip, Users } from "lucide-react";
import type { ChatAttachment, ChatConversation, ChatMessage } from "@opencrm/shared-types";
import { archiveChannel, conversationName, deleteMessage, editMessage, getConversation, joinChannel, leaveChannel, listMessages, markRead, sendMessage } from "@/lib/chat-api";
import { errorMessage } from "@/lib/errors";
import { useAuth } from "@/lib/AuthContext";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { EditChannelDialog, MembersDialog } from "./ChatDialogs";
import { Composer, MentionTextarea, mentionsStillIn, type ComposedMessage, type Mention } from "./ChatComposer";
import { MessageAttachments, MessageText } from "./ChatMessageParts";
import { PresenceLabel, TypingLine } from "./ChatPresence";
import { useRoom } from "@/lib/rt";

const LISBON = "Europe/Lisbon";
const dayKey = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: LISBON });
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("pt-PT", { timeZone: LISBON, hour: "2-digit", minute: "2-digit" });

/** «Hoje», «Ontem» ou «quarta-feira, 30 de dezembro». */
function dayLabel(iso: string) {
  const today = dayKey(new Date().toISOString());
  const yesterday = dayKey(new Date(Date.now() - 86_400_000).toISOString());
  const key = dayKey(iso);
  if (key === today) return "Hoje";
  if (key === yesterday) return "Ontem";
  const text = new Date(iso).toLocaleDateString("pt-PT", { timeZone: LISBON, weekday: "long", day: "numeric", month: "long" });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Uma mensagem que ainda não chegou ao servidor. */
interface Pending {
  clientMessageId: string;
  body: string;
  attachments: ChatAttachment[];
  mentionIds: string[];
  mentions: Mention[];
  failed: boolean;
}

/** Junta as mensagens novas às que já se mostram (pelo id; as mais recentes substituem), por ordem do `seq`. */
function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]) {
  const byId = new Map(current.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

function MessageItem({ message, myId, onChanged }: { message: ChatMessage; myId?: string; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.body);
  const [mentions, setMentions] = useState<Mention[]>(message.mentions);
  const canSave = draft.trim().length > 0 || message.attachments.length > 0;
  const save = useMutation({
    mutationFn: () => editMessage(message.id, draft, mentionsStillIn(draft, mentions)),
    onSuccess: () => {
      setEditing(false);
      onChanged();
    },
  });
  const remove = useMutation({ mutationFn: () => deleteMessage(message.id), onSuccess: onChanged });

  if (message.deleted) {
    return <p className="italic text-muted-foreground">{message.deletedByModeration ? "Mensagem apagada pela moderação" : "Mensagem apagada"}</p>;
  }
  if (editing) {
    return (
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <MentionTextarea
          conversationId={message.channelId}
          value={draft}
          onChange={setDraft}
          mentions={mentions}
          onMentionsChange={setMentions}
          aria-label="Editar a mensagem"
          className="min-h-[60px]"
          autoFocus
          onKeyDown={(e) => {
            if (e.key === "Escape") setEditing(false);
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (canSave) save.mutate();
            }
          }}
        />
        {save.isError && <p className="text-sm text-red-700">{errorMessage(save.error, "Não foi possível guardar.")}</p>}
        <div className="flex gap-2">
          <Button type="submit" size="sm" disabled={save.isPending || !canSave}>
            Guardar
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)}>
            Cancelar
          </Button>
        </div>
      </form>
    );
  }
  return (
    <div className="group">
      <MessageText body={message.body} mentions={message.mentions} myId={myId} />
      <MessageAttachments items={message.attachments} />
      {(message.can.edit || message.can.delete) && (
        <div className="mt-1 flex gap-3 text-xs text-muted-foreground opacity-70 group-hover:opacity-100">
          {message.can.edit && (
            <button
              type="button"
              className="hover:text-foreground hover:underline"
              onClick={() => {
                setDraft(message.body);
                setMentions(message.mentions);
                save.reset();
                setEditing(true);
              }}
            >
              Editar
            </button>
          )}
          {message.can.delete && (
            <button
              type="button"
              className="hover:text-foreground hover:underline"
              disabled={remove.isPending}
              onClick={() => {
                if (window.confirm(`Apagar esta mensagem${message.attachments.length ? " e os anexos" : ""}? No lugar fica «Mensagem apagada».`)) remove.mutate();
              }}
            >
              Apagar
            </button>
          )}
        </div>
      )}
      {remove.isError && <p className="text-xs text-red-700">{errorMessage(remove.error, "Não foi possível apagar.")}</p>}
    </div>
  );
}

/** O registo do CRM ligado ao canal (Fase 10f2). Os negócios só têm o quadro dos funis. */
function LinkLine({ link }: { link: ChatConversation["link"] }) {
  if (!link) return null;
  const Icon = link.type === "COMPANY" ? Building2 : Handshake;
  const noun = link.type === "COMPANY" ? "Empresa" : "Negócio";
  return (
    <p className="flex items-center gap-1 text-sm text-muted-foreground">
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {link.id ? (
        <>
          {noun}:{" "}
          <Link to={link.type === "COMPANY" ? `/empresas/${link.id}` : "/funis"} className="text-primary hover:underline">
            {link.name}
          </Link>
        </>
      ) : (
        `${noun} (sem acesso)`
      )}
    </p>
  );
}

function Header({ conversation, onBack }: { conversation: ChatConversation; onBack: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<"members" | "edit" | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["chat"] });
  const leave = useMutation({
    mutationFn: () => leaveChannel(conversation.id),
    onSuccess: () => {
      void refresh();
      navigate("/chat");
    },
  });
  const archive = useMutation({ mutationFn: () => archiveChannel(conversation.id), onSuccess: refresh });
  const Icon = conversation.kind === "PUBLIC" ? Hash : conversation.kind === "PRIVATE" ? Lock : Users;
  const error = leave.error ?? archive.error;
  return (
    <header className="space-y-1 border-b border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" className="md:hidden" onClick={onBack} aria-label="Voltar às conversas">
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <Icon className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h2 className="min-w-0 flex-1 truncate font-semibold">{conversationName(conversation)}</h2>
        {conversation.role && (
          <Button size="sm" variant="outline" onClick={() => setDialog("members")}>
            {conversation.memberCount === 1 ? "1 pessoa" : `${conversation.memberCount} pessoas`}
          </Button>
        )}
        {conversation.can.manage && (
          <Button size="sm" variant="outline" onClick={() => setDialog("edit")}>
            Editar
          </Button>
        )}
        {conversation.can.leave && (
          <Button
            size="sm"
            variant="outline"
            disabled={leave.isPending}
            onClick={() => {
              if (window.confirm(`Sair de «${conversationName(conversation)}»?${conversation.kind === "PRIVATE" ? " Só voltas se alguém te acrescentar." : ""}`)) leave.mutate();
            }}
          >
            Sair
          </Button>
        )}
        {conversation.can.manage && (
          <Button
            size="sm"
            variant="outline"
            disabled={archive.isPending}
            onClick={() => {
              if (window.confirm(`Arquivar «${conversationName(conversation)}»? Fica só de leitura para quem lá está.`)) archive.mutate();
            }}
          >
            Arquivar
          </Button>
        )}
      </div>
      {/* Fase 10f3: numa direta de duas pessoas, se a outra está ligada. */}
      {conversation.kind === "DIRECT" && conversation.people?.length === 1 && <PresenceLabel userId={conversation.people[0].id} />}
      {conversation.description && <p className="text-sm text-muted-foreground">{conversation.description}</p>}
      <LinkLine link={conversation.link} />
      {conversation.archivedAt && <p className="text-sm text-amber-900">Arquivado: só de leitura.</p>}
      {error && <p className="text-sm text-red-700">{errorMessage(error, "Não foi possível.")}</p>}
      {dialog === "members" && <MembersDialog conversation={conversation} onClose={() => setDialog(null)} />}
      {dialog === "edit" && <EditChannelDialog conversation={conversation} onClose={() => setDialog(null)} />}
    </header>
  );
}

/** Com o separador à vista, a conversa aberta marca-se como lida (noutro separador, fica por ler). */
function useReading() {
  const [reading, setReading] = useState(() => document.visibilityState === "visible");
  useEffect(() => {
    const update = () => setReading(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return reading;
}

/**
 * Uma conversa aberta (Fase 10f1). As mensagens mais recentes pedem-se de novo a cada aviso do tempo real; as
 * anteriores juntam-se à frente com «Mensagens anteriores». Enviar mostra a mensagem logo («a enviar…») e acerta-a
 * com a resposta; o mesmo envio repetido não duplica (o servidor reconhece o `clientMessageId`).
 */
export function ConversationView({ id, onBack }: { id: string; onBack: () => void }) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const reading = useReading();
  const conversation = useQuery({ queryKey: ["chat", "conversation", id], queryFn: () => getConversation(id), retry: false });
  const canRead = !!conversation.data?.can.read;
  // Fase 10f3: a sala da conversa no /rt («a escrever…»), só para quem a lê (os membros).
  useRoom(canRead ? `chat:${id}` : null);
  const latest = useQuery({ queryKey: ["chat", "messages", id], queryFn: () => listMessages(id), enabled: canRead });

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [pending, setPending] = useState<Pending[]>([]);
  /** A última lida quando se abriu (a linha «Novas mensagens» fica até se mudar de conversa). */
  const [unreadFrom, setUnreadFrom] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const keepOffset = useRef<number | null>(null);
  const markedSeq = useRef(0);

  // (Cada conversa monta a sua vista: a página dá-lhe `key={id}`.)

  // As mais recentes: juntam-se às que se mostram. Se não se tocam (chegaram mais de uma página), recomeça-se nelas.
  useEffect(() => {
    const page = latest.data;
    if (!page) return;
    setUnreadFrom((current) => current ?? page.lastReadSeq);
    setMessages((current) => {
      const lastShown = current[current.length - 1]?.seq ?? 0;
      if (current.length && page.items.length && page.hasOlder && page.items[0].seq > lastShown) {
        setHasOlder(true);
        return page.items;
      }
      if (!current.length) setHasOlder(page.hasOlder);
      return mergeMessages(current, page.items);
    });
    // As minhas que já chegaram deixam de estar «a enviar».
    const mine = new Set(page.items.map((m) => m.clientMessageId).filter(Boolean));
    setPending((list) => list.filter((p) => !mine.has(p.clientMessageId)));
  }, [latest.data]);

  // Marcar como lida até à última mostrada, quando se está a ler.
  const lastSeq = messages[messages.length - 1]?.seq ?? 0;
  useEffect(() => {
    if (!reading || !canRead || lastSeq === 0 || lastSeq <= markedSeq.current) return;
    if (lastSeq <= (conversation.data?.lastReadSeq ?? 0)) {
      markedSeq.current = lastSeq;
      return;
    }
    markedSeq.current = lastSeq;
    void markRead(id, lastSeq).then(() => {
      void queryClient.invalidateQueries({ queryKey: ["chat", "unread"] });
      void queryClient.invalidateQueries({ queryKey: ["chat", "conversations"] });
    });
  }, [reading, canRead, lastSeq, id, conversation.data?.lastReadSeq, queryClient]);

  // O scroll: ao abrir e ao chegar mensagens, fica no fim (se lá estava); ao carregar as anteriores, fica onde estava.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (keepOffset.current !== null) {
      el.scrollTop = el.scrollHeight - keepOffset.current;
      keepOffset.current = null;
    } else if (atBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, pending]);

  const loadOlder = async () => {
    if (!messages.length) return;
    setLoadingOlder(true);
    try {
      const page = await listMessages(id, { before: messages[0].seq });
      if (listRef.current) keepOffset.current = listRef.current.scrollHeight - listRef.current.scrollTop;
      setMessages((current) => mergeMessages(current, page.items));
      setHasOlder(page.hasOlder);
    } finally {
      setLoadingOlder(false);
    }
  };

  const deliver = async (item: Pending) => {
    try {
      const sent = await sendMessage(id, { body: item.body, clientMessageId: item.clientMessageId, attachmentIds: item.attachments.map((a) => a.id), mentionIds: item.mentionIds });
      setMessages((current) => mergeMessages(current, [sent]));
      setPending((list) => list.filter((p) => p.clientMessageId !== item.clientMessageId));
      markedSeq.current = Math.max(markedSeq.current, sent.seq);
      void queryClient.invalidateQueries({ queryKey: ["chat", "conversations"] });
    } catch (error) {
      setPending((list) => list.map((p) => (p.clientMessageId === item.clientMessageId ? { ...p, failed: true } : p)));
      // Arquivada ou já sem acesso: o cabeçalho mostra porquê.
      void conversation.refetch();
      throw error;
    }
  };

  const submit = (message: ComposedMessage) => {
    const item: Pending = { clientMessageId: crypto.randomUUID(), ...message, failed: false };
    setPending((list) => [...list, item]);
    atBottom.current = true;
    void deliver(item).catch(() => undefined);
  };

  const join = useMutation({ mutationFn: () => joinChannel(id), onSuccess: () => queryClient.invalidateQueries({ queryKey: ["chat"] }) });

  const refreshMessages = () => {
    void queryClient.invalidateQueries({ queryKey: ["chat", "messages", id] });
  };

  const firstUnread = useMemo(
    () => (unreadFrom === null ? null : (messages.find((m) => m.seq > unreadFrom && m.author.id !== user?.id && !m.deleted)?.id ?? null)),
    [messages, unreadFrom, user?.id],
  );

  if (conversation.isLoading) return <p className="p-4 text-sm text-muted-foreground">A carregar...</p>;
  if (conversation.isError || !conversation.data) {
    return (
      <div className="space-y-2 p-4 text-sm">
        <p>{errorMessage(conversation.error, "Conversa não encontrada.")}</p>
        <Button size="sm" variant="outline" onClick={onBack}>
          Voltar às conversas
        </Button>
      </div>
    );
  }
  const c = conversation.data;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Header conversation={c} onBack={onBack} />
      {!c.can.read ? (
        <div className="space-y-3 p-6 text-sm">
          <p>Ainda não estás neste canal público. Entra para ler e escrever.</p>
          <Button disabled={join.isPending || !c.can.join} onClick={() => join.mutate()}>
            Entrar no canal
          </Button>
          {join.isError && <p className="text-red-700">{errorMessage(join.error, "Não foi possível entrar.")}</p>}
        </div>
      ) : (
        <>
          <div
            ref={listRef}
            className="min-h-0 flex-1 space-y-1 overflow-y-auto p-3"
            aria-label="Mensagens"
            role="log"
            onScroll={(e) => {
              const el = e.currentTarget;
              atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
            }}
          >
            {hasOlder && (
              <div className="flex justify-center pb-2">
                <Button size="sm" variant="outline" disabled={loadingOlder} onClick={() => void loadOlder()}>
                  {loadingOlder ? "A carregar..." : "Mensagens anteriores"}
                </Button>
              </div>
            )}
            {latest.isLoading && <p className="text-sm text-muted-foreground">A carregar...</p>}
            {!latest.isLoading && messages.length === 0 && pending.length === 0 && <p className="text-sm text-muted-foreground">Ainda não há mensagens. Escreve a primeira.</p>}
            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
              const sameAuthor = !newDay && prev && prev.author.id === m.author.id && new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < 5 * 60_000 && m.id !== firstUnread;
              return (
                <Fragment key={m.id}>
                  {newDay && (
                    <p className="py-2 text-center text-xs font-medium text-muted-foreground" role="separator">
                      {dayLabel(m.createdAt)}
                    </p>
                  )}
                  {m.id === firstUnread && (
                    <p className="flex items-center gap-2 py-1 text-xs font-semibold text-red-700" role="separator">
                      <span className="h-px flex-1 bg-red-300" />
                      Novas mensagens
                      <span className="h-px flex-1 bg-red-300" />
                    </p>
                  )}
                  <article className={cn("rounded-md px-2 text-sm hover:bg-muted/40", sameAuthor ? "py-0.5" : "pt-2")} aria-label={`${m.author.name}, ${timeOf(m.createdAt)}`}>
                    {!sameAuthor && (
                      <p className="flex items-baseline gap-2">
                        <span className="font-semibold">{m.author.name}</span>
                        <time className="text-xs text-muted-foreground" dateTime={m.createdAt}>
                          {timeOf(m.createdAt)}
                        </time>
                        {m.editedAt && !m.deleted && <span className="text-xs text-muted-foreground">(editada)</span>}
                      </p>
                    )}
                    {sameAuthor && m.editedAt && !m.deleted && <span className="float-right text-xs text-muted-foreground">(editada)</span>}
                    <MessageItem message={m} myId={user?.id} onChanged={refreshMessages} />
                  </article>
                </Fragment>
              );
            })}
            {pending.map((p) => (
              <article key={p.clientMessageId} className="rounded-md px-2 pt-2 text-sm" aria-label="A enviar">
                <p className="flex items-baseline gap-2">
                  <span className="font-semibold">{user?.name}</span>
                  <span className={cn("text-xs", p.failed ? "text-red-700" : "text-muted-foreground")}>{p.failed ? "Não enviada" : "a enviar…"}</span>
                </p>
                <div className={cn(!p.failed && "opacity-60")}>
                  <MessageText body={p.body} mentions={p.mentions.map((m) => ({ ...m, active: true }))} myId={user?.id} />
                  {p.attachments.length > 0 && (
                    <ul className="mt-1 flex flex-wrap gap-2 text-xs text-muted-foreground" aria-label="Anexos">
                      {p.attachments.map((a) => (
                        <li key={a.id} className="flex items-center gap-1 rounded-md border border-border px-2 py-1">
                          <Paperclip className="h-3 w-3" aria-hidden />
                          {a.filename}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {p.failed && (
                  <div className="mt-1 flex gap-3 text-xs">
                    <button
                      type="button"
                      className="text-primary hover:underline"
                      onClick={() => {
                        setPending((list) => list.map((x) => (x.clientMessageId === p.clientMessageId ? { ...x, failed: false } : x)));
                        void deliver(p).catch(() => undefined);
                      }}
                    >
                      Tentar de novo
                    </button>
                    <button type="button" className="text-muted-foreground hover:underline" onClick={() => setPending((list) => list.filter((x) => x.clientMessageId !== p.clientMessageId))}>
                      Descartar
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
          {canRead && <TypingLine room={`chat:${id}`} />}
          {c.can.post ? (
            <Composer conversationId={id} placeholder={`Escrever para ${conversationName(c)}`} onSend={submit} />
          ) : (
            <p className="border-t border-border p-3 text-sm text-muted-foreground">{c.archivedAt ? "Esta conversa está arquivada: já não se escreve aqui." : "Não podes escrever nesta conversa."}</p>
          )}
        </>
      )}
    </div>
  );
}
