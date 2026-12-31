import { useEffect, useRef, useState, type KeyboardEvent, type TextareaHTMLAttributes } from "react";
import { useQuery } from "@tanstack/react-query";
import { Paperclip, X } from "lucide-react";
import type { ChatAttachment, ChatPerson } from "@opencrm/shared-types";
import { ATTACHMENTS_PER_MESSAGE, ATTACHMENT_MAX_BYTES, MESSAGE_MAX_LENGTH, discardAttachment, formatSize, listMembers, uploadAttachment } from "@/lib/chat-api";
import { errorMessage } from "@/lib/errors";
import { useAuth } from "@/lib/AuthContext";
import { sendTyping } from "@/lib/rt";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

/** A caixa de escrita do chat (Fase 10f2): `@` para mencionar os membros da conversa, e os anexos. */

export type Mention = Pick<ChatPerson, "id" | "name">;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** As menções escolhidas que continuam no texto (como no servidor: `@Nome`, sem o nome continuar). */
export function mentionsStillIn(text: string, mentions: Mention[]): string[] {
  return mentions.filter((m) => new RegExp(`@${escapeRegExp(m.name)}(?![\\p{L}\\p{N}])`, "iu").test(text)).map((m) => m.id);
}

/**
 * O `@...` que se está a escrever antes do cursor (do `@` ao cursor, numa linha, até 30 caracteres). Acabado num espaço
 * não conta: é o que fica depois de escolher alguém (e Enter tem de voltar a enviar).
 */
function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0 || (at > 0 && !/\s/.test(before[at - 1]))) return null;
  const query = before.slice(at + 1);
  if (query.length > 30 || /[\n@]/.test(query) || /\s$/.test(query)) return null;
  return { start: at, query };
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

interface MentionTextareaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange"> {
  conversationId: string;
  value: string;
  onChange: (value: string) => void;
  mentions: Mention[];
  onMentionsChange: (mentions: Mention[]) => void;
}

/**
 * Caixa de texto com menções: ao escrever `@`, a lista dos membros da conversa (com pesquisa). Escolher alguém (Enter,
 * Tab ou clique) escreve `@Nome`. Com a lista aberta, Enter escolhe (não envia); Escape fecha.
 */
export function MentionTextarea({ conversationId, value, onChange, mentions, onMentionsChange, onKeyDown, className, ...rest }: MentionTextareaProps) {
  const { user } = useAuth();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [active, setActive] = useState<{ start: number; query: string } | null>(null);
  const [highlight, setHighlight] = useState(0);
  const people = useQuery({
    queryKey: ["chat", "mention-people", conversationId, active?.query ?? ""],
    queryFn: () => listMembers(conversationId, { search: active?.query.trim() || undefined, limit: 20 }),
    enabled: active !== null,
    staleTime: 30_000,
  });
  const options = (people.data?.items ?? [])
    .map((m) => m.user)
    .filter((u) => u.id !== user?.id && u.active && (!active?.query || fold(u.name).includes(fold(active.query.trim()))))
    .slice(0, 8);
  const open = active !== null && options.length > 0;

  const refresh = (text: string, caret: number) => {
    const next = mentionQuery(text, caret);
    setActive(next);
    if (next?.query !== active?.query) setHighlight(0);
  };

  const choose = (person: ChatPerson) => {
    if (!active) return;
    const el = ref.current;
    const caret = el?.selectionStart ?? value.length;
    const insert = `@${person.name} `;
    const text = value.slice(0, active.start) + insert + value.slice(caret);
    onChange(text);
    if (!mentions.some((m) => m.id === person.id)) onMentionsChange([...mentions, { id: person.id, name: person.name }]);
    setActive(null);
    const pos = active.start + insert.length;
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(pos, pos);
    });
  };

  const keyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setHighlight((h) => (h + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
        e.preventDefault();
        choose(options[Math.min(highlight, options.length - 1)]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setActive(null);
        return;
      }
    }
    onKeyDown?.(e);
  };

  return (
    <div className="relative flex-1">
      <Textarea
        {...rest}
        ref={ref}
        value={value}
        maxLength={MESSAGE_MAX_LENGTH}
        className={className}
        onChange={(e) => {
          onChange(e.target.value);
          refresh(e.target.value, e.target.selectionStart);
        }}
        onSelect={(e) => refresh(e.currentTarget.value, e.currentTarget.selectionStart)}
        onBlur={() => setTimeout(() => setActive(null), 150)}
        onKeyDown={keyDown}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? `mentions-${conversationId}` : undefined}
      />
      {open && (
        <ul id={`mentions-${conversationId}`} role="listbox" aria-label="Mencionar" className="absolute bottom-full left-0 z-20 mb-1 w-64 overflow-hidden rounded-md border border-border bg-background shadow-md">
          {options.map((person, i) => (
            <li
              key={person.id}
              role="option"
              aria-selected={i === highlight}
              className={cn("cursor-pointer px-3 py-1.5 text-sm", i === highlight ? "bg-muted" : "hover:bg-muted/60")}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(person);
              }}
              onMouseEnter={() => setHighlight(i)}
            >
              @{person.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Um ficheiro na caixa de escrita: a carregar, carregado (pronto a enviar) ou com erro. */
interface Upload {
  key: string;
  name: string;
  size: number;
  progress: number;
  status: "uploading" | "done" | "failed";
  attachment?: ChatAttachment;
  error?: string;
}

export interface ComposedMessage {
  body: string;
  attachments: ChatAttachment[];
  mentionIds: string[];
  mentions: Mention[];
}

/**
 * A caixa de escrita: texto com menções, anexos (botão, arrastar ou colar), Enter envia e Shift+Enter muda de linha.
 * Os ficheiros carregam logo; a mensagem só sai com todos carregados.
 */
export function Composer({ conversationId, placeholder, onSend }: { conversationId: string; placeholder: string; onSend: (message: ComposedMessage) => void }) {
  const [draft, setDraft] = useState("");
  const [mentions, setMentions] = useState<Mention[]>([]);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const writing = draft.trim().length > 0;

  // Fase 10f3: «a escrever…» para os outros da conversa (o /rt limita a um aviso a cada 3 s; apagar tudo ou enviar
  // avisa que parei).
  useEffect(() => {
    sendTyping(`chat:${conversationId}`, writing);
  }, [conversationId, writing, draft]);

  const update = (key: string, patch: Partial<Upload>) => setUploads((list) => list.map((u) => (u.key === key ? { ...u, ...patch } : u)));

  const addFiles = (files: File[]) => {
    const room = ATTACHMENTS_PER_MESSAGE - uploads.length;
    const accepted = files.slice(0, Math.max(0, room));
    const extra = files.length - accepted.length;
    const fresh: Upload[] = accepted.map((file) => ({
      key: crypto.randomUUID(),
      name: file.name,
      size: file.size,
      progress: 0,
      status: file.size > ATTACHMENT_MAX_BYTES ? "failed" : file.size === 0 ? "failed" : "uploading",
      error: file.size > ATTACHMENT_MAX_BYTES ? "Tem mais de 25 MB" : file.size === 0 ? "Está vazio" : undefined,
    }));
    if (extra > 0) {
      fresh.push({ key: crypto.randomUUID(), name: `${extra} ${extra === 1 ? "ficheiro" : "ficheiros"} a mais`, size: 0, progress: 0, status: "failed", error: `No máximo ${ATTACHMENTS_PER_MESSAGE} por mensagem` });
    }
    setUploads((list) => [...list, ...fresh]);
    accepted.forEach((file, i) => {
      const item = fresh[i];
      if (item.status !== "uploading") return;
      uploadAttachment(conversationId, file, (progress) => update(item.key, { progress }))
        .then((attachment) => update(item.key, { status: "done", attachment, progress: 1 }))
        .catch((err) => update(item.key, { status: "failed", error: errorMessage(err, "Não foi possível carregar") }));
    });
  };

  const removeUpload = (u: Upload) => {
    setUploads((list) => list.filter((x) => x.key !== u.key));
    if (u.attachment) void discardAttachment(u.attachment.id).catch(() => undefined);
  };

  const ready = uploads.filter((u) => u.status === "done" && u.attachment).map((u) => u.attachment!);
  const busy = uploads.some((u) => u.status === "uploading");
  const canSend = !busy && (draft.trim().length > 0 || ready.length > 0);

  const submit = () => {
    if (!canSend) return;
    const body = draft.trim();
    onSend({ body, attachments: ready, mentionIds: mentionsStillIn(body, mentions), mentions: mentions.filter((m) => mentionsStillIn(body, [m]).length > 0) });
    setDraft("");
    setMentions([]);
    // Os que falharam ficam à vista até se tirarem; os enviados saem.
    setUploads((list) => list.filter((u) => u.status === "failed"));
  };

  return (
    <form
      className={cn("border-t border-border p-3", dragging && "bg-primary/5")}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        addFiles([...e.dataTransfer.files]);
      }}
    >
      {uploads.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-2" aria-label="Anexos por enviar">
          {uploads.map((u) => (
            <li key={u.key} className={cn("flex max-w-xs items-center gap-2 rounded-md border px-2 py-1 text-xs", u.status === "failed" ? "border-red-300 text-red-800" : "border-border")}>
              <Paperclip className="h-3 w-3 shrink-0" aria-hidden />
              <span className="min-w-0 truncate">{u.name}</span>
              <span className="shrink-0 text-muted-foreground">
                {u.status === "uploading" ? `${Math.round(u.progress * 100)}%` : u.status === "failed" ? u.error : formatSize(u.size)}
              </span>
              <button type="button" className="shrink-0 text-muted-foreground hover:text-foreground disabled:opacity-40" aria-label={`Tirar ${u.name}`} disabled={u.status === "uploading"} onClick={() => removeUpload(u)}>
                <X className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-end gap-2">
        <input
          ref={fileInput}
          type="file"
          multiple
          className="hidden"
          aria-label="Escolher ficheiros"
          onChange={(e) => {
            addFiles([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
        <Button type="button" variant="outline" size="sm" className="h-11" onClick={() => fileInput.current?.click()} disabled={uploads.length >= ATTACHMENTS_PER_MESSAGE} aria-label="Anexar ficheiros" title="Anexar ficheiros">
          <Paperclip className="h-4 w-4" />
        </Button>
        <MentionTextarea
          conversationId={conversationId}
          value={draft}
          onChange={setDraft}
          mentions={mentions}
          onMentionsChange={setMentions}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          onPaste={(e) => {
            const files = [...e.clipboardData.files];
            if (files.length) {
              e.preventDefault();
              addFiles(files);
            }
          }}
          placeholder={placeholder}
          aria-label="Escrever uma mensagem"
          className="min-h-[44px] resize-none"
          rows={2}
        />
        <Button type="submit" disabled={!canSend}>
          Enviar
        </Button>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Enter envia; Shift+Enter muda de linha; @ menciona alguém da conversa.
        {busy && " A carregar os ficheiros…"}
        {draft.length > MESSAGE_MAX_LENGTH - 200 && ` ${draft.length}/${MESSAGE_MAX_LENGTH} caracteres.`}
      </p>
    </form>
  );
}
