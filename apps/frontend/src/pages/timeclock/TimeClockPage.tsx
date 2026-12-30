import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ClockCorrection, ClockCorrectionStatus, ClockPunchKind, ClockScope } from "@opencrm/shared-types";
import {
  CLOCK_CORRECTION_STATUS_LABEL,
  CLOCK_PUNCH_LABEL,
  CLOCK_STATE_LABEL,
  clockTime,
  clockToday,
  describeCorrection,
  formatMinutes,
  getClockCorrection,
  getClockStatus,
  listClockCorrections,
  listClockPeople,
  listClockToDecide,
  punchClock,
} from "@/lib/timeclock-api";
import { useAuth } from "@/lib/AuthContext";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { LoadMore, usePagedList } from "@/lib/pagination";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { ClockCorrectionBadge, ClockCorrectionDetail } from "./ClockCorrectionDialogs";
import { ClockMonth } from "./ClockMonth";
import { ClockSummary } from "./ClockSummary";
import { ClockPinCard } from "./ClockPinCard";

type Tab = "mine" | "team" | "corrections";

/**
 * Página «Ponto» (Fase 10e1): registar (a hora é a do servidor), os meus dias e as minhas correções; para quem tem pessoas
 * abaixo (ou a área restrita «Ponto: gestão»), os dias de cada pessoa da equipa e as correções a decidir.
 */
export function TimeClockPage() {
  const { user } = useAuth();
  const managesClock = useCanWrite("timeclock");
  const [tab, setTab] = useState<Tab>("mine");
  const [month, setMonth] = useState(clockToday().slice(0, 7));
  const [teamMonth, setTeamMonth] = useState(clockToday().slice(0, 7));
  const [person, setPerson] = useState("");
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [open, setOpen] = useState<ClockCorrection | null>(null);

  // As ligações das notificações: `?correcao=<id>` abre a correção; `?dia=AAAA-MM-DD` abre esse dia.
  const [params, setParams] = useSearchParams();
  const openId = params.get("correcao");
  const dayParam = params.get("dia");
  // Fase 10e3: `?pin=1` (o aviso do PIN bloqueado) abre o PIN do quiosque.
  const pinParam = params.get("pin");
  const [pinOpen, setPinOpen] = useState(false);
  useEffect(() => {
    if (!pinParam) return;
    setTab("mine");
    setPinOpen(true);
    setParams((p) => {
      p.delete("pin");
      return p;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só quando o parâmetro chega
  }, [pinParam]);
  const toOpen = useQuery({ queryKey: ["timeclock", "open", openId], queryFn: () => getClockCorrection(openId!), enabled: !!openId, retry: false });
  useEffect(() => {
    if (!openId || toOpen.isLoading) return;
    if (toOpen.data) setOpen(toOpen.data);
    setParams((p) => {
      p.delete("correcao");
      return p;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só quando a correção chega
  }, [openId, toOpen.isLoading, toOpen.data]);
  useEffect(() => {
    if (!dayParam || !/^\d{4}-\d{2}-\d{2}$/.test(dayParam)) return;
    setTab("mine");
    setMonth(dayParam.slice(0, 7));
    setOpenDay(dayParam);
    setParams((p) => {
      p.delete("dia");
      return p;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só quando o parâmetro chega
  }, [dayParam]);

  const people = useQuery({ queryKey: ["timeclock", "people"], queryFn: listClockPeople });
  const others = (people.data ?? []).filter((p) => p.id !== user?.id);
  const toDecide = useQuery({ queryKey: ["timeclock", "to-decide"], queryFn: listClockToDecide });

  const tabs: Array<{ value: Tab; label: string }> = [
    { value: "mine", label: "O meu ponto" },
    ...(others.length > 0 ? [{ value: "team" as Tab, label: managesClock ? "As pessoas" : "A minha equipa" }] : []),
    { value: "corrections", label: "Correções" },
  ];

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Ponto</h1>
      <p className="text-sm text-muted-foreground">
        A hora de cada registo é a do servidor. Nada se apaga: um engano corrige-se com um pedido de correção, que vai para quem está acima de ti na hierarquia.
      </p>

      {(toDecide.data?.length ?? 0) > 0 && (
        <section className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
          <h2 className="text-sm font-semibold text-amber-900">Correções à espera da tua decisão ({toDecide.data!.length})</h2>
          <ul className="space-y-1 text-sm">
            {toDecide.data!.map((c) => (
              <li key={c.id}>
                <button className="text-left hover:underline" onClick={() => setOpen(c)}>
                  <strong>{c.user.name}</strong> — {describeCorrection(c)} · <span className="text-muted-foreground">{c.reason}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap gap-2 border-b border-border" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.value}
            role="tab"
            aria-selected={t.value === tab}
            onClick={() => setTab(t.value)}
            className={cn("border-b-2 px-3 py-2 text-sm font-medium", t.value === tab ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "mine" && (
        <>
          <ClockStatusCard />
          <ClockPinCard key={pinOpen ? "aberto" : "fechado"} openOnStart={pinOpen} />
          <ClockMonth key={`me-${openDay ?? ""}`} month={month} onMonth={setMonth} openDay={openDay} onOpenCorrection={setOpen} />
        </>
      )}

      {tab === "team" && (
        <div className="space-y-6">
          <ClockSummary month={teamMonth} onMonth={setTeamMonth} selected={person} onSelect={setPerson} />
          {person && (
            <div className="space-y-2">
              <h2 className="text-lg font-semibold">Os dias de {people.data?.find((p) => p.id === person)?.name ?? "…"}</h2>
              <p className="text-xs text-muted-foreground">Ver o ponto de outra pessoa fica registado na auditoria.</p>
              <ClockMonth key={person} userId={person} month={teamMonth} onMonth={setTeamMonth} onOpenCorrection={setOpen} />
            </div>
          )}
        </div>
      )}

      {tab === "corrections" && <CorrectionsList hasTeam={others.length > 0} manages={managesClock} onOpen={setOpen} />}

      {open && <ClockCorrectionDetail key={open.id} correction={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** O estado agora, o trabalhado hoje e os botões do que se pode registar a seguir. */
function ClockStatusCard() {
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: ["timeclock", "status"], queryFn: getClockStatus, refetchInterval: 60_000 });
  const punch = useMutation({
    mutationFn: (kind: ClockPunchKind) => punchClock(kind),
    onSuccess: (s) => {
      queryClient.setQueryData(["timeclock", "status"], s);
      queryClient.invalidateQueries({ queryKey: ["timeclock", "days"] });
    },
  });
  const s = status.data;
  if (status.isError) return <p className="text-sm text-red-700">{errorMessage(status.error, "Não foi possível ler o estado do ponto.")}</p>;
  if (!s) return <p className="text-sm text-muted-foreground">A carregar...</p>;
  const tone = s.state === "WORKING" ? "border-green-300 bg-green-50" : s.state === "BREAK" ? "border-amber-300 bg-amber-50" : "border-border bg-background";

  return (
    <section className={cn("flex flex-wrap items-center gap-4 rounded-lg border p-4", tone)} aria-label="O meu estado">
      <div className="min-w-48">
        <p className="text-lg font-semibold">
          {CLOCK_STATE_LABEL[s.state]}
          {s.state !== "OFF" && s.since && <span className="font-normal"> desde as {clockTime(s.since)}</span>}
        </p>
        <p className="text-sm text-muted-foreground">
          Hoje: {formatMinutes(s.today.workedMinutes)} trabalhado{s.today.breakMinutes > 0 && `, ${formatMinutes(s.today.breakMinutes)} de pausa`}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {s.allowed.map((k) => (
          <Button key={k} variant={k === "OUT" || k === "BREAK_START" ? "outline" : "default"} disabled={punch.isPending} onClick={() => punch.mutate(k)}>
            {CLOCK_PUNCH_LABEL[k]}
          </Button>
        ))}
      </div>
      {s.forgotten && (
        <p className="w-full text-sm text-amber-900">
          O turno que começou às {clockTime(s.shiftStart!)} passou de {s.policy.maxShiftHours} horas sem saída. Ao entrar, fica marcado com a saída por registar: pede depois a
          correção com a hora a que saíste.
        </p>
      )}
      {!s.hasDeciders && (
        <p className="w-full text-sm text-amber-900">Ninguém pode decidir as tuas correções: o Administrador tem de dar a área «Ponto: gestão» a alguém, ou definir o teu responsável.</p>
      )}
      {punch.isError && <p className="w-full text-sm text-red-700">{errorMessage(punch.error, "Não foi possível registar.")}</p>}
    </section>
  );
}

/** As correções: as minhas, as da equipa e (com a área) todas. */
function CorrectionsList({ hasTeam, manages, onOpen }: { hasTeam: boolean; manages: boolean; onOpen: (c: ClockCorrection) => void }) {
  const [scope, setScope] = useState<ClockScope>("mine");
  const [status, setStatus] = useState<"" | ClockCorrectionStatus>("");
  const filters = { scope, ...(status ? { status } : {}) };
  const list = usePagedList(["timeclock", "corrections", filters], (cursor) => listClockCorrections({ ...filters, cursor }));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Select aria-label="De quem" value={scope} onChange={(e) => setScope(e.target.value as ClockScope)} className="w-52">
          <option value="mine">As minhas</option>
          {hasTeam && <option value="team">Da minha equipa</option>}
          {manages && <option value="all">Todas</option>}
        </Select>
        <Select aria-label="Estado" value={status} onChange={(e) => setStatus(e.target.value as "" | ClockCorrectionStatus)} className="w-44">
          <option value="">Todos os estados</option>
          {(Object.keys(CLOCK_CORRECTION_STATUS_LABEL) as ClockCorrectionStatus[]).map((s) => (
            <option key={s} value={s}>
              {CLOCK_CORRECTION_STATUS_LABEL[s]}
            </option>
          ))}
        </Select>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border bg-background">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
            <tr>
              {scope !== "mine" && <th className="px-4 py-2 font-medium">Pessoa</th>}
              <th className="px-4 py-2 font-medium">Correção</th>
              <th className="px-4 py-2 font-medium">Motivo</th>
              <th className="px-4 py-2 font-medium">Estado</th>
            </tr>
          </thead>
          <tbody>
            {list.isLoading && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-muted-foreground">
                  A carregar...
                </td>
              </tr>
            )}
            {!list.isLoading && list.items.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-muted-foreground">
                  Nenhuma correção.
                </td>
              </tr>
            )}
            {list.items.map((c) => (
              <tr key={c.id} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/40" onClick={() => onOpen(c)}>
                {scope !== "mine" && <td className="px-4 py-2 font-medium">{c.user.name}</td>}
                <td className="px-4 py-2">{describeCorrection(c)}</td>
                <td className="max-w-xs truncate px-4 py-2 text-muted-foreground">{c.reason}</td>
                <td className="px-4 py-2">
                  <ClockCorrectionBadge status={c.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["correção", "correções"]} />
    </div>
  );
}
