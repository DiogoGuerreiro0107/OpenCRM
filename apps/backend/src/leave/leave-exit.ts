import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";

type Db = PrismaService | Prisma.TransactionClient;

/**
 * Na saída de um colaborador (Fase 10d3): os pedidos de ausência dele que ficam sem efeito — os pendentes e os
 * aprovados que ainda não começaram. Os que já começaram ficam.
 */
export function leaveToCancelWhere(userId: string, today: string): Prisma.LeaveRequestWhereInput {
  return { userId, OR: [{ status: "PENDING" }, { status: "APPROVED", startDate: { gt: new Date(`${today}T00:00:00Z`) } }] };
}

export function countLeaveToCancel(db: Db, userId: string, today: string) {
  return db.leaveRequest.count({ where: leaveToCancelWhere(userId, today) });
}

/** Cancela-os (dentro da transação da saída); os aprovados que descontaram devolvem os dias. Sem notificações. */
export async function cancelLeaveOnExit(tx: Prisma.TransactionClient, userId: string, actorId: string, today: string) {
  const rows = await tx.leaveRequest.findMany({ where: leaveToCancelWhere(userId, today), select: { id: true, status: true } });
  if (!rows.length) return 0;
  await tx.leaveRequest.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { status: "CANCELLED", cancelledById: actorId, cancelledAt: new Date() } });
  const uses = await tx.leaveLedgerEntry.findMany({ where: { requestId: { in: rows.filter((r) => r.status === "APPROVED").map((r) => r.id) }, kind: "USE" } });
  if (uses.length) {
    await tx.leaveLedgerEntry.createMany({
      data: uses.map((u) => ({ userId: u.userId, year: u.year, kind: "RETURN" as const, days: u.days.negated(), requestId: u.requestId, createdById: actorId })),
    });
  }
  return rows.length;
}
