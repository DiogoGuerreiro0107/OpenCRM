import { NO_SUBJECT, clip, leadData, parentIds, pickRule, serviceCaseData, taskData } from "./intake-rules";

const rule = (id: string, over: Partial<{ accountId: string | null; recipient: string | null; subjectContains: string | null; knownSendersOnly: boolean }> = {}) => ({
  id,
  accountId: null,
  recipient: null,
  subjectContains: null,
  knownSendersOnly: false,
  ...over,
});
const facts = { accountId: "caixa-1", toAddresses: ["Assistencia@Globaltoner.pt", "info@globaltoner.pt"], subject: "Avaria na impressora", senderKnown: false };

describe("entrada por email: escolher a regra (Fase 9f)", () => {
  it("cada condição preenchida tem de servir; as vazias não contam", () => {
    expect(pickRule([rule("a")], facts)?.id).toBe("a");
    expect(pickRule([rule("a", { accountId: "caixa-2" })], facts)).toBeNull();
    expect(pickRule([rule("a", { accountId: "caixa-1" })], facts)?.id).toBe("a");
    expect(pickRule([rule("a", { recipient: "vendas@globaltoner.pt" })], facts)).toBeNull();
    expect(pickRule([rule("a", { recipient: "assistencia@globaltoner.pt" })], facts)?.id).toBe("a");
    expect(pickRule([rule("a", { subjectContains: "IMPRESSÃO" })], facts)).toBeNull();
    expect(pickRule([rule("a", { subjectContains: "impressóra" })], facts)?.id).toBe("a");
    expect(pickRule([rule("a", { subjectContains: "x" })], { ...facts, subject: null })).toBeNull();
    expect(pickRule([rule("a", { knownSendersOnly: true })], facts)).toBeNull();
    expect(pickRule([rule("a", { knownSendersOnly: true })], { ...facts, senderKnown: true })?.id).toBe("a");
    expect(pickRule([rule("a", { accountId: "caixa-1", recipient: "assistencia@globaltoner.pt", subjectContains: "avaria", knownSendersOnly: true })], facts)).toBeNull();
  });

  it("ganha a primeira que serve, pela ordem dada", () => {
    expect(pickRule([rule("a", { subjectContains: "proposta" }), rule("b"), rule("c")], facts)?.id).toBe("b");
    expect(pickRule([], facts)).toBeNull();
  });

  it("os Message-ID a que responde: In-Reply-To e References, sem vazios nem repetidos", () => {
    expect(parentIds(" <a@x> ", ["<b@x>", "<a@x>", " "])).toEqual(["<a@x>", "<b@x>"]);
    expect(parentIds(undefined, undefined)).toEqual([]);
  });
});

describe("entrada por email: os dados do que se cria", () => {
  const msg = { fromAddress: "ana@cliente.pt", fromName: "Ana Silva", subject: "  Avaria  ", textBody: "A impressora não liga.\r\nObrigada" };

  it("assistência: título = assunto; problema = texto (ou o assunto); cortes nos limites", () => {
    expect(serviceCaseData(msg)).toEqual({ title: "Avaria", reportedProblem: "A impressora não liga.\nObrigada" });
    expect(serviceCaseData({ ...msg, textBody: "  " })).toEqual({ title: "Avaria", reportedProblem: "Avaria" });
    expect(serviceCaseData({ ...msg, subject: null, textBody: null })).toEqual({ title: NO_SUBJECT, reportedProblem: NO_SUBJECT });
    const long = serviceCaseData({ ...msg, subject: "s".repeat(300), textBody: "t".repeat(6000) });
    expect(long.title).toHaveLength(200);
    expect(long.reportedProblem).toHaveLength(5000);
    expect(long.reportedProblem.endsWith("…")).toBe(true);
  });

  it("tarefa: sem assunto, «Email de …»; sem texto, sem descrição", () => {
    expect(taskData(msg)).toEqual({ title: "Avaria", description: "A impressora não liga.\nObrigada" });
    expect(taskData({ ...msg, subject: "", textBody: null })).toEqual({ title: "Email de Ana Silva <ana@cliente.pt>", description: undefined });
    expect(taskData({ ...msg, fromName: null, subject: null })).toMatchObject({ title: "Email de ana@cliente.pt" });
    expect(taskData({ ...msg, textBody: "x".repeat(10_005) }).description).toHaveLength(10_000);
  });

  it("lead: pessoa com o nome do remetente; no modo «só empresas», a empresa conhecida (ou o remetente)", () => {
    expect(leadData(msg, "BOTH", "Gráfica Lda")).toEqual({
      kind: "PERSON",
      name: "Ana Silva",
      email: "ana@cliente.pt",
      source: "Email",
      notes: "Assunto: Avaria\n\nA impressora não liga.\nObrigada",
    });
    expect(leadData({ ...msg, fromName: " " }, "PERSON", null)).toMatchObject({ kind: "PERSON", name: "ana@cliente.pt" });
    expect(leadData(msg, "COMPANY", "Gráfica Lda")).toMatchObject({ kind: "COMPANY", name: "Gráfica Lda" });
    expect(leadData(msg, "COMPANY", null)).toMatchObject({ kind: "COMPANY", name: "Ana Silva" });
    expect(leadData({ ...msg, textBody: null }, "BOTH", null).notes).toBe("Assunto: Avaria");
  });

  it("clip só corta acima do limite", () => {
    expect(clip("abc", 3)).toBe("abc");
    expect(clip("abcd", 3)).toBe("ab…");
  });
});
