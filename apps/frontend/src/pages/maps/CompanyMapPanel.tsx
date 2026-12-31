import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CompanyMapLocation, MapConfig } from "@opencrm/shared-types";
import { ACCURACY_LABEL, LOCATION_STATUS_LABEL, getCompanyLocation, getMapConfig, relocateCompany, setCompanyLocation } from "@/lib/maps-api";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import type { RecordPanelProps } from "@/modules/types";
import { DEFAULT_CENTER, DEFAULT_ZOOM, L, companyPin, createMap, dragPin } from "./leaflet-base";

/** O que diz a posição: a precisão e a origem, ou o estado. */
export function locationText(data: CompanyMapLocation) {
  const l = data.location;
  if (!l) return data.hasAddress ? LOCATION_STATUS_LABEL.PENDING : "Sem morada: posiciona à mão, se quiseres.";
  if (l.status !== "FOUND") return LOCATION_STATUS_LABEL[l.status];
  if (l.source === "MANUAL") return l.setBy ? `Posta à mão por ${l.setBy.name}` : "Posta à mão";
  return `Precisão: ${l.accuracy ? ACCURACY_LABEL[l.accuracy].toLowerCase() : "?"}`;
}

/** Cartão «Mapa» na ficha da empresa (Fase 10g1): a posição, a correção à mão e «Localizar outra vez». */
export function CompanyMapPanel({ companyId }: RecordPanelProps) {
  const config = useQuery({ queryKey: ["maps", "config"], queryFn: getMapConfig, staleTime: 60_000 });
  const data = useQuery({ queryKey: ["maps", "location", companyId], queryFn: () => getCompanyLocation(companyId!), enabled: !!companyId });
  if (!companyId || !config.data || !data.data) return null;
  return <PanelBody config={config.data} data={data.data} />;
}

function PanelBody({ config, data }: { config: MapConfig; data: CompanyMapLocation }) {
  const canWrite = useCanWrite("companies");
  const queryClient = useQueryClient();
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const drag = useRef<L.Marker | null>(null);
  const [editing, setEditing] = useState(false);
  const l = data.location;
  const found = l?.status === "FOUND" && l.latitude !== null && l.longitude !== null;

  const done = () => {
    setEditing(false);
    queryClient.invalidateQueries({ queryKey: ["maps"] });
  };
  const save = useMutation({
    mutationFn: (p: L.LatLng) => setCompanyLocation(data.companyId, p.lat, p.lng),
    onSuccess: done,
  });
  const relocate = useMutation({ mutationFn: () => relocateCompany(data.companyId), onSuccess: done });

  // O mapa nasce uma vez; sem posição, mostra Portugal.
  useEffect(() => {
    if (!el.current) return;
    const m = createMap(el.current, config, { scrollWheelZoom: false });
    map.current = m;
    layer.current = L.layerGroup().addTo(m);
    return () => {
      m.remove();
      map.current = null;
    };
  }, [config]);

  // A posição (ou o marcador para arrastar).
  useEffect(() => {
    const m = map.current;
    const g = layer.current;
    if (!m || !g) return;
    g.clearLayers();
    drag.current = null;
    const here: L.LatLngTuple | null = found ? [l!.latitude!, l!.longitude!] : null;
    if (editing) {
      const start = here ?? m.getCenter();
      drag.current = dragPin(start).addTo(g);
      if (!here) m.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
    } else if (here) {
      companyPin(here).addTo(g);
      m.setView(here, l!.source === "MANUAL" || l!.accuracy === "EXACT" || l!.accuracy === "STREET" ? 16 : 13);
    } else m.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
  }, [editing, found, l]);

  const error = save.error ?? relocate.error;
  return (
    <div className="space-y-2 text-sm">
      {config.tileProblem && <p className="text-xs text-red-600">{config.tileProblem}</p>}
      <div ref={el} className="h-48 w-full overflow-hidden rounded-md border" aria-label="Mapa com a posição da empresa" />
      {editing ? (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Arrasta o marcador para o sítio certo (aproxima o mapa para acertar).</p>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => drag.current && save.mutate(drag.current.getLatLng())} disabled={save.isPending}>
              {save.isPending ? "A guardar..." : "Guardar a posição"}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setEditing(false)} disabled={save.isPending}>
              Cancelar
            </Button>
          </div>
        </div>
      ) : (
        <>
          <p className={l && (l.status === "NOT_FOUND" || l.status === "FAILED") ? "text-amber-700" : "text-muted-foreground"}>{locationText(data)}</p>
          {l?.status === "PENDING" && !config.geocoderReady && <p className="text-xs text-muted-foreground">{config.geocoderProblem}</p>}
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
            {canWrite && (
              <button type="button" className="text-primary hover:underline" onClick={() => setEditing(true)}>
                {found ? "Corrigir no mapa" : "Posicionar no mapa"}
              </button>
            )}
            {canWrite && config.geocoderReady && data.hasAddress && (
              <button
                type="button"
                className="text-primary hover:underline disabled:opacity-50"
                onClick={() => {
                  // A posição posta à mão perde-se: pergunta antes (a da geocodificação só se repete).
                  if (l?.source === "MANUAL" && !window.confirm("Trocar a posição posta à mão pela que o geocodificador encontrar?")) return;
                  relocate.mutate();
                }}
                disabled={relocate.isPending}
              >
                {relocate.isPending ? "A localizar..." : "Localizar outra vez"}
              </button>
            )}
            {found && (
              <Link to={`/mapa?empresa=${data.companyId}`} className="text-primary hover:underline">
                Ver no mapa grande
              </Link>
            )}
          </div>
        </>
      )}
      {error && <p className="text-xs text-red-600">{errorMessage(error, "Não foi possível guardar a posição.")}</p>}
    </div>
  );
}
