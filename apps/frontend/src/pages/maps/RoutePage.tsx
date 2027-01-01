import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, ExternalLink, Navigation } from "lucide-react";
import type { MapConfig, MapRouteItem, MapRouteLeg, MapRouteOrder, MapRouteResponse, MapRouteStart } from "@opencrm/shared-types";
import { ACCURACY_LABEL, addressLine, formatDistance, formatDuration, getMapConfig, getMapRoute } from "@/lib/maps-api";
import { listWorkItemTypes } from "@/lib/work-item-types-api";
import { useAuth } from "@/lib/AuthContext";
import { errorMessage } from "@/lib/errors";
import { UserPicker } from "@/components/pickers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TaskOpener } from "@/pages/agenda/openers";
import { L, createMap, originPin, stopPin } from "./leaflet-base";
import { MapTabs } from "./MapTabs";

/**
 * A rota do dia (Fase 10g2): as tarefas de uma pessoa num dia (por omissão as visitas e as assistências), por paragem,
 * no mapa e numa lista, com os troços, os totais e as ligações para o Google Maps. A pessoa e o dia ficam no endereço.
 */

const pad = (n: number) => String(n).padStart(2, "0");
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const shiftDay = (day: string, delta: number) => {
  const [y, m, d] = day.split("-").map(Number);
  return localDay(new Date(y, m - 1, d + delta));
};
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" });
const legText = (leg: MapRouteLeg) => (leg.seconds === null ? formatDistance(leg.meters) : `${formatDistance(leg.meters)} · ${formatDuration(leg.seconds)}`);
const navigateLink = (lat: number, lng: number) =>
  `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${lat.toFixed(6)},${lng.toFixed(6)}`)}&travelmode=driving`;
/** A posição só interessa quando não é a porta ou a rua (ou posta à mão). */
const IMPRECISE = new Set(["POSTCODE", "LOCALITY", "REGION"]);

const ORDER_LABEL: Record<MapRouteOrder, string> = { TIME: "Pela hora", SHORTEST: "Mais curta" };
const START_LABEL: Record<MapRouteStart, string> = { BASE: "Da sede", HERE: "Da minha posição", FIRST: "Da primeira paragem" };

export function RoutePage() {
  const config = useQuery({ queryKey: ["maps", "config"], queryFn: getMapConfig, staleTime: 60_000 });
  if (config.isError) return <p className="p-6 text-sm text-red-600">{errorMessage(config.error, "Não foi possível abrir a rota.")}</p>;
  if (!config.data) return <p className="p-6 text-sm text-muted-foreground">A abrir a rota...</p>;
  return <RouteScreen config={config.data} />;
}

function RouteScreen({ config }: { config: MapConfig }) {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const userId = params.get("pessoa") || user?.id || "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get("dia") ?? "") ? params.get("dia")! : localDay(new Date());
  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const { data: types = [] } = useQuery({ queryKey: ["work-item-types", "all"], queryFn: () => listWorkItemTypes() });
  const defaultTypes = useMemo(() => ["VISITA", ...(config.serviceCases ? ["ASSISTENCIA"] : [])], [config.serviceCases]);
  const [typeIds, setTypeIds] = useState<string[] | null>(null);
  const chosenTypes = typeIds ?? defaultTypes;
  const [order, setOrder] = useState<MapRouteOrder>("TIME");
  const canLocateMe = typeof window !== "undefined" && window.isSecureContext && "geolocation" in navigator;
  const [start, setStart] = useState<MapRouteStart>(config.hasRouteBase ? "BASE" : "FIRST");
  const [here, setHere] = useState<{ latitude: number; longitude: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [roundTrip, setRoundTrip] = useState(false);
  const [openTask, setOpenTask] = useState<string | null>(null);

  const chooseStart = (value: MapRouteStart) => {
    setNotice(null);
    if (value !== "HERE") return setStart(value);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setHere({ latitude: p.coords.latitude, longitude: p.coords.longitude });
        setStart("HERE");
      },
      () => setNotice("O browser não deu a posição: a partida ficou como estava."),
      { enableHighAccuracy: false, timeout: 10_000 },
    );
  };

  const query = { userId, date, typeIds: chosenTypes, order, start, here, roundTrip };
  const route = useQuery({
    queryKey: ["maps-route", query],
    queryFn: () => getMapRoute(query),
    enabled: !!userId && chosenTypes.length > 0 && (start !== "HERE" || here !== null),
    placeholderData: keepPreviousData,
  });

  // O mapa: criado uma vez; a rota redesenha-se por cima.
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  useEffect(() => {
    if (!el.current) return;
    const m = createMap(el.current, config);
    map.current = m;
    layer.current = L.layerGroup().addTo(m);
    return () => {
      m.remove();
      map.current = null;
    };
  }, [config]);

  const data = route.data;
  useEffect(() => {
    const m = map.current;
    const g = layer.current;
    if (!m || !g || !data) return;
    g.clearLayers();
    const osrm = "Rotas: OSRM";
    m.attributionControl.removeAttribution(osrm);
    // A atribuição só quando o OSRM desenhou o caminho.
    if (data.provider !== "STRAIGHT" && data.geometry.length > 0) m.attributionControl.addAttribution(osrm);
    const bounds: L.LatLngTuple[] = [];
    if (data.origin) {
      const o: L.LatLngTuple = [data.origin.latitude, data.origin.longitude];
      originPin(o, data.start === "BASE" ? "Sede" : "A minha posição").addTo(g);
      bounds.push(o);
    }
    data.stops.forEach((s, i) => {
      const p: L.LatLngTuple = [s.latitude, s.longitude];
      // O nome como texto (nunca HTML vindo do servidor).
      const tip = document.createElement("span");
      tip.textContent = s.company.name;
      stopPin(p, i + 1, s.items.every((it) => it.status === "DONE")).bindTooltip(tip).addTo(g);
      bounds.push(p);
    });
    // O caminho pelas estradas (OSRM) ou, em linha reta, os segmentos entre os pontos.
    const line: L.LatLngTuple[] = data.geometry.length ? data.geometry : [...bounds, ...(data.roundTrip && bounds.length > 1 ? [bounds[0]] : [])];
    if (line.length > 1) L.polyline(line, { color: "#2563eb", weight: 4, opacity: 0.7, dashArray: data.geometry.length ? undefined : "6 8" }).addTo(g);
    if (bounds.length === 1) m.setView(bounds[0], 14);
    else if (bounds.length > 1) m.fitBounds(L.latLngBounds(bounds), { padding: [30, 30], maxZoom: 15 });
  }, [data]);

  const toggleType = (id: string) => setTypeIds(chosenTypes.includes(id) ? chosenTypes.filter((t) => t !== id) : [...chosenTypes, id]);
  const activeTypes = types.filter((t) => t.active && (config.serviceCases || t.id !== "ASSISTENCIA"));
  const typesLabel = chosenTypes.length ? types.filter((t) => chosenTypes.includes(t.id)).map((t) => t.name).join(", ") || chosenTypes.join(", ") : "Nenhum tipo";

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="sr-only">Rota do dia</h1>
        <MapTabs />
        {/* Limpar a escolha volta à própria pessoa. */}
        <UserPicker aria-label="Pessoa" emptyLabel="Eu" value={userId} onChange={(id) => setParam("pessoa", id)} className="w-56" />
        <div className="flex items-center">
          <Button variant="outline" size="sm" aria-label="Dia anterior" onClick={() => setParam("dia", shiftDay(date, -1))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Input aria-label="Dia" type="date" className="w-40" value={date} onChange={(e) => e.target.value && setParam("dia", e.target.value)} />
          <Button variant="outline" size="sm" aria-label="Dia seguinte" onClick={() => setParam("dia", shiftDay(date, 1))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
        <details className="relative">
          <summary className="flex h-10 cursor-pointer list-none items-center rounded-md border bg-background px-3 text-sm" title="Tipos de tarefa">
            Tipos: {typesLabel}
          </summary>
          <div className="absolute z-[1000] mt-1 w-56 rounded-md border bg-background p-2 shadow">
            {activeTypes.map((t) => (
              <label key={t.id} className="flex items-center gap-2 py-0.5 text-sm">
                <input type="checkbox" checked={chosenTypes.includes(t.id)} onChange={() => toggleType(t.id)} />
                {t.name}
              </label>
            ))}
          </div>
        </details>
        <select aria-label="Ordem" className="h-10 rounded-md border bg-background px-2 text-sm" value={order} onChange={(e) => setOrder(e.target.value as MapRouteOrder)}>
          {(Object.keys(ORDER_LABEL) as MapRouteOrder[]).map((o) => (
            <option key={o} value={o}>
              {ORDER_LABEL[o]}
            </option>
          ))}
        </select>
        <select aria-label="Partida" className="h-10 rounded-md border bg-background px-2 text-sm" value={start} onChange={(e) => chooseStart(e.target.value as MapRouteStart)}>
          {config.hasRouteBase && <option value="BASE">{START_LABEL.BASE}</option>}
          {canLocateMe && <option value="HERE">{START_LABEL.HERE}</option>}
          <option value="FIRST">{START_LABEL.FIRST}</option>
        </select>
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" checked={roundTrip} onChange={(e) => setRoundTrip(e.target.checked)} />
          Voltar ao ponto de partida
        </label>
      </div>
      {notice && <p className="text-sm text-muted-foreground">{notice}</p>}
      {config.tileProblem && <p className="text-sm text-red-600">{config.tileProblem}</p>}
      {route.isError && <p className="text-sm text-red-600">{errorMessage(route.error, "Não foi possível calcular a rota.")}</p>}

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1fr)_26rem]">
        <div ref={el} className="min-h-[320px] rounded-md border" aria-label="Mapa da rota" />
        <div className="flex min-h-0 flex-col overflow-hidden rounded-md border">
          {data ? <RouteList data={data} onOpenTask={setOpenTask} /> : <p className="p-4 text-sm text-muted-foreground">{chosenTypes.length ? "A calcular a rota..." : "Escolhe pelo menos um tipo."}</p>}
        </div>
      </div>
      {openTask && <TaskOpener id={openTask} onClose={() => setOpenTask(null)} />}
    </div>
  );
}

function ItemLine({ item, onOpen }: { item: MapRouteItem; onOpen: (id: string) => void }) {
  return (
    <li className="flex items-baseline gap-2 text-sm">
      <span className="w-14 shrink-0 tabular-nums text-muted-foreground">{item.scheduled ? hhmm(item.at) : `até ${hhmm(item.at)}`}</span>
      <button type="button" className={`text-left hover:underline ${item.status === "DONE" ? "text-muted-foreground line-through" : ""}`} onClick={() => onOpen(item.id)}>
        {item.title}
      </button>
      <span className="text-xs text-muted-foreground">{item.typeName}</span>
      {item.status === "DONE" && <span className="text-xs text-muted-foreground">Feita</span>}
    </li>
  );
}

function RouteList({ data, onOpenTask }: { data: MapRouteResponse; onOpenTask: (id: string) => void }) {
  const straight = data.provider === "STRAIGHT";
  return (
    <div className="flex min-h-0 flex-col">
      <div className="space-y-2 border-b p-3">
        <h2 className="font-semibold">
          {data.user.name} · {new Date(`${data.date}T12:00:00`).toLocaleDateString("pt-PT", { weekday: "long", day: "numeric", month: "long" })}
        </h2>
        {data.absence && <p className="rounded-md bg-amber-50 px-2 py-1 text-sm text-amber-800">{data.absence}</p>}
        {data.warnings.map((w) => (
          <p key={w} className="text-sm text-amber-700">
            {w}
          </p>
        ))}
        {data.stops.length > 0 && (
          <p className="text-sm">
            {data.stops.length} {data.stops.length === 1 ? "paragem" : "paragens"}
            {/* Sem troços (uma paragem sem partida) não há totais a mostrar. */}
            {data.stops.some((s) => s.leg) && ` · ${legText(data.totals)}`}
            {straight && data.stops.some((s) => s.leg) && <span className="text-muted-foreground"> (em linha reta)</span>}
          </p>
        )}
        {data.links.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {data.links.map((href, i) => (
              <a key={href} href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
                <ExternalLink className="h-3.5 w-3.5" />
                {data.links.length === 1 ? "Abrir no Google Maps" : `Google Maps, parte ${i + 1}`}
              </a>
            ))}
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {data.stops.length === 0 && <p className="p-4 text-sm text-muted-foreground">Nenhuma paragem neste dia.</p>}
        <ol>
          {data.stops.map((s, i) => (
            <li key={s.company.id} className="border-b p-3 last:border-0">
              {s.leg && <p className="mb-1 text-xs text-muted-foreground">↓ {legText(s.leg)}</p>}
              <div className="flex items-start gap-2">
                <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <Link to={`/empresas/${s.company.id}`} className="font-medium hover:underline">
                      {s.company.name}
                    </Link>
                    <a href={navigateLink(s.latitude, s.longitude)} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-xs text-primary hover:underline">
                      <Navigation className="h-3 w-3" /> Navegar
                    </a>
                  </div>
                  <p className="text-xs text-muted-foreground">{addressLine(s.company)}</p>
                  {s.accuracy && IMPRECISE.has(s.accuracy) && <p className="text-xs text-amber-700">Posição aproximada: {ACCURACY_LABEL[s.accuracy].toLowerCase()}</p>}
                  <ul className="mt-1 space-y-0.5">
                    {s.items.map((it) => (
                      <ItemLine key={it.id} item={it} onOpen={onOpenTask} />
                    ))}
                  </ul>
                </div>
              </div>
            </li>
          ))}
        </ol>
        {data.back && <p className="border-t p-3 text-xs text-muted-foreground">Regresso ao ponto de partida: {legText(data.back)}</p>}
        {data.noPosition.length > 0 && (
          <div className="border-t p-3">
            <h3 className="text-sm font-medium">Sem posição no mapa</h3>
            <ul className="mt-1 space-y-2">
              {data.noPosition.map((p) => (
                <li key={p.company.id} className="text-sm">
                  <Link to={`/empresas/${p.company.id}`} className="hover:underline">
                    {p.company.name}
                  </Link>
                  <span className="text-xs text-muted-foreground"> · posiciona-a no cartão «Mapa» da ficha</span>
                  <ul>
                    {p.items.map((it) => (
                      <ItemLine key={it.id} item={it} onOpen={onOpenTask} />
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </div>
        )}
        {data.noCompany.length > 0 && (
          <div className="border-t p-3">
            <h3 className="text-sm font-medium">Sem empresa</h3>
            <ul className="mt-1">
              {data.noCompany.map((it) => (
                <ItemLine key={it.id} item={it} onOpen={onOpenTask} />
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
