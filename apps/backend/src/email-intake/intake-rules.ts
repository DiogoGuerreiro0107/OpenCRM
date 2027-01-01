import { EmailIntakeTarget, LeadKind } from "@prisma/client";
import { foldSearch } from "../common/search-text";

/**
 * Regras puras da entrada por email (Fase 9f, docs/plano-fase-9-extras.md): escolher a regra e montar os dados do que se
 * cria. Sem acesso à base de dados, para se testarem à parte.
 */

export const MAX_TITLE = 200;
export const MAX_PROBLEM = 5000;
export const MAX_TEXT = 10_000;
export const MAX_ERROR = 500;
export const NO_SUBJECT = "(sem assunto)";

/** As condições de uma regra (as vazias não contam). */
export interface RuleConditions {
  id: string;
  accountId: string | null;
  recipient: string | null;
  subjectContains: string | null;
  knownSendersOnly: boolean;
}

/** O que se sabe da mensagem para escolher a regra. */
export interface IncomingFacts {
  accountId: string;
  toAddresses: string[];
  subject: string | null;
  senderKnown: boolean;
}

export function ruleMatches(rule: RuleConditions, facts: IncomingFacts): boolean {
  if (rule.accountId && rule.accountId !== facts.accountId) return false;
  if (rule.recipient && !facts.toAddresses.some((to) => to.trim().toLowerCase() === rule.recipient)) return false;
  if (rule.subjectContains && !foldSearch(facts.subject ?? "").includes(foldSearch(rule.subjectContains))) return false;
  if (rule.knownSendersOnly && !facts.senderKnown) return false;
  return true;
}

/** A primeira regra (pela ordem recebida: ativas, pela posição) cujas condições servem todas. */
export function pickRule<R extends RuleConditions>(rules: R[], facts: IncomingFacts): R | null {
  return rules.find((rule) => ruleMatches(rule, facts)) ?? null;
}

/** Corta um texto num limite, com reticências quando corta. */
export function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

const clean = (text: string | null | undefined) => (text ?? "").replace(/\r\n/g, "\n").trim();

/** A mensagem, como chega aos dados do que se cria. */
export interface MessageFacts {
  fromAddress: string;
  fromName: string | null;
  subject: string | null;
  textBody: string | null;
}

export const subjectOf = (m: MessageFacts) => clip(clean(m.subject) || NO_SUBJECT, MAX_TITLE);
export const senderLabel = (m: MessageFacts) => (clean(m.fromName) ? `${clean(m.fromName)} <${m.fromAddress}>` : m.fromAddress);

export function serviceCaseData(m: MessageFacts) {
  const body = clean(m.textBody);
  return { title: subjectOf(m), reportedProblem: clip(body || clean(m.subject) || NO_SUBJECT, MAX_PROBLEM) };
}

export function taskData(m: MessageFacts) {
  const body = clean(m.textBody);
  return { title: clean(m.subject) ? subjectOf(m) : clip(`Email de ${senderLabel(m)}`, MAX_TITLE), description: body ? clip(body, MAX_TEXT) : undefined };
}

/**
 * Lead a partir do email: pessoa com o nome do remetente; no modo «só empresas», empresa com o nome da empresa conhecida
 * do remetente (ou o nome dele, ou o endereço).
 */
export function leadData(m: MessageFacts, mode: "COMPANY" | "PERSON" | "BOTH", knownCompanyName: string | null) {
  const person = clean(m.fromName) || m.fromAddress;
  const kind: LeadKind = mode === "COMPANY" ? "COMPANY" : "PERSON";
  const name = clip(kind === "COMPANY" ? clean(knownCompanyName) || person : person, MAX_TITLE);
  const body = clean(m.textBody);
  const notes = clip(`Assunto: ${subjectOf(m)}${body ? `\n\n${body}` : ""}`, MAX_TEXT);
  return { kind, name, email: m.fromAddress, source: "Email", notes };
}

export const TARGET_MODULE: Record<EmailIntakeTarget, { id: string; label: string } | null> = {
  SERVICE_CASE: { id: "assistencias", label: "Assistências" },
  LEAD: { id: "leads", label: "Leads" },
  TASK: null,
  SERVICE_REQUEST: { id: "atendimento", label: "Atendimento" },
};

/** Os `Message-ID` a que a mensagem responde (In-Reply-To e References), sem repetidos nem vazios. */
export function parentIds(inReplyTo: string | undefined, references: string[] | undefined): string[] {
  return [...new Set([inReplyTo, ...(references ?? [])].map((id) => (id ?? "").trim()).filter((id) => id !== ""))];
}
