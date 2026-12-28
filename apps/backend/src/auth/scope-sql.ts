import { Prisma } from "@prisma/client";

/**
 * Para as perguntas em SQL (Fase 10b2): limita a coluna do responsável à lista dada. `null` = sem limite; uma lista
 * vazia = nenhuma linha (o âmbito e o filtro não se cruzam).
 */
export function inAssignees(column: string, ids: string[] | null): Prisma.Sql {
  if (!ids) return Prisma.empty;
  if (!ids.length) return Prisma.sql`AND FALSE`;
  return Prisma.sql`AND ${Prisma.raw(column)} IN (${Prisma.join(ids)})`;
}
