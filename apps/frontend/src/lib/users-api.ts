import type { ManagedUser, OffboardingPreview, Role } from "@opencrm/shared-types";
import { api, setTokens } from "./api";
import { downloadJson } from "./download-json";

export interface CreateUserInput {
  name: string;
  email: string;
  role: Role;
  password: string;
  managerId?: string;
}

export interface UpdateUserInput {
  name?: string;
  role?: Role;
  active?: boolean;
  /** Responsável direto (Fase 10b1); `null` tira-o. */
  managerId?: string | null;
}

export async function listManagedUsers() {
  const { data } = await api.get<ManagedUser[]>("/users/manage");
  return data;
}

export async function createUser(input: CreateUserInput) {
  const { data } = await api.post<ManagedUser>("/users", input);
  return data;
}

export async function updateUser(id: string, input: UpdateUserInput) {
  const { data } = await api.patch<ManagedUser>(`/users/${id}`, input);
  return data;
}

/** O Administrador define a password de outro utilizador. */
export async function setUserPassword(id: string, newPassword: string) {
  await api.post(`/users/${id}/password`, { newPassword });
}

/** O que passaria para outra pessoa na saída do colaborador (Fase 10c1). */
export async function getOffboarding(id: string) {
  const { data } = await api.get<OffboardingPreview>(`/users/${id}/offboarding`);
  return data;
}

/** Passa o trabalho em curso para `reassignToId` e desativa a conta. */
export async function offboardUser(id: string, reassignToId: string) {
  const { data } = await api.post<{ moved: OffboardingPreview["items"]; deactivated: boolean }>(`/users/${id}/offboard`, { reassignToId });
  return data;
}

/** Descarrega, como ficheiro JSON, tudo o que o CRM guarda sobre o colaborador. */
export async function downloadUserData(user: { id: string; name: string }) {
  const { data } = await api.get<object>(`/users/${user.id}/personal-data`);
  downloadJson(data, "dados", user.name, user.id);
}

/** Anonimiza (irreversível) uma conta desativada e sem trabalho em curso. */
export async function anonymizeUser(id: string) {
  const { data } = await api.post<ManagedUser>(`/users/${id}/anonymize`);
  return data;
}

/** O próprio utilizador altera a sua password. Devolve tokens novos: a sessão atual continua, as outras terminam. */
export async function changeOwnPassword(currentPassword: string, newPassword: string) {
  const { data } = await api.post<{ accessToken: string; refreshToken: string }>("/auth/change-password", {
    currentPassword,
    newPassword,
  });
  setTokens(data.accessToken, data.refreshToken);
}
