import { useEffect } from "react";
import { startRt } from "@/lib/rt";

/** A ligação do chat ao `/rt` (Fase 10f3), aberta enquanto o módulo estiver ativo, em qualquer página. */
export function ChatRealtime() {
  useEffect(() => startRt(), []);
  return null;
}
