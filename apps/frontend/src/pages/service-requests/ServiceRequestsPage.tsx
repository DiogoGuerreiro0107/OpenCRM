import { useState } from "react";
import { Link, NavLink, useNavigate, useParams } from "react-router-dom";
import type { ServiceRequest, ServiceRequestView } from "@opencrm/shared-types";
import { customerLabel, listServiceRequests, VIEW_LABELS, VIEWS } from "@/lib/service-requests-api";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { useModuleEnabled } from "@/lib/useModules";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ServiceRequestView as RequestView } from "./ServiceRequestView";
import { ChannelIcon } from "./ChannelIcon";
import { NewServiceRequestDialog } from "./NewServiceRequestDialog";
import { ServiceTagPicker, TagBadge } from "./ServiceTags";
import { SlaStateBadge } from "../service-cases/SlaSection";

const LISBON = "Europe/Lisbon";

/** A hora (hoje) ou o dia (antes), na lista. */
function whenShort(iso: string) {
  const d = new Date(iso);
  const sameDay = d.toLocaleDateString("sv-SE", { timeZone: LISBON }) === new Date().toLocaleDateString("sv-SE", { timeZone: LISBON });
  return sameDay ? d.toLocaleTimeString("pt-PT", { timeZone: LISBON, hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("pt-PT", { timeZone: LISBON, day: "2-digit", month: "2-digit" });
}

function RequestRow({ r }: { r: ServiceRequest }) {
  const open = r.status === "PENDING" || r.status === "IN_PROGRESS";
  const waiting = r.awaiting === "US" && open;
  const queued = open && r.queuedAt !== null;
  // O prazo só aparece quando pede atenção (em risco ou falhado).
  const late = r.sla?.open === "BREACHED" || r.sla?.open === "AT_RISK" ? r.sla.open : null;
  const extras = [waiting ? "à espera de resposta" : null, queued ? "por atribuir" : null, late === "BREACHED" ? "prazo falhado" : late === "AT_RISK" ? "prazo em risco" : null].filter(Boolean);
  return (
    <NavLink
      to={`/atendimento/${r.id}`}
      aria-label={`${r.code} ${r.title}${extras.length ? `, ${extras.join(", ")}` : ""}`}
      className={({ isActive }) => cn("block rounded-md p-2 text-sm hover:bg-muted", isActive && "bg-muted")}
    >
      <span className="flex items-baseline gap-2">
        <ChannelIcon channel={r.channel} className="self-center" />
        <span className="shrink-0 font-mono text-xs text-muted-foreground">{r.code}</span>
        <span className={cn("truncate", waiting ? "font-semibold" : "font-medium")}>{r.title}</span>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">{whenShort(r.lastMessageAt)}</span>
      </span>
      <span className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="truncate">{r.company?.name ?? r.contact?.name ?? customerLabel(r)}</span>
        <span className="ml-auto shrink-0">{queued ? <span className="font-medium text-amber-700">Por atribuir</span> : r.assignee.name.split(" ")[0]}</span>
        {waiting && <span className="h-2 w-2 shrink-0 rounded-full bg-red-600" aria-hidden />}
      </span>
      {(r.tags.length > 0 || late) && (
        <span className="mt-1 flex flex-wrap items-center gap-1" aria-hidden>
          {late && <SlaStateBadge state={late} label={late === "BREACHED" ? "Prazo falhado" : "Prazo em risco"} />}
          {r.tags.map((t) => (
            <TagBadge key={t.id} tag={t} className="py-0" />
          ))}
        </span>
      )}
    </NavLink>
  );
}

/**
 * Atendimento (Fases 10h1 a 10h3): à esquerda a caixa (separadores, «só os meus», pesquisa, etiqueta, «Novo pedido»), à direita o pedido aberto
 * (`/atendimento/:id`) com a conversa e o painel do pedido. A caixa, a conversa e o painel só cabem lado a lado em
 * ecrãs largos (2xl); abaixo disso, com um pedido aberto, a caixa esconde-se («← Pedidos» volta a ela).
 */
export function ServiceRequestsPage() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const canWrite = useCanWrite("dailyWork");
  const slaOn = useModuleEnabled("sla");
  const [creating, setCreating] = useState(false);
  const [chosenView, setView] = useState<ServiceRequestView>("OPEN");
  const views = VIEWS.filter((v) => v !== "OVERDUE" || slaOn);
  const view = views.includes(chosenView) ? chosenView : "OPEN";
  const [mine, setMine] = useState(false);
  const [search, setSearch] = useState("");
  const [tagId, setTagId] = useState("");
  const term = useDebounced(search.trim());
  const list = usePagedList(["service-requests", "list", view, mine, term, tagId], (cursor) =>
    listServiceRequests({ view, mine: mine || undefined, search: term || undefined, tagId: tagId || undefined, cursor, limit: 30 }),
  );

  return (
    <div className="-m-6 flex h-[calc(100%+3rem)] min-h-0">
      <section className={cn("flex w-full min-h-0 flex-col border-r border-border bg-background 2xl:w-96", id && "hidden 2xl:flex")} aria-label="Pedidos">
        <div className="space-y-2 border-b border-border p-3">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-lg font-semibold">Atendimento</h1>
            <div className="flex gap-2">
              <Button asChild size="sm" variant="outline">
                <Link to="/atendimento/indicadores">Indicadores</Link>
              </Button>
              {canWrite && (
                <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
                  Novo pedido
                </Button>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="Separadores">
            {views.map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                onClick={() => setView(v)}
                className={cn("rounded-md border border-border px-2 py-1 text-xs", view === v ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted")}
              >
                {VIEW_LABELS[v]}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Procurar (cliente, assunto, AT-…)" aria-label="Procurar pedido" />
            <label className="flex shrink-0 items-center gap-1 text-sm">
              <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
              Só os meus
            </label>
          </div>
          <ServiceTagPicker value={tagId} onChange={(id) => setTagId(id)} emptyLabel="Todas as etiquetas" placeholder="Filtrar por etiqueta" aria-label="Filtrar por etiqueta" />
        </div>
        <nav className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2" aria-label="Lista de pedidos">
          {list.isLoading ? (
            <p className="p-2 text-sm text-muted-foreground">A carregar...</p>
          ) : list.isError ? (
            <p className="p-2 text-sm text-red-600">Não foi possível carregar os pedidos.</p>
          ) : list.items.length === 0 ? (
            <p className="p-2 text-sm text-muted-foreground">{term ? "Nenhum pedido encontrado." : "Sem pedidos neste separador."}</p>
          ) : (
            list.items.map((r) => <RequestRow key={r.id} r={r} />)
          )}
          <LoadMore shown={list.items.length} hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["pedido", "pedidos"]} />
        </nav>
      </section>
      <section className={cn("min-h-0 min-w-0 flex-1 flex-col bg-background", id ? "flex" : "hidden 2xl:flex")} aria-label="Pedido">
        {id ? (
          <RequestView key={id} id={id} onBack={() => navigate("/atendimento")} />
        ) : (
          <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
            Escolhe um pedido à esquerda. Os pedidos entram pelas regras da entrada por email, pelo WhatsApp e pelo formulário do site (a API pública), pelas chamadas perdidas, ou registam-se à mão em «Novo pedido».
          </div>
        )}
      </section>
      {creating && (
        <NewServiceRequestDialog
          onClose={() => setCreating(false)}
          onCreated={(r) => {
            setCreating(false);
            navigate(`/atendimento/${r.id}`);
          }}
        />
      )}
    </div>
  );
}
