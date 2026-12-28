import { ReadScope, Role } from "@prisma/client";

/**
 * Âmbitos de LEITURA (Fase 10b1, docs/plano-fase-10-modulos-adicionais.md): o que cada papel vê numa área — os seus
 * registos (`OWN`), os seus e os da equipa (`TEAM`), ou todos (`ALL`). Sem configuração vale `ALL` (como antes do
 * 10b1). O Administrador vê sempre tudo. Usar o `ScopesService`, nunca isto diretamente.
 */
export const READ_AREAS = {
  leads: {
    label: "Leads",
    description: "Pelo responsável da lead. As leads sem responsável (por atribuir) ficam visíveis a todos.",
    entityType: "LEAD",
  },
  deals: {
    label: "Negócios",
    description: "Pelo responsável do negócio.",
    entityType: "DEAL",
  },
} as const;

export type ReadArea = keyof typeof READ_AREAS;
export const READ_AREA_KEYS = Object.keys(READ_AREAS) as ReadArea[];
export const isReadArea = (area: string): area is ReadArea => Object.prototype.hasOwnProperty.call(READ_AREAS, area);

/** Quem lê: o utilizador do pedido. Sem ele (automações, tarefas agendadas, importações) vê-se tudo. */
export interface Viewer {
  userId: string;
  role: Role;
}

export const DEFAULT_READ_SCOPE: ReadScope = "ALL";
/** O Administrador vê sempre tudo (não configurável, como as escritas). */
export const ALWAYS_SEES_ALL: Role = "ADMINISTRADOR";

/**
 * A equipa de alguém: todos os que estão abaixo dele, diretos e indiretos (sem ele próprio). Um ciclo nos dados (não
 * devia existir: a gestão de utilizadores recusa-o) não faz o cálculo rodar para sempre.
 */
export function teamOf(users: Array<{ id: string; managerId: string | null }>, userId: string): string[] {
  const reports = new Map<string, string[]>();
  for (const u of users) if (u.managerId) reports.set(u.managerId, [...(reports.get(u.managerId) ?? []), u.id]);
  const seen = new Set<string>([userId]);
  const queue = [userId];
  while (queue.length) {
    for (const r of reports.get(queue.shift() as string) ?? []) {
      if (seen.has(r)) continue;
      seen.add(r);
      queue.push(r);
    }
  }
  seen.delete(userId);
  return [...seen];
}
