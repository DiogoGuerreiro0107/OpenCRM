import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import type { ChatAttachment, ChatPerson } from "@opencrm/shared-types";
import { attachmentUrl, formatSize } from "@/lib/chat-api";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

/** Partes de uma mensagem do chat (Fases 10f1 e 10f2): o texto com ligações e menções, e os anexos. */

const URL_PATTERN = /(https?:\/\/[^\s<>"]+)/g;
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Os `@Nome` das pessoas mencionadas, destacados (os meus com mais força). Como no servidor: o nome não continua. */
function WithMentions({ text, mentions, myId }: { text: string; mentions: ChatPerson[]; myId?: string }) {
  if (!mentions.length) return <>{text}</>;
  const names = [...mentions].sort((a, b) => b.name.length - a.name.length);
  const pattern = new RegExp(`@(${names.map((m) => escapeRegExp(m.name)).join("|")})(?![\\p{L}\\p{N}])`, "giu");
  const parts = text.split(pattern);
  return (
    <>
      {parts.map((part, i) => {
        if (i % 2 === 0) return <Fragment key={i}>{part}</Fragment>;
        const person = mentions.find((m) => m.name.toLocaleLowerCase("pt") === part.toLocaleLowerCase("pt"));
        const mine = !!person && person.id === myId;
        return (
          <span key={i} className={cn("rounded px-0.5 font-medium", mine ? "bg-amber-200 text-amber-950" : "bg-primary/10 text-primary")}>
            @{part}
          </span>
        );
      })}
    </>
  );
}

/** O texto como foi escrito (quebras de linha incluídas), com as ligações a abrir noutro separador e as menções. */
export function MessageText({ body, mentions = [], myId }: { body: string; mentions?: ChatPerson[]; myId?: string }) {
  if (!body) return null;
  const parts = body.split(URL_PATTERN);
  return (
    <p className="whitespace-pre-wrap break-words">
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="text-primary underline">
            {part}
          </a>
        ) : (
          <WithMentions key={i} text={part} mentions={mentions} myId={myId} />
        ),
      )}
    </p>
  );
}

/** Descarregar: pede um link novo (vale 5 minutos) e abre-o; o servidor diz ao browser que é para guardar. */
function useDownload(id: string) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      window.open(await attachmentUrl(id), "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(errorMessage(err, "Não foi possível abrir o ficheiro."));
    } finally {
      setBusy(false);
    }
  };
  return { download, error, busy };
}

function ImageAttachment({ attachment }: { attachment: ChatAttachment }) {
  // O link da miniatura vale 5 minutos: pede-se outro antes de acabar.
  // Fora do prefixo ["chat"]: as invalidações do chat não voltam a pedir o link (um anexo apagado daria 404).
  const url = useQuery({ queryKey: ["chat-attachment-url", attachment.id], queryFn: () => attachmentUrl(attachment.id), staleTime: 4 * 60_000, gcTime: 5 * 60_000 });
  const { download, error, busy } = useDownload(attachment.id);
  return (
    <figure className="space-y-1">
      <button type="button" onClick={() => void download()} disabled={busy} className="block" title={`Descarregar ${attachment.filename}`}>
        {url.data ? (
          <img src={url.data} alt={attachment.filename} loading="lazy" className="max-h-48 max-w-[16rem] rounded-md border border-border object-contain" />
        ) : (
          <span className="flex h-24 w-32 items-center justify-center rounded-md border border-border text-xs text-muted-foreground">{url.isError ? "Sem miniatura" : "A carregar..."}</span>
        )}
      </button>
      <figcaption className="text-xs text-muted-foreground">
        {attachment.filename} · {formatSize(attachment.size)}
      </figcaption>
      {error && <p className="text-xs text-red-700">{error}</p>}
    </figure>
  );
}

function FileAttachment({ attachment }: { attachment: ChatAttachment }) {
  const { download, error, busy } = useDownload(attachment.id);
  return (
    <div>
      <button
        type="button"
        onClick={() => void download()}
        disabled={busy}
        className="flex max-w-xs items-center gap-2 rounded-md border border-border px-3 py-2 text-left text-sm hover:bg-muted/60"
        title={`Descarregar ${attachment.filename}`}
      >
        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{attachment.filename}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{formatSize(attachment.size)}</span>
      </button>
      {error && <p className="text-xs text-red-700">{error}</p>}
    </div>
  );
}

/** Os anexos de uma mensagem: as imagens em miniatura, os outros como ficheiros para descarregar. */
export function MessageAttachments({ items }: { items: ChatAttachment[] }) {
  if (!items.length) return null;
  return (
    <ul className="mt-1 flex flex-wrap items-start gap-2" aria-label="Anexos">
      {items.map((a) => (
        <li key={a.id}>{a.image ? <ImageAttachment attachment={a} /> : <FileAttachment attachment={a} />}</li>
      ))}
    </ul>
  );
}
