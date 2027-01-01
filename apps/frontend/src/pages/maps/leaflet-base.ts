import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { CompanyStatus, MapConfig } from "@opencrm/shared-types";
import { COMPANY_STATUS_COLOR } from "@/lib/maps-api";

/**
 * O Leaflet do módulo dos mapas (Fase 10g1): só se carrega com a página do mapa e o cartão da ficha (os dois vêm por
 * React.lazy). Os mosaicos vêm do endereço das definições; a atribuição à OSM fica sempre à vista.
 */

/** Portugal continental. */
export const DEFAULT_CENTER: L.LatLngTuple = [39.6, -8.0];
export const DEFAULT_ZOOM = 7;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** A atribuição: a da OSM (fixa, com a ligação) e a das definições, como texto. */
export function attributionOf(config: MapConfig) {
  const osm = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';
  return config.tileAttribution ? `${osm} · ${escapeHtml(config.tileAttribution)}` : osm;
}

export function createMap(el: HTMLElement, config: MapConfig, options: L.MapOptions = {}) {
  const map = L.map(el, { center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM, minZoom: 3, maxZoom: 19, ...options });
  map.attributionControl.setPrefix(false);
  if (config.tileUrl) L.tileLayer(config.tileUrl, { maxZoom: 19, attribution: attributionOf(config) }).addTo(map);
  else map.attributionControl.addAttribution(attributionOf(config));
  return map;
}

/** Ponto de uma empresa (SVG, sem as imagens dos marcadores do Leaflet). */
export function companyDot(latlng: L.LatLngExpression, status: CompanyStatus) {
  return L.circleMarker(latlng, { radius: 7, color: "#ffffff", weight: 2, fillColor: COMPANY_STATUS_COLOR[status], fillOpacity: 1 });
}

/** Grupo de empresas: um círculo com o número (só dígitos: nunca texto vindo do servidor). */
export function clusterIcon(count: number) {
  const size = count < 10 ? 30 : count < 100 ? 36 : 44;
  return L.divIcon({
    className: "",
    html: `<div style="width:${size}px;height:${size}px;line-height:${size - 4}px" class="rounded-full border-2 border-white bg-slate-700/90 text-center text-xs font-semibold text-white shadow">${Math.trunc(count)}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

/** Marcador para arrastar (correção à mão). */
export function dragPin(latlng: L.LatLngExpression) {
  const icon = L.divIcon({
    className: "",
    html: '<div style="width:22px;height:22px" class="rounded-full border-4 border-white bg-amber-500 shadow-lg ring-2 ring-amber-600"></div>',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
  return L.marker(latlng, { draggable: true, icon, autoPan: true, keyboard: true, title: "Arrasta para a posição certa" });
}

/** Posição de uma empresa (o cartão da ficha). */
export function companyPin(latlng: L.LatLngExpression) {
  const icon = L.divIcon({
    className: "",
    html: '<div style="width:18px;height:18px" class="rounded-full border-[3px] border-white bg-primary shadow ring-1 ring-black/20"></div>',
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });
  return L.marker(latlng, { icon, keyboard: false });
}

/** Paragem numerada da rota do dia (só dígitos: nunca texto vindo do servidor); as já feitas a cinzento. */
export function stopPin(latlng: L.LatLngExpression, n: number, done: boolean) {
  const bg = done ? "bg-slate-400" : "bg-primary";
  const icon = L.divIcon({
    className: "",
    html: `<div style="width:26px;height:26px;line-height:22px" class="rounded-full border-2 border-white ${bg} text-center text-xs font-semibold text-white shadow">${Math.trunc(n)}</div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
  return L.marker(latlng, { icon, keyboard: true, title: `Paragem ${Math.trunc(n)}` });
}

/** A partida da rota (a sede ou a posição do browser). */
export function originPin(latlng: L.LatLngExpression, title: string) {
  const icon = L.divIcon({
    className: "",
    html: '<div style="width:20px;height:20px" class="rounded-sm border-[3px] border-white bg-slate-800 shadow ring-1 ring-black/20"></div>',
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  });
  return L.marker(latlng, { icon, keyboard: true, title });
}

export { L };
