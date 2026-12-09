import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";

// Fase 9e (docs/plano-fase-9-extras.md): checklists — modelo por tipo, cópia para as tarefas, quem e quando, portão.
describe("Checklists (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let comercial: string;
  let leitura: string;
  let comercialId: string;

  type Item = { id: string; label: string; fromTemplate: boolean; checkedAt: string | null; checkedBy: { id: string; name: string } | null };
  type Checklist = { taskId: string; required: boolean; items: Item[] };

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR"));
    const c = await createUser(prisma(), "COMERCIAL", "Rui Comercial");
    comercialId = c.id;
    comercial = await bearerFor(app, c);
    leitura = await bearerFor(app, await createUser(prisma(), "LEITURA_APENAS"));
  });

  afterAll(async () => {
    await app.close();
  });

  const setTemplate = (typeId: string, body: Record<string, unknown>, auth = admin) => api().put(`/work-item-types/${typeId}/checklist`).set("Authorization", auth).send(body);
  const template = (typeId: string, labels: string[], required = false) => setTemplate(typeId, { required, items: labels.map((label) => ({ label })) }).expect(200);
  const newTask = async (body: Record<string, unknown> = {}) =>
    (await api().post("/tasks").set("Authorization", comercial).send({ title: "Visita de manutenção", ...body }).expect(201)).body as { id: string; checklist: { total: number; done: number } };
  const checklist = async (taskId: string, auth = comercial) => (await api().get(`/tasks/${taskId}/checklist`).set("Authorization", auth).expect(200)).body as Checklist;
  const mark = (taskId: string, itemId: string, body: Record<string, unknown>, auth = comercial) => api().patch(`/tasks/${taskId}/checklist/${itemId}`).set("Authorization", auth).send(body);
  const add = (taskId: string, label: string, auth = comercial) => api().post(`/tasks/${taskId}/checklist`).set("Authorization", auth).send({ label });
  const del = (taskId: string, itemId: string, auth = comercial) => api().delete(`/tasks/${taskId}/checklist/${itemId}`).set("Authorization", auth);
  const patchTask = (taskId: string, body: Record<string, unknown>) => api().patch(`/tasks/${taskId}`).set("Authorization", comercial).send(body);
  const labels = (c: Checklist) => c.items.map((i) => i.label);

  it("modelo: só o Administrador configura; validações; substitui; todos leem; tipo desconhecido", async () => {
    expect((await api().get("/work-item-types/VISITA/checklist").set("Authorization", leitura).expect(200)).body).toEqual({ typeId: "VISITA", required: false, items: [] });
    await setTemplate("VISITA", { required: false, items: [{ label: "Contadores" }] }, comercial).expect(403);
    await setTemplate("FANTASMA", { required: false, items: [] }).expect(404);
    await setTemplate("VISITA", { required: false, items: [{ label: "   " }] }).expect(400);
    await setTemplate("VISITA", { required: false, items: [{ label: "x".repeat(201) }] }).expect(400);
    await setTemplate("VISITA", { required: "sim", items: [] }).expect(400);
    await setTemplate("VISITA", { required: false, items: Array.from({ length: 51 }, (_, n) => ({ label: `Item ${n}` })) }).expect(400);
    await setTemplate("VISITA", { required: false, items: Array.from({ length: 50 }, (_, n) => ({ label: `Item ${n}` })) }).expect(200);

    const saved = (await template("VISITA", ["  Ler contadores ", "Limpar", "Testar impressão"], true)).body;
    expect(saved).toMatchObject({ typeId: "VISITA", required: true });
    expect(saved.items.map((i: { label: string }) => i.label)).toEqual(["Ler contadores", "Limpar", "Testar impressão"]);
    const again = (await template("VISITA", ["Limpar"])).body;
    expect(again).toMatchObject({ required: false, items: [{ label: "Limpar" }] });
    expect(await prisma().checklistTemplateItem.count({ where: { typeId: "VISITA" } })).toBe(1);

    // Auditoria da configuração; apagar o tipo leva o modelo.
    expect(await prisma().auditEvent.count({ where: { action: "work_item_type.checklist_updated" } })).toBeGreaterThan(0);
    const type = (await api().post("/work-item-types").set("Authorization", admin).send({ name: "Instalação", icon: "wrench", color: "blue" }).expect(201)).body;
    await template(type.id, ["Cabos"], true);
    await api().delete(`/work-item-types/${type.id}`).set("Authorization", admin).expect(200);
    expect(await prisma().checklistTemplate.count({ where: { typeId: type.id } })).toBe(0);
  });

  it("cópia ao criar; o modelo mudado não mexe nas que existem; resumo nas tarefas; marcar com quem e quando", async () => {
    await template("VISITA", ["Ler contadores", "Limpar"]);
    const t = await newTask({ typeId: "VISITA" });
    expect(t.checklist).toEqual({ total: 2, done: 0 });
    const plain = await newTask();
    expect(plain.checklist).toEqual({ total: 0, done: 0 });

    await template("VISITA", ["Outro"]);
    let c = await checklist(t.id, leitura);
    expect(labels(c)).toEqual(["Ler contadores", "Limpar"]);
    expect(c.items.every((i) => i.fromTemplate && !i.checkedAt && !i.checkedBy)).toBe(true);

    const before = Date.now();
    c = (await mark(t.id, c.items[0].id, { checked: true }).expect(200)).body;
    expect(c.items[0].checkedBy).toEqual({ id: comercialId, name: "Rui Comercial" });
    const when = new Date(c.items[0].checkedAt!).getTime();
    expect(when).toBeGreaterThanOrEqual(before - 1000);
    // Marcar outra vez não muda quem nem quando; desmarcar limpa os dois.
    const again = (await mark(t.id, c.items[0].id, { checked: true }, admin).expect(200)).body as Checklist;
    expect(again.items[0]).toMatchObject({ checkedAt: c.items[0].checkedAt, checkedBy: { id: comercialId } });
    const off = (await mark(t.id, c.items[0].id, { checked: false }).expect(200)).body as Checklist;
    expect(off.items[0]).toMatchObject({ checkedAt: null, checkedBy: null });
    await mark(t.id, c.items[0].id, { checked: true }).expect(200);

    const list = (await api().get("/tasks").query({ typeId: "VISITA" }).set("Authorization", comercial).expect(200)).body;
    expect(list.items[0].checklist).toEqual({ total: 2, done: 1 });
    expect(list.items[0].checklistItems).toBeUndefined();
    expect((await api().get(`/tasks/${t.id}`).set("Authorization", comercial).expect(200)).body.checklist).toEqual({ total: 2, done: 1 });
  });

  it("acrescentar, mudar o texto, apagar; validações; tarefa fechada; permissões; item de outra tarefa", async () => {
    await template("VISITA", ["Ler contadores"]);
    const t = await newTask({ typeId: "VISITA" });
    const other = await newTask({ typeId: "VISITA" });
    let c = (await add(t.id, "  Verificar toner ").expect(201)).body as Checklist;
    expect(c.items.map((i) => [i.label, i.fromTemplate])).toEqual([["Ler contadores", true], ["Verificar toner", false]]);
    await add(t.id, " ").expect(400);
    await add(t.id, "x".repeat(201)).expect(400);
    await add(t.id, "Nada", leitura).expect(403);
    await mark(t.id, c.items[0].id, { checked: true }, leitura).expect(403);
    await add("00000000-0000-0000-0000-000000000000", "Nada").expect(404);

    c = (await mark(t.id, c.items[1].id, { label: "Verificar o toner" }).expect(200)).body;
    expect(c.items[1].label).toBe("Verificar o toner");
    await mark(t.id, c.items[1].id, { label: "" }).expect(400);
    const otherItem = (await checklist(other.id)).items[0];
    await mark(t.id, otherItem.id, { checked: true }).expect(404);
    await del(t.id, otherItem.id).expect(404);

    // Sem portão, também os do modelo se apagam.
    c = (await del(t.id, c.items[0].id).expect(200)).body;
    expect(labels(c)).toEqual(["Verificar o toner"]);

    // Limite de itens por tarefa.
    await prisma().taskChecklistItem.createMany({ data: Array.from({ length: 99 }, (_, n) => ({ workItemId: t.id, label: `x${n}`, sortOrder: n + 10 })) });
    await add(t.id, "Um a mais").expect(400);

    // Fechada, a checklist não muda (nem cancelada); reabrir volta a deixar.
    await patchTask(other.id, { status: "CANCELLED" }).expect(200);
    await mark(other.id, otherItem.id, { checked: true }).expect(409);
    await add(other.id, "Mais").expect(409);
    await del(other.id, otherItem.id).expect(409);
    await patchTask(other.id, { status: "PENDING" }).expect(200);
    await mark(other.id, otherItem.id, { checked: true }).expect(200);
  });

  it("mudar o tipo: saem os do modelo por marcar, ficam os marcados e os acrescentados, entram os do modelo novo", async () => {
    await template("VISITA", ["Ler contadores", "Limpar"]);
    await template("CHAMADA", ["Confirmar morada", "Marcar visita"]);
    const t = await newTask({ typeId: "VISITA" });
    const items = (await checklist(t.id)).items;
    await mark(t.id, items[0].id, { checked: true }).expect(200);
    await add(t.id, "À mão").expect(201);
    await patchTask(t.id, { typeId: "CHAMADA" }).expect(200);
    const c = await checklist(t.id);
    expect(c.items.map((i) => [i.label, i.fromTemplate, !!i.checkedAt])).toEqual([
      ["Ler contadores", true, true],
      ["À mão", false, false],
      ["Confirmar morada", true, false],
      ["Marcar visita", true, false],
    ]);
    // Guardar sem mudar o tipo não mexe; uma tarefa fechada que muda de tipo também não.
    await patchTask(t.id, { typeId: "CHAMADA", title: "Outro título" }).expect(200);
    expect(labels(await checklist(t.id))).toEqual(labels(c));
    await patchTask(t.id, { status: "DONE" }).expect(200);
    await patchTask(t.id, { typeId: "VISITA" }).expect(200);
    expect(labels(await checklist(t.id))).toEqual(labels(c));
  });

  it("portão: concluir só com tudo marcado (estado e passo); cancelar passa; os do modelo não se apagam; criar concluída", async () => {
    await template("VISITA", ["Ler contadores", "Limpar"], true);
    const t = await newTask({ typeId: "VISITA" });
    const items = (await checklist(t.id)).items;
    expect((await checklist(t.id)).required).toBe(true);
    const refused = await patchTask(t.id, { status: "DONE" }).expect(400);
    expect(refused.body.message).toBe("A checklist tem de estar completa para concluir: faltam 2 de 2 itens");
    await del(t.id, items[0].id).expect(409);
    const extra = (await add(t.id, "À mão").expect(201)).body.items[2] as Item;
    await mark(t.id, items[0].id, { checked: true }).expect(200);
    await mark(t.id, items[1].id, { checked: true }).expect(200);
    expect((await patchTask(t.id, { status: "DONE" }).expect(400)).body.message).toBe("A checklist tem de estar completa para concluir: falta 1 de 3 itens");
    await del(t.id, extra.id).expect(200);
    await patchTask(t.id, { status: "DONE" }).expect(200);
    // Já concluída: guardar outra vez não passa pelo portão; reabrir e desmarcar volta a travar.
    await patchTask(t.id, { status: "DONE", title: "Feita" }).expect(200);
    await patchTask(t.id, { status: "PENDING" }).expect(200);
    await mark(t.id, items[1].id, { checked: false }).expect(200);
    await patchTask(t.id, { status: "IN_PROGRESS" }).expect(200);
    await patchTask(t.id, { status: "DONE" }).expect(400);

    // Cancelar não tem portão.
    const c2 = await newTask({ typeId: "VISITA" });
    await patchTask(c2.id, { status: "CANCELLED" }).expect(200);

    // Pelo passo do quadro (tipo com passos).
    const visita = (await api().post("/work-item-types/VISITA/workflow").set("Authorization", admin).expect(201)).body;
    const doneStep = visita.steps.find((s: { category: string }) => s.category === "DONE");
    const s = await newTask({ typeId: "VISITA" });
    await patchTask(s.id, { stepId: doneStep.id }).expect(400);
    expect((await prisma().workItem.findUniqueOrThrow({ where: { id: s.id } })).status).toBe("PENDING");
    for (const i of (await checklist(s.id)).items) await mark(s.id, i.id, { checked: true }).expect(200);
    await patchTask(s.id, { stepId: doneStep.id }).expect(200);

    // Criar já concluída: recusado com portão e itens no modelo; sem itens no modelo, passa.
    expect((await api().post("/tasks").set("Authorization", comercial).send({ title: "Já feita", typeId: "VISITA", stepId: doneStep.id }).expect(400)).body.message).toContain("checklist obrigatória");
    await api().post("/tasks").set("Authorization", comercial).send({ title: "Já feita", typeId: "CHAMADA", status: "DONE" }).expect(201);
    await template("CHAMADA", [], true);
    await api().post("/tasks").set("Authorization", comercial).send({ title: "Já feita", typeId: "CHAMADA", status: "DONE" }).expect(201);
    await template("CHAMADA", ["Confirmar"], true);
    await api().post("/tasks").set("Authorization", comercial).send({ title: "Já feita", typeId: "CHAMADA", status: "DONE" }).expect(400);

    // Desligar o portão: conclui com itens por marcar.
    await template("VISITA", ["Ler contadores", "Limpar"], false);
    const free = await newTask({ typeId: "VISITA" });
    await patchTask(free.id, { status: "DONE" }).expect(200);
    // Ligado outra vez: uma tarefa já concluída (com itens por marcar) grava-se sem passar pelo portão.
    await template("VISITA", ["Ler contadores", "Limpar"], true);
    await patchTask(free.id, { status: "DONE", title: "Concluída antes do portão" }).expect(200);
  });

  it("portão ao mudar o tipo na mesma escrita: conta a checklist como fica depois", async () => {
    await template("CHAMADA", ["Confirmar morada"], true);
    await template("VISITA", ["Ler contadores"]);
    const t = await newTask({ typeId: "VISITA" });
    // O item de VISITA por marcar sai; entra o de CHAMADA por marcar → recusa.
    expect((await patchTask(t.id, { typeId: "CHAMADA", status: "DONE" }).expect(400)).body.message).toBe("A checklist tem de estar completa para concluir: falta 1 de 1 item");
    expect((await prisma().workItem.findUniqueOrThrow({ where: { id: t.id } })).typeId).toBe("VISITA");
    // Para um tipo com portão mas sem itens no modelo: os por marcar do modelo antigo saem → passa.
    await template("CHAMADA", [], true);
    const u = await newTask({ typeId: "VISITA" });
    await add(u.id, "À mão").expect(201);
    await patchTask(u.id, { typeId: "CHAMADA", status: "DONE" }).expect(400);
    // O total da mensagem é o da checklist como ficaria: 1 marcado que fica + 1 do modelo novo (os 2 por marcar saem).
    await template("CHAMADA", ["Confirmar morada"], true);
    await template("VISITA", ["Ler contadores", "Limpar", "Testar"]);
    const w = await newTask({ typeId: "VISITA" });
    await mark(w.id, (await checklist(w.id)).items[0].id, { checked: true }).expect(200);
    expect((await patchTask(w.id, { typeId: "CHAMADA", status: "DONE" }).expect(400)).body.message).toBe("A checklist tem de estar completa para concluir: falta 1 de 2 itens");
    await template("CHAMADA", [], true);
    await template("VISITA", ["Ler contadores"]);
    const v = await newTask({ typeId: "VISITA" });
    await patchTask(v.id, { typeId: "CHAMADA", status: "DONE" }).expect(200);
    // E a checklist fica como o portão a contou (o item por marcar do modelo antigo saiu), mesmo já concluída.
    expect((await checklist(v.id)).items).toEqual([]);
  });

  it("ao mesmo tempo: concluir e desmarcar nunca deixam uma tarefa concluída com itens por marcar", async () => {
    await template("VISITA", ["Ler contadores"], true);
    let doneCount = 0;
    let refusedCount = 0;
    for (let n = 0; n < 12; n++) {
      const t = await newTask({ typeId: "VISITA" });
      const [item] = (await checklist(t.id)).items;
      await mark(t.id, item.id, { checked: true }).expect(200);
      const [close, uncheck] = await Promise.all([patchTask(t.id, { status: "DONE" }), mark(t.id, item.id, { checked: false })]);
      const row = await prisma().workItem.findUniqueOrThrow({ where: { id: t.id }, include: { checklistItems: true } });
      if (row.status === "DONE") {
        doneCount++;
        expect(close.status).toBe(200);
        expect(uncheck.status).toBe(409);
        expect(row.checklistItems[0].checkedAt).not.toBeNull();
      } else {
        refusedCount++;
        expect(close.status).toBe(400);
        expect(uncheck.status).toBe(200);
        expect(row.checklistItems[0].checkedAt).toBeNull();
      }
    }
    expect(doneCount + refusedCount).toBe(12);
  });

  it("a tarefa seguinte da repetição recebe o modelo do tipo", async () => {
    await template("VISITA", ["Ler contadores"]);
    const t = await newTask({ typeId: "VISITA", dueDate: new Date(Date.now() + 86_400_000).toISOString() });
    await add(t.id, "À mão").expect(201);
    await api().put(`/tasks/${t.id}/recurrence`).set("Authorization", comercial).send({ frequency: "WEEKLY", interval: 1, mode: "AFTER_CLOSE" }).expect(200);
    await patchTask(t.id, { status: "DONE" }).expect(200);
    const next = await prisma().workItem.findFirstOrThrow({ where: { id: { not: t.id }, title: "Visita de manutenção" } });
    const c = await checklist(next.id);
    expect(c.items.map((i) => [i.label, i.fromTemplate, i.checkedAt])).toEqual([["Ler contadores", true, null]]);
  });

  it("módulo desligado: sem API, tarefas novas sem checklist, sem portão; ligado outra vez, volta", async () => {
    await template("VISITA", ["Ler contadores"], true);
    const t = await newTask({ typeId: "VISITA" });
    await api().patch("/modules/checklists").set("Authorization", admin).send({ enabled: false }).expect(200);
    await api().get(`/tasks/${t.id}/checklist`).set("Authorization", comercial).expect(404);
    await api().get("/work-item-types/VISITA/checklist").set("Authorization", admin).expect(404);
    await setTemplate("VISITA", { required: false, items: [] }).expect(404);
    const off = await newTask({ typeId: "VISITA" });
    expect(off.checklist).toEqual({ total: 0, done: 0 });
    await patchTask(t.id, { status: "DONE" }).expect(200);

    await api().patch("/modules/checklists").set("Authorization", admin).send({ enabled: true }).expect(200);
    expect((await checklist(t.id)).items).toHaveLength(1);
    const on = await newTask({ typeId: "VISITA" });
    expect(on.checklist).toEqual({ total: 1, done: 0 });
    await patchTask(on.id, { status: "DONE" }).expect(400);
  });
});
