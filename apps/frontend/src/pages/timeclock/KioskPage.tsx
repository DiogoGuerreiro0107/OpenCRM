import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import type { ClockPunchKind, KioskPersonStatus, KioskPunchResult } from "@opencrm/shared-types";
import { CLOCK_PUNCH_LABEL, CLOCK_STATE_LABEL, clockTime, formatMinutes } from "@/lib/timeclock-api";
import { clearKioskToken, getKioskInfo, getKioskPeople, getKioskToken, kioskIdentify, kioskPunch, takeTokenFromLocation } from "@/lib/kiosk-api";
import { errorMessage } from "@/lib/errors";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Sem nada a acontecer, o ecrã volta à lista (e esquece o PIN). */
const IDLE_MS = 30_000;
/** Depois de registar, a mensagem fica à vista uns segundos. */
const DONE_MS = 5_000;
const PIN_MAX = 8;

const DONE_TEXT: Record<ClockPunchKind, string> = {
  IN: "Entrada registada",
  BREAK_START: "Pausa registada",
  BREAK_END: "Regresso da pausa registado",
  OUT: "Saída registada",
};

const LISBON_CLOCK = new Intl.DateTimeFormat("pt-PT", { timeZone: "Europe/Lisbon", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const LISBON_DATE = new Intl.DateTimeFormat("pt-PT", { timeZone: "Europe/Lisbon", weekday: "long", day: "numeric", month: "long" });
/** «quarta-feira, 30 de dezembro» → «Quarta-feira, 30 de dezembro» (só a primeira letra). */
const capitalized = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

type View =
  | { kind: "list" }
  | { kind: "pin"; person: { id: string; name: string } }
  | { kind: "status"; status: KioskPersonStatus; pin: string }
  | { kind: "done"; result: KioskPunchResult };

/**
 * O ecrã do quiosque do ponto (Fase 10e3), em `/quiosque`, sem sessão: escolher o nome, escrever o PIN e registar.
 * Mostra só o mínimo (o estado de hoje); o resto está em «O meu ponto», com sessão. A hora do registo é a do servidor.
 */
export function KioskPage() {
  const [token, setToken] = useState<string | null>(() => {
    takeTokenFromLocation();
    return getKioskToken();
  });
  const info = useQuery({ queryKey: ["kiosk", "info", token], queryFn: getKioskInfo, enabled: !!token, retry: false, refetchInterval: 5 * 60_000 });
  const status = isAxiosError(info.error) ? info.error.response?.status : undefined;

  if (!token) return <Shell><NotAKiosk /></Shell>;
  if (info.isError) {
    return (
      <Shell>
        <div className="max-w-lg space-y-4 text-center">
          <p className="text-xl font-semibold">{status === 404 ? "O ponto está desligado" : status === 401 ? "Este quiosque não está ativo" : "Sem ligação ao servidor"}</p>
          <p className="text-muted-foreground">
            {status === 401
              ? "O código deste dispositivo foi substituído ou o quiosque foi desativado. Pede uma ligação de ativação nova à gestão do ponto."
              : errorMessage(info.error, "Não foi possível contactar o servidor.")}
          </p>
          <div className="flex justify-center gap-2">
            <Button onClick={() => info.refetch()}>Tentar de novo</Button>
            {status === 401 && (
              <Button
                variant="outline"
                onClick={() => {
                  clearKioskToken();
                  setToken(null);
                }}
              >
                Esquecer este código
              </Button>
            )}
          </div>
        </div>
      </Shell>
    );
  }
  if (!info.data) return <Shell><p className="text-muted-foreground">A carregar...</p></Shell>;
  return <KioskScreen name={info.data.name} serverNow={info.data.now} fetchedAt={info.dataUpdatedAt} />;
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-screen items-center justify-center bg-muted/30 p-6">{children}</div>;
}

function NotAKiosk() {
  return (
    <div className="max-w-lg space-y-3 text-center">
      <p className="text-xl font-semibold">Este dispositivo não é um quiosque do ponto</p>
      <p className="text-muted-foreground">
        Para o ativar, quem gere o ponto cria o quiosque em Configurações › Ponto e abre aqui a ligação de ativação. Para registar o teu ponto no teu computador, usa «O meu ponto»
        na aplicação.
      </p>
    </div>
  );
}

/** O relógio acerta-se pelo servidor (a diferença medida ao ler o quiosque); a hora do registo é sempre a do servidor. */
function useServerClock(serverNow: string, fetchedAt: number) {
  const offset = Date.parse(serverNow) - fetchedAt;
  const [now, setNow] = useState(() => new Date(Date.now() + offset));
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date(Date.now() + offset)), 1000);
    return () => clearInterval(timer);
  }, [offset]);
  return now;
}

function KioskScreen({ name, serverNow, fetchedAt }: { name: string; serverNow: string; fetchedAt: number }) {
  const now = useServerClock(serverNow, fetchedAt);
  const [view, setView] = useState<View>({ kind: "list" });
  const [activity, setActivity] = useState(() => Date.now());
  const touch = useCallback(() => setActivity(Date.now()), []);
  const backToList = useCallback(() => setView({ kind: "list" }), []);

  // O teclado físico também conta como atividade (as teclas chegam à página, não a este bloco).
  useEffect(() => {
    window.addEventListener("keydown", touch);
    return () => window.removeEventListener("keydown", touch);
  }, [touch]);

  // Sem nada a acontecer, volta à lista; depois de registar, volta mais depressa.
  useEffect(() => {
    if (view.kind === "list") return;
    const timer = setTimeout(backToList, view.kind === "done" ? DONE_MS : IDLE_MS);
    return () => clearTimeout(timer);
  }, [view, activity, backToList]);

  return (
    <div className="flex min-h-screen flex-col bg-muted/30" onPointerDown={touch}>
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b bg-background px-6 py-4">
        <h1 className="text-xl font-semibold">Ponto · {name}</h1>
        <p className="text-right">
          <span className="font-mono text-3xl tabular-nums" aria-label="Hora">
            {LISBON_CLOCK.format(now)}
          </span>
          <span className="block text-sm text-muted-foreground">{capitalized(LISBON_DATE.format(now))}</span>
        </p>
      </header>
      <main className="flex flex-1 justify-center p-6">
        <div className="w-full max-w-3xl">
          {view.kind === "list" && <PeopleList onPick={(person) => setView({ kind: "pin", person })} />}
          {view.kind === "pin" && <PinPad person={view.person} onCancel={backToList} onOk={(status, pin) => setView({ kind: "status", status, pin })} />}
          {view.kind === "status" && <PersonStatus status={view.status} pin={view.pin} onCancel={backToList} onDone={(result) => setView({ kind: "done", result })} />}
          {view.kind === "done" && <Done result={view.result} onOk={backToList} />}
        </div>
      </main>
    </div>
  );
}

function PeopleList({ onPick }: { onPick: (person: { id: string; name: string }) => void }) {
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search.trim());
  const people = usePagedList(["kiosk", "people", debounced], (cursor) => getKioskPeople({ search: debounced || undefined, cursor: cursor ?? undefined, limit: 60 }), { refetchInterval: 60_000 });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-lg">Toca no teu nome.</p>
        <Input className="max-w-xs" placeholder="Procurar o nome" aria-label="Procurar o nome" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {people.isError && <p className="text-red-700">{errorMessage(people.error, "Não foi possível ler as pessoas do quiosque.")}</p>}
      {people.isPending && <p className="text-muted-foreground">A carregar...</p>}
      {people.isSuccess && people.items.length === 0 && (
        <p className="text-muted-foreground">
          {debounced ? "Ninguém com esse nome neste quiosque." : "Ainda ninguém pode registar aqui: cada pessoa do quiosque define o seu PIN em «O meu ponto»."}
        </p>
      )}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {people.items.map((p) => (
          <li key={p.id}>
            <button type="button" className="w-full rounded-lg border bg-background px-4 py-6 text-lg font-medium shadow-sm hover:bg-accent focus:outline-none focus:ring-2 focus:ring-ring" onClick={() => onPick(p)}>
              {p.name}
            </button>
          </li>
        ))}
      </ul>
      <LoadMore shown={people.items.length} hasMore={!!people.hasNextPage} loading={people.isFetchingNextPage} onMore={() => people.fetchNextPage()} noun={["pessoa", "pessoas"]} />
    </div>
  );
}

function PinPad({ person, onCancel, onOk }: { person: { id: string; name: string }; onCancel: () => void; onOk: (status: KioskPersonStatus, pin: string) => void }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  const submit = useCallback(async () => {
    if (!pin || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      onOk(await kioskIdentify(person.id, pin), pin);
    } catch (err) {
      setError(errorMessage(err, "Não foi possível confirmar o PIN."));
      setPin("");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }, [pin, person.id, onOk]);

  const press = useCallback((key: string) => {
    setError(null);
    if (key === "apagar") setPin((p) => p.slice(0, -1));
    else setPin((p) => (p.length < PIN_MAX ? p + key : p));
  }, []);

  // O teclado físico também serve.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("apagar");
      else if (e.key === "Enter") void submit();
      else if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [press, submit, onCancel]);

  return (
    <div className="mx-auto max-w-sm space-y-4 text-center">
      <p className="text-2xl font-semibold">{person.name}</p>
      <p className="text-muted-foreground">Escreve o teu PIN</p>
      <p className="h-10 font-mono text-4xl tracking-[0.5em]" aria-label={`${pin.length} algarismos escritos`}>
        {"•".repeat(pin.length) || <span className="text-muted-foreground/40">····</span>}
      </p>
      {/* O espaço da mensagem fica sempre reservado: as teclas não mudam de sítio quando aparece ou desaparece. */}
      <p className="min-h-12 text-red-700" role="alert">
        {error}
      </p>
      <div className="grid grid-cols-3 gap-3">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <PadKey key={d} onClick={() => press(d)} disabled={busy}>
            {d}
          </PadKey>
        ))}
        <PadKey onClick={() => press("apagar")} disabled={busy} aria-label="Apagar">
          ⌫
        </PadKey>
        <PadKey onClick={() => press("0")} disabled={busy}>
          0
        </PadKey>
        <PadKey onClick={() => void submit()} disabled={busy || !pin} className="bg-primary text-primary-foreground hover:bg-primary/90">
          OK
        </PadKey>
      </div>
      <Button variant="outline" className="w-full" onClick={onCancel}>
        Não sou eu
      </Button>
    </div>
  );
}

function PadKey({ className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={cn("rounded-lg border bg-background py-5 text-2xl font-medium shadow-sm hover:bg-accent disabled:opacity-50", className)} {...props} />;
}

function PersonStatus({ status, pin, onCancel, onDone }: { status: KioskPersonStatus; pin: string; onCancel: () => void; onDone: (r: KioskPunchResult) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const punch = async (kind: ClockPunchKind) => {
    setBusy(true);
    setError(null);
    try {
      onDone(await kioskPunch(status.person.id, pin, kind));
    } catch (err) {
      setError(errorMessage(err, "Não foi possível registar."));
    } finally {
      setBusy(false);
    }
  };
  const tone = status.state === "WORKING" ? "border-green-300 bg-green-50" : status.state === "BREAK" ? "border-amber-300 bg-amber-50" : "bg-background";
  return (
    <div className="mx-auto max-w-lg space-y-5">
      <section className={cn("space-y-1 rounded-lg border p-5 text-center", tone)} aria-label="Estado">
        <p className="text-2xl font-semibold">{status.person.name}</p>
        <p className="text-lg">
          {CLOCK_STATE_LABEL[status.state]}
          {status.state !== "OFF" && status.since && <> desde as {clockTime(status.since)}</>}
        </p>
        <p className="text-muted-foreground">Hoje: {formatMinutes(status.workedTodayMinutes)} trabalhado</p>
      </section>
      {status.forgotten && status.shiftStart && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
          O turno que começou às {clockTime(status.shiftStart)} ficou sem saída. Ao entrar, fica marcado com a saída por registar: pede depois a correção em «O meu ponto».
        </p>
      )}
      <div className={cn("grid gap-3", status.allowed.length > 1 && "sm:grid-cols-2")}>
        {status.allowed.map((k) => (
          <Button key={k} className="h-16 text-xl" variant={k === "OUT" || k === "BREAK_START" ? "outline" : "default"} disabled={busy} onClick={() => void punch(k)}>
            {CLOCK_PUNCH_LABEL[k]}
          </Button>
        ))}
      </div>
      {error && (
        <p className="text-center text-red-700" role="alert">
          {error}
        </p>
      )}
      <Button variant="outline" className="w-full" onClick={onCancel}>
        Cancelar
      </Button>
    </div>
  );
}

function Done({ result, onOk }: { result: KioskPunchResult; onOk: () => void }) {
  return (
    <div className="mx-auto max-w-lg space-y-4 rounded-lg border border-green-300 bg-green-50 p-6 text-center" role="status">
      <p className="text-2xl font-semibold">
        {DONE_TEXT[result.kind]} às {clockTime(result.at)}
      </p>
      <p className="text-lg">{result.status.person.name}</p>
      <p className="text-muted-foreground">Hoje: {formatMinutes(result.status.workedTodayMinutes)} trabalhado</p>
      <Button onClick={onOk}>OK</Button>
    </div>
  );
}
