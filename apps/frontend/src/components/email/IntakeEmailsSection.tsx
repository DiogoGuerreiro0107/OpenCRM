import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { EmailIntakeMessage } from "@opencrm/shared-types";
import { listIntakeMessages } from "@/lib/email-intake-api";
import { useModuleEnabled } from "@/lib/useModules";
import { Badge } from "@/components/ui/badge";
import { AttachmentRow } from "./EmailMessageDetail";
import { REDACTED_EMAIL_TEXT } from "./redacted";

const formatDate = (iso: string) => new Date(iso).toLocaleString("pt-PT", { dateStyle: "medium", timeStyle: "short" });
const PREVIEW = 300;

function MessageItem({ message }: { message: EmailIntakeMessage }) {
  const [open, setOpen] = useState(false);
  const text = (message.textBody ?? "").trim();
  const long = text.length > PREVIEW;
  if (message.redactedAt) {
    return (
      <li className="space-y-1 rounded-md border border-border p-3 text-sm text-muted-foreground">
        {REDACTED_EMAIL_TEXT} · {formatDate(message.sentAt)}
      </li>
    );
  }
  return (
    <li className="space-y-1.5 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{message.subject || "(sem assunto)"}</span>
        <Badge className={message.kind === "ORIGIN" ? "border-sky-200 bg-sky-50 text-sky-800" : ""}>{message.kind === "ORIGIN" ? "Origem" : "Resposta"}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        {message.fromName ? `${message.fromName} <${message.fromAddress}>` : message.fromAddress} · {formatDate(message.sentAt)}
      </p>
      {text ? (
        <p className="whitespace-pre-wrap text-sm">
          {open || !long ? text : `${text.slice(0, PREVIEW)}…`}
          {long && (
            <button type="button" className="ml-1 text-xs text-primary hover:underline" onClick={() => setOpen((v) => !v)}>
              {open ? "Mostrar menos" : "Mostrar tudo"}
            </button>
          )}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">(sem texto)</p>
      )}
      {message.attachments.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <p className="text-xs font-medium text-muted-foreground">Anexos ({message.attachments.length})</p>
          {message.attachments.map((attachment) => (
            <AttachmentRow key={attachment.id} attachment={attachment} />
          ))}
        </div>
      )}
    </li>
  );
}

/**
 * Os emails de uma ficha criada pela entrada por email (Fase 9f): o de origem e as respostas que se juntaram, com os
 * anexos. Não mostra nada se o módulo estiver desligado ou a ficha não tiver emails.
 */
export function IntakeEmailsSection({ target, framed = false }: { target: { workItemId: string } | { leadId: string }; framed?: boolean }) {
  const enabled = useModuleEnabled("entrada-email");
  const key = "workItemId" in target ? ["intake-messages", "task", target.workItemId] : ["intake-messages", "lead", target.leadId];
  const { data: messages } = useQuery({ queryKey: key, queryFn: () => listIntakeMessages(target), enabled });
  if (!enabled || !messages || messages.length === 0) return null;
  return (
    <section aria-label="Emails" className={framed ? "space-y-2 rounded-lg border border-border bg-background p-4" : "space-y-2 border-t border-border pt-4"}>
      <h3 className="text-sm font-semibold">
        Emails <span className="font-normal text-muted-foreground">({messages.length})</span>
      </h3>
      <ul className="space-y-2">
        {messages.map((m) => (
          <MessageItem key={m.intakeId} message={m} />
        ))}
      </ul>
    </section>
  );
}
