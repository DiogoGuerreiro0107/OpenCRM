import { ServiceWarranty } from "@prisma/client";
import type { WarrantyState } from "./dto/equipment.dto";

/** Regras dos equipamentos (Fase 9a, docs/plano-fase-9-extras.md), sem base de dados. */

/** Número legível: EQ-0001. */
export const equipmentCode = (n: number) => `EQ-${String(n).padStart(4, "0")}`;

/** Série normalizada como no trigger (`nullif(lower(btrim(...)), '')`): só para a mensagem amiga; o índice único decide. */
export const serialKeyOf = (serial: string | null | undefined) => serial?.trim().toLowerCase() || null;

/** Estado da garantia num dia (AAAA-MM-DD, no fuso da empresa): até ao último dia inclusive. */
export function warrantyState(warrantyUntil: Date | null, today: string): WarrantyState {
  if (!warrantyUntil) return "none";
  return warrantyUntil.toISOString().slice(0, 10) >= today ? "valid" : "expired";
}

/** «Em garantia» da assistência a partir do estado: Sim, Não ou, sem data, Não se sabe. */
export const warrantyAnswer = (state: WarrantyState): ServiceWarranty => (state === "valid" ? "YES" : state === "expired" ? "NO" : "UNKNOWN");

/**
 * O cliente (de uma assistência) é o dono do equipamento? Com empresa no equipamento, a empresa tem de ser a mesma (a
 * do contacto conta, se só houver contacto); sem empresa no equipamento, o contacto tem de ser o mesmo.
 */
export function sameOwner(
  equipment: { companyId: string | null; contactId: string | null },
  customer: { companyId: string | null; contactId: string | null; contactCompanyId: string | null },
): boolean {
  if (equipment.companyId) return (customer.companyId ?? customer.contactCompanyId) === equipment.companyId;
  return !!customer.contactId && customer.contactId === equipment.contactId;
}
