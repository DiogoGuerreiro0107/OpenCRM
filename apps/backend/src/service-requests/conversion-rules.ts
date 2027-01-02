import { LeadKind } from "@prisma/client";
import { defaultKind, LeadMode } from "../leads/lead-mode";
import { clip } from "../email-intake/intake-rules";
import { replyChannel } from "./request-rules";

/**
 * Converter um pedido de atendimento em lead e em encomenda (Fase 10h4, docs/plano-fase-10-modulos-adicionais.md):
 * o que se leva do pedido. Regras puras, testadas em conversion-rules.spec.ts.
 */

/** A origem das leads que vêm do atendimento. */
export const LEAD_SOURCE = "Atendimento";
/** O limite das notas da lead (o mesmo da entrada por email) e das notas da encomenda (o do DTO). */
export const LEAD_NOTES_MAX = 10_000;
export const ORDER_NOTES_MAX = 5000;
const NAME_MAX = 200;

export interface RequestFacts {
  code: string;
  title: string;
  channel: string;
  customerName: string | null;
  customerAddress: string | null;
  customerPhone: string | null;
  /** O que o cliente escreveu primeiro (vazio se não há, ou se foi apagado). */
  firstMessage: string;
  company: { id: string; name: string } | null;
  contact: { id: string; name: string; email: string | null; phone: string | null } | null;
}

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** As notas: o código e o título do pedido e, a seguir, o que o cliente escreveu primeiro. */
export function conversionNotes(r: Pick<RequestFacts, "code" | "title" | "firstMessage">, max: number): string {
  const body = r.firstMessage.replace(/\r\n/g, "\n").trim();
  return clip(`Pedido de atendimento ${r.code}: ${clean(r.title)}${body ? `\n\n${body}` : ""}`, max);
}

/**
 * Os dados da lead: o tipo segue o modo das leads (em BOTH, empresa se o pedido tem empresa); o nome é o da empresa
 * numa lead de empresa, senão a pessoa (o contacto, o nome do cliente, o email ou o telefone, por esta ordem); o email
 * e o telefone são os do pedido e, sem eles, os do contacto.
 */
export function leadFromRequest(r: RequestFacts, mode: LeadMode) {
  const companyName = clean(r.company?.name) || undefined;
  const kind: LeadKind = defaultKind(mode, { companyName });
  const requestEmail = replyChannel(r.channel, r.customerAddress) === "EMAIL" ? r.customerAddress : null;
  const email = requestEmail || clean(r.contact?.email) || undefined;
  const phone = clean(r.customerPhone) || clean(r.contact?.phone) || undefined;
  const person = clean(r.contact?.name) || clean(r.customerName) || email || phone || r.code;
  const name = clip(kind === "COMPANY" ? companyName || person : person, NAME_MAX);
  return {
    kind,
    name,
    companyName,
    email,
    phone,
    source: LEAD_SOURCE,
    notes: conversionNotes(r, LEAD_NOTES_MAX),
    companyId: r.company?.id,
    contactId: r.contact?.id,
  };
}
