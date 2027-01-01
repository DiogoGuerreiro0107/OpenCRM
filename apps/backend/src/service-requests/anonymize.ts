import { Prisma } from "@prisma/client";

/** Anonimizar um contacto (Fase 10c2) apaga o nome e o endereço do cliente nos pedidos de atendimento dele (Fase 10h1). */
export async function anonymizeRequestCustomers(tx: Prisma.TransactionClient, contactId: string): Promise<number> {
  return (await tx.serviceRequest.updateMany({ where: { workItem: { contactId } }, data: { customerName: null, customerAddress: null } })).count;
}
