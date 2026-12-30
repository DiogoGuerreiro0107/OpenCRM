import axios from "axios";
import type { ClockPunchKind, KioskInfo, KioskPersonStatus, KioskPunchResult, Page } from "@opencrm/shared-types";

/**
 * O ecrã do quiosque do ponto (Fase 10e3): sem sessão. O dispositivo identifica-se com o seu código (guardado neste
 * navegador ao abrir a ligação de ativação) e cada pessoa com o seu PIN, em cada pedido. Usa um cliente próprio, sem o
 * token de sessão nem a renovação automática da aplicação.
 */

const STORAGE_KEY = "opencrm.kiosk";

export const kioskApi = axios.create({ baseURL: import.meta.env.VITE_API_URL ?? "http://localhost:3000" });

export const getKioskToken = () => localStorage.getItem(STORAGE_KEY);
export const setKioskToken = (token: string) => localStorage.setItem(STORAGE_KEY, token);
export const clearKioskToken = () => localStorage.removeItem(STORAGE_KEY);

/** Guarda o código que veio na ligação de ativação (`#codigo=…`) e tira-o do endereço. */
export function takeTokenFromLocation(): void {
  const match = /(?:^#|&)codigo=([^&]+)/.exec(window.location.hash);
  if (!match) return;
  setKioskToken(decodeURIComponent(match[1]));
  window.history.replaceState(null, "", window.location.pathname);
}

kioskApi.interceptors.request.use((config) => {
  const token = getKioskToken();
  if (token) config.headers["X-Kiosk-Token"] = token;
  return config;
});

export async function getKioskInfo() {
  const { data } = await kioskApi.get<KioskInfo>("/kiosk");
  return data;
}

export async function getKioskPeople(params: { search?: string; cursor?: string; limit?: number }) {
  const { data } = await kioskApi.get<Page<{ id: string; name: string }>>("/kiosk/people", { params });
  return data;
}

export async function kioskIdentify(userId: string, pin: string) {
  const { data } = await kioskApi.post<KioskPersonStatus>("/kiosk/identify", { userId, pin });
  return data;
}

export async function kioskPunch(userId: string, pin: string, kind: ClockPunchKind) {
  const { data } = await kioskApi.post<KioskPunchResult>("/kiosk/punch", { userId, pin, kind });
  return data;
}
