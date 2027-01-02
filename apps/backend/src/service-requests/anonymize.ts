import { Prisma } from "@prisma/client";

/** A razão das respostas por WhatsApp que ficaram por enviar quando o texto se apagou. */
export const REDACTED_DELIVERY_ERROR = "O texto foi apagado antes de sair (anonimização ou prazo de conservação)";

/**
 * Apaga o texto das mensagens do cliente e das nossas com texto (WhatsApp, formulário, chamadas, à mão; Fase 10h2):
 * fica a data. As notas internas ficam (texto livre, como no 10h1) e os emails seguem as regras dos emails. Uma
 * resposta por WhatsApp ainda por enviar passa a «não saiu». Devolve quantas mensagens ficaram sem texto.
 */
export async function redactRequestMessages(db: Prisma.TransactionClient, where: Prisma.ServiceRequestMessageWhereInput, now: Date): Promise<number> {
  const scope: Prisma.ServiceRequestMessageWhereInput = { AND: [where, { kind: { not: "NOTE" }, body: { not: null } }] };
  await db.serviceRequestMessage.updateMany({ where: { AND: [scope, { delivery: "PENDING" }] }, data: { delivery: "FAILED", deliveryError: REDACTED_DELIVERY_ERROR } });
  return (await db.serviceRequestMessage.updateMany({ where: scope, data: { body: null, redactedAt: now } })).count;
}

/**
 * Anonimizar um contacto (Fase 10c2) apaga o nome, o endereço e o telefone do cliente nos pedidos de atendimento dele
 * (Fases 10h1 e 10h2) e o texto das mensagens desses pedidos.
 */
export async function anonymizeRequestCustomers(tx: Prisma.TransactionClient, contactId: string, now: Date): Promise<number> {
  const requests = { workItem: { contactId } };
  await redactRequestMessages(tx, { request: requests }, now);
  return (await tx.serviceRequest.updateMany({ where: requests, data: { customerName: null, customerAddress: null, customerPhone: null } })).count;
}
