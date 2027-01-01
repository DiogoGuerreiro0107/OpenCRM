import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LocateFixed } from "lucide-react";
import type { CompanyStatus, MapCluster, MapCompaniesResponse, MapConfig, MapPendingItem, MapPendingProblem, MapPoint } from "@opencrm/shared-types";
import {
  ACCURACY_LABEL,
  COMPANY_STATUS_COLOR,
  COMPANY_STATUS_LABEL,
  LOCATION_STATUS_LABEL,
  PROBLEM_LABEL,
  addressLine,
  getCompanyLocation,
  getMapCompanies,
  getMapConfig,
  getMapPendingSummary,
  listMapPending,
  setCompanyLocation,
} from "@/lib/maps-api";
import { LoadMore, useDebounced, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { CompanyPicker, UserPicker } from "@/components/pickers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { L, clusterIcon, companyDot, createMap, dragPin } from "./leaflet-base";
import { MapTabs } from "./MapTabs";

/**
 * Página do mapa (Fase 10g1): as empresas pela posição, agrupadas no servidor por quadrículas; os filtros por cima; a
 * lista «Por localizar» ao lado, com a correção à mão (arrastar um marcador).
 */

interface View {
  south: number;
  west: number;
  north: number;
  east: number;
  zoom: number;
}

const round = (n: number) => Math.round(n * 1e4) / 1e4;
const viewOf = (m: L.Map): View => {
  const b = m.getBounds();
  const clamp = (v: number, lim: number) => Math.max(-lim, Math.min(lim, v));
  return { south: round(clamp(b.getSouth(), 90)), west: round(clamp(b.getWest(), 180)), north: round(clamp(b.getNorth(), 90)), east: round(clamp(b.getEast(), 180)), zoom: m.getZoom() };
};

/** Distância (píxeis) abaixo da qual dois marcadores se juntam. */
const OVERLAP_PX = 40;
/** Zoom a partir do qual o servidor não agrupa (cada empresa é um ponto, mesmo no mesmo prédio). */
const NO_CLUSTER_ZOOM = 17;

/**
 * Junta os marcadores que ficariam uns por cima dos outros: as quadrículas do servidor são fixas, e duas vizinhas podem
 * ter as posições médias quase no mesmo sítio (um grupo tapava o outro e o número à vista ficava errado). Os maiores
 * absorvem os que estão a menos de OVERLAP_PX, somando as empresas e acertando a posição média.
 */
function mergeOverlaps(m: L.Map, data: MapCompaniesResponse): { clusters: MapCluster[]; points: MapPoint[] } {
  if (m.getZoom() >= NO_CLUSTER_ZOOM) return { clusters: data.clusters, points: data.points };
  type Item = { lat: number; lng: number; count: number; point: MapPoint | null; at: L.Point };
  const items: Item[] = [
    ...data.clusters.map((c) => ({ lat: c.latitude, lng: c.longitude, count: c.count, point: null })),
    ...data.points.map((p) => ({ lat: p.latitude, lng: p.longitude, count: 1, point: p })),
  ]
    .map((i) => ({ ...i, at: m.latLngToLayerPoint([i.lat, i.lng]) }))
    .sort((a, b) => b.count - a.count);
  const kept: Item[] = [];
  for (const item of items) {
    const near = kept.find((k) => k.at.distanceTo(item.at) < OVERLAP_PX);
    if (!near) {
      kept.push({ ...item });
      continue;
    }
    const total = near.count + item.count;
    near.lat = (near.lat * near.count + item.lat * item.count) / total;
    near.lng = (near.lng * near.count + item.lng * item.count) / total;
    near.count = total;
    near.point = null;
  }
  return {
    clusters: kept.filter((k) => !k.point).map((k) => ({ latitude: k.lat, longitude: k.lng, count: k.count })),
    points: kept.filter((k) => k.point).map((k) => k.point!),
  };
}

/** O conteúdo de uma bolha (elementos, não HTML: o nome e a morada são texto do utilizador). */
function popupFor(p: MapPoint, open: (path: string) => void) {
  const box = document.createElement("div");
  box.className = "space-y-1 text-sm";
  const name = document.createElement("a");
  name.href = `/empresas/${p.companyId}`;
  name.className = "font-medium text-primary hover:underline";
  name.textContent = p.name;
  name.addEventListener("click", (e) => {
    e.preventDefault();
    open(`/empresas/${p.companyId}`);
  });
  box.appendChild(name);
  const line = addressLine(p);
  if (line) {
    const a = document.createElement("div");
    a.className = "text-xs text-muted-foreground";
    a.textContent = line;
    box.appendChild(a);
  }
  const info = document.createElement("div");
  info.className = "text-xs";
  info.textContent = `${COMPANY_STATUS_LABEL[p.status]} · ${p.source === "MANUAL" ? "posta à mão" : `precisão: ${p.accuracy ? ACCURACY_LABEL[p.accuracy].toLowerCase() : "?"}`}`;
  box.appendChild(info);
  return box;
}

export function MapsPage() {
  const config = useQuery({ queryKey: ["maps", "config"], queryFn: getMapConfig, staleTime: 60_000 });
  if (config.isError) return <p className="p-6 text-sm text-red-600">{errorMessage(config.error, "Não foi possível abrir o mapa.")}</p>;
  if (!config.data) return <p className="p-6 text-sm text-muted-foreground">A abrir o mapa...</p>;
  return <MapsScreen config={config.data} />;
}

function MapsScreen({ config }: { config: MapConfig }) {
  const canWrite = useCanWrite("companies");
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const editLayer = useRef<L.LayerGroup | null>(null);
  const drag = useRef<L.Marker | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [status, setStatus] = useState<CompanyStatus | "">("");
  const [ownerId, setOwnerId] = useState("");
  const [openService, setOpenService] = useState(false);
  const [placing, setPlacing] = useState<{ companyId: string; name: string; start: L.LatLngTuple | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const canLocateMe = typeof window !== "undefined" && window.isSecureContext && "geolocation" in navigator;

  // O mapa nasce uma vez.
  useEffect(() => {
    if (!el.current) return;
    const m = createMap(el.current, config);
    map.current = m;
    layer.current = L.layerGroup().addTo(m);
    editLayer.current = L.layerGroup().addTo(m);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setView(viewOf(m)), 200);
    };
    m.on("moveend", update);
    setView(viewOf(m));
    return () => {
      clearTimeout(timer);
      m.remove();
      map.current = null;
    };
  }, [config]);

  const filters = useMemo(() => ({ status: status ? [status] : undefined, ownerId: ownerId || undefined, openService: openService || undefined }), [status, ownerId, openService]);
  const companies = useQuery({
    queryKey: ["maps", "companies", view, filters],
    queryFn: () => getMapCompanies({ ...view!, ...filters }),
    enabled: !!view,
    placeholderData: keepPreviousData,
  });

  // Os grupos e os pontos.
  useEffect(() => {
    const m = map.current;
    const g = layer.current;
    if (!m || !g || !companies.data) return;
    g.clearLayers();
    const shown = mergeOverlaps(m, companies.data);
    for (const c of shown.clusters) {
      L.marker([c.latitude, c.longitude], { icon: clusterIcon(c.count), title: `${c.count} empresas`, keyboard: true })
        .on("click", () => m.flyTo([c.latitude, c.longitude], Math.min(m.getZoom() + 2, 19)))
        .addTo(g);
    }
    for (const p of shown.points) companyDot([p.latitude, p.longitude], p.status).bindPopup(() => popupFor(p, navigate)).addTo(g);
  }, [companies.data, navigate]);

  // Ir para uma empresa (o seletor ou ?empresa=).
  const goTo = async (companyId: string) => {
    setNotice(null);
    try {
      const data = await getCompanyLocation(companyId);
      const l = data.location;
      if (l?.status === "FOUND" && l.latitude !== null && l.longitude !== null) {
        map.current?.flyTo([l.latitude, l.longitude], 17);
        setNotice(`${data.name}: ${l.source === "MANUAL" ? "posta à mão" : `precisão: ${l.accuracy ? ACCURACY_LABEL[l.accuracy].toLowerCase() : "?"}`}`);
      } else {
        setNotice(`${data.name}: ${l ? LOCATION_STATUS_LABEL[l.status].toLowerCase() : data.hasAddress ? "à espera de localização" : "sem morada"}.`);
      }
    } catch (err) {
      setNotice(errorMessage(err, "Não foi possível encontrar a empresa."));
    }
  };
  const fromUrl = params.get("empresa");
  useEffect(() => {
    if (fromUrl && map.current) void goTo(fromUrl);
    // Só quando o parâmetro muda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromUrl]);

  // O marcador para arrastar.
  useEffect(() => {
    const m = map.current;
    const g = editLayer.current;
    if (!m || !g) return;
    g.clearLayers();
    drag.current = null;
    if (!placing) return;
    const start = placing.start ?? m.getCenter();
    drag.current = dragPin(start).addTo(g);
    if (placing.start) m.flyTo(placing.start, Math.max(m.getZoom(), 15));
  }, [placing]);

  const save = useMutation({
    mutationFn: () => {
      const p = drag.current!.getLatLng();
      return setCompanyLocation(placing!.companyId, p.lat, p.lng);
    },
    onSuccess: (data) => {
      setNotice(`Posição de ${data.name} guardada.`);
      setPlacing(null);
      queryClient.invalidateQueries({ queryKey: ["maps"] });
    },
  });

  const nearMe = () => {
    navigator.geolocation.getCurrentPosition(
      (pos) => map.current?.setView([pos.coords.latitude, pos.coords.longitude], 14),
      () => setNotice("O navegador não deu a posição."),
      { enableHighAccuracy: false, timeout: 10_000 },
    );
  };

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="sr-only">Mapa</h1>
        <MapTabs />
        <select aria-label="Estado da empresa" className="h-10 rounded-md border bg-background px-2 text-sm" value={status} onChange={(e) => setStatus(e.target.value as CompanyStatus | "")}>
          <option value="">Todos os estados</option>
          {(Object.keys(COMPANY_STATUS_LABEL) as CompanyStatus[]).map((s) => (
            <option key={s} value={s}>
              {COMPANY_STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <UserPicker aria-label="Responsável" value={ownerId} onChange={(id) => setOwnerId(id)} allowEmpty emptyLabel="Todos os responsáveis" className="w-56" />
        {config.serviceCases && (
          <label className="flex items-center gap-1 text-sm">
            <input type="checkbox" checked={openService} onChange={(e) => setOpenService(e.target.checked)} />
            Com assistências em aberto
          </label>
        )}
        <CompanyPicker aria-label="Ir para uma empresa" value="" emptyLabel="Ir para uma empresa..." onChange={(id) => id && setParams({ empresa: id })} className="w-64" />
        {canLocateMe && (
          <Button variant="outline" size="sm" onClick={nearMe}>
            <LocateFixed className="mr-1 h-4 w-4" /> Perto de mim
          </Button>
        )}
      </div>
      {config.tileProblem && <p className="text-sm text-red-600">{config.tileProblem}</p>}
      {notice && <p className="text-sm text-muted-foreground">{notice}</p>}
      {placing && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm">
          <span>
            Arrasta o marcador para a posição de <strong>{placing.name}</strong>.
          </span>
          <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending ? "A guardar..." : "Guardar a posição"}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setPlacing(null)} disabled={save.isPending}>
            Cancelar
          </Button>
          {save.isError && <span className="text-red-600">{errorMessage(save.error, "Não foi possível guardar.")}</span>}
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
        <div className="relative min-h-[320px] flex-1">
          <div ref={el} className="absolute inset-0 overflow-hidden rounded-md border" aria-label="Mapa das empresas" />
          {companies.data?.truncated && (
            <p className="pointer-events-none absolute left-1/2 top-2 z-[500] -translate-x-1/2 rounded bg-white/90 px-2 py-1 text-xs shadow">Há mais empresas nesta zona: aproxima o mapa.</p>
          )}
          <Legend />
        </div>
        <PendingList
          canWrite={canWrite}
          onPlace={(i) => setPlacing({ companyId: i.companyId, name: i.name, start: i.latitude !== null && i.longitude !== null ? [i.latitude, i.longitude] : null })}
          onShow={(i) => i.latitude !== null && i.longitude !== null && map.current?.flyTo([i.latitude, i.longitude], 15)}
        />
      </div>
    </div>
  );
}

function Legend() {
  return (
    <div className="absolute bottom-6 left-2 z-[500] rounded bg-white/90 px-2 py-1 text-xs shadow">
      {(Object.keys(COMPANY_STATUS_LABEL) as CompanyStatus[]).map((s) => (
        <span key={s} className="mr-2 inline-flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: COMPANY_STATUS_COLOR[s] }} />
          {COMPANY_STATUS_LABEL[s]}
        </span>
      ))}
    </div>
  );
}

const PROBLEMS: MapPendingProblem[] = ["PENDING", "NOT_FOUND", "FAILED", "IMPRECISE"];

function PendingList({ canWrite, onPlace, onShow }: { canWrite: boolean; onPlace: (i: MapPendingItem) => void; onShow: (i: MapPendingItem) => void }) {
  const [problem, setProblem] = useState<MapPendingProblem | "">("");
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const summary = useQuery({ queryKey: ["maps", "pending-summary"], queryFn: getMapPendingSummary });
  const list = usePagedList(["maps", "pending", problem, term], (cursor) => listMapPending({ problem: problem || undefined, q: term || undefined, cursor, limit: 30 }));
  const total = summary.data ? PROBLEMS.reduce((s, p) => s + summary.data![p], 0) : null;

  return (
    <aside className="flex w-full flex-col rounded-md border lg:w-96" aria-label="Por localizar">
      <div className="space-y-2 border-b p-3">
        <h2 className="font-semibold">Por localizar{total !== null ? ` (${total})` : ""}</h2>
        <div className="flex flex-wrap gap-1 text-xs">
          <button type="button" className={`rounded px-2 py-1 ${problem === "" ? "bg-primary text-primary-foreground" : "bg-muted"}`} onClick={() => setProblem("")}>
            Todas
          </button>
          {PROBLEMS.map((p) => (
            <button key={p} type="button" className={`rounded px-2 py-1 ${problem === p ? "bg-primary text-primary-foreground" : "bg-muted"}`} onClick={() => setProblem(p)}>
              {PROBLEM_LABEL[p]}
              {summary.data ? ` (${summary.data[p]})` : ""}
            </button>
          ))}
        </div>
        <Input aria-label="Pesquisar nas por localizar" placeholder="Pesquisar empresa..." value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <ul className="min-h-0 flex-1 divide-y overflow-y-auto">
        {list.items.map((i) => (
          <li key={i.id} className="space-y-1 p-3 text-sm">
            <Link to={`/empresas/${i.companyId}`} className="font-medium text-primary hover:underline">
              {i.name}
            </Link>
            <p className="text-xs text-muted-foreground">{addressLine(i) || "Sem morada"}</p>
            <p className="text-xs">
              {i.status === "FOUND" ? `Precisão: ${i.accuracy ? ACCURACY_LABEL[i.accuracy].toLowerCase() : "?"}` : LOCATION_STATUS_LABEL[i.status]}
              {i.status === "PENDING" && i.attempts > 0 ? ` (${i.attempts} falha${i.attempts === 1 ? "" : "s"}; volta a tentar)` : ""}
            </p>
            <div className="flex gap-3 text-xs">
              {canWrite && (
                <button type="button" className="text-primary hover:underline" onClick={() => onPlace(i)}>
                  Posicionar
                </button>
              )}
              {i.latitude !== null && (
                <button type="button" className="text-primary hover:underline" onClick={() => onShow(i)}>
                  Ver no mapa
                </button>
              )}
            </div>
          </li>
        ))}
        {list.isSuccess && list.items.length === 0 && <li className="p-3 text-sm text-muted-foreground">{term ? "Nenhuma com esta pesquisa." : "Nada por localizar."}</li>}
      </ul>
      <div className="border-t px-3">
        <LoadMore shown={list.items.length} hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["empresa", "empresas"]} />
      </div>
    </aside>
  );
}
