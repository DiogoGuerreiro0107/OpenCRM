import { ChatAccess, canDelete, canEdit, canFind, canJoin, canLeave, canManage, canPost, canRead, directKey, isModeration, normalizeBody, previewOf, successorOf } from "./chat-rules";

const access = (over: Partial<ChatAccess> = {}): ChatAccess => ({ kind: "PUBLIC", archived: false, role: null, moderator: false, ...over });

describe("chat — regras (Fase 10f1)", () => {
  it("a chave das diretas: os ids sem repetidos e ordenados (o mesmo grupo dá a mesma conversa)", () => {
    expect(directKey(["c", "a", "b", "a"])).toBe("a,b,c");
    expect(directKey(["b", "a"])).toBe(directKey(["a", "b"]));
    expect(directKey(["a"])).toBe("a");
  });

  it("ver e ler: os públicos encontram-se, mas só os membros leem; privados e diretas só para os membros (nem a moderação)", () => {
    expect(canFind(access())).toBe(true);
    expect(canRead(access())).toBe(false);
    expect(canRead(access({ role: "MEMBER" }))).toBe(true);
    for (const kind of ["PRIVATE", "DIRECT"] as const) {
      expect(canFind(access({ kind, moderator: true }))).toBe(false);
      expect(canFind(access({ kind, role: "MEMBER" }))).toBe(true);
      expect(canRead(access({ kind, moderator: true }))).toBe(false);
    }
  });

  it("entrar, escrever e sair", () => {
    expect(canJoin(access())).toBe(true);
    expect(canJoin(access({ role: "MEMBER" }))).toBe(false);
    expect(canJoin(access({ archived: true }))).toBe(false);
    expect(canJoin(access({ kind: "PRIVATE" }))).toBe(false);
    expect(canPost(access({ role: "MEMBER" }))).toBe(true);
    expect(canPost(access({ role: "MEMBER", archived: true }))).toBe(false);
    expect(canPost(access({ moderator: true }))).toBe(false);
    expect(canLeave(access({ role: "MEMBER" }))).toBe(true);
    expect(canLeave(access({ kind: "DIRECT", role: "MEMBER" }))).toBe(false);
    expect(canLeave(access())).toBe(false);
  });

  it("gerir: quem gere e, só nos públicos, a moderação; nunca as diretas nem um arquivado", () => {
    expect(canManage(access({ kind: "PRIVATE", role: "MANAGER" }))).toBe(true);
    expect(canManage(access({ kind: "PRIVATE", role: "MEMBER" }))).toBe(false);
    expect(canManage(access({ moderator: true }))).toBe(true);
    expect(canManage(access({ kind: "PRIVATE", role: "MEMBER", moderator: true }))).toBe(false);
    expect(canManage(access({ kind: "DIRECT", role: "MANAGER" }))).toBe(false);
    expect(canManage(access({ role: "MANAGER", archived: true }))).toBe(false);
  });

  it("editar e apagar: a própria; a moderação apaga nos públicos (e fica marcada como moderação)", () => {
    const member = access({ role: "MEMBER" });
    expect(canEdit(member, true, false)).toBe(true);
    expect(canEdit(member, false, false)).toBe(false);
    expect(canEdit(member, true, true)).toBe(false);
    expect(canEdit(access({ role: "MEMBER", archived: true }), true, false)).toBe(false);
    expect(canDelete(member, true, false)).toBe(true);
    expect(canDelete(member, false, false)).toBe(false);
    expect(canDelete(member, true, true)).toBe(false);
    expect(canDelete(access({ role: "MEMBER", archived: true }), true, false)).toBe(false);
    expect(canDelete(access({ moderator: true }), false, false)).toBe(true);
    expect(canDelete(access({ kind: "PRIVATE", role: "MEMBER", moderator: true }), false, false)).toBe(false);
    expect(canDelete(access({ role: null }), true, false)).toBe(false);
    expect(isModeration(access({ moderator: true }), false)).toBe(true);
    expect(isModeration(access({ moderator: true }), true)).toBe(false);
    expect(isModeration(access({ kind: "PRIVATE", moderator: true }), false)).toBe(false);
  });

  it("quem passa a gerir: ninguém se fica alguém a gerir; senão quem está há mais tempo; arquivar se não fica ninguém", () => {
    const at = (d: number) => new Date(Date.UTC(2026, 0, d));
    const members = [
      { userId: "ana", role: "MANAGER" as const, joinedAt: at(1) },
      { userId: "rui", role: "MEMBER" as const, joinedAt: at(5) },
      { userId: "eva", role: "MEMBER" as const, joinedAt: at(3) },
      { userId: "bia", role: "MEMBER" as const, joinedAt: at(3) },
    ];
    expect(successorOf(members, "ana")).toBe("bia"); // a mesma data: pela ordem do id
    expect(successorOf(members, "rui")).toBeNull();
    expect(successorOf([...members, { userId: "zé", role: "MANAGER", joinedAt: at(9) }], "ana")).toBeNull();
    expect(successorOf([members[0]], "ana")).toBe("ARCHIVE");
  });

  it("o texto e a pré-visualização", () => {
    expect(normalizeBody("  \n olá\n\nmundo \n ")).toBe("olá\n\nmundo");
    expect(previewOf("olá\n\n  mundo")).toBe("olá mundo");
    const long = "a".repeat(200);
    expect(previewOf(long)).toHaveLength(120);
    expect(previewOf(long).endsWith("…")).toBe(true);
    expect(previewOf("a".repeat(120))).toBe("a".repeat(120));
    expect(previewOf("a".repeat(121))).toBe(`${"a".repeat(119)}…`);
  });
});
