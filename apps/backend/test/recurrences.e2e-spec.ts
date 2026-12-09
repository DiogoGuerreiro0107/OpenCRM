import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { dayIn } from "../src/common/time-zone";
import { DEFAULT_TIME_ZONE } from "../src/time-entries/time-entry-rules";
import { zonedTime } from "../src/sla/sla-rules";
import { addDays } from "../src/contracts/contract-rules";
import { dueAfterClose, scheduledDue } from "../src/recurrences/recurrence-rules";

// Fase 9d (docs/plano-fase-9-extras.md): tarefas recorrentes — séries, quando a anterior fecha, no calendário, fim.
describe("Tarefas recorrentes (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  const TZ = DEFAULT_TIME_ZONE;
  let admin: string;
  let comercial: string;
  let leitura: string;
  let tecnicoId: string;

  type Task = { id: string; title: string; dueDate: string | null; status: string; occurrence: number | null; recurrence: { id: string; status: string; occurrences: number } | null };

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR"));
    comercial = await bearerFor(app, await createUser(prisma(), "COMERCIAL", "Rui Comercial"));
    leitura = await bearerFor(app, await createUser(prisma(), "LEITURA_APENAS"));
    tecnicoId = (await createUser(prisma(), "TECNICO", "Tó Técnico")).id;
  });

  afterAll(async () => {
    await app.close();
  });

  const today = () => dayIn(new Date(), TZ);
  /** O instante de `day` às `hh:mm` em Lisboa. */
  const dueOn = (day: string, hhmm = "10:00") => {
    const [y, m, d] = day.split("-").map(Number);
    const [h, min] = hhmm.split(":").map(Number);
    return new Date(zonedTime(y, m, d, h * 60 + min, TZ)).toISOString();
  };
  const newTask = async (body: Record<string, unknown> = {}) =>
    (await api().post("/tasks").set("Authorization", comercial).send({ title: "Visita de manutenção", dueDate: dueOn(today()), ...body }).expect(201)).body as Task;
  const repeat = (id: string, body: Record<string, unknown>, auth = comercial) => api().put(`/tasks/${id}/recurrence`).set("Authorization", auth).send(body);
  const stop = (id: string, auth = comercial) => api().delete(`/tasks/${id}/recurrence`).set("Authorization", auth);
  const patch = (id: string, body: Record<string, unknown>) => api().patch(`/tasks/${id}`).set("Authorization", comercial).send(body).expect(200);
  const getTask = async (id: string) => (await api().get(`/tasks/${id}`).set("Authorization", comercial).expect(200)).body as Task;
  const series = (recurrenceId: string) => prisma().workItem.findMany({ where: { recurrenceId }, orderBy: { occurrence: "asc" }, include: { reminders: true } });
  const notes = async (taskId: string) =>
    (await prisma().timelineEvent.findMany({ where: { entityType: "TASK", entityId: taskId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((e) => e.description);

  it("começar: validações; a tarefa passa a n.º 1; resumo na timeline; só quem escreve tarefas", async () => {
    const weekly = { frequency: "WEEKLY", interval: 1, mode: "AFTER_CLOSE" };
    const noDue = await newTask({ dueDate: undefined });
    expect((await repeat(noDue.id, weekly).expect(400)).body.message).toBe("Para se repetir, a tarefa precisa de prazo");
    const done = await newTask({ status: "DONE" });
    expect((await repeat(done.id, weekly).expect(400)).body.message).toBe("Só uma tarefa em aberto pode começar a repetir-se");
    const sc = (await api().post("/service-cases").set("Authorization", comercial).send({ reportedProblem: "Não liga" }).expect(201)).body;
    expect((await repeat(sc.workItemId, weekly).expect(400)).body.message).toBe("As assistências não se repetem");
    await repeat("nao-existe", weekly).expect(404);

    const t = await newTask();
    for (const bad of [
      { ...weekly, interval: 0 },
      { ...weekly, interval: 100 },
      { ...weekly, interval: 1.5 },
      { ...weekly, frequency: "HOURLY" },
      { ...weekly, mode: "SOMETIMES" },
      { ...weekly, mode: "ON_SCHEDULE", leadDays: 366 },
      { ...weekly, maxOccurrences: 0 },
      { ...weekly, maxOccurrences: 1000 },
      { ...weekly, endDate: "31/12/2027" },
      { ...weekly, endDate: `${addDays(today(), 30)}T10:00:00.000Z` },
      { frequency: "WEEKLY", mode: "AFTER_CLOSE" },
    ]) {
      await repeat(t.id, bad).expect(400);
    }
    expect((await repeat(t.id, { ...weekly, endDate: addDays(today(), 30), maxOccurrences: 3 }).expect(400)).body.message).toBe("Escolhe só um fim: uma data ou um número de vezes");
    expect((await repeat(t.id, { ...weekly, endDate: addDays(today(), -1) }).expect(400)).body.message).toBe("A data final não pode ser antes do prazo da última tarefa");
    await repeat(t.id, weekly, leitura).expect(403);

    // Quando a anterior fecha, a antecedência não conta.
    const body = (await repeat(t.id, { ...weekly, interval: 2, leadDays: 5 }).expect(200)).body;
    expect(body).toMatchObject({ frequency: "WEEKLY", interval: 2, mode: "AFTER_CLOSE", leadDays: 0, status: "ACTIVE", occurrences: 1, nextDueAt: null, summary: "Repete-se a cada 2 semanas, quando a anterior fecha" });
    const view = await getTask(t.id);
    expect(view.occurrence).toBe(1);
    expect(view.recurrence).toMatchObject({ id: body.id, status: "ACTIVE", occurrences: 1 });
    expect(await notes(t.id)).toContain("Repete-se a cada 2 semanas, quando a anterior fecha");
    // Duas vezes ao mesmo tempo numa tarefa sem série: uma só série.
    const u = await newTask();
    await Promise.all([repeat(u.id, weekly), repeat(u.id, weekly)]);
    expect(await prisma().taskRecurrence.count()).toBe(2);
  });

  it("quando a anterior fecha: copia a última, deslocada; cancelar também; reabrir ou fechar uma antiga não duplica", async () => {
    const company = (await api().post("/companies").set("Authorization", admin).send({ name: "Gráfica São João" }).expect(201)).body;
    const due = dueOn(addDays(today(), 2), "14:00");
    const first = await newTask({
      title: "Revisão da impressora",
      description: "Limpar e afinar",
      priority: "ALTA",
      assigneeId: tecnicoId,
      companyId: company.id,
      dueDate: due,
      scheduledStart: new Date(Date.parse(due) - 60 * 60_000).toISOString(),
      scheduledEnd: due,
      reminders: [{ remindAt: new Date(Date.parse(due) - 24 * 60 * 60_000).toISOString(), message: "Levar o kit" }],
    });
    const r = (await repeat(first.id, { frequency: "MONTHLY", interval: 3, mode: "AFTER_CLOSE" }).expect(200)).body;

    await patch(first.id, { status: "DONE", result: "Feito" });
    const [one, two] = await series(r.id);
    const expected = dueAfterClose(one.closedAt!, one.dueDate!, "MONTHLY", 3, TZ);
    expect(two).toMatchObject({
      occurrence: 2,
      title: "Revisão da impressora",
      description: "Limpar e afinar",
      priority: "ALTA",
      assigneeId: tecnicoId,
      companyId: company.id,
      status: "PENDING",
      result: null,
      closedAt: null,
      dueDate: expected,
    });
    const shift = expected.getTime() - one.dueDate!.getTime();
    expect(two.scheduledStart!.getTime() - one.scheduledStart!.getTime()).toBe(shift);
    expect(two.scheduledEnd!.getTime() - one.scheduledEnd!.getTime()).toBe(shift);
    expect(two.reminders.map((x) => [x.remindAt.getTime() - one.reminders[0].remindAt.getTime(), x.message])).toEqual([[shift, "Levar o kit"]]);
    expect(await notes(two.id)).toContain("Criada pela repetição (n.º 2)");
    expect((await getTask(two.id)).recurrence).toMatchObject({ id: r.id, occurrences: 2 });

    // Reabrir e fechar outra vez a n.º 1: não cria outra.
    await patch(one.id, { status: "PENDING" });
    await patch(one.id, { status: "DONE" });
    expect(await series(r.id)).toHaveLength(2);

    // Cancelar a última também faz nascer a seguinte.
    await patch(two.id, { status: "CANCELLED" });
    const third = (await series(r.id))[2];
    expect(third.occurrence).toBe(3);

    // Duas escritas a fechar ao mesmo tempo: uma só seguinte.
    await Promise.all([api().patch(`/tasks/${third.id}`).set("Authorization", comercial).send({ status: "DONE" }), api().patch(`/tasks/${third.id}`).set("Authorization", comercial).send({ status: "CANCELLED" })]);
    expect((await series(r.id)).map((t) => t.occurrence)).toEqual([1, 2, 3, 4]);

    // Editar a última muda as seguintes (também a hora do prazo).
    const fourth = (await series(r.id))[3];
    await patch(fourth.id, { title: "Revisão trimestral", priority: "NORMAL", dueDate: dueOn(dayIn(fourth.dueDate!, TZ), "16:45") });
    await patch(fourth.id, { status: "DONE" });
    const closedFourth = (await series(r.id))[3];
    expect((await series(r.id))[4]).toMatchObject({
      occurrence: 5,
      title: "Revisão trimestral",
      priority: "NORMAL",
      dueDate: dueAfterClose(closedFourth.closedAt!, new Date(dueOn(today(), "16:45")), "MONTHLY", 3, TZ),
    });
    expect((await prisma().taskRecurrence.findUniqueOrThrow({ where: { id: r.id } })).occurrences).toBe(5);
  });

  it("fim: N vezes e data final; parar e reativar; mudar a repetição", async () => {
    // N vezes: a n.º 2 é a última.
    const a = await newTask();
    const ra = (await repeat(a.id, { frequency: "DAILY", interval: 1, mode: "AFTER_CLOSE", maxOccurrences: 2 }).expect(200)).body;
    await patch(a.id, { status: "DONE" });
    const a2 = (await series(ra.id))[1];
    await patch(a2.id, { status: "DONE" });
    expect(await series(ra.id)).toHaveLength(2);
    expect((await prisma().taskRecurrence.findUniqueOrThrow({ where: { id: ra.id } })).status).toBe("FINISHED");
    expect(await notes(a2.id)).toContain("A repetição terminou (chegou à data final ou ao número de vezes)");
    // Menos vezes do que as que já criou: não.
    expect((await repeat(a2.id, { frequency: "DAILY", interval: 1, mode: "AFTER_CLOSE", maxOccurrences: 1 }).expect(400)).body.message).toBe(
      "O número de vezes não pode ser menor do que as tarefas que a série já criou (2)",
    );

    // Data final: até amanhã, a de amanhã cabe; até hoje, já não (conta do dia do fecho).
    const b = await newTask();
    const rb = (await repeat(b.id, { frequency: "DAILY", interval: 1, mode: "AFTER_CLOSE", endDate: addDays(today(), 1) }).expect(200)).body;
    await patch(b.id, { status: "DONE" });
    const b2 = (await series(rb.id))[1];
    expect(dayIn(b2.dueDate!, TZ)).toBe(addDays(today(), 1));
    const e = await newTask();
    const re = (await repeat(e.id, { frequency: "DAILY", interval: 1, mode: "AFTER_CLOSE", endDate: today() }).expect(200)).body;
    await patch(e.id, { status: "DONE" });
    expect(await series(re.id)).toHaveLength(1);
    expect((await prisma().taskRecurrence.findUniqueOrThrow({ where: { id: re.id } })).status).toBe("FINISHED");

    // Parar: fechar já não cria; parar outra vez, não; sem série, não.
    const c = await newTask();
    const rc = (await repeat(c.id, { frequency: "WEEKLY", interval: 1, mode: "AFTER_CLOSE" }).expect(200)).body;
    await stop(c.id, leitura).expect(403);
    expect((await stop(c.id).expect(200)).body).toMatchObject({ id: rc.id, status: "STOPPED" });
    expect(await notes(c.id)).toContain("Deixou de se repetir");
    await stop(c.id).expect(409);
    expect((await stop((await newTask()).id).expect(400)).body.message).toBe("A tarefa não se repete");
    await patch(c.id, { status: "DONE" });
    expect(await series(rc.id)).toHaveLength(1);

    // Reativar (com outra repetição) numa tarefa da série, mesmo fechada: conta da última.
    await patch(c.id, { status: "PENDING" });
    expect((await repeat(c.id, { frequency: "MONTHLY", interval: 1, mode: "AFTER_CLOSE" }).expect(200)).body).toMatchObject({ id: rc.id, status: "ACTIVE", frequency: "MONTHLY" });
    await patch(c.id, { status: "DONE" });
    const c2 = (await series(rc.id))[1];
    expect(c2.dueDate).toEqual(dueAfterClose((await series(rc.id))[0].closedAt!, new Date(c.dueDate!), "MONTHLY", 1, TZ));

    // Reativar uma terminada também.
    expect((await repeat(a2.id, { frequency: "DAILY", interval: 1, mode: "AFTER_CLOSE", maxOccurrences: 3 }).expect(200)).body.status).toBe("ACTIVE");
    await patch(a2.id, { status: "PENDING" });
    await patch(a2.id, { status: "DONE" });
    expect(await series(ra.id)).toHaveLength(3);

    // Mudar para o calendário depois de algumas: conta do prazo da última, não da primeira.
    const h = await newTask({ dueDate: dueOn(addDays(today(), 3)) });
    const rh = (await repeat(h.id, { frequency: "DAILY", interval: 1, mode: "AFTER_CLOSE" }).expect(200)).body;
    await patch(h.id, { status: "DONE" });
    const h2 = (await series(rh.id))[1];
    expect(dayIn(h2.dueDate!, TZ)).toBe(addDays(today(), 1));
    const moved = (await repeat(h2.id, { frequency: "WEEKLY", interval: 1, mode: "ON_SCHEDULE" }).expect(200)).body;
    expect(moved).toMatchObject({ occurrences: 2, mode: "ON_SCHEDULE", nextDueAt: scheduledDue(h2.dueDate!, "WEEKLY", 1, 1, TZ).toISOString() });
  });

  it("no calendário: a janela da antecedência, a anterior em aberto, as datas que passaram saltam-se, a tarefa agendada", async () => {
    // Semanal com 7 dias de antecedência: a da semana que vem nasce logo (a primeira ainda em aberto).
    const due = dueOn(today(), "09:30");
    const t = await newTask({ dueDate: due });
    const r = (await repeat(t.id, { frequency: "WEEKLY", interval: 1, mode: "ON_SCHEDULE", leadDays: 7 }).expect(200)).body;
    expect(r).toMatchObject({ occurrences: 2, summary: "Repete-se todas as semanas, no calendário (7 dias antes)" });
    expect(r.nextDueAt).toBe(scheduledDue(new Date(due), "WEEKLY", 1, 2, TZ).toISOString());
    const [, second] = await series(r.id);
    expect(second.dueDate).toEqual(scheduledDue(new Date(due), "WEEKLY", 1, 1, TZ));
    expect(second.status).toBe("PENDING");

    // Diária a partir de há 10 dias, sem antecedência: as 9 que passaram saltam-se; nasce a de hoje.
    const old = await newTask({ title: "Ver o correio", dueDate: dueOn(addDays(today(), -10), "08:00") });
    const ro = (await repeat(old.id, { frequency: "DAILY", interval: 1, mode: "ON_SCHEDULE" }).expect(200)).body;
    const daily = await series(ro.id);
    expect(daily.map((x) => [x.occurrence, dayIn(x.dueDate!, TZ)])).toEqual([
      [1, addDays(today(), -10)],
      [2, today()],
    ]);
    expect(dayIn(new Date(ro.nextDueAt), TZ)).toBe(addDays(today(), 1));
    expect(await notes(daily[1].id)).toContain("Criada pela repetição (n.º 2)");

    // A tarefa agendada: a série semanal sem antecedência «andou» uma semana → cria a de hoje (copiada da última).
    const w = await newTask({ title: "Relatório semanal" });
    const rw = (await repeat(w.id, { frequency: "WEEKLY", interval: 1, mode: "ON_SCHEDULE" }).expect(200)).body;
    expect(rw.occurrences).toBe(1);
    await patch(w.id, { title: "Relatório da semana" });
    const anchor = new Date(Date.parse(w.dueDate!) - 7 * 24 * 60 * 60_000);
    await prisma().taskRecurrence.update({ where: { id: rw.id }, data: { anchorDueAt: anchor, nextDueAt: scheduledDue(anchor, "WEEKLY", 1, 1, TZ) } });
    const run = (await api().post("/jobs/tasks.recurrence/run").set("Authorization", admin).expect(200)).body.run;
    expect(run).toMatchObject({ status: "SUCCESS", summary: "1 tarefa criada" });
    expect((await series(rw.id)).map((x) => [x.occurrence, x.title, dayIn(x.dueDate!, TZ)])).toEqual([
      [1, "Relatório da semana", today()],
      [2, "Relatório da semana", today()],
    ]);
    // Outra passagem: nada de novo.
    expect((await api().post("/jobs/tasks.recurrence/run").set("Authorization", admin).expect(200)).body.run.summary).toBe("0 tarefas criadas");
    // No calendário, fechar a última não faz nascer outra (só o calendário decide).
    await patch((await series(rw.id))[1].id, { status: "DONE" });
    expect(await series(rw.id)).toHaveLength(2);

    // A tarefa agendada respeita a antecedência: com 3 dias, a de daqui a 2 dias entra na janela.
    const l = await newTask({ title: "Encomendar toners" });
    const rl = (await repeat(l.id, { frequency: "WEEKLY", interval: 1, mode: "ON_SCHEDULE", leadDays: 3 }).expect(200)).body;
    expect(rl.occurrences).toBe(1);
    const lanchor = new Date(Date.parse(l.dueDate!) - 5 * 24 * 60 * 60_000);
    await prisma().taskRecurrence.update({ where: { id: rl.id }, data: { anchorDueAt: lanchor, nextDueAt: scheduledDue(lanchor, "WEEKLY", 1, 1, TZ) } });
    expect((await api().post("/jobs/tasks.recurrence/run").set("Authorization", admin).expect(200)).body.run.summary).toBe("1 tarefa criada");
    expect((await series(rl.id)).map((x) => [x.occurrence, dayIn(x.dueDate!, TZ)])).toEqual([
      [1, today()],
      [2, addDays(today(), 2)],
    ]);

    // Fim no calendário: com no máximo 2, a semanal termina depois da segunda.
    const f = await newTask({ title: "Inventário" });
    const rf = (await repeat(f.id, { frequency: "WEEKLY", interval: 1, mode: "ON_SCHEDULE", leadDays: 14, maxOccurrences: 2 }).expect(200)).body;
    expect(rf).toMatchObject({ occurrences: 2, status: "FINISHED", nextDueAt: null });

    // Sem nenhuma tarefa na série (apagadas), termina sem criar.
    const g = await newTask({ title: "Apagar" });
    const rg = (await repeat(g.id, { frequency: "WEEKLY", interval: 1, mode: "ON_SCHEDULE" }).expect(200)).body;
    await api().delete(`/tasks/${g.id}`).set("Authorization", comercial).expect(204);
    const ganchor = new Date(Date.parse(g.dueDate!) - 7 * 24 * 60 * 60_000);
    await prisma().taskRecurrence.update({ where: { id: rg.id }, data: { anchorDueAt: ganchor, nextDueAt: scheduledDue(ganchor, "WEEKLY", 1, 1, TZ) } });
    await api().post("/jobs/tasks.recurrence/run").set("Authorization", admin).expect(200);
    expect((await prisma().taskRecurrence.findUniqueOrThrow({ where: { id: rg.id } })).status).toBe("FINISHED");
  });

  it("a seguinte que não se consegue criar (a última passou a assistência): a série pára, com a razão", async () => {
    const t = await newTask();
    const r = (await repeat(t.id, { frequency: "WEEKLY", interval: 1, mode: "AFTER_CLOSE" }).expect(200)).body;
    await patch(t.id, { typeId: "ASSISTENCIA" });
    await patch(t.id, { status: "DONE" });
    expect(await series(r.id)).toHaveLength(1);
    expect(await prisma().taskRecurrence.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ status: "STOPPED", occurrences: 1 });
    expect((await notes(t.id)).some((n) => n?.startsWith("A repetição parou: não foi possível criar a tarefa seguinte"))).toBe(true);
  });

  it("lista das séries: paginada, pesquisa pelo título das tarefas, filtro do estado, a última tarefa", async () => {
    const a = await newTask({ title: "Renovação do domínio" });
    const b = await newTask({ title: "Revisão da copiadora" });
    const c = await newTask({ title: "Backup mensal" });
    const ra = (await repeat(a.id, { frequency: "YEARLY", interval: 1, mode: "AFTER_CLOSE" }).expect(200)).body;
    await repeat(b.id, { frequency: "MONTHLY", interval: 1, mode: "AFTER_CLOSE" }).expect(200);
    const rc = (await repeat(c.id, { frequency: "MONTHLY", interval: 1, mode: "AFTER_CLOSE" }).expect(200)).body;
    await stop(c.id).expect(200);
    await patch(a.id, { status: "DONE" });

    const list = (query: Record<string, string>) => api().get("/task-recurrences").query(query).set("Authorization", leitura).expect(200);
    const page = (await list({ limit: "2" })).body;
    expect(page.items).toHaveLength(2);
    const rest = (await list({ limit: "2", cursor: page.nextCursor })).body;
    expect([...page.items, ...rest.items].map((x: { id: string }) => x.id).sort()).toEqual([ra.id, rc.id, (await prisma().taskRecurrence.findFirstOrThrow({ where: { tasks: { some: { id: b.id } } } })).id].sort());
    const found = (await list({ search: "RENOVACAO" })).body.items;
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ id: ra.id, occurrences: 2, latestTask: { occurrence: 2, title: "Renovação do domínio", status: "PENDING" } });
    expect((await list({ status: "STOPPED" })).body.items.map((x: { id: string }) => x.id)).toEqual([rc.id]);
    await api().get("/task-recurrences").query({ status: "PAUSED" }).set("Authorization", leitura).expect(400);
  });

  it("módulo desligado: sem API, fechar não cria, a tarefa agendada não corre; ligado outra vez, volta", async () => {
    const t = await newTask();
    const r = (await repeat(t.id, { frequency: "WEEKLY", interval: 1, mode: "AFTER_CLOSE" }).expect(200)).body;
    await api().patch("/modules/recorrentes").set("Authorization", admin).send({ enabled: false }).expect(200);
    await repeat(t.id, { frequency: "WEEKLY", interval: 1, mode: "AFTER_CLOSE" }).expect(404);
    await stop(t.id).expect(404);
    await api().get("/task-recurrences").set("Authorization", comercial).expect(404);
    await patch(t.id, { status: "DONE" });
    expect(await series(r.id)).toHaveLength(1);
    await api().post("/jobs/tasks.recurrence/run").set("Authorization", admin).expect(409);

    await api().patch("/modules/recorrentes").set("Authorization", admin).send({ enabled: true }).expect(200);
    await patch(t.id, { status: "PENDING" });
    await patch(t.id, { status: "DONE" });
    expect(await series(r.id)).toHaveLength(2);
  });
});
