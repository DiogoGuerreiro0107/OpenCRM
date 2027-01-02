import { ASSIGNMENT_MODES, MAX_REQUEST_TAGS, assignmentMode, nextTags, pickAgent } from "./queue-rules";

const at = (iso: string) => new Date(iso);

describe("a fila do atendimento (Fase 10h3)", () => {
  it("o modo da atribuição: o guardado, ou «a quem os recebe»", () => {
    expect(ASSIGNMENT_MODES).toEqual(["RECEIVER", "ROUND_ROBIN", "QUEUE"]);
    expect(assignmentMode("QUEUE")).toBe("QUEUE");
    expect(assignmentMode("ROUND_ROBIN")).toBe("ROUND_ROBIN");
    expect(assignmentMode("RECEIVER")).toBe("RECEIVER");
    expect(assignmentMode(undefined)).toBe("RECEIVER");
    expect(assignmentMode("queue")).toBe("RECEIVER");
    expect(assignmentMode(null)).toBe("RECEIVER");
  });

  describe("a rotativa", () => {
    const ana = { userId: "a", name: "Ana", lastAssignedAt: at("2027-01-02T10:00:00Z") };
    const bruno = { userId: "b", name: "Bruno", lastAssignedAt: at("2027-01-02T09:00:00Z") };
    const carla = { userId: "c", name: "Carla", lastAssignedAt: null };
    const none = new Set<string>();

    it("quem está há mais tempo sem receber; quem nunca recebeu primeiro", () => {
      expect(pickAgent([ana, bruno], none)).toBe("b");
      expect(pickAgent([bruno, ana], none)).toBe("b");
      expect(pickAgent([ana, bruno, carla], none)).toBe("c");
    });

    it("empate: pelo nome (sem acentos nem maiúsculas), depois pelo id", () => {
      const same = at("2027-01-02T08:00:00Z");
      expect(pickAgent([{ userId: "z", name: "Zé", lastAssignedAt: same }, { userId: "y", name: "álvaro", lastAssignedAt: same }], none)).toBe("y");
      // O nome antes do id (aqui em sentidos opostos).
      expect(pickAgent([{ userId: "a", name: "Zé", lastAssignedAt: null }, { userId: "b", name: "álvaro", lastAssignedAt: null }], none)).toBe("b");
      expect(pickAgent([{ userId: "2", name: "Rui", lastAssignedAt: null }, { userId: "1", name: "rui", lastAssignedAt: null }], none)).toBe("1");
      expect(pickAgent([{ userId: "1", name: "Rui", lastAssignedAt: null }, { userId: "2", name: "rui", lastAssignedAt: null }], none)).toBe("1");
    });

    it("salta os indisponíveis (ausentes, desativados); sem ninguém, null", () => {
      expect(pickAgent([ana, bruno, carla], new Set(["c"]))).toBe("b");
      expect(pickAgent([ana, bruno, carla], new Set(["c", "b"]))).toBe("a");
      expect(pickAgent([ana, bruno], new Set(["a", "b"]))).toBeNull();
      expect(pickAgent([], none)).toBeNull();
    });

    it("dá a volta: cada escolha passa a ser a mais recente", () => {
      const team = [ana, bruno, carla].map((c) => ({ ...c }));
      const order: string[] = [];
      for (let i = 0; i < 6; i++) {
        const chosen = pickAgent(team, none)!;
        order.push(chosen);
        team.find((c) => c.userId === chosen)!.lastAssignedAt = at(`2027-01-03T10:0${i}:00Z`);
      }
      expect(order).toEqual(["c", "b", "a", "c", "b", "a"]);
    });
  });

  describe("as etiquetas de um pedido", () => {
    const existing = new Set(["t1", "t2", "t3", "off"]);
    const active = new Set(["t1", "t2", "t3"]);

    it("as pedidas, sem repetidas", () => {
      expect(nextTags([], ["t1", "t2", "t1"], active, existing)).toEqual({ tags: ["t1", "t2"] });
      expect(nextTags(["t1"], [], active, existing)).toEqual({ tags: [] });
    });

    it("só as ativas se acrescentam; a desativada que o pedido já tem pode ficar", () => {
      expect(nextTags([], ["off"], active, existing)).toEqual({ error: "Essa etiqueta está desativada" });
      expect(nextTags(["off"], ["off", "t1"], active, existing)).toEqual({ tags: ["off", "t1"] });
    });

    it("uma que não existe é recusada", () => {
      expect(nextTags([], ["nope"], active, existing)).toEqual({ error: "Etiqueta não encontrada" });
    });

    it(`no máximo ${MAX_REQUEST_TAGS}, contadas sem repetidas`, () => {
      const many = Array.from({ length: MAX_REQUEST_TAGS + 1 }, (_, i) => `x${i}`);
      const all = new Set(many);
      expect(nextTags([], many, all, all)).toEqual({ error: `No máximo ${MAX_REQUEST_TAGS} etiquetas por pedido` });
      expect(nextTags([], many.slice(0, MAX_REQUEST_TAGS), all, all)).toEqual({ tags: many.slice(0, MAX_REQUEST_TAGS) });
      expect(nextTags([], [...many.slice(0, MAX_REQUEST_TAGS), "x0"], all, all)).toEqual({ tags: many.slice(0, MAX_REQUEST_TAGS) });
    });
  });
});
