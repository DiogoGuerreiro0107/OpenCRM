import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ClockKiosk, ClockKioskWithToken, ClockPinRow } from "@opencrm/shared-types";
import {
  PIN_STATE_LABEL,
  clockTime,
  createClockKiosk,
  issueClockKioskToken,
  kioskLink,
  listClockKiosks,
  listClockPins,
  listSchedulePeople,
  removeClockPin,
  unlockClockPin,
  updateClockKiosk,
} from "@/lib/timeclock-api";
import { errorMessage } from "@/lib/errors";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Os quiosques do ponto e os PIN (Fase 10e3), em Configurações › Ponto (área restrita «Ponto: gestão»). */

const when = (iso: string | null) => (iso ? `${new Date(iso).toLocaleDateString("pt-PT", { timeZone: "Europe/Lisbon" })} ${clockTime(iso)}` : "nunca");

export function KiosksCard() {
  const kiosks = useQuery({ queryKey: ["timeclock", "kiosks"], queryFn: listClockKiosks });
  const [editing, setEditing] = useState<ClockKiosk | "new" | null>(null);
  const [issued, setIssued] = useState<ClockKioskWithToken | null>(null);
  const queryClient = useQueryClient();
  const renew = useMutation({
    mutationFn: issueClockKioskToken,
    onSuccess: (r) => {
      setIssued(r);
      queryClient.invalidateQueries({ queryKey: ["timeclock", "kiosks"] });
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Quiosques</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          Um quiosque é um computador ou tablet partilhado (na loja, por exemplo) onde as suas pessoas registam o ponto com o PIN, sem iniciar sessão. Para o ativar, abre no
          dispositivo a ligação de ativação: só se mostra ao criar o quiosque ou ao pedir um código novo. Sem biometria nem localização; a hora é sempre a do servidor.
        </p>
        {kiosks.isError && <p className="text-red-700">{errorMessage(kiosks.error, "Não foi possível ler os quiosques.")}</p>}
        {kiosks.data?.length === 0 && <p className="text-muted-foreground">Ainda não há quiosques.</p>}
        <ul className="divide-y divide-border rounded-md border border-border">
          {kiosks.data?.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
              <span className="min-w-32 font-medium">{k.name}</span>
              {!k.active && <Badge>Desativado</Badge>}
              <span className="text-muted-foreground">
                {k.members.length === 0 ? "sem pessoas" : `${k.members.length} ${k.members.length === 1 ? "pessoa" : "pessoas"}`} · usado pela última vez: {when(k.lastSeenAt)}
              </span>
              <span className="ml-auto flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setEditing(k)}>
                  Editar
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={renew.isPending}
                  onClick={() => {
                    if (window.confirm(`Pedir um código novo para «${k.name}»? O dispositivo que usa o código atual deixa logo de funcionar, até abrir a ligação nova.`)) renew.mutate(k.id);
                  }}
                >
                  Código novo
                </Button>
              </span>
            </li>
          ))}
        </ul>
        {renew.isError && <p className="text-red-700">{errorMessage(renew.error, "Não foi possível pedir um código novo.")}</p>}
        <Button size="sm" onClick={() => setEditing("new")}>
          Novo quiosque
        </Button>
      </CardContent>
      {editing && (
        <KioskDialog
          kiosk={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onCreated={(r) => {
            setEditing(null);
            setIssued(r);
          }}
        />
      )}
      {issued && <TokenDialog issued={issued} onClose={() => setIssued(null)} />}
    </Card>
  );
}

function KioskDialog({ kiosk, onClose, onCreated }: { kiosk: ClockKiosk | null; onClose: () => void; onCreated: (r: ClockKioskWithToken) => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(kiosk?.name ?? "");
  const [active, setActive] = useState(kiosk?.active ?? true);
  const [members, setMembers] = useState<Array<{ id: string; name: string; active?: boolean }>>(kiosk?.members ?? []);
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim());
  const found = useQuery({ queryKey: ["timeclock", "kiosk-people", q], queryFn: () => listSchedulePeople({ search: q, limit: 10 }), enabled: q.length > 0 });
  const save = useMutation({
    mutationFn: async () => {
      const input = { name, memberIds: members.map((m) => m.id), active };
      if (kiosk) {
        await updateClockKiosk(kiosk.id, input);
        return null;
      }
      return createClockKiosk(input);
    },
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["timeclock", "kiosks"] });
      if (created) onCreated(created);
      else onClose();
    },
  });
  const chosen = new Set(members.map((m) => m.id));

  return (
    <Dialog open onClose={onClose} className="max-w-lg">
      <DialogHeader>
        <DialogTitle>{kiosk ? `Quiosque «${kiosk.name}»` : "Novo quiosque"}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-4 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="space-y-1">
          <Label htmlFor="kiosk-name">Nome</Label>
          <Input id="kiosk-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required placeholder="Loja" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="kiosk-search">Pessoas que registam neste quiosque</Label>
          <p className="text-xs text-muted-foreground">O ecrã do quiosque só mostra o nome destas pessoas (e só depois de cada uma definir o seu PIN).</p>
          {members.length === 0 && <p className="text-muted-foreground">Ainda ninguém.</p>}
          <ul className="flex flex-wrap gap-2">
            {members.map((m) => (
              <li key={m.id} className="flex items-center gap-1 rounded-full border border-border px-3 py-1">
                <span>
                  {m.name}
                  {m.active === false && <span className="text-muted-foreground"> (desativado)</span>}
                </span>
                <button type="button" className="text-muted-foreground hover:text-red-700" aria-label={`Tirar ${m.name}`} onClick={() => setMembers((list) => list.filter((x) => x.id !== m.id))}>
                  ×
                </button>
              </li>
            ))}
          </ul>
          <Input id="kiosk-search" placeholder="Procurar uma pessoa para acrescentar" value={search} onChange={(e) => setSearch(e.target.value)} />
          {found.data && (
            <ul className="divide-y divide-border rounded-md border border-border">
              {found.data.items.length === 0 && <li className="px-3 py-2 text-muted-foreground">Ninguém com esse nome.</li>}
              {found.data.items.map((r) => (
                <li key={r.user.id} className="flex items-center justify-between px-3 py-1.5">
                  <span>{r.user.name}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={chosen.has(r.user.id)}
                    onClick={() => setMembers((list) => [...list, r.user].sort((a, b) => a.name.localeCompare(b.name, "pt")))}
                  >
                    {chosen.has(r.user.id) ? "Já está" : "Acrescentar"}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {kiosk && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Ativo (desativado, o dispositivo deixa de funcionar; os registos ficam)
          </label>
        )}
        {save.isError && <p className="text-red-700">{errorMessage(save.error, "Não foi possível guardar o quiosque.")}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {kiosk ? "Guardar" : "Criar"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** A ligação de ativação: só se mostra agora (guarda-se apenas o resumo do código). */
function TokenDialog({ issued, onClose }: { issued: ClockKioskWithToken; onClose: () => void }) {
  const link = kioskLink(issued.token);
  const [copied, setCopied] = useState(false);
  return (
    <Dialog open onClose={onClose} className="max-w-xl">
      <DialogHeader>
        <DialogTitle>Ligação de ativação de «{issued.kiosk.name}»</DialogTitle>
      </DialogHeader>
      <div className="space-y-3 text-sm">
        <p>
          Abre esta ligação no navegador do dispositivo do quiosque. <strong>Só se mostra agora:</strong> se a perderes, pede um código novo. Quem tiver a ligação pode usar o
          quiosque (mas cada pessoa continua a precisar do seu PIN).
        </p>
        <Input readOnly value={link} aria-label="Ligação de ativação" onFocus={(e) => e.target.select()} className="font-mono text-xs" />
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void navigator.clipboard?.writeText(link).then(() => setCopied(true));
            }}
          >
            {copied ? "Copiada" : "Copiar"}
          </Button>
          <Button type="button" onClick={onClose}>
            Fechar
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function pinText(row: ClockPinRow) {
  const pin = row.pin;
  if (!pin) return "Sem PIN";
  if (pin.state === "LOCKED") return `${PIN_STATE_LABEL.LOCKED} (até às ${clockTime(pin.lockedUntil!)})`;
  if (pin.state === "BLOCKED") return PIN_STATE_LABEL.BLOCKED;
  return `Definido em ${when(pin.setAt)}`;
}

export function PinsCard() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim());
  const list = usePagedList(["timeclock", "pins", q], (cursor) => listClockPins({ ...(q ? { search: q } : {}), cursor, limit: 25 }));
  const done = () => queryClient.invalidateQueries({ queryKey: ["timeclock", "pins"] });
  const unlock = useMutation({ mutationFn: unlockClockPin, onSuccess: done });
  const remove = useMutation({ mutationFn: removeClockPin, onSuccess: done });

  return (
    <Card>
      <CardHeader>
        <CardTitle>PIN dos quiosques</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <p className="text-muted-foreground">
          Cada pessoa define o seu PIN em «O meu ponto», com a password da conta: aqui não se vê nem se define. Ao fim de 5 tentativas erradas seguidas, o PIN fica bloqueado 15
          minutos; ao fim de 10, até a pessoa definir outro ou ser desbloqueado aqui. Desbloquear e tirar ficam na auditoria.
        </p>
        <Input aria-label="Pesquisar pessoa nos PIN" placeholder="Pesquisar pessoa" value={search} onChange={(e) => setSearch(e.target.value)} className="w-64" />
        {list.isError && <p className="text-red-700">{errorMessage(list.error, "Não foi possível ler os PIN.")}</p>}
        {(unlock.isError || remove.isError) && <p className="text-red-700">{errorMessage(unlock.error ?? remove.error, "Não foi possível alterar o PIN.")}</p>}
        <ul className="divide-y divide-border rounded-md border border-border">
          {list.items.map((r) => (
            <li key={r.user.id} className="flex flex-wrap items-center gap-x-3 px-3 py-2">
              <span className="min-w-40 font-medium">{r.user.name}</span>
              <span className={r.pin ? (r.pin.state === "OK" ? "" : "text-amber-900") : "text-muted-foreground"}>{pinText(r)}</span>
              {r.pin && r.pin.failedAttempts > 0 && (
                <span className="text-xs text-muted-foreground">
                  {r.pin.failedAttempts} {r.pin.failedAttempts === 1 ? "tentativa errada" : "tentativas erradas"}
                </span>
              )}
              {r.pin && (
                <span className="ml-auto flex gap-2">
                  {(r.pin.state !== "OK" || r.pin.failedAttempts > 0) && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={unlock.isPending}
                      onClick={() => {
                        remove.reset();
                        unlock.mutate(r.user.id);
                      }}
                    >
                      Desbloquear
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={remove.isPending}
                    onClick={() => {
                      if (window.confirm(`Tirar o PIN de ${r.user.name}? Deixa de poder registar no quiosque até definir outro.`)) {
                        unlock.reset();
                        remove.mutate(r.user.id);
                      }
                    }}
                  >
                    Tirar o PIN
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
        <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["pessoa", "pessoas"]} />
      </CardContent>
    </Card>
  );
}
