import {
  ChatAccess,
  canDelete,
  canEdit,
  canFind,
  canJoin,
  canLeave,
  canManage,
  canPost,
  canRead,
  contentDisposition,
  decodeFilename,
  directKey,
  hasContent,
  isModeration,
  isPreviewImage,
  linkOf,
  mentionsIn,
  mentionsName,
  normalizeBody,
  previewOf,
  safeFilename,
  safeMimeType,
  successorOf,
  twoLinks,
  chatRoom,
  UUID,
} from "./chat-rules";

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

describe("chat — regras (Fase 10f2)", () => {
  it("uma mensagem tem texto ou anexos", () => {
    expect(hasContent("olá", 0)).toBe(true);
    expect(hasContent("", 1)).toBe(true);
    expect(hasContent("", 0)).toBe(false);
  });

  it("miniaturas só nas imagens que não levam código (o SVG fica de fora)", () => {
    for (const t of ["image/png", "image/jpeg", "image/gif", "image/webp", "IMAGE/PNG"]) expect(isPreviewImage(t)).toBe(true);
    for (const t of ["image/svg+xml", "application/pdf", "text/html", "image/bmp"]) expect(isPreviewImage(t)).toBe(false);
  });

  it("o nome do ficheiro: sem pastas nem caracteres de controlo, até 255 com a extensão", () => {
    expect(safeFilename("C:\\Users\\ana\\relatório.pdf")).toBe("relatório.pdf");
    expect(safeFilename("../../etc/passwd")).toBe("passwd");
    expect(safeFilename("a\u0000b\u001fc\u007f.txt")).toBe("abc.txt");
    expect(safeFilename("  nota.txt  ")).toBe("nota.txt");
    expect(safeFilename("")).toBe("ficheiro");
    expect(safeFilename("pasta/")).toBe("ficheiro");
    expect(safeFilename("..")).toBe("ficheiro");
    expect(safeFilename(".")).toBe("ficheiro");
    const long = `${"x".repeat(300)}.pdf`;
    expect(safeFilename(long)).toHaveLength(255);
    expect(safeFilename(long).endsWith("x.pdf")).toBe(true);
    expect(safeFilename("y".repeat(255))).toBe("y".repeat(255));
    expect(safeFilename("y".repeat(256))).toBe("y".repeat(255));
    // Uma «extensão» comprida não é extensão: corta-se como o resto.
    expect(safeFilename(`${"z".repeat(250)}.${"e".repeat(20)}`)).toBe(`${"z".repeat(250)}.${"e".repeat(4)}`);
  });

  it("o nome chega em latin1 do multer: passa a UTF-8 quando os bytes o são", () => {
    const garbled = Buffer.from("relatório ção.pdf", "utf8").toString("latin1");
    expect(decodeFilename(garbled)).toBe("relatório ção.pdf");
    expect(decodeFilename("simples.pdf")).toBe("simples.pdf");
    // Já em UTF-8 (caracteres acima de 0xFF) ou bytes que não são UTF-8: fica como veio.
    expect(decodeFilename("€ fatura.pdf")).toBe("€ fatura.pdf");
    expect(decodeFilename("caf\u00e9.txt")).toBe("caf\u00e9.txt");
    // Um carácter acima de 0xFF que, cortado a um byte, daria UTF-8 válido («é»): fica como veio.
    expect(decodeFilename("\u01c3\u00a9.txt")).toBe("\u01c3\u00a9.txt");
  });

  it("o tipo do ficheiro: o do browser, se tiver a forma de um tipo", () => {
    expect(safeMimeType("image/PNG")).toBe("image/png");
    expect(safeMimeType("application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(safeMimeType(" text/plain ")).toBe("text/plain");
    expect(safeMimeType("text/html; charset=utf-8")).toBe("application/octet-stream");
    expect(safeMimeType("nada")).toBe("application/octet-stream");
    expect(safeMimeType("")).toBe("application/octet-stream");
    expect(safeMimeType(undefined)).toBe("application/octet-stream");
    expect(safeMimeType(`a/${"b".repeat(98)}`)).toBe(`a/${"b".repeat(98)}`);
    expect(safeMimeType(`a/${"b".repeat(99)}`)).toBe("application/octet-stream");
    expect(safeMimeType("x\ntext/plain")).toBe("application/octet-stream");
    expect(safeMimeType("text/plain\nx")).toBe("application/octet-stream");
  });

  it("a descarga: sempre como ficheiro, com o nome em UTF-8 e uma versão ASCII", () => {
    expect(contentDisposition("relatório (final).pdf")).toBe(`attachment; filename="relatorio (final).pdf"; filename*=UTF-8''relat%C3%B3rio%20%28final%29.pdf`);
    expect(contentDisposition('a"b\\c.txt')).toBe(`attachment; filename="a_b_c.txt"; filename*=UTF-8''a%22b%5Cc.txt`);
    expect(contentDisposition("€")).toBe(`attachment; filename="ficheiro"; filename*=UTF-8''%E2%82%AC`);
    expect(contentDisposition("it's*.txt")).toBe(`attachment; filename="it's*.txt"; filename*=UTF-8''it%27s%2A.txt`);
  });

  it("@Nome no texto: sem distinguir maiúsculas, e sem o nome continuar", () => {
    expect(mentionsName("olá @Ana Silva, vês isto?", "Ana Silva")).toBe(true);
    expect(mentionsName("olá @ana silva", "Ana Silva")).toBe(true);
    expect(mentionsName("@Ana Silva", " Ana Silva ")).toBe(true);
    expect(mentionsName("olá @Anabela", "Ana")).toBe(false);
    expect(mentionsName("olá @Ana2", "Ana")).toBe(false);
    expect(mentionsName("olá @Ana.", "Ana")).toBe(true);
    expect(mentionsName("olá Ana", "Ana")).toBe(false);
    expect(mentionsName("olá @Á", "Á")).toBe(true);
    expect(mentionsName("olá @Áb", "Á")).toBe(false);
    expect(mentionsName("@ qualquer", "")).toBe(false);
    expect(mentionsName("@ qualquer", "  ")).toBe(false);
    // Os caracteres especiais do nome não são expressão regular.
    expect(mentionsName("@J. Silva", "J. Silva")).toBe(true);
    expect(mentionsName("@JX Silva", "J. Silva")).toBe(false);
    expect(mentionsName("@a+b", "a+b")).toBe(true);
    expect(mentionsName("@aab", "a+b")).toBe(false);
  });

  it("as menções que contam: pedidas, membros, não quem escreve, com @Nome no texto", () => {
    const members = [
      { id: "a", name: "Ana" },
      { id: "b", name: "Bruno" },
      { id: "c", name: "Carla" },
    ];
    expect(mentionsIn("@Ana e @Bruno", ["a", "b", "x"], members, "c")).toEqual(["a", "b"]);
    // Sem o nome no texto não conta; quem escreve não se menciona; quem não foi pedido não conta.
    expect(mentionsIn("@Ana", ["a", "b"], members, "c")).toEqual(["a"]);
    expect(mentionsIn("@Carla @Ana", ["c", "a"], members, "c")).toEqual(["a"]);
    expect(mentionsIn("@Ana @Bruno", ["a"], members, "c")).toEqual(["a"]);
    expect(mentionsIn("@Zé", ["z"], members, "c")).toEqual([]);
  });

  it("a ligação: um só registo; sem os dois campos não muda; `null` desliga", () => {
    expect(twoLinks({ companyId: "c", dealId: "d" })).toBe(true);
    expect(twoLinks({ companyId: "c", dealId: null })).toBe(false);
    expect(twoLinks({ companyId: null, dealId: "d" })).toBe(false);
    expect(twoLinks({})).toBe(false);
    expect(linkOf({})).toBeUndefined();
    expect(linkOf({ companyId: "c" })).toEqual({ companyId: "c", dealId: null });
    expect(linkOf({ dealId: "d" })).toEqual({ companyId: null, dealId: "d" });
    expect(linkOf({ companyId: null })).toEqual({ companyId: null, dealId: null });
    expect(linkOf({ dealId: null })).toEqual({ companyId: null, dealId: null });
  });
});

describe("chat — salas do /rt (Fase 10f3)", () => {
  it("a sala de cada conversa e o formato do id", () => {
    expect(chatRoom("abc")).toBe("chat:abc");
    expect(UUID.test("0b9a3c1e-8f2d-4c55-9a7e-1d2b3c4d5e6f")).toBe(true);
    expect(UUID.test("0B9A3C1E-8F2D-4C55-9A7E-1D2B3C4D5E6F")).toBe(true);
    for (const bad of ["", "presence", "0b9a3c1e-8f2d-4c55-9a7e-1d2b3c4d5e6", "x0b9a3c1e-8f2d-4c55-9a7e-1d2b3c4d5e6f", "0b9a3c1e-8f2d-4c55-9a7e-1d2b3c4d5e6fx", "0b9a3c1e8f2d4c559a7e1d2b3c4d5e6f"]) {
      expect(UUID.test(bad)).toBe(false);
    }
  });
});
