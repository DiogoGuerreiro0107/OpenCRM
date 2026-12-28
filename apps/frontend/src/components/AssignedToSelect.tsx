import type { AssignedTo } from "@opencrm/shared-types";
import { Select } from "@/components/ui/select";
import { useMyPermissions } from "@/lib/useCanWrite";

/**
 * Filtro «As minhas» / «Da minha equipa» (Fase 10b2), nas tarefas, assistências e agenda. É um filtro, não uma
 * permissão: junta-se ao que a pessoa já vê. «Da minha equipa» só aparece a quem tem alguém abaixo.
 */
export function AssignedToSelect({
  value,
  onChange,
  allLabel = "Todas",
  mineLabel = "As minhas",
  teamLabel = "Da minha equipa",
}: {
  value: AssignedTo | "";
  onChange: (value: AssignedTo | "") => void;
  allLabel?: string;
  mineLabel?: string;
  teamLabel?: string;
}) {
  const { data } = useMyPermissions();
  return (
    <Select aria-label="De quem" value={value} onChange={(e) => onChange(e.target.value as AssignedTo | "")} className="w-44">
      <option value="">{allLabel}</option>
      <option value="ME">{mineLabel}</option>
      {(data?.hasTeam || value === "TEAM") && <option value="TEAM">{teamLabel}</option>}
    </Select>
  );
}
