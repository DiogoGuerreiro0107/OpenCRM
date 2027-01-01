import type {
  CompanyMapLocation,
  CompanyStatus,
  MapAccuracy,
  MapCompaniesResponse,
  MapConfig,
  MapLocationStatus,
  MapPendingItem,
  MapPendingProblem,
  MapRouteOrder,
  MapRouteResponse,
  MapRouteStart,
  Page,
} from "@opencrm/shared-types";
import type { PageParams } from "./pagination";
import { api } from "./api";

/**
 * Mapas (módulo mapas, Fase 10g1). Ver é de todos; corrigir a posição e pedir a localização é da área «Empresas».
 * As chaves começam por ["maps"]: o tempo real invalida-as quando a fila ou alguém muda posições.
 */

export async function getMapConfig() {
  const { data } = await api.get<MapConfig>("/maps/config");
  return data;
}

export interface MapBoxQuery {
  south: number;
  west: number;
  north: number;
  east: number;
  zoom: number;
  status?: CompanyStatus[];
  ownerId?: string;
  openService?: boolean;
}

export async function getMapCompanies(q: MapBoxQuery) {
  const { status, openService, ...rest } = q;
  const { data } = await api.get<MapCompaniesResponse>("/maps/companies", {
    params: { ...rest, status: status?.length ? status.join(",") : undefined, openService: openService ? "true" : undefined },
  });
  return data;
}

export async function listMapPending(params: { problem?: MapPendingProblem; q?: string } & PageParams) {
  const { data } = await api.get<Page<MapPendingItem>>("/maps/pending", { params });
  return data;
}

export async function getMapPendingSummary() {
  const { data } = await api.get<Record<MapPendingProblem, number>>("/maps/pending/summary");
  return data;
}

export async function getCompanyLocation(companyId: string) {
  const { data } = await api.get<CompanyMapLocation>(`/maps/companies/${companyId}/location`);
  return data;
}

export async function setCompanyLocation(companyId: string, latitude: number, longitude: number) {
  const { data } = await api.put<CompanyMapLocation>(`/maps/companies/${companyId}/location`, { latitude, longitude });
  return data;
}

export interface MapRouteQuery {
  userId?: string;
  /** AAAA-MM-DD, no fuso do browser. */
  date: string;
  typeIds?: string[];
  order: MapRouteOrder;
  start?: MapRouteStart;
  here?: { latitude: number; longitude: number } | null;
  roundTrip: boolean;
}

/** A rota do dia (Fase 10g2). A chave começa por ["maps-route"]: as tarefas, as posições e as ausências invalidam-na. */
export async function getMapRoute(q: MapRouteQuery) {
  const { data } = await api.get<MapRouteResponse>("/maps/route", {
    params: {
      userId: q.userId || undefined,
      date: q.date,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      typeIds: q.typeIds?.length ? q.typeIds.join(",") : undefined,
      order: q.order,
      start: q.start,
      lat: q.start === "HERE" ? q.here?.latitude : undefined,
      lng: q.start === "HERE" ? q.here?.longitude : undefined,
      roundTrip: q.roundTrip ? "true" : undefined,
    },
  });
  return data;
}

/** «12,3 km» / «850 m». */
export function formatDistance(meters: number) {
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toLocaleString("pt-PT", { maximumFractionDigits: 1 })} km`;
}

/** «1 h 05 min» / «12 min». */
export function formatDuration(seconds: number) {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

export async function relocateCompany(companyId: string) {
  const { data } = await api.post<CompanyMapLocation>(`/maps/companies/${companyId}/locate`);
  return data;
}

export const ACCURACY_LABEL: Record<MapAccuracy, string> = {
  EXACT: "Porta",
  STREET: "Rua",
  POSTCODE: "Código postal",
  LOCALITY: "Localidade",
  REGION: "Região",
};

export const LOCATION_STATUS_LABEL: Record<MapLocationStatus, string> = {
  PENDING: "À espera de localização",
  FOUND: "Localizada",
  NOT_FOUND: "Morada não encontrada",
  FAILED: "A localização falhou",
};

export const PROBLEM_LABEL: Record<MapPendingProblem, string> = {
  PENDING: "À espera",
  NOT_FOUND: "Não encontradas",
  FAILED: "Falharam",
  IMPRECISE: "Pouco precisas",
};

export const COMPANY_STATUS_LABEL: Record<CompanyStatus, string> = {
  ATIVO: "Ativo",
  POTENCIAL: "Potencial",
  INATIVO: "Inativo",
  PERDIDO: "Perdido",
};

/** Cor de cada estado no mapa (pontos e legenda). */
export const COMPANY_STATUS_COLOR: Record<CompanyStatus, string> = {
  ATIVO: "#16a34a",
  POTENCIAL: "#2563eb",
  INATIVO: "#6b7280",
  PERDIDO: "#dc2626",
};

/** A morada numa linha («Rua X, 4000-123 Porto»). */
export function addressLine(a: { address: string | null; postalCode: string | null; city: string | null }) {
  const area = [a.postalCode, a.city].filter((v) => v && v.trim()).join(" ");
  return [a.address?.replace(/\s*\n\s*/g, ", "), area].filter((v) => v && v.trim()).join(", ");
}
