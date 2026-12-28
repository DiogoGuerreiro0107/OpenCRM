import type { ReadArea, ReadScope } from "@opencrm/shared-types";
import { useReadScope } from "@/lib/useCanWrite";

const TEXT: Record<ReadArea, Record<Exclude<ReadScope, "ALL">, string>> = {
  leads: {
    OWN: "Vês as leads de que és responsável e as que ainda não têm responsável.",
    TEAM: "Vês as tuas leads, as da tua equipa e as que ainda não têm responsável.",
  },
  deals: {
    OWN: "Vês os negócios de que és responsável.",
    TEAM: "Vês os teus negócios e os da tua equipa.",
  },
};

/** Aviso discreto quando a pessoa não vê todos os registos da área (Fase 10b1); nada quando vê tudo. */
export function ScopeNote({ area }: { area: ReadArea }) {
  const scope = useReadScope(area);
  if (scope === "ALL") return null;
  return <p className="text-xs text-muted-foreground">{TEXT[area][scope]}</p>;
}
