import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationItem, NotificationPreference } from "@opencrm/shared-types";
import { getNotificationPreferences, listNotifications, markAllNotificationsRead, markNotificationRead, saveNotificationPreferences } from "@/lib/notifications-api";
import { LoadMore, usePagedList } from "@/lib/pagination";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const when = (iso: string) => new Date(iso).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" });

/**
 * Notificações (Fase 10a): as de quem está autenticado, com «Todas» e «Não lidas»; clicar marca como lida e abre a
 * ligação. Por baixo, as preferências: cada tipo na aplicação e/ou por email.
 */
export function NotificationsPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [onlyUnread, setOnlyUnread] = useState(false);
  const list = usePagedList(["notifications", "list", onlyUnread], (cursor) => listNotifications({ unread: onlyUnread, cursor }));
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["notifications"] });

  const read = useMutation({ mutationFn: markNotificationRead, onSuccess: refresh });
  const readAll = useMutation({ mutationFn: markAllNotificationsRead, onSuccess: refresh });

  const open = async (n: NotificationItem) => {
    if (!n.readAt) await read.mutateAsync(n.id).catch(() => undefined);
    if (n.link) navigate(n.link);
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold">Notificações</h1>
          <Button variant="outline" size="sm" onClick={() => readAll.mutate()} disabled={readAll.isPending}>
            Marcar todas como lidas
          </Button>
        </div>
        <div className="flex gap-2" role="tablist" aria-label="Que notificações mostrar">
          {[
            [false, "Todas"],
            [true, "Não lidas"],
          ].map(([value, label]) => (
            <Button key={String(value)} role="tab" aria-selected={onlyUnread === value} size="sm" variant={onlyUnread === value ? "default" : "outline"} onClick={() => setOnlyUnread(value as boolean)}>
              {label as string}
            </Button>
          ))}
        </div>
        {readAll.data && readAll.data.marked > 0 && (
          <p className="text-sm text-muted-foreground">
            {readAll.data.marked === 1 ? "1 notificação marcada como lida." : `${readAll.data.marked} notificações marcadas como lidas.`}
          </p>
        )}
        {list.isLoading && <p className="text-sm text-muted-foreground">A carregar...</p>}
        {list.isError && <p className="text-sm text-red-600">{errorMessage(list.error, "Não foi possível carregar as notificações.")}</p>}
        {!list.isLoading && list.items.length === 0 && !list.isError && (
          <p className="text-sm text-muted-foreground">{onlyUnread ? "Não tens notificações por ler." : "Ainda não tens notificações."}</p>
        )}
        <ul className="space-y-2">
          {list.items.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                onClick={() => open(n)}
                className={cn("w-full rounded-md border border-border bg-background p-3 text-left hover:bg-muted/50", !n.readAt && "border-l-4 border-l-primary")}
              >
                <div className="flex items-start justify-between gap-3">
                  <span className={cn("text-sm", !n.readAt && "font-semibold")}>{n.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{when(n.createdAt)}</span>
                </div>
                {n.body && <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{n.body}</p>}
                {!n.readAt && <span className="sr-only">Por ler</span>}
              </button>
            </li>
          ))}
        </ul>
        <LoadMore shown={list.items.length} hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["notificação", "notificações"]} />
      </div>
      <Preferences />
    </div>
  );
}

/** As preferências por tipo: na aplicação e por email. */
function Preferences() {
  const queryClient = useQueryClient();
  const prefs = useQuery({ queryKey: ["notifications", "preferences"], queryFn: getNotificationPreferences });
  const [draft, setDraft] = useState<NotificationPreference[] | null>(null);
  useEffect(() => {
    if (prefs.data) setDraft(prefs.data);
  }, [prefs.data]);
  const save = useMutation({
    mutationFn: () => saveNotificationPreferences(draft!.map(({ type, inApp, email }) => ({ type, inApp, email }))),
    onSuccess: (data) => queryClient.setQueryData(["notifications", "preferences"], data),
  });
  const changed = !!draft && !!prefs.data && draft.some((d, i) => d.inApp !== prefs.data[i].inApp || d.email !== prefs.data[i].email);
  const toggle = (type: string, key: "inApp" | "email") => {
    save.reset();
    setDraft((d) => d!.map((p) => (p.type === type ? { ...p, [key]: !p[key] } : p)));
  };

  return (
    <Card>
      <CardContent className="space-y-3 pt-4">
        <h2 className="text-lg font-semibold">O que quero receber</h2>
        <p className="text-sm text-muted-foreground">
          Por email chega pela conta de email do CRM: sem ela configurada (Configurações › Email), os emails não seguem. Com as duas opções desligadas, esse
          aviso não chega de todo.
        </p>
        {prefs.isError && <p className="text-sm text-red-600">{errorMessage(prefs.error, "Não foi possível carregar as preferências.")}</p>}
        {draft && (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-1 font-normal">Aviso</th>
                <th className="w-28 py-1 text-center font-normal">Na aplicação</th>
                <th className="w-24 py-1 text-center font-normal">Por email</th>
              </tr>
            </thead>
            <tbody>
              {draft.map((p) => (
                <tr key={p.type} className="border-t border-border align-top">
                  <td className="py-2 pr-2">
                    <div className="font-medium">{p.label}</div>
                    <div className="text-xs text-muted-foreground">{p.description}</div>
                  </td>
                  <td className="py-2 text-center">
                    <input type="checkbox" aria-label={`${p.label}: na aplicação`} checked={p.inApp} onChange={() => toggle(p.type, "inApp")} />
                  </td>
                  <td className="py-2 text-center">
                    <input type="checkbox" aria-label={`${p.label}: por email`} checked={p.email} onChange={() => toggle(p.type, "email")} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {save.isError && <p className="text-sm text-red-600">{errorMessage(save.error, "Não foi possível guardar.")}</p>}
        {save.isSuccess && !changed && <p className="text-sm text-green-700">Preferências guardadas.</p>}
        <div className="flex justify-end">
          <Button onClick={() => save.mutate()} disabled={!changed || save.isPending}>
            {save.isPending ? "A guardar..." : "Guardar"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
