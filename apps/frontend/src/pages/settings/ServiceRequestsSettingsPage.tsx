import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ServiceTag } from "@opencrm/shared-types";
import {
  addServiceAgent,
  createServiceTag,
  deleteServiceTag,
  getServiceTag,
  listServiceAgents,
  listServiceTags,
  removeServiceAgent,
  TAG_NAME_MAX_LENGTH,
  updateServiceTag,
} from "@/lib/service-requests-api";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { UserPicker } from "@/components/pickers";
import { WORK_ITEM_COLORS } from "@/components/WorkItemTypeBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TagBadge } from "@/pages/service-requests/ServiceTags";

const when = (iso: string) => new Date(iso).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" });

/** A equipa do atendimento: quem recebe na rotativa e é avisado dos por atribuir. */
function TeamSection() {
  const queryClient = useQueryClient();
  const { data: team = [], isLoading, isError } = useQuery({ queryKey: ["service-agents"], queryFn: listServiceAgents });
  const [picked, setPicked] = useState("");
  const done = () => queryClient.invalidateQueries({ queryKey: ["service-agents"] });
  const add = useMutation({
    mutationFn: (userId: string) => addServiceAgent(userId),
    onSuccess: () => {
      setPicked("");
      done();
    },
  });
  const remove = useMutation({ mutationFn: (userId: string) => removeServiceAgent(userId), onSuccess: done });
  const members = new Set(team.map((a) => a.id));
  return (
    <section className="space-y-3 rounded-lg border border-border bg-background p-4" aria-labelledby="team-title">
      <div>
        <h2 id="team-title" className="text-lg font-semibold">
          Equipa
        </h2>
        <p className="text-sm text-muted-foreground">
          Com a atribuição «Rotativa pela equipa», cada pedido novo vai para quem está há mais tempo sem receber um (salta quem está desativado ou ausente
          hoje). Com «Ficam por atribuir», a equipa é avisada de cada pedido novo. A atribuição escolhe-se nas{" "}
          <Link to="/configuracoes/extensoes/atendimento" className="underline">
            definições do atendimento
          </Link>
          .
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-64 flex-1 space-y-1">
          <Label htmlFor="agent-add">Acrescentar à equipa</Label>
          <UserPicker id="agent-add" value={picked} emptyLabel="Escolher utilizador" onChange={(id) => setPicked(id)} />
        </div>
        <Button disabled={!picked || members.has(picked) || add.isPending} onClick={() => add.mutate(picked)}>
          {add.isPending ? "A acrescentar..." : "Acrescentar"}
        </Button>
      </div>
      {picked && members.has(picked) && <p className="text-sm text-amber-700">Essa pessoa já está na equipa.</p>}
      {(add.isError || remove.isError) && <p className="text-sm text-red-600">{errorMessage(add.error ?? remove.error, "Não foi possível mudar a equipa.")}</p>}
      {isLoading ? (
        <p className="text-sm text-muted-foreground">A carregar...</p>
      ) : isError ? (
        <p className="text-sm text-red-600">Não foi possível carregar a equipa.</p>
      ) : team.length === 0 ? (
        <p className="text-sm text-muted-foreground">Ninguém na equipa. Sem equipa, a rotativa deixa os pedidos a quem os recebe.</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {team.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="font-medium">{a.name}</span>
              <span className="text-muted-foreground">{a.email}</span>
              {!a.active && <Badge>Desativado</Badge>}
              <span className="ml-auto text-xs text-muted-foreground">{a.lastAssignedAt ? `Último pela rotativa: ${when(a.lastAssignedAt)}` : "Ainda não recebeu pela rotativa"}</span>
              <Button
                size="sm"
                variant="outline"
                disabled={remove.isPending}
                onClick={() => {
                  if (confirm(`Tirar ${a.name} da equipa? Os pedidos que já tem ficam com ele.`)) remove.mutate(a.id);
                }}
              >
                Tirar
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const COLORS = Object.keys(WORK_ITEM_COLORS);

/** Criar ou alterar uma etiqueta: nome, cor e ativa; apagar tira-a dos pedidos. */
function TagDialog({ tag, onClose }: { tag: ServiceTag | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(tag?.name ?? "");
  const [color, setColor] = useState(tag?.color ?? "slate");
  const [active, setActive] = useState(tag?.active ?? true);
  const { data: detail } = useQuery({ queryKey: ["service-request-tags", "one", tag?.id], queryFn: () => getServiceTag(tag!.id), enabled: !!tag });
  const done = () => {
    queryClient.invalidateQueries({ queryKey: ["service-request-tags"] });
    queryClient.invalidateQueries({ queryKey: ["service-requests"] });
    onClose();
  };
  const save = useMutation({
    mutationFn: () => (tag ? updateServiceTag(tag.id, { name: name.trim(), color, active }) : createServiceTag({ name: name.trim(), color, active })),
    onSuccess: done,
  });
  const remove = useMutation({ mutationFn: () => deleteServiceTag(tag!.id), onSuccess: done });
  return (
    <Dialog open onClose={onClose}>
      <DialogHeader>
        <DialogTitle>{tag ? "Editar etiqueta" : "Nova etiqueta"}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) save.mutate();
        }}
      >
        <div className="space-y-1">
          <Label htmlFor="tag-name">Nome *</Label>
          <Input id="tag-name" value={name} maxLength={TAG_NAME_MAX_LENGTH} onChange={(e) => setName(e.target.value)} required />
        </div>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">Cor</legend>
          <div className="flex flex-wrap gap-2">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={color === c}
                aria-label={WORK_ITEM_COLORS[c].label}
                title={WORK_ITEM_COLORS[c].label}
                onClick={() => setColor(c)}
                className={cn("h-7 w-7 rounded-full border-2", WORK_ITEM_COLORS[c].dot, color === c ? "border-foreground" : "border-transparent")}
              />
            ))}
          </div>
          <div className="pt-1">
            <TagBadge tag={{ id: "preview", name: name.trim() || "Etiqueta", color, active }} />
          </div>
        </fieldset>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={active} onChange={(e) => setActive(e.target.checked)} />
          <span>
            Ativa
            <span className="block text-xs text-muted-foreground">Desativada, fica nos pedidos onde já está, mas deixa de se oferecer.</span>
          </span>
        </label>
        {(save.isError || remove.isError) && <p className="text-sm text-red-600">{errorMessage(save.error ?? remove.error, "Não foi possível guardar.")}</p>}
        <div className="flex justify-between pt-2">
          {tag ? (
            <Button
              type="button"
              variant="outline"
              disabled={remove.isPending}
              onClick={() => {
                const uses = detail?.requests ?? 0;
                if (confirm(uses > 0 ? `Apagar a etiqueta «${tag.name}»? Sai de ${uses} ${uses === 1 ? "pedido" : "pedidos"}. Para a guardar nos pedidos, desativa-a.` : `Apagar a etiqueta «${tag.name}»?`)) remove.mutate();
              }}
            >
              Apagar
            </Button>
          ) : (
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
          )}
          <Button type="submit" disabled={save.isPending || !name.trim()}>
            {save.isPending ? "A guardar..." : "Guardar"}
          </Button>
        </div>
        {detail && detail.requests > 0 && (
          <p className="text-xs text-muted-foreground">
            Em {detail.requests} {detail.requests === 1 ? "pedido" : "pedidos"}.
          </p>
        )}
      </form>
    </Dialog>
  );
}

const ACTIVE_FILTERS = [
  { value: "true", label: "Ativas" },
  { value: "false", label: "Desativadas" },
  { value: "", label: "Todas" },
] as const;

function TagsSection() {
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const [active, setActive] = useState<"true" | "false" | "">("true");
  const [editing, setEditing] = useState<{ tag: ServiceTag | null } | null>(null);
  const list = usePagedList(["service-request-tags", "list", term, active], (cursor) => listServiceTags({ search: term || undefined, active: active || undefined, cursor, limit: 50 }));
  return (
    <section className="space-y-3 rounded-lg border border-border bg-background p-4" aria-labelledby="tags-title">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="tags-title" className="text-lg font-semibold">
            Etiquetas
          </h2>
          <p className="text-sm text-muted-foreground">Para arrumar os pedidos (até 10 por pedido) e filtrar a caixa. Quem trata dos pedidos põe-nas e tira-as.</p>
        </div>
        <Button onClick={() => setEditing({ tag: null })}>Nova etiqueta</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Pesquisar etiquetas" placeholder="Nome..." value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" />
        <div className="flex overflow-hidden rounded-md border border-border" role="group" aria-label="Estado">
          {ACTIVE_FILTERS.map((f) => (
            <button key={f.value} type="button" aria-pressed={active === f.value} onClick={() => setActive(f.value)} className={cn("px-3 py-1.5 text-sm", active === f.value ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      {list.isLoading ? (
        <p className="text-sm text-muted-foreground">A carregar...</p>
      ) : list.isError ? (
        <p className="text-sm text-red-600">Não foi possível carregar as etiquetas.</p>
      ) : list.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{term ? "Nenhuma etiqueta encontrada." : "Nenhuma etiqueta."}</p>
      ) : (
        <ul className="flex flex-wrap gap-2" aria-label="Etiquetas">
          {list.items.map((t) => (
            <li key={t.id}>
              <button type="button" className="rounded hover:ring-2 hover:ring-ring" onClick={() => setEditing({ tag: t })} aria-label={`Editar a etiqueta ${t.name}${t.active ? "" : " (desativada)"}`}>
                <TagBadge tag={t} className="px-2 py-1 text-sm" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <LoadMore shown={list.items.length} hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["etiqueta", "etiquetas"]} />
      {editing && <TagDialog key={editing.tag?.id ?? "new"} tag={editing.tag} onClose={() => setEditing(null)} />}
    </section>
  );
}

/** Configurações › Atendimento (Fase 10h3): a equipa e as etiquetas dos pedidos. */
export function ServiceRequestsSettingsPage() {
  return (
    <div className="max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Atendimento</h1>
        <p className="text-sm text-muted-foreground">
          A equipa e as etiquetas dos pedidos. Como se atribuem os pedidos novos, as chamadas perdidas e o resto estão nas{" "}
          <Link to="/configuracoes/extensoes/atendimento" className="underline">
            definições do atendimento
          </Link>
          ; os prazos, nas <Link to="/configuracoes/sla" className="underline">políticas de SLA</Link>.
        </p>
      </div>
      <TeamSection />
      <TagsSection />
    </div>
  );
}
