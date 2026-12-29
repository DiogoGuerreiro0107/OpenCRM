import { BadRequestException } from "@nestjs/common";

/** Fase 10c2: um contacto ou uma lead anonimizada fica só de leitura (alterar, converter, campos personalizados). */
export function assertClientNotAnonymized(record: { anonymizedAt: Date | null } | null | undefined, kind: "contact" | "lead") {
  if (record?.anonymizedAt) {
    throw new BadRequestException(kind === "contact" ? "Este contacto foi anonimizado e já não se pode alterar" : "Esta lead foi anonimizada e já não se pode alterar");
  }
}

/** Os campos de um email sem conteúdo (Fase 10c2): fica a data, a direção, a caixa, a ligação e o messageId. */
export const redactedEmailData = (now: Date) => ({
  fromAddress: "",
  fromName: null,
  toAddresses: [],
  subject: null,
  textBody: null,
  htmlBody: null,
  redactedAt: now,
});
