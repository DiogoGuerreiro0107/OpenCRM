import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ServiceRequest, ServiceRequestMessage, TaskPriority, TaskStatus } from "@opencrm/shared-types";
import {
  AWAITING_LABELS,
  CHANNEL_LABELS,
  claimServiceRequest,
  convertServiceRequest,
  convertServiceRequestToLead,
  convertServiceRequestToOrder,
  customerLabel,
  getServiceRequest,
  listServiceRequestMessages,
  NOTE_MAX_LENGTH,
  noteServiceRequest,
  REPLY_MAX_LENGTH,
  replyServiceRequest,
  REQUEST_STATUS_LABELS,
  retryServiceRequestMessage,
} from "@/lib/service-requests-api";
import { applyTemplateVariables, listEmailTemplates } from "@/lib/email-templates-api";
import { updateTask, type TaskInput } from "@/lib/tasks-api";
import { PRIORITY_LABELS } from "@/lib/sla-api";
import { LoadMore, usePagedList } from "@/lib/pagination";
import { useModuleEnabled } from "@/lib/useModules";
import { useCanWrite } from "@/lib/useCanWrite";
import { useAuth } from "@/lib/AuthContext";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { CompanyPicker, ContactPicker, UserPicker } from "@/components/pickers";
import { CustomFieldsSection } from "@/components/CustomFieldsSection";
import { AttachmentRow } from "@/components/email/EmailMessageDetail";
import { REDACTED_EMAIL_TEXT } from "@/components/email/redacted";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ChannelIcon } from "./ChannelIcon";
import { RequestTagsEditor } from "./ServiceTags";
import { SlaSection } from "../service-cases/SlaSection";

const formatDate = (iso: string) => new Date(iso).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" });
const isOpen = (status: TaskStatus) => status === "PENDING" || status === "IN_PROGRESS";

const REDACTED_TEXT = "Texto apagado (anonimização ou prazo de conservação).";

/** O envio de uma resposta por WhatsApp (o n8n confirma), com «Tentar outra vez» quando não saiu. */
function DeliveryStatus({ m, requestId, canRetry }: { m: ServiceRequestMessage; requestId: string; canRetry: boolean }) {
  const queryClient = useQueryClient();
  const retry = useMutation({
    mutationFn: () => retryServiceRequestMessage(requestId, m.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["service-requests"] }),
  });
  if (!m.delivery) return null;
  const { status, error } = m.delivery;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs" role="status">
      {status === "PENDING" && <span className="text-muted-foreground">A enviar pelo WhatsApp...</span>}
      {status === "SENT" && <span className="text-green-700">Enviada pelo WhatsApp</span>}
      {status === "FAILED" && (
        <>
          <span className="text-red-600">Não saiu: {error ?? "sem razão indicada"}</span>
          {canRetry && !m.redacted && (
            <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-xs" disabled={retry.isPending} onClick={() => retry.mutate()}>
              {retry.isPending ? "A pôr na fila..." : "Tentar outra vez"}
            </Button>
          )}
        </>
      )}
      {retry.isError && <span className="text-red-600">{errorMessage(retry.error, "Não foi possível voltar a enviar.")}</span>}
    </div>
  );
}

/** Uma mensagem da conversa: do cliente à esquerda, nossa à direita, as notas internas destacadas. */
function MessageBubble({ m, customer, requestId, canRetry }: { m: ServiceRequestMessage; customer: string; requestId: string; canRetry: boolean }) {
  const e = m.email;
  const who =
    m.kind === "INBOUND"
      ? e
        ? e.fromName
          ? `${e.fromName} <${e.fromAddress}>`
          : e.fromAddress
        : m.author
          ? `${customer} (registado por ${m.author.name})`
          : customer
      : (m.author?.name ?? "Utilizador removido");
  const label = m.kind === "NOTE" ? "Nota interna" : m.kind === "OUTBOUND" ? "Resposta" : "Cliente";
  return (
    <article
      aria-label={`${label}: ${who}`}
      className={cn(
        "max-w-[85%] space-y-1 rounded-md border p-3 text-sm",
        m.kind === "INBOUND" && "mr-auto border-border bg-muted/40",
        m.kind === "OUTBOUND" && "ml-auto border-sky-200 bg-sky-50",
        m.kind === "NOTE" && "mx-auto w-full border-amber-200 bg-amber-50",
      )}
    >
      <header className="flex flex-wrap items-baseline gap-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{who}</span>
        {m.kind === "NOTE" && <span>· nota interna (não vai para o cliente)</span>}
        {m.kind !== "NOTE" && m.channel !== "EMAIL" && (
          <span className="inline-flex items-center gap-1">
            · <ChannelIcon channel={m.channel} /> {CHANNEL_LABELS[m.channel]}
          </span>
        )}
        <span className="ml-auto">{formatDate(e?.sentAt ?? m.createdAt)}</span>
      </header>
      {e?.subject && m.kind === "INBOUND" && <p className="text-xs font-medium">{e.subject}</p>}
      {e ? (
        e.redacted ? (
          <p className="italic text-muted-foreground">{REDACTED_EMAIL_TEXT}</p>
        ) : (
          <p className="whitespace-pre-wrap break-words">{e.textBody || <span className="italic text-muted-foreground">(sem texto)</span>}</p>
        )
      ) : m.redacted ? (
        <p className="italic text-muted-foreground">{REDACTED_TEXT}</p>
      ) : (
        <p className="whitespace-pre-wrap break-words">{m.body}</p>
      )}
      {m.delivery && <DeliveryStatus m={m} requestId={requestId} canRetry={canRetry} />}
      {e && !e.redacted && e.attachments.length > 0 && (
        <div className="space-y-1 pt-1">
          {e.attachments.map((a) => (
            <AttachmentRow key={a.id} attachment={a} />
          ))}
        </div>
      )}
    </article>
  );
}

/** A conversa: as mais recentes em baixo; «Carregar anteriores» em cima. */
function Thread({ request, canWrite }: { request: ServiceRequest; canWrite: boolean }) {
  const id = request.id;
  const customer = customerLabel(request);
  const canRetry = canWrite && request.status !== "CANCELLED";
  const list = usePagedList(["service-requests", "messages", id], (cursor) => listServiceRequestMessages(id, { cursor, limit: 30 }));
  if (list.isLoading) return <p className="p-4 text-sm text-muted-foreground">A carregar a conversa...</p>;
  if (list.isError) return <p className="p-4 text-sm text-red-600">Não foi possível carregar a conversa.</p>;
  return (
    // Em coluna invertida: a lista vem das mais recentes para trás, e a mais recente fica junto da caixa de escrever.
    <div className="flex min-h-0 flex-1 flex-col-reverse gap-3 overflow-y-auto p-4" aria-label="Conversa">
      {list.items.map((m) => (
        <MessageBubble key={m.id} m={m} customer={customer} requestId={id} canRetry={canRetry} />
      ))}
      <LoadMore shown={list.items.length} hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["mensagem", "mensagens"]} label="Carregar anteriores" />
    </div>
  );
}

/** Por que não se pode responder a este pedido (fechado, anonimizado, sem canal de resposta), ou null. */
function cantReplyReason(request: ServiceRequest): string | null {
  if (request.status === "CANCELLED") return "O pedido está fechado: reabre-o para responder.";
  if (request.replyChannel) return null;
  return request.channel === "EMAIL" || request.channel === "WHATSAPP"
    ? "O pedido já não tem o endereço do cliente (foi anonimizado)."
    : "Este pedido não tem por onde responder (sem o email do cliente): liga ao cliente e deixa uma nota.";
}

/** Responder ao cliente (por email, pela caixa do pedido, ou por WhatsApp, pelo n8n) ou deixar uma nota interna. */
function Composer({ request }: { request: ServiceRequest }) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  // Sem canal de resposta (uma chamada perdida, um pedido ao balcão sem email), começa na nota.
  const [mode, setMode] = useState<"reply" | "note">(request.replyChannel ? "reply" : "note");
  const [text, setText] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [warning, setWarning] = useState<string | null>(null);
  const { data: templates } = useQuery({ queryKey: ["email-templates"], queryFn: listEmailTemplates });
  const active = (templates ?? []).filter((t) => t.active);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["service-requests"] });
  const reply = useMutation({
    mutationFn: (resolve: boolean) => replyServiceRequest(request.id, { body: text, resolve }),
    onSuccess: (res) => {
      setText("");
      setTemplateId("");
      setWarning(res.warning);
      refresh();
    },
  });
  const note = useMutation({
    mutationFn: () => noteServiceRequest(request.id, text),
    onSuccess: () => {
      setText("");
      setWarning(null);
      refresh();
    },
  });
  const cantReply = cantReplyReason(request);
  const whatsapp = request.replyChannel === "WHATSAPP";
  const max = mode === "reply" ? REPLY_MAX_LENGTH : NOTE_MAX_LENGTH;
  const busy = reply.isPending || note.isPending;
  const error = reply.error ?? note.error;

  function applyTemplate(id: string) {
    setTemplateId(id);
    const t = active.find((x) => x.id === id);
    if (!t) return;
    setText(
      applyTemplateVariables(t.body, {
        nome_cliente: request.contact?.name ?? request.customerName ?? "",
        empresa: request.company?.name ?? "",
        responsavel: user?.name ?? "",
        telefone: request.contact?.phone ?? request.customerPhone ?? "",
        email: request.contact?.email ?? (request.replyChannel === "EMAIL" ? request.customerAddress : null) ?? "",
      }),
    );
  }

  return (
    <form
      className="space-y-2 border-t border-border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (mode === "note") note.mutate();
        else reply.mutate(false);
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1" role="tablist" aria-label="Escrever">
          {(["reply", "note"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={cn("rounded-md border border-border px-2 py-1 text-xs", mode === m ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted")}
            >
              {m === "note" ? "Nota interna" : whatsapp ? "Responder por WhatsApp" : request.replyChannel === "EMAIL" ? "Responder por email" : "Responder ao cliente"}
            </button>
          ))}
        </div>
        {mode === "reply" && active.length > 0 && (
          <Select aria-label="Modelo" value={templateId} onChange={(e) => applyTemplate(e.target.value)} className="ml-auto h-8 w-56 text-xs">
            <option value="">Usar um modelo...</option>
            {active.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        )}
      </div>
      {mode === "reply" && cantReply ? (
        <p className="text-sm text-muted-foreground">{cantReply}</p>
      ) : (
        <>
          <Textarea
            aria-label={mode === "reply" ? "Resposta" : "Nota"}
            value={text}
            maxLength={max}
            rows={4}
            onChange={(e) => setText(e.target.value)}
            placeholder={
              mode === "note"
                ? "Só a equipa vê as notas."
                : whatsapp
                  ? `Para ${request.customerAddress}, por WhatsApp (sai pelo n8n)`
                  : `Para ${request.customerAddress}${request.account ? `, a partir de ${request.account.email}` : ""}`
            }
            className={cn(mode === "note" && "bg-amber-50")}
          />
          <div className="flex flex-wrap items-center gap-2">
            {mode === "reply" ? (
              <>
                <Button type="submit" size="sm" disabled={busy || !text.trim()}>
                  {reply.isPending ? "A enviar..." : "Enviar"}
                </Button>
                {isOpen(request.status) && (
                  <Button type="button" size="sm" variant="outline" disabled={busy || !text.trim()} onClick={() => reply.mutate(true)}>
                    Enviar e resolver
                  </Button>
                )}
              </>
            ) : (
              <Button type="submit" size="sm" disabled={busy || !text.trim()}>
                {note.isPending ? "A guardar..." : "Adicionar nota"}
              </Button>
            )}
            <span className="ml-auto text-xs text-muted-foreground">
              {text.length}/{max}
            </span>
          </div>
        </>
      )}
      {warning && <p className="text-sm text-amber-700">{warning}</p>}
      {error && <p className="text-sm text-red-600">{errorMessage(error, mode === "reply" ? "Não foi possível enviar a resposta." : "Não foi possível guardar a nota.")}</p>}
    </form>
  );
}

type ConvertTarget = "case" | "lead" | "order";

/** O que muda entre as três conversões: o título, a explicação, o responsável, o pedido e para onde vai a ligação. */
const CONVERT: Record<
  ConvertTarget,
  { title: string; hint: string; assignee: string; created: string; invalidate: string; run: (id: string, input: { assigneeId: string; resolve: boolean }) => Promise<{ label: string; to: string; warning: string | null }> }
> = {
  case: {
    title: "Converter em assistência",
    hint: "O título passa à assistência e a primeira mensagem do cliente a problema reportado, com o mesmo cliente.",
    assignee: "Responsável da assistência",
    created: "Criada a assistência",
    invalidate: "service-cases",
    run: async (id, input) => {
      const res = await convertServiceRequest(id, input);
      return { label: res.serviceCase.code, to: `/assistencias/${res.serviceCase.id}`, warning: res.warning };
    },
  },
  lead: {
    title: "Converter em lead",
    hint: "A lead fica com o cliente do pedido (a empresa, o contacto, o email e o telefone) e, nas observações, o que ele escreveu. A origem é «Atendimento».",
    assignee: "Responsável da lead",
    created: "Criada a lead",
    invalidate: "leads",
    run: async (id, input) => {
      const res = await convertServiceRequestToLead(id, input);
      return { label: res.lead.name, to: "/leads", warning: res.warning };
    },
  },
  order: {
    title: "Converter em encomenda",
    hint: "Cria um rascunho com o cliente do pedido e, nas observações, o que ele escreveu. As linhas põem-se depois, na encomenda.",
    assignee: "Responsável da encomenda",
    created: "Criado o rascunho da encomenda",
    invalidate: "orders",
    run: async (id, input) => {
      const res = await convertServiceRequestToOrder(id, input);
      return { label: res.order.code, to: `/encomendas/${res.order.id}`, warning: res.warning };
    },
  },
};

/** Converter em assistência, lead ou encomenda (Fase 10h4): por omissão resolve o pedido. */
function ConvertDialog({ request, target, onClose }: { request: ServiceRequest; target: ConvertTarget; onClose: () => void }) {
  const queryClient = useQueryClient();
  const spec = CONVERT[target];
  const [assigneeId, setAssigneeId] = useState(request.assignee.id);
  const [resolve, setResolve] = useState(true);
  const [done, setDone] = useState<{ label: string; to: string; warning: string | null } | null>(null);
  const convert = useMutation({
    mutationFn: () => spec.run(request.id, { assigneeId, resolve }),
    onSuccess: (res) => {
      setDone(res);
      queryClient.invalidateQueries({ queryKey: ["service-requests"] });
      queryClient.invalidateQueries({ queryKey: [spec.invalidate] });
    },
  });
  return (
    <Dialog open onClose={onClose}>
      <DialogHeader>
        <DialogTitle>{spec.title}</DialogTitle>
      </DialogHeader>
      {done ? (
        <div className="space-y-3 text-sm">
          <p>
            {spec.created}{" "}
            <Link className="font-medium text-primary hover:underline" to={done.to}>
              {done.label}
            </Link>
            .
          </p>
          {done.warning && <p className="text-amber-700">{done.warning}</p>}
          <Button onClick={onClose}>Fechar</Button>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            convert.mutate();
          }}
        >
          <p className="text-sm text-muted-foreground">{spec.hint}</p>
          <div className="space-y-1">
            <Label htmlFor="convert-assignee">{spec.assignee}</Label>
            <UserPicker id="convert-assignee" value={assigneeId} allowEmpty={false} onChange={(v) => v && setAssigneeId(v)} selectedLabel={assigneeId === request.assignee.id ? request.assignee.name : undefined} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={resolve} onChange={(e) => setResolve(e.target.checked)} />
            Dar o pedido por resolvido
          </label>
          {convert.isError && <p className="text-sm text-red-600">{errorMessage(convert.error, "Não foi possível converter o pedido.")}</p>}
          <div className="flex gap-2">
            <Button type="submit" disabled={convert.isPending}>
              {convert.isPending ? "A converter..." : "Converter"}
            </Button>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

/** Por atribuir (Fase 10h3): quem o tem enquanto ninguém pega, e «Ficar com ele». */
function QueuedBanner({ request, canWrite }: { request: ServiceRequest; canWrite: boolean }) {
  const queryClient = useQueryClient();
  const claim = useMutation({
    mutationFn: () => claimServiceRequest(request.id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["service-requests"] });
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
  return (
    <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900" role="status">
      <p>
        <span className="font-medium">Por atribuir</span> desde {formatDate(request.queuedAt!)}. Enquanto ninguém pega nele, fica com {request.assignee.name}. Responder também fica com ele.
      </p>
      {canWrite && (
        <Button size="sm" disabled={claim.isPending} onClick={() => claim.mutate()}>
          {claim.isPending ? "A atribuir..." : "Ficar com ele"}
        </Button>
      )}
      {claim.isError && <p className="text-red-600">{errorMessage(claim.error, "Não foi possível ficar com o pedido.")}</p>}
    </div>
  );
}

/** O que se criou a partir do pedido: a assistência, a lead e a encomenda, com a ligação a cada uma. */
function ConversionLinks({ request }: { request: ServiceRequest }) {
  const links = [
    request.serviceCase && { key: "case", label: "na assistência", text: request.serviceCase.code, to: `/assistencias/${request.serviceCase.id}` },
    request.lead && { key: "lead", label: "na lead", text: request.lead.name, to: "/leads" },
    request.order && { key: "order", label: "na encomenda", text: request.order.code, to: `/encomendas/${request.order.id}` },
  ].filter((l): l is { key: string; label: string; text: string; to: string } => !!l);
  if (links.length === 0) return null;
  return (
    <ul className="space-y-1">
      {links.map((l) => (
        <li key={l.key}>
          Convertido {l.label}{" "}
          <Link className="font-medium text-primary hover:underline" to={l.to}>
            {l.text}
          </Link>
          .
        </li>
      ))}
    </ul>
  );
}

/** O painel ao lado: estado, responsável, prioridade, cliente (pela API das tarefas), etiquetas, prazos, conversão e campos. */
function SidePanel({ request, canWrite }: { request: ServiceRequest; canWrite: boolean }) {
  const queryClient = useQueryClient();
  const servicesOn = useModuleEnabled("assistencias");
  const leadsOn = useModuleEnabled("leads");
  const ordersOn = useModuleEnabled("encomendas");
  const canWriteLeads = useCanWrite("leads");
  const canWriteOrders = useCanWrite("orders");
  const [converting, setConverting] = useState<ConvertTarget | null>(null);
  const hasCustomer = !!request.company || !!request.contact;
  const update = useMutation({
    mutationFn: (input: Partial<TaskInput>) => updateTask(request.id, input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["service-requests"] });
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
  const disabled = !canWrite || update.isPending;
  const queued = request.queuedAt !== null && isOpen(request.status);
  return (
    <aside className="max-h-[40%] shrink-0 space-y-4 overflow-y-auto border-t border-border p-4 text-sm lg:max-h-none lg:w-80 lg:border-l lg:border-t-0" aria-label="Detalhes do pedido">
      {queued && <QueuedBanner request={request} canWrite={canWrite} />}
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          <Badge>{REQUEST_STATUS_LABELS[request.status]}</Badge>
          {isOpen(request.status) && <Badge className={cn(request.awaiting === "US" && "border-red-200 bg-red-50 text-red-800")}>{AWAITING_LABELS[request.awaiting]}</Badge>}
        </div>
        {canWrite && (
          <div className="flex flex-wrap gap-2">
            {isOpen(request.status) ? (
              <>
                <Button size="sm" variant="outline" disabled={disabled} onClick={() => update.mutate({ status: "DONE" })}>
                  Resolver
                </Button>
                <Button size="sm" variant="outline" disabled={disabled} onClick={() => update.mutate({ status: "CANCELLED" })}>
                  Fechar sem resolver
                </Button>
              </>
            ) : (
              <Button size="sm" variant="outline" disabled={disabled} onClick={() => update.mutate({ status: "IN_PROGRESS" })}>
                Reabrir
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="space-y-1">
        <Label htmlFor="sr-assignee">Responsável</Label>
        <UserPicker id="sr-assignee" value={request.assignee.id} selectedLabel={request.assignee.name} allowEmpty={false} disabled={disabled} onChange={(v) => v && v !== request.assignee.id && update.mutate({ assigneeId: v })} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="sr-priority">Prioridade</Label>
        <Select id="sr-priority" value={request.priority} disabled={disabled} onChange={(e) => update.mutate({ priority: e.target.value as TaskPriority })}>
          {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="sr-company">Empresa</Label>
        <CompanyPicker id="sr-company" value={request.company?.id ?? ""} selectedLabel={request.company?.name} disabled={disabled} onChange={(v) => update.mutate({ companyId: v || null })} />
        {request.company && (
          <Link className="text-xs text-primary hover:underline" to={`/empresas/${request.company.id}`}>
            Abrir a ficha da empresa
          </Link>
        )}
      </div>
      <div className="space-y-1">
        <Label htmlFor="sr-contact">Contacto</Label>
        <ContactPicker id="sr-contact" value={request.contact?.id ?? ""} selectedLabel={request.contact?.name} companyId={request.company?.id ?? null} disabled={disabled} onChange={(v) => update.mutate({ contactId: v || null })} />
        {request.contact && (
          <Link className="text-xs text-primary hover:underline" to={`/contactos/${request.contact.id}`}>
            Abrir a ficha do contacto
          </Link>
        )}
      </div>
      {update.isError && <p className="text-red-600">{errorMessage(update.error, "Não foi possível alterar o pedido.")}</p>}
      <RequestTagsEditor request={request} canWrite={canWrite} />
      {request.sla?.policy && (
        <div className="space-y-1">
          <h3 className="font-medium">Prazos</h3>
          <SlaSection sla={request.sla} />
        </div>
      )}
      <dl className="space-y-1 text-xs text-muted-foreground">
        <div>
          <dt className="inline">Canal: </dt>
          <dd className="inline">{CHANNEL_LABELS[request.channel]}</dd>
        </div>
        {request.customerPhone && (
          <div>
            <dt className="inline">Telefone: </dt>
            <dd className="inline">
              <a className="text-primary hover:underline" href={`tel:${request.customerPhone}`}>
                {request.customerPhone}
              </a>
            </dd>
          </div>
        )}
        {request.replyChannel === "EMAIL" && (
          <div>
            <dt className="inline">Caixa: </dt>
            <dd className="inline">{request.account?.email ?? "a predefinida"}</dd>
          </div>
        )}
        <div>
          <dt className="inline">Recebido: </dt>
          <dd className="inline">{formatDate(request.createdAt)}</dd>
        </div>
        <div>
          <dt className="inline">Primeira resposta: </dt>
          <dd className="inline">{request.firstResponseAt ? formatDate(request.firstResponseAt) : "ainda não"}</dd>
        </div>
      </dl>
      <ConversionLinks request={request} />
      {canWrite && (
        <div className="flex flex-wrap gap-2">
          {servicesOn && !request.serviceCase && (
            <Button size="sm" variant="outline" onClick={() => setConverting("case")}>
              Converter em assistência
            </Button>
          )}
          {leadsOn && canWriteLeads && !request.lead && (
            <Button size="sm" variant="outline" onClick={() => setConverting("lead")}>
              Converter em lead
            </Button>
          )}
          {ordersOn && canWriteOrders && !request.order && (
            <Button
              size="sm"
              variant="outline"
              disabled={!hasCustomer}
              title={hasCustomer ? undefined : "Liga o pedido a uma empresa ou a um contacto: a encomenda precisa de cliente"}
              onClick={() => setConverting("order")}
            >
              Converter em encomenda
            </Button>
          )}
        </div>
      )}
      <div className="space-y-2">
        <h3 className="font-medium">Campos personalizados</h3>
        <CustomFieldsSection entityType="WORK_ITEM" entityId={request.id} scopeId="PEDIDO" />
      </div>
      {converting && <ConvertDialog request={request} target={converting} onClose={() => setConverting(null)} />}
    </aside>
  );
}

/** O pedido aberto: cabeçalho, conversa, caixa de escrever e o painel ao lado. */
export function ServiceRequestView({ id, onBack }: { id: string; onBack: () => void }) {
  const canWrite = useCanWrite("dailyWork");
  const { data: request, isLoading, isError } = useQuery({ queryKey: ["service-requests", "one", id], queryFn: () => getServiceRequest(id), retry: false });
  if (isLoading) return <p className="p-6 text-sm text-muted-foreground">A carregar...</p>;
  if (isError || !request) {
    return (
      <div className="space-y-2 p-6 text-sm">
        <p className="text-muted-foreground">Pedido não encontrado.</p>
        <button type="button" className="text-primary hover:underline" onClick={onBack}>
          Voltar aos pedidos
        </button>
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="space-y-1 border-b border-border p-3">
          <button type="button" className="text-xs text-muted-foreground hover:underline 2xl:hidden" onClick={onBack}>
            ← Pedidos
          </button>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <ChannelIcon channel={request.channel} />
            <span className="font-mono text-sm text-muted-foreground">{request.code}</span>
            {request.title}
          </h2>
          <p className="text-xs text-muted-foreground">
            {customerLabel(request)} · {request.assignee.name} · {PRIORITY_LABELS[request.priority]}
          </p>
        </header>
        <Thread request={request} canWrite={canWrite} />
        {canWrite && <Composer request={request} />}
      </div>
      <SidePanel request={request} canWrite={canWrite} />
    </div>
  );
}
