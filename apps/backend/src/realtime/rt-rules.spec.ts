import { parseRoom, presenceOf, typingAccepted, TYPING_MIN_INTERVAL_MS } from "./rt-rules";

describe("tempo real /rt — regras (Fase 10f3)", () => {
  it("presença: ligada se alguma ligação está em uso, ausente se todas paradas, desligada sem ligações", () => {
    expect(presenceOf([])).toBe("OFFLINE");
    expect(presenceOf([true])).toBe("AWAY");
    expect(presenceOf([true, true])).toBe("AWAY");
    expect(presenceOf([false])).toBe("ONLINE");
    expect(presenceOf([true, false])).toBe("ONLINE");
    expect(presenceOf(new Map([["a", true], ["b", false]]).values())).toBe("ONLINE");
  });

  it("salas: prefixo ou prefixo:id, nada mais", () => {
    expect(parseRoom("presence")).toEqual({ name: "presence", prefix: "presence", id: "" });
    expect(parseRoom("chat:0a1b-2C")).toEqual({ name: "chat:0a1b-2C", prefix: "chat", id: "0a1b-2C" });
    expect(parseRoom("time-clock:x")).toEqual({ name: "time-clock:x", prefix: "time-clock", id: "x" });
    for (const bad of [undefined, null, 1, {}, "", "Chat:1", "1chat", "chat:", "chat:a b", "chat:a:b", "user:a/b", "-x", "chat:" + "a".repeat(65), "a".repeat(32)]) {
      expect(parseRoom(bad)).toBeNull();
    }
    expect(parseRoom("chat:" + "a".repeat(64))).not.toBeNull();
    expect(parseRoom("a".repeat(31))).not.toBeNull();
  });

  it("«a escrever…»: no máximo um por segundo; «parei» só depois de «estou a escrever»", () => {
    expect(typingAccepted(undefined, true, 0)).toBe(true);
    expect(typingAccepted(undefined, false, 0)).toBe(false);
    expect(typingAccepted({ typing: true, startedAt: 1000 }, true, 1000 + TYPING_MIN_INTERVAL_MS - 1)).toBe(false);
    expect(typingAccepted({ typing: true, startedAt: 1000 }, true, 1000 + TYPING_MIN_INTERVAL_MS)).toBe(true);
    expect(typingAccepted({ typing: true, startedAt: 1000 }, false, 1001)).toBe(true);
    expect(typingAccepted({ typing: false, startedAt: 1000 }, false, 5000)).toBe(false);
    // Parar e recomeçar logo não abre caminho a uma rajada: o limite conta desde o último «estou a escrever».
    expect(typingAccepted({ typing: false, startedAt: 1000 }, true, 1500)).toBe(false);
    expect(typingAccepted({ typing: false, startedAt: 1000 }, true, 2000)).toBe(true);
  });
});
