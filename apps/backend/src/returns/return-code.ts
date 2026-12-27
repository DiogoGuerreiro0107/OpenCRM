/** Número interno da devolução de cliente: «DV-0001» (Fase 9j1, sem valor fiscal). */
export const returnCode = (n: number) => `DV-${String(n).padStart(4, "0")}`;
