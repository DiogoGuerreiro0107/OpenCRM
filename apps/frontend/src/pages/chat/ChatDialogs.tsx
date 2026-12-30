import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import type { ChatConversation } from "@opencrm/shared-types";
import { addMembers, browseChannels, createChannel, joinChannel, listMembers, openDirect, removeMember, updateChannel } from "@/lib/chat-api";
import { errorMessage } from "@/lib/errors";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CompanyPicker, UserPicker } from "@/components/pickers";
import { CustomFieldsSection } from "@/components/CustomFieldsSection";
import { PresenceDot } from "./ChatPresence";

/** O chat (Fase 10f1): criar canais e mensagens diretas, procurar canais, editar e gerir as pessoas. */

/** Escolher várias pessoas: as escolhidas em etiquetas, mais um seletor com pesquisa. */
function PeoplePicker({ id, value, onChange, max }: { id: string; value: Array<{ id: string; name: string }>; onChange: (people: Array<{ id: string; name: string }>) => void; max?: number }) {
  const { user } = useAuth();
  const full = max !== undefined && value.length >= max;
  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Pessoas escolhidas">
          {value.map((person) => (
            <li key={person.id} className="flex items-center gap-1 rounded-full border border-border px-3 py-1 text-sm">
              {person.name}
              <button type="button" className="text-muted-foreground hover:text-foreground" aria-label={`Tirar ${person.name}`} onClick={() => onChange(value.filter((p) => p.id !== person.id))}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      {full ? (
        <p className="text-xs text-muted-foreground">Chegaste ao máximo de {max} pessoas.</p>
      ) : (
        <UserPicker
          id={id}
          value=""
          emptyLabel="Acrescentar uma pessoa"
          excludeId={user?.id}
          aria-label="Acrescentar uma pessoa"
          onChange={(personId, item) => {
            if (personId && item && !value.some((p) => p.id === personId)) onChange([...value, { id: personId, name: item.name }]);
          }}
        />
      )}
    </div>
  );
}

const refreshChat = (queryClient: ReturnType<typeof useQueryClient>) => queryClient.invalidateQueries({ queryKey: ["chat"] });

/** O registo do CRM a que o canal fica ligado (Fase 10f2): uma empresa ou um negócio. */
export interface ChannelLinkChoice {
  companyId: string | null;
  dealId: string | null;
  /** O nome do registo (para mostrar sem o pedir). */
  label: string | null;
}

/**
 * A ligação ao CRM no diálogo do canal: a empresa escolhe-se aqui (com pesquisa); um negócio só se liga a partir da
 * sua ficha (cartão «Conversas»), e aqui pode desligar-se.
 */
function LinkField({ value, onChange, fixed }: { value: ChannelLinkChoice; onChange: (v: ChannelLinkChoice) => void; fixed?: boolean }) {
  if (value.dealId || fixed) {
    return (
      <div className="flex items-center gap-2 text-sm">
        <span>
          {value.dealId ? "Negócio" : "Empresa"}: <strong>{value.label ?? "(sem acesso)"}</strong>
        </span>
        {!fixed && (
          <Button type="button" size="sm" variant="outline" onClick={() => onChange({ companyId: null, dealId: null, label: null })}>
            Desligar
          </Button>
        )}
      </div>
    );
  }
  return (
    <CompanyPicker
      id="channel-company"
      value={value.companyId ?? ""}
      selectedLabel={value.label}
      emptyLabel="Sem empresa"
      aria-label="Empresa ligada"
      onChange={(companyId, item) => onChange({ companyId: companyId || null, dealId: null, label: item?.name ?? null })}
    />
  );
}

export function NewChannelDialog({ onClose, link: initialLink, onCreated }: { onClose: () => void; link?: ChannelLinkChoice; onCreated?: (id: string) => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [kind, setKind] = useState<"PUBLIC" | "PRIVATE">("PUBLIC");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [people, setPeople] = useState<Array<{ id: string; name: string }>>([]);
  const [link, setLink] = useState<ChannelLinkChoice>(initialLink ?? { companyId: null, dealId: null, label: null });
  const save = useMutation({
    mutationFn: () =>
      createChannel({
        kind,
        name,
        description: description.trim() || null,
        memberIds: people.map((p) => p.id),
        ...(link.companyId ? { companyId: link.companyId } : {}),
        ...(link.dealId ? { dealId: link.dealId } : {}),
      }),
    onSuccess: (created) => {
      void refreshChat(queryClient);
      onClose();
      if (onCreated) onCreated(created.id);
      else navigate(`/chat/${created.id}`);
    },
  });
  return (
    <Dialog open onClose={onClose}>
      <DialogHeader>
        <DialogTitle>Novo canal</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Quem o vê</legend>
          <label className="flex items-start gap-2 text-sm">
            <input type="radio" name="kind" checked={kind === "PUBLIC"} onChange={() => setKind("PUBLIC")} className="mt-1" />
            <span>
              <strong>Público</strong> — qualquer pessoa o encontra em «Procurar canais» e entra.
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="radio" name="kind" checked={kind === "PRIVATE"} onChange={() => setKind("PRIVATE")} className="mt-1" />
            <span>
              <strong>Privado</strong> — só quem lá está o vê (nem o Administrador); tu escolhes quem entra.
            </span>
          </label>
        </fieldset>
        <div className="space-y-1">
          <Label htmlFor="channel-name">Nome</Label>
          <Input id="channel-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Comercial" autoFocus />
        </div>
        <div className="space-y-1">
          <Label htmlFor="channel-description">Descrição (opcional)</Label>
          <Textarea id="channel-description" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} className="min-h-[60px]" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="channel-people">Pessoas (além de ti)</Label>
          <PeoplePicker id="channel-people" value={people} onChange={setPeople} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="channel-company">Ligado a (opcional)</Label>
          <LinkField value={link} onChange={setLink} fixed={!!initialLink} />
        </div>
        {save.isError && (
          <p className="text-sm text-red-700" role="alert">
            {errorMessage(save.error, "Não foi possível criar o canal.")}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={save.isPending || !name.trim()}>
            Criar
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function NewDirectDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [people, setPeople] = useState<Array<{ id: string; name: string }>>([]);
  const open = useMutation({
    mutationFn: () => openDirect(people.map((p) => p.id)),
    onSuccess: (conversation) => {
      void refreshChat(queryClient);
      onClose();
      navigate(`/chat/${conversation.id}`);
    },
  });
  return (
    <Dialog open onClose={onClose}>
      <DialogHeader>
        <DialogTitle>Nova mensagem direta</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          open.mutate();
        }}
      >
        <p className="text-sm text-muted-foreground">Com uma pessoa ou um grupo até 8 (contigo). Com as mesmas pessoas, abre sempre a mesma conversa.</p>
        <PeoplePicker id="direct-people" value={people} onChange={setPeople} max={7} />
        {open.isError && (
          <p className="text-sm text-red-700" role="alert">
            {errorMessage(open.error, "Não foi possível abrir a conversa.")}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={open.isPending || people.length === 0}>
            Abrir a conversa
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function BrowseChannelsDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const list = usePagedList(["chat", "browse", term], (cursor) => browseChannels({ search: term || undefined, cursor, limit: 30 }));
  const join = useMutation({
    mutationFn: joinChannel,
    onSuccess: (conversation) => {
      void refreshChat(queryClient);
      onClose();
      navigate(`/chat/${conversation.id}`);
    },
  });
  return (
    <Dialog open onClose={onClose} className="max-w-xl">
      <DialogHeader>
        <DialogTitle>Procurar canais</DialogTitle>
      </DialogHeader>
      <div className="space-y-3">
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Procurar pelo nome" aria-label="Procurar pelo nome" autoFocus />
        {list.isLoading ? (
          <p className="text-sm text-muted-foreground">A carregar...</p>
        ) : list.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{term ? "Nenhum canal público com esse nome." : "Ainda não há canais públicos."}</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {list.items.map((c) => (
              <li key={c.id} className="flex items-center gap-3 p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium"># {c.name}</p>
                  {c.description && <p className="truncate text-muted-foreground">{c.description}</p>}
                  <p className="text-xs text-muted-foreground">{c.memberCount === 1 ? "1 pessoa" : `${c.memberCount} pessoas`}</p>
                </div>
                {c.joined ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      onClose();
                      navigate(`/chat/${c.id}`);
                    }}
                  >
                    Abrir
                  </Button>
                ) : (
                  <Button size="sm" disabled={join.isPending} onClick={() => join.mutate(c.id)}>
                    Entrar
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        <LoadMore shown={list.items.length} hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["canal", "canais"]} />
        {join.isError && (
          <p className="text-sm text-red-700" role="alert">
            {errorMessage(join.error, "Não foi possível entrar no canal.")}
          </p>
        )}
        <div className="flex justify-end">
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export function EditChannelDialog({ conversation, onClose }: { conversation: ChatConversation; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(conversation.name ?? "");
  const [description, setDescription] = useState(conversation.description ?? "");
  const original: ChannelLinkChoice = {
    companyId: conversation.link?.type === "COMPANY" ? conversation.link.id : null,
    dealId: conversation.link?.type === "DEAL" ? (conversation.link.id ?? "?") : null,
    label: conversation.link?.name ?? null,
  };
  const [link, setLink] = useState<ChannelLinkChoice>(original);
  const linkChanged = link.companyId !== original.companyId || link.dealId !== original.dealId;
  const save = useMutation({
    // A ligação só vai no pedido quando muda (quem não vê o negócio ligado pode mudar o nome sem a perder).
    mutationFn: () => updateChannel(conversation.id, { name, description: description.trim() || null, ...(linkChanged ? { companyId: link.companyId, dealId: link.dealId } : {}) }),
    onSuccess: () => {
      void refreshChat(queryClient);
      onClose();
    },
  });
  return (
    <Dialog open onClose={onClose}>
      <DialogHeader>
        <DialogTitle>Editar o canal</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="space-y-1">
          <Label htmlFor="edit-channel-name">Nome</Label>
          <Input id="edit-channel-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="edit-channel-description">Descrição</Label>
          <Textarea id="edit-channel-description" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} className="min-h-[60px]" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="channel-company">Ligado a</Label>
          <LinkField value={link} onChange={setLink} />
        </div>
        {save.isError && (
          <p className="text-sm text-red-700" role="alert">
            {errorMessage(save.error, "Não foi possível guardar.")}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={save.isPending || !name.trim()}>
            Guardar
          </Button>
        </div>
      </form>
      <div className="mt-6">
        <CustomFieldsSection entityType="CHAT_CHANNEL" entityId={conversation.id} canWrite={conversation.can.manage} />
      </div>
    </Dialog>
  );
}

export function MembersDialog({ conversation, onClose }: { conversation: ChatConversation; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const [adding, setAdding] = useState<Array<{ id: string; name: string }>>([]);
  const list = usePagedList(["chat", "members", conversation.id, term], (cursor) => listMembers(conversation.id, { search: term || undefined, cursor, limit: 50 }));
  const add = useMutation({
    mutationFn: () => addMembers(conversation.id, adding.map((p) => p.id)),
    onSuccess: () => {
      setAdding([]);
      void refreshChat(queryClient);
    },
  });
  const remove = useMutation({
    mutationFn: (userId: string) => removeMember(conversation.id, userId),
    onSuccess: () => refreshChat(queryClient),
  });
  const manage = conversation.can.manage && conversation.kind !== "DIRECT";
  return (
    <Dialog open onClose={onClose} className="max-w-xl">
      <DialogHeader>
        <DialogTitle>Pessoas na conversa</DialogTitle>
      </DialogHeader>
      <div className="space-y-3">
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Procurar pessoa" aria-label="Procurar pessoa" />
        <ul className="divide-y divide-border rounded-md border border-border">
          {list.items.map((m) => (
            <li key={m.user.id} className="flex items-center gap-3 p-3 text-sm">
              <PresenceDot userId={m.user.id} />
              <span className="flex-1">
                {m.user.name}
                {m.user.id === user?.id && <span className="text-muted-foreground"> (tu)</span>}
                {!m.user.active && <span className="text-muted-foreground"> · desativado</span>}
              </span>
              {m.role === "MANAGER" && conversation.kind !== "DIRECT" && <span className="text-xs text-muted-foreground">gere o canal</span>}
              {manage && m.user.id !== user?.id && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={remove.isPending}
                  onClick={() => {
                    if (window.confirm(`Tirar ${m.user.name} do canal?`)) remove.mutate(m.user.id);
                  }}
                >
                  Tirar
                </Button>
              )}
            </li>
          ))}
        </ul>
        <LoadMore shown={list.items.length} hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["pessoa", "pessoas"]} />
        {remove.isError && (
          <p className="text-sm text-red-700" role="alert">
            {errorMessage(remove.error, "Não foi possível tirar a pessoa.")}
          </p>
        )}
        {manage && (
          <div className="space-y-2 border-t border-border pt-3">
            <Label htmlFor="members-add">Acrescentar pessoas</Label>
            <PeoplePicker id="members-add" value={adding} onChange={setAdding} />
            {add.isError && (
              <p className="text-sm text-red-700" role="alert">
                {errorMessage(add.error, "Não foi possível acrescentar.")}
              </p>
            )}
            <Button size="sm" disabled={add.isPending || adding.length === 0} onClick={() => add.mutate()}>
              Acrescentar
            </Button>
          </div>
        )}
        <div className="flex justify-end">
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
