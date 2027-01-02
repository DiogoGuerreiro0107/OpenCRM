import { NOTIFICATION_TYPES, NOTIFICATION_TYPE_IDS, entityLink, isNotificationType } from "./notification-types";

describe("catálogo das notificações (Fase 10a)", () => {
  it("tipos com rótulo e descrição; todos na aplicação por omissão, nenhum por email", () => {
    expect(NOTIFICATION_TYPE_IDS).toEqual(["TASK_ASSIGNED", "TASK_REMINDER", "APPROVAL_REQUESTED", "APPROVAL_DECIDED", "AUTOMATION", "LEAVE_REQUESTED", "LEAVE_DECIDED", "TIMECLOCK_CORRECTION_REQUESTED", "TIMECLOCK_CORRECTION_DECIDED", "TIMECLOCK_MISSING_OUT", "TIMECLOCK_PIN_LOCKED", "CHAT_MENTION", "CHAT_DIRECT", "SERVICE_REQUEST_REPLY", "SERVICE_REQUEST_QUEUED"]);
    for (const id of NOTIFICATION_TYPE_IDS) {
      const t = NOTIFICATION_TYPES[id];
      expect(t.label.length).toBeGreaterThan(0);
      expect(t.description.length).toBeGreaterThan(0);
      expect([t.inApp, t.email]).toEqual([true, false]);
    }
    expect(isNotificationType("TASK_REMINDER")).toBe(true);
    expect(isNotificationType("constructor")).toBe(false);
    expect(isNotificationType(1)).toBe(false);
  });

  it("ligações por tipo de registo", () => {
    expect(entityLink("WORK_ITEM", "t1")).toBe("/tarefas?abrir=t1");
    expect(entityLink("WORK_ITEM", "t1", { serviceCase: true })).toBe("/assistencias/t1");
    expect(entityLink("PROPOSAL", "p1")).toBe("/propostas/p1");
    expect(entityLink("CONTRACT", "c1")).toBe("/contratos/c1");
    expect(entityLink("RECEIVABLE", "r1")).toBe("/cobrancas/r1");
    expect(entityLink("ORDER", "o1")).toBe("/encomendas/o1");
    expect(entityLink("SALES_ORDER", "o1")).toBe("/encomendas/o1");
    expect(entityLink("DEAL", "d1")).toBe("/funis");
    expect(entityLink("LEAD", "l1")).toBe("/leads");
    expect(entityLink("LEAVE_REQUEST", "f1")).toBe("/ferias?abrir=f1");
    expect(entityLink("TIMECLOCK_CORRECTION", "c1")).toBe("/ponto?correcao=c1");
    expect(entityLink("OUTRO", "x")).toBe("/notificacoes");
  });
});
