import type { FieldKind } from "@opencrm/shared-types";

/** Nomes dos tipos de campo (campos de base e personalizados). */
export const KIND_LABELS: Record<FieldKind, string> = {
  TEXT: "Texto curto",
  TEXTAREA: "Texto longo",
  NUMBER: "Número",
  CURRENCY: "Valor monetário",
  DATE: "Data",
  DATETIME: "Data e hora",
  BOOLEAN: "Sim/Não",
  SELECT: "Lista de opções",
  MULTISELECT: "Seleção múltipla",
  EMAIL: "Email",
  PHONE: "Telefone",
  URL: "URL",
};
