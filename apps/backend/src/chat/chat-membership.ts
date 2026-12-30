import { Prisma } from "@prisma/client";
import { successorOf } from "./chat-rules";

/**
 * Tira uma pessoa de um canal, com o canal já bloqueado na transação (Fase 10f1): se era a última a geri-lo, passa a
 * gestão a quem está lá há mais tempo; se era a última pessoa, o canal arquiva-se. Nas diretas só sai (não têm gestão
 * nem arquivo). Devolve quem passou a gerir, se alguém.
 */
export async function removeMember(tx: Prisma.TransactionClient, channelId: string, userId: string): Promise<{ promoted: string | null; archived: boolean }> {
  const channel = await tx.chatChannel.findUniqueOrThrow({ where: { id: channelId }, select: { kind: true, archivedAt: true } });
  const members = await tx.chatMember.findMany({ where: { channelId }, select: { userId: true, role: true, joinedAt: true } });
  await tx.chatMember.delete({ where: { channelId_userId: { channelId, userId } } });
  if (channel.kind === "DIRECT") return { promoted: null, archived: false };
  const next = successorOf(members, userId);
  if (next === "ARCHIVE") {
    if (!channel.archivedAt) await tx.chatChannel.update({ where: { id: channelId }, data: { archivedAt: new Date() } });
    return { promoted: null, archived: !channel.archivedAt };
  }
  if (next) await tx.chatMember.update({ where: { channelId_userId: { channelId, userId: next } }, data: { role: "MANAGER" } });
  return { promoted: next, archived: false };
}

/** Bloqueia a linha do canal até ao fim da transação (as alterações aos membros e o envio passam um de cada vez). */
export async function lockChannel(tx: Prisma.TransactionClient, channelId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "ChatChannel" WHERE "id" = ${channelId} FOR UPDATE`;
  return rows.length > 0;
}

/** A anonimização (10c1): a pessoa sai de todas as conversas, com a mesma regra de quem passa a gerir. */
export async function leaveAllConversations(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  const memberships = await tx.chatMember.findMany({ where: { userId }, select: { channelId: true }, orderBy: { channelId: "asc" } });
  for (const { channelId } of memberships) {
    await lockChannel(tx, channelId);
    await removeMember(tx, channelId, userId);
  }
}
