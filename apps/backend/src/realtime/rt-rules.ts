/**
 * Regras puras do espaço de nomes `/rt` (Fase 10f3): o estado de presença de uma pessoa a partir das suas ligações, o
 * nome das salas e o limite dos avisos «a escrever…».
 */

export type PresenceStatus = "ONLINE" | "AWAY" | "OFFLINE";

/**
 * O estado de uma pessoa a partir das suas ligações (cada uma diz se está ausente): ligada se pelo menos uma está em
 * uso, ausente se todas estão paradas, desligada sem nenhuma.
 */
export function presenceOf(awayBySocket: Iterable<boolean>): PresenceStatus {
  let any = false;
  for (const away of awayBySocket) {
    if (!away) return "ONLINE";
    any = true;
  }
  return any ? "AWAY" : "OFFLINE";
}

/** Uma sala: `prefixo` ou `prefixo:id` (o id só com letras, números e hífenes). */
export interface RoomName {
  name: string;
  prefix: string;
  id: string;
}

const ROOM = /^([a-z][a-z-]{0,30})(?::([A-Za-z0-9-]{1,64}))?$/;

/** Lê o nome de uma sala pedida pelo browser; qualquer outra coisa dá `null`. */
export function parseRoom(raw: unknown): RoomName | null {
  if (typeof raw !== "string") return null;
  const m = ROOM.exec(raw);
  return m ? { name: raw, prefix: m[1], id: m[2] ?? "" } : null;
}

/** No máximo um aviso «estou a escrever» por segundo de cada ligação, em cada sala. */
export const TYPING_MIN_INTERVAL_MS = 1000;

export interface TypingState {
  typing: boolean;
  /** Quando se aceitou o último «estou a escrever». */
  startedAt: number;
}

/**
 * Se o aviso se aceita: «estou a escrever» no máximo um por segundo; «parei» só depois de um «estou a escrever» (sem
 * isso não há nada para parar). Assim cada ligação manda, no máximo, dois por segundo.
 */
export function typingAccepted(state: TypingState | undefined, typing: boolean, now: number): boolean {
  if (!typing) return !!state?.typing;
  return !state || now - state.startedAt >= TYPING_MIN_INTERVAL_MS;
}
