import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { FieldRulesService } from "../src/field-rules/field-rules.service";
import { ComputedFieldsService } from "../src/field-rules/computed-fields.service";
import { ModulesService } from "../src/modules/modules.service";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";

// Fase F2b (docs/plano-fase-f-campos-formulas.md): campos calculados.
describe("Campos calculados (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let comercial: string;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    await app.get(FieldRulesService).reload();
    await app.get(ComputedFieldsService).reload();
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR", "Ana Admin"));
    comercial = await bearerFor(app, await createUser(prisma(), "COMERCIAL"));
  });

  afterAll(async () => {
    // Não deixa calculados na base: a suite seguinte arranca com eles em memória e o reset dela apagava-os por baixo.
    await resetDatabase(prisma());
    await app.close();
  });

  const field = (body: Record<string, unknown>) => api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", ...body });
  const created = async (body: Record<string, unknown>) => (await field(body).expect(201)).body as { id: string; fieldName: string };
  const waitRuns = async () => {
    for (let i = 0; i < 200; i++) {
      if ((await prisma().fieldRuleRun.count({ where: { status: "RUNNING" } })) === 0) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("o recálculo não acabou");
  };
  const valueOf = async (fieldId: string, entityId: string) => prisma().customFieldValue.findUnique({ where: { customFieldId_entityId: { customFieldId: fieldId, entityId } } });
  const values = async (entityId: string) =>
    (await api().get(`/custom-fields/values?entityType=COMPANY&entityId=${entityId}`).set("Authorization", comercial).expect(200)).body as {
      customFieldId: string;
      value: unknown;
      computeError?: string;
    }[];
  const save = (entityId: string, vals: Record<string, unknown>) =>
    api()
      .post("/custom-fields/values")
      .set("Authorization", comercial)
      .send({ entityType: "COMPANY", entityId, values: Object.entries(vals).map(([customFieldId, value]) => ({ customFieldId, value })) });

  it("calcula ao criar e quando muda o que lê (em cadeia); um erro fica guardado sem impedir de gravar; não se escreve", async () => {
    const size = await created({ fieldLabel: "Tamanho do nome", fieldType: "NUMBER", rules: { computeFormula: "TAMANHO({nome})" } });
    const volume = await created({ fieldLabel: "Volume", fieldType: "NUMBER" });
    const double = await created({ fieldLabel: "Dobro", fieldType: "NUMBER", rules: { computeFormula: "{volume} * 2 + {tamanho_do_nome}" } });
    const per = await created({ fieldLabel: "Por volume", fieldType: "CURRENCY", rules: { computeFormula: "100 / {volume}", decimals: 2 } });
    // Lê um calculado com erro: vê-o vazio.
    const fallback = await created({ fieldLabel: "Ou menos um", fieldType: "NUMBER", rules: { computeFormula: "SE_VAZIO({por_volume}; -1)" } });
    await waitRuns();

    const company = (await api().post("/companies").set("Authorization", comercial).send({ name: "Acme" }).expect(201)).body;
    expect(await values(company.id)).toEqual(
      expect.arrayContaining([
        { customFieldId: size.id, value: 4 },
        { customFieldId: double.id, value: 4 },
        { customFieldId: per.id, value: null, computeError: expect.stringContaining("«Por volume»: erro na fórmula de calcular") },
        { customFieldId: fallback.id, value: -1 },
      ]),
    );

    // Muda o nome: o tamanho e o dobro (que o lê) recalculam-se.
    await api().patch(`/companies/${company.id}`).set("Authorization", comercial).send({ name: "Acme Lda" }).expect(200);
    expect((await valueOf(size.id, company.id))?.valueNumber).toBe(8);
    expect((await valueOf(double.id, company.id))?.valueNumber).toBe(8);
    // Muda só a localidade (que nenhum lê): nada se grava.
    const before = (await valueOf(size.id, company.id))!.updatedAt;
    await api().patch(`/companies/${company.id}`).set("Authorization", comercial).send({ city: "Porto" }).expect(200);
    expect((await valueOf(size.id, company.id))!.updatedAt).toEqual(before);
    // Escreve o nome igual: recalcula, mas o valor é o mesmo e não se grava.
    await prisma().company.update({ where: { id: company.id }, data: { name: "Acme Lda" } });
    expect((await valueOf(size.id, company.id))!.updatedAt).toEqual(before);

    // Grava o volume: o dobro e o «por volume» recalculam-se na mesma gravação; o erro desaparece.
    await save(company.id, { [volume.id]: 3 }).expect(201);
    expect(await values(company.id)).toEqual(
      expect.arrayContaining([
        { customFieldId: double.id, value: 14 },
        { customFieldId: per.id, value: 33.33 },
        { customFieldId: fallback.id, value: 33.33 },
      ]),
    );
    expect((await valueOf(per.id, company.id))?.computeError).toBeNull();

    // Um calculado não se escreve: o valor que já tem passa (e ignora-se); outro recusa-se.
    await save(company.id, { [volume.id]: 3, [double.id]: 14 }).expect(201);
    expect((await save(company.id, { [double.id]: 99 }).expect(400)).body.message).toBe("«Dobro» é um campo calculado: não se escreve");
    expect((await valueOf(double.id, company.id))?.valueNumber).toBe(14);

    // «Experimentar» com o registo: o valor da fórmula (o escrito não conta).
    const tryIt = (id: string) => api().post("/field-rules/try").set("Authorization", admin).send({ entityType: "COMPANY", field: `custom:${id}`, value: 1, entityId: company.id });
    expect((await tryIt(double.id).expect(201)).body).toEqual({ value: 14, error: null, defaulted: false });
    await save(company.id, { [volume.id]: 0 }).expect(201);
    expect((await tryIt(per.id).expect(201)).body.error).toContain("erro na fórmula de calcular");
  });

  it("na transação da gravação: revertida, os valores também; updateMany e createMany registo a registo", async () => {
    const size = await created({ fieldLabel: "Tamanho", fieldType: "NUMBER", rules: { computeFormula: "TAMANHO({nome})" } });
    await waitRuns();

    let id = "";
    await expect(
      prisma().$transaction(async (tx) => {
        id = (await tx.company.create({ data: { name: "Revertida" } })).id;
        // Dentro da transação o valor já lá está (leu o registo ainda por confirmar).
        expect((await tx.customFieldValue.findUnique({ where: { customFieldId_entityId: { customFieldId: size.id, entityId: id } } }))?.valueNumber).toBe(9);
        throw new Error("reverte");
      }),
    ).rejects.toThrow("reverte");
    expect(await prisma().customFieldValue.count({ where: { entityId: id } })).toBe(0);

    // Numa transação que confirma, com um `select` sem o id: o resultado não muda para quem chamou (fora o id).
    const kept = await prisma().$transaction((tx) => tx.company.create({ data: { name: "Confirmada" }, select: { name: true } }));
    expect(kept.name).toBe("Confirmada");

    expect(await prisma().company.createMany({ data: [{ name: "A" }, { name: "Bb" }, { name: "Ccc" }] })).toEqual({ count: 3 });
    const all = await prisma().company.findMany({ select: { id: true, name: true } });
    for (const c of all) expect((await valueOf(size.id, c.id))?.valueNumber).toBe(c.name.length);

    await prisma().company.updateMany({ where: { name: { in: ["A", "Bb"] } }, data: { name: "Doze letras" } });
    for (const c of await prisma().company.findMany({ where: { name: "Doze letras" }, select: { id: true } })) expect((await valueOf(size.id, c.id))?.valueNumber).toBe(11);
    // Uma escrita que não toca no que ele lê não recalcula (nem lê os ids).
    await prisma().company.updateMany({ data: { city: "Lisboa" } });
  });

  it("o tipo da tarefa: os calculados de um tipo só nas tarefas desse tipo; mudar o tipo calcula os do novo", async () => {
    const calls = (
      await api()
        .post("/custom-fields")
        .set("Authorization", admin)
        .send({ entityType: "WORK_ITEM", scopeId: "CHAMADA", fieldLabel: "Assunto", fieldType: "TEXT", rules: { computeFormula: 'MAIUSCULAS({titulo}) & "!"' } })
        .expect(201)
    ).body;
    await waitRuns();
    const owner = await prisma().user.findFirstOrThrow({ where: { role: "COMERCIAL" } });
    const task = await prisma().workItem.create({ data: { title: "ligar ao cliente", typeId: "TAREFA", assigneeId: owner.id } });
    expect(await valueOf(calls.id, task.id)).toBeNull();
    await prisma().workItem.update({ where: { id: task.id }, data: { type: { connect: { id: "CHAMADA" } } } });
    expect((await valueOf(calls.id, task.id))?.valueText).toBe("LIGAR AO CLIENTE!");
    await prisma().workItem.update({ where: { id: task.id }, data: { title: "outra" } });
    expect((await valueOf(calls.id, task.id))?.valueText).toBe("OUTRA!");
  });

  it("registos que já existem: calculam-se ao gravar a fórmula e pelo botão; ciclos e campos em uso recusam-se", async () => {
    const acme = (await api().post("/companies").set("Authorization", comercial).send({ name: "Acme", country: "Portugal" }).expect(201)).body;
    const beta = (await api().post("/companies").set("Authorization", comercial).send({ name: "Beta" }).expect(201)).body;
    const tag = await created({ fieldLabel: "Etiqueta", fieldType: "TEXT", rules: { computeFormula: 'SE_VAZIO({pais}; "sem país")' } });
    await waitRuns();
    expect((await valueOf(tag.id, acme.id))?.valueText).toBe("Portugal");
    expect((await valueOf(tag.id, beta.id))?.valueText).toBe("sem país");
    const runs = await prisma().fieldRuleRun.findMany({ where: { customFieldId: tag.id } });
    expect(runs).toEqual([expect.objectContaining({ kind: "RECOMPUTE", status: "DONE", total: 2, processed: 2, changed: 2, skipped: 0 })]);

    // Mudar a fórmula recalcula todos.
    await api().patch(`/custom-fields/${tag.id}`).set("Authorization", admin).send({ rules: { computeFormula: 'MAIUSCULAS(SE_VAZIO({pais}; "?"))' } }).expect(200);
    await waitRuns();
    expect((await valueOf(tag.id, acme.id))?.valueText).toBe("PORTUGAL");
    expect((await valueOf(tag.id, beta.id))?.valueText).toBe("?");

    // O botão: corrige um valor mexido por fora; fica na auditoria; um de cada vez.
    await prisma().customFieldValue.update({ where: { customFieldId_entityId: { customFieldId: tag.id, entityId: beta.id } }, data: { valueText: "mexido" } });
    await api().post(`/field-rules/COMPANY/custom:${tag.id}/recompute`).set("Authorization", comercial).expect(403);
    const run = (await api().post(`/field-rules/COMPANY/custom:${tag.id}/recompute`).set("Authorization", admin).expect(201)).body;
    expect(run.kind).toBe("RECOMPUTE");
    await waitRuns();
    expect((await valueOf(tag.id, beta.id))?.valueText).toBe("?");
    expect(await prisma().auditEvent.count({ where: { action: "field_rule.recomputed" } })).toBe(1);
    // «Aplicar» num calculado também recalcula; num campo que não é calculado, «recalcular» recusa-se.
    expect((await api().post(`/field-rules/COMPANY/custom:${tag.id}/apply`).set("Authorization", admin).expect(201)).body.kind).toBe("RECOMPUTE");
    await waitRuns();
    const plain = await created({ fieldLabel: "Simples", fieldType: "TEXT" });
    expect((await api().post(`/field-rules/COMPANY/custom:${plain.id}/recompute`).set("Authorization", admin).expect(400)).body.message).toBe("Este campo não é calculado");

    // Ciclos: a → b → a.
    const a = await created({ fieldLabel: "A", fieldType: "NUMBER", rules: { computeFormula: "1" } });
    const b = await created({ fieldLabel: "B", fieldType: "NUMBER", rules: { computeFormula: "{a} + 1" } });
    expect((await api().patch(`/custom-fields/${a.id}`).set("Authorization", admin).send({ rules: { computeFormula: "{b} + 1" } }).expect(400)).body.message).toBe(
      "Regras do campo: Fórmula de calcular: lê-se a si própria (a → b → a)",
    );
    // Lido por um calculado: não se apaga.
    expect((await api().delete(`/custom-fields/${a.id}`).set("Authorization", admin).expect(400)).body.message).toBe("Não é possível apagar «A»: é lido pelas fórmulas de «B»");
    // Não é obrigatório; não se junta às validações; os de base não são calculados.
    expect((await field({ fieldLabel: "C", fieldType: "NUMBER", isRequired: true, rules: { computeFormula: "1" } }).expect(400)).body.message).toBe(
      "Um campo calculado não é obrigatório (não se escreve)",
    );
    expect((await field({ fieldLabel: "D", fieldType: "NUMBER", rules: { computeFormula: "1", min: 0 } }).expect(400)).body.message).toContain("não se escreve");
    expect((await api().put("/field-rules/COMPANY/name").set("Authorization", admin).send({ rules: { computeFormula: '"x"' } }).expect(400)).body.message).toContain(
      "Os campos de base não são calculados",
    );
    await waitRuns();

    // Erros na página do campo.
    const bad = await created({ fieldLabel: "Mau", fieldType: "NUMBER", rules: { computeFormula: "1 / TAMANHO({pais})" } });
    await waitRuns();
    const preview = (await api().get(`/field-rules/COMPANY/custom:${bad.id}/preview`).set("Authorization", admin).expect(200)).body;
    expect(preview).toEqual(expect.objectContaining({ total: 2, invalid: 1, errors: [{ id: beta.id, error: expect.stringContaining("«Mau»: erro na fórmula de calcular") }] }));
    // Deixar de ser calculado: os valores ficam, sem os erros.
    await api().patch(`/custom-fields/${bad.id}`).set("Authorization", admin).send({ rules: {} }).expect(200);
    expect(await prisma().customFieldValue.count({ where: { customFieldId: bad.id, NOT: { computeError: null } } })).toBe(0);
  });

  it("tarefa noturna: só os calculados com HOJE() ou AGORA() (e os que dependem deles)", async () => {
    const company = (await api().post("/companies").set("Authorization", comercial).send({ name: "Acme" }).expect(201)).body;
    const days = await created({ fieldLabel: "Dias", fieldType: "NUMBER", rules: { computeFormula: "DIAS_ENTRE(DATA(2026; 1; 1); HOJE())" } });
    const weeks = await created({ fieldLabel: "Semanas", fieldType: "NUMBER", rules: { computeFormula: "ARREDONDAR({dias} / 7; 0)" } });
    const fixed = await created({ fieldLabel: "Fixo", fieldType: "NUMBER", rules: { computeFormula: "TAMANHO({nome})" } });
    await waitRuns();
    const stale = async (id: string) =>
      prisma().customFieldValue.update({ where: { customFieldId_entityId: { customFieldId: id, entityId: company.id } }, data: { valueNumber: -1 } });
    const today = (await valueOf(days.id, company.id))!.valueNumber;
    await Promise.all([stale(days.id), stale(weeks.id), stale(fixed.id)]);

    const outcome = await app.get(ComputedFieldsService).recomputeVolatile();
    expect(outcome.summary).toBe("Empresas: 1 registo(s), 1 mudaram");
    expect((await valueOf(days.id, company.id))?.valueNumber).toBe(today);
    expect((await valueOf(weeks.id, company.id))?.valueNumber).toBe(Math.round(today! / 7));
    expect((await valueOf(fixed.id, company.id))?.valueNumber).toBe(-1);
    // Sem calculados com a data de hoje: nada para fazer.
    await api().patch(`/custom-fields/${days.id}`).set("Authorization", admin).send({ rules: { computeFormula: "1" } }).expect(200);
    await waitRuns();
    expect(await app.get(ComputedFieldsService).recomputeVolatile()).toEqual({ idle: true });
  });
});
