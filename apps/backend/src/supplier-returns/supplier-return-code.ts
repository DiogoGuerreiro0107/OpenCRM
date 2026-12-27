/** «DF-0001» (devolução ao fornecedor, Fase 9j2). */
export const supplierReturnCode = (n: number) => `DF-${String(n).padStart(4, "0")}`;
