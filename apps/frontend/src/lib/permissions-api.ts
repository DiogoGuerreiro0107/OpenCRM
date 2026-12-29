import type { ReadArea, ReadScope, Role } from "@opencrm/shared-types";
import { api } from "./api";
import type { WriteArea } from "./permissions";

export interface MyPermissions {
  role: Role;
  writeAreas: WriteArea[];
  /** O que o próprio vê em cada área com âmbito (Fase 10b1). */
  readScopes: Record<ReadArea, ReadScope>;
  /** Há alguém abaixo da pessoa (Fase 10b2): só então se oferece «Da minha equipa». */
  hasTeam: boolean;
}

/** O âmbito de leitura de cada papel numa área (Fase 10b1). */
export interface ReadScopeAreaView {
  area: ReadArea;
  label: string;
  description: string;
  scopes: Record<Role, ReadScope>;
  isDefault: boolean;
}

export interface PermissionAreaView {
  area: WriteArea;
  label: string;
  description: string;
  roles: Role[];
  defaultRoles: Role[];
  isDefault: boolean;
  /** Área restrita (Fase 10e1): o Administrador não entra por regra. */
  restricted: boolean;
}

/** As áreas em que o PRÓPRIO utilizador pode escrever. */
export async function getMyPermissions() {
  const { data } = await api.get<MyPermissions>("/me/permissions");
  return data;
}

/** A matriz completa (Administrador). */
export async function listPermissions() {
  const { data } = await api.get<PermissionAreaView[]>("/permissions");
  return data;
}

export async function setPermission(area: WriteArea, roles: Role[]) {
  const { data } = await api.patch<PermissionAreaView[]>(`/permissions/${area}`, { roles });
  return data;
}

export async function resetPermission(area: WriteArea) {
  const { data } = await api.delete<PermissionAreaView[]>(`/permissions/${area}`);
  return data;
}

/** O que cada papel vê (Administrador). */
export async function listReadScopes() {
  const { data } = await api.get<ReadScopeAreaView[]>("/permissions/read-scopes");
  return data;
}

export async function setReadScope(area: ReadArea, role: Role, scope: ReadScope) {
  const { data } = await api.patch<ReadScopeAreaView[]>(`/permissions/read-scopes/${area}`, { role, scope });
  return data;
}

export async function resetReadScope(area: ReadArea) {
  const { data } = await api.delete<ReadScopeAreaView[]>(`/permissions/read-scopes/${area}`);
  return data;
}
