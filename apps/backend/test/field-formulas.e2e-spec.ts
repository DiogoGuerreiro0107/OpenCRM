import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { FieldRulesService } from "../src/field-rules/field-rules.service";
import { ModulesService } from "../src/modules/modules.service";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";

// Fase F2a (docs/plano-fase-f-campos-formulas.md): fórmulas de transformar, valor por omissão e validar.
describe("Fórmulas dos campos (e2e)", () => {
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
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR", "Ana Admin"));
    comercial = await bearerFor(app, await createUser(prisma(), "COMERCIAL"));
  });

  afterAll(async () => {
    await app.close();
  });

  const setRules = (entityType: string, field: string, rules: Record<string, unknown>) =>
    api().put(`/field-rules/${entityType}/${encodeURIComponent(field)}`).set("Authorization", admin).send({ rules });
  const rules = async (entityType: string, field: string, body: Record<string, unknown>) => (await setRules(entityType, field, body).expect(200)).body;
  const createCompany = (body: Record<string, unknown>) => api().post("/companies").set("Authorization", comercial).send(body);
  const patchCompany = (id: string, body: Record<string, unknown>) => api().patch(`/companies/${id}`).set("Authorization", comercial).send(body);
  const waitRun = async (id: string) => {
    for (let i = 0; i < 100; i++) {
      const run = (await api().get(`/field-rules/runs/${id}`).set("Authorization", admin).expect(200)).body;
      if (run.status !== "RUNNING") return run;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("a aplicação das regras não acabou");
  };

  it("campos de base: as fórmulas validam-se com os campos da mesma tabela e o tipo do campo", async () => {
    const ctx = (await api().get("/field-rules/COMPANY/context?field=name").set("Authorization", admin).expect(200)).body;
    expect(ctx.self).toBe("nome");
    expect(ctx.fields.map((f: { ref: string }) => f.ref)).toEqual(["nome_fiscal", "nif", "telefone", "email", "website", "morada", "codigo_postal", "localidade", "pais", "observacoes"]);
    expect(ctx.fields[0]).toEqual({ ref: "nome_fiscal", label: "Nome fiscal", kind: "TEXT", source: "base" });
    await api().get("/field-rules/COMPANY/context?field=name").set("Authorization", comercial).expect(403);
    // Na tarefa, a assistência é outra tabela: as fórmulas dos campos da tarefa não a leem.
    const work = (await api().get("/field-rules/WORK_ITEM/context?field=title").set("Authorization", admin).expect(200)).body;
    expect(work.fields.map((f: { ref: string }) => f.ref)).not.toContain("assistencia_marca");

    expect((await setRules("COMPANY", "legalName", { transformFormula: "{nada} & VALOR" }).expect(400)).body.message).toBe(
      "Regras de «Nome fiscal»: Fórmula de transformar: O campo {nada} não existe (ou não se pode ler aqui) (na posição 1)",
    );
    expect((await setRules("COMPANY", "legalName", { transformFormula: "TAMANHO(VALOR)" }).expect(400)).body.message).toContain("A fórmula dá número e aqui precisa de texto");
    expect((await setRules("COMPANY", "legalName", { trim: true, transformFormula: "VALOR" }).expect(400)).body.message).toContain("usa uma ou outra");
    expect((await setRules("COMPANY", "name", { defaultFormula: '"x"' }).expect(400)).body.message).toContain("obrigatório de base");
    const saved = await rules("COMPANY", "legalName", { transformFormula: "NOME_EMPRESA(VALOR)" });
    expect(saved).toMatchObject({ ref: "nome_fiscal", rules: { transformFormula: "NOME_EMPRESA(VALOR)" } });
  });

  it("transformar, valor por omissão e validar ao gravar; validar só quando muda o campo ou um campo que a fórmula lê", async () => {
    // Uma empresa antiga, anterior à regra, com um código postal que a regra recusa.
    const old = (await createCompany({ name: "Antiga", country: "Portugal", postalCode: "123" }).expect(201)).body;

    await rules("COMPANY", "legalName", { transformFormula: "NOME_EMPRESA(VALOR)" });
    await rules("COMPANY", "notes", { defaultFormula: '"Criada a " & TEXTO(HOJE(); "dd/mm/aaaa") & " (" & {nome} & ")"' });
    await rules("COMPANY", "postalCode", {
      validateFormula: 'OU(VAZIO(VALOR); {pais} <> "Portugal"; CODIGO_POSTAL_VALIDO(VALOR))',
      validateMessage: "em Portugal, o código postal é 0000-000",
    });
    // Website vazio: faz-se a partir do nome (lido do registo guardado se não vier).
    await rules("COMPANY", "website", { transformFormula: 'SE(VAZIO(VALOR); "www." & MINUSCULAS(SUBSTITUIR({nome}; " "; "")) & ".pt"; URL(VALOR))' });

    const today = new Intl.DateTimeFormat("pt-PT", { timeZone: "Europe/Lisbon", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date());
    const acme = (await createCompany({ name: "Acme", legalName: "acme comércio lda", website: "" }).expect(201)).body;
    expect(acme).toMatchObject({ legalName: "Acme Comércio Lda.", website: "www.acme.pt", notes: `Criada a ${today} (Acme)` });
    // O valor por omissão só entra se o campo não vier.
    expect((await createCompany({ name: "Beta", notes: "minhas" }).expect(201)).body.notes).toBe("minhas");

    expect((await createCompany({ name: "Gama", country: "Portugal", postalCode: "123" }).expect(400)).body.message).toBe("«Código postal»: em Portugal, o código postal é 0000-000");
    const spain = (await createCompany({ name: "Delta", country: "Espanha", postalCode: "28001" }).expect(201)).body;
    // Muda só o país: a validação lê-o, corre, e o código postal guardado não serve.
    expect((await patchCompany(spain.id, { country: "Portugal" }).expect(400)).body.message).toBe("«Código postal»: em Portugal, o código postal é 0000-000");
    await patchCompany(spain.id, { country: "Portugal", postalCode: "1000-001" }).expect(200);
    // O registo antigo: alterar outra coisa (ou o código postal para o mesmo) não é travado pela regra nova.
    await patchCompany(old.id, { city: "Lisboa" }).expect(200);
    await patchCompany(old.id, { postalCode: "123", country: "Portugal" }).expect(200);
    expect((await patchCompany(old.id, { postalCode: "1234" }).expect(400)).body.message).toContain("em Portugal");

    // Website vazio numa alteração: a fórmula lê o nome guardado.
    expect((await patchCompany(acme.id, { website: "" }).expect(200)).body.website).toBe("www.acme.pt");
    expect((await patchCompany(acme.id, { website: "acme.com" }).expect(200)).body.website).toBe("https://acme.com");

    // Ao criar, a validação corre sempre (mesmo sem vir o campo nem os que ela lê); ao alterar outra coisa, não.
    await rules("COMPANY", "address", { validateFormula: "NAO(VAZIO(VALOR))", validateMessage: "a morada é obrigatória" });
    expect((await createCompany({ name: "Sem morada" }).expect(400)).body.message).toBe("«Morada»: a morada é obrigatória");
    await createCompany({ name: "Com morada", address: "Rua A" }).expect(201);
    await patchCompany(acme.id, { city: "Porto" }).expect(200);
  });

  it("uma fórmula que dá erro recusa a gravação; o resultado tem de ser do tipo do campo", async () => {
    await rules("LEAD", "companyName", { transformFormula: "VALOR & TEXTO(1 / TAMANHO({nif}))" });
    expect((await api().post("/leads").set("Authorization", comercial).send({ name: "Rui", companyName: "X" }).expect(400)).body.message).toBe(
      "«Empresa»: erro na fórmula de transformar — divisão por zero",
    );
    expect((await api().post("/leads").set("Authorization", comercial).send({ name: "Rui", companyName: "X", taxId: "1234" }).expect(201)).body.companyName).toBe("X0,25");
    // Os números inteiros: a fórmula tem de dar um inteiro.
    await rules("CONTRACT", "includedMono", { transformFormula: "VALOR / 3" });
    const company = await prisma().company.create({ data: { name: "C" } });
    await expect(prisma().contract.create({ data: { title: "T", companyId: company.id, startDate: new Date("2026-01-01"), includedMono: 10 } })).rejects.toThrow(
      "«Páginas incluídas a preto»: erro na fórmula de transformar — o campo só aceita números inteiros (usa ARREDONDAR)",
    );
    const contract = await prisma().contract.create({ data: { title: "T", companyId: company.id, startDate: new Date("2026-01-01"), includedMono: 9 } });
    expect(contract.includedMono).toBe(3);
  });

  it("updateMany: cada registo com o seu resultado (também numa transação); validações por registo", async () => {
    const a = await prisma().company.create({ data: { name: "Alfa Lda" } });
    const b = await prisma().company.create({ data: { name: "Beta SA" } });
    const c = await prisma().company.create({ data: { name: "Gama" } });
    await rules("COMPANY", "website", { transformFormula: '"www." & MINUSCULAS(SUBSTITUIR({nome}; " "; "")) & ".pt"' });
    const result = await prisma().company.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { website: "x" } });
    expect(result.count).toBe(2);
    const sites = await prisma().company.findMany({ where: { id: { in: [a.id, b.id, c.id] } }, orderBy: { name: "asc" } });
    expect(sites.map((s) => s.website)).toEqual(["www.alfalda.pt", "www.betasa.pt", null]);
    // Numa transação: as escritas por grupo ficam dentro dela (e desfazem-se com ela).
    await expect(
      prisma().$transaction(async (tx) => {
        await tx.company.updateMany({ where: { id: { in: [a.id, c.id] } }, data: { website: "y" } });
        throw new Error("desfaz");
      }),
    ).rejects.toThrow("desfaz");
    expect((await prisma().company.findUniqueOrThrow({ where: { id: c.id } })).website).toBeNull();
    // Nenhum registo: não falha.
    expect((await prisma().company.updateMany({ where: { name: "não existe" }, data: { website: "z" } })).count).toBe(0);

    await rules("COMPANY", "website", {});
    // A validação por fórmula também corre com o campo vazio (para «obrigatório se…»): aqui o vazio passa.
    await rules("COMPANY", "city", { validateFormula: 'OU(VAZIO(VALOR); {pais} <> "Narnia")', validateMessage: "não há cidades em Narnia" });
    await prisma().company.update({ where: { id: a.id }, data: { country: "Narnia" } });
    await expect(prisma().company.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { city: "Lisboa" } })).rejects.toThrow("«Localidade»: não há cidades em Narnia");
    expect(await prisma().company.count({ where: { city: "Lisboa" } })).toBe(0);
  });

  it("personalizados: leem os campos de base e os outros personalizados (com os valores que vêm); só quando muda; valores por omissão na ficha", async () => {
    const company = (await createCompany({ name: "Acme", taxId: "123456789" }).expect(201)).body;
    const create = async (body: Record<string, unknown>) => (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", ...body }).expect(201)).body;
    const volume = await create({ fieldLabel: "Volume mensal", fieldType: "NUMBER" });
    expect(volume.fieldName).toBe("volume_mensal");
    const code = await create({ fieldLabel: "Código", fieldType: "TEXT", rules: { transformFormula: '{nif} & "-" & TEXTO({volume_mensal}) & "-" & VALOR' } });
    const discount = await create({ fieldLabel: "Desconto", fieldType: "NUMBER", rules: { validateFormula: "VALOR <= {volume_mensal}", validateMessage: "não pode passar o volume" } });
    const review = await create({ fieldLabel: "Revisão", fieldType: "DATE", rules: { defaultFormula: "SOMAR_DIAS_UTEIS(DATA(2026; 12; 24); 1)" } });
    const fixed = await create({ fieldLabel: "Origem", fieldType: "TEXT", rules: { default: "site" } });
    expect((await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", fieldLabel: "X", fieldType: "TEXT", rules: { transformFormula: "{nada}" } }).expect(400)).body.message).toContain(
      "O campo {nada} não existe",
    );

    // Contexto: os de base, os personalizados, sem o próprio.
    const ctx = (await api().get(`/field-rules/COMPANY/context?field=custom:${code.id}`).set("Authorization", admin).expect(200)).body;
    expect(ctx.self).toBe("codigo");
    expect(ctx.fields.map((f: { ref: string }) => f.ref)).toEqual(expect.arrayContaining(["nome", "nif", "volume_mensal", "desconto", "revisao", "origem"]));
    expect(ctx.fields.map((f: { ref: string }) => f.ref)).not.toContain("codigo");
    expect((await api().get("/field-rules/COMPANY/context").set("Authorization", admin).expect(200)).body.self).toBeUndefined();

    // Valores por omissão para a ficha (fixos e por fórmula), só nos que não têm valor.
    const defaults = async () => (await api().get(`/custom-fields/defaults?entityType=COMPANY&entityId=${company.id}`).set("Authorization", comercial).expect(200)).body;
    expect(await defaults()).toEqual(expect.arrayContaining([{ customFieldId: review.id, value: "2026-12-28" }, { customFieldId: fixed.id, value: "site" }]));
    await api().get(`/custom-fields/defaults?entityType=COMPANY&entityId=x`).set("Authorization", comercial).expect(400);

    const save = (values: Record<string, unknown>) =>
      api()
        .post("/custom-fields/values")
        .set("Authorization", comercial)
        .send({ entityType: "COMPANY", entityId: company.id, values: Object.entries(values).map(([customFieldId, value]) => ({ customFieldId, value })) });
    // O volume vem na mesma gravação: o código lê-o.
    const saved = (await save({ [volume.id]: 50, [code.id]: "A", [discount.id]: 10, [fixed.id]: "site" }).expect(201)).body as { customFieldId: string; value: unknown }[];
    expect(saved.find((v) => v.customFieldId === code.id)?.value).toBe("123456789-50-A");
    expect((await defaults()).map((d: { customFieldId: string }) => d.customFieldId)).toEqual([review.id]);
    // Desconto acima do volume: recusa.
    expect((await save({ [discount.id]: 60 }).expect(400)).body.message).toBe("«Desconto»: não pode passar o volume");
    // Muda só o volume (o desconto vem igual): a validação do desconto lê-o e corre.
    expect((await save({ [volume.id]: 5, [discount.id]: 10 }).expect(400)).body.message).toBe("«Desconto»: não pode passar o volume");
    // Desconto guardado que já não cumpre (o volume baixou por outro caminho): gravar o mesmo passa.
    await prisma().customFieldValue.update({ where: { customFieldId_entityId: { customFieldId: volume.id, entityId: company.id } }, data: { valueNumber: 1 } });
    await save({ [discount.id]: 10 }).expect(201);
    // Um campo de base que a fórmula lê muda: o código passa a ler o novo NIF.
    await patchCompany(company.id, { taxId: "999999990" }).expect(200);
    expect(((await save({ [code.id]: "B" }).expect(201)).body as { customFieldId: string; value: unknown }[]).find((v) => v.customFieldId === code.id)?.value).toBe("999999990-1-B");
  });

  it("personalizados em uso não se apagam, nem mudam de tipo ou de nome; nomes sem colisão com os de base", async () => {
    const create = (body: Record<string, unknown>) => api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", ...body });
    const aux = (await create({ fieldLabel: "Auxiliar", fieldType: "TEXT" }).expect(201)).body;
    const user = (await create({ fieldLabel: "Usa", fieldType: "TEXT", rules: { transformFormula: "VALOR & {auxiliar}" } }).expect(201)).body;
    expect((await api().delete(`/custom-fields/${aux.id}`).set("Authorization", admin).expect(400)).body.message).toBe("Não é possível apagar «Auxiliar»: é lido pelas fórmulas de «Usa»");
    expect((await api().patch(`/custom-fields/${aux.id}`).set("Authorization", admin).send({ fieldType: "NUMBER" }).expect(400)).body.message).toContain("Não é possível mudar o tipo de «Auxiliar»");
    expect((await api().patch(`/custom-fields/${aux.id}`).set("Authorization", admin).send({ fieldName: "outro" }).expect(400)).body.message).toContain("Não é possível mudar o nome de «Auxiliar»");
    // O próprio campo pode mudar o rótulo; e deixa de estar em uso quando a fórmula sai.
    await api().patch(`/custom-fields/${aux.id}`).set("Authorization", admin).send({ fieldLabel: "Aux." }).expect(200);
    await api().patch(`/custom-fields/${user.id}`).set("Authorization", admin).send({ rules: {} }).expect(200);
    await api().delete(`/custom-fields/${aux.id}`).set("Authorization", admin).expect(200);

    // «Email» é um campo de base: o personalizado leva um sufixo; escrito à mão, recusa-se.
    expect((await create({ fieldLabel: "Email", fieldType: "EMAIL" }).expect(201)).body.fieldName).toBe("email_2");
    expect((await create({ fieldLabel: "Outro email", fieldName: "email", fieldType: "EMAIL" }).expect(400)).body.message).toBe("«email» é o nome de um campo de base: escolhe outro");
    expect((await create({ fieldLabel: "Email", fieldType: "EMAIL" }).expect(201)).body.fieldName).toBe("email_3");
    expect((await api().patch(`/custom-fields/${user.id}`).set("Authorization", admin).send({ fieldName: "nif" }).expect(400)).body.message).toContain("campo de base");
  });

  it("experimentar: fórmulas, valor por omissão e os campos de um registo (só o Administrador); pesquisar registos", async () => {
    const acme = (await createCompany({ name: "Acme", taxId: "123456789" }).expect(201)).body;
    await createCompany({ name: "Beta" }).expect(201);
    const tryIt = (body: Record<string, unknown>, auth = admin) => api().post("/field-rules/try").set("Authorization", auth).send({ entityType: "COMPANY", field: "legalName", ...body });

    expect((await tryIt({ rules: { transformFormula: 'MAIUSCULAS(VALOR) & " / " & {nif}' }, value: "x", entityId: acme.id }).expect(201)).body).toEqual({
      value: "X / 123456789",
      error: null,
      defaulted: false,
    });
    expect((await tryIt({ rules: { transformFormula: 'MAIUSCULAS(VALOR) & " / " & {nif}' }, value: "x" }, comercial).expect(201)).body.value).toBe("X / ");
    await tryIt({ rules: {}, value: "x", entityId: acme.id }, comercial).expect(403);
    await tryIt({ rules: {}, value: "x", entityId: "00000000-0000-0000-0000-000000000000" }).expect(404);
    expect((await tryIt({ rules: { defaultFormula: '"Sem nome fiscal: " & {nome}' }, value: "", entityId: acme.id }).expect(201)).body).toEqual({
      value: "Sem nome fiscal: Acme",
      error: null,
      defaulted: true,
    });
    expect((await tryIt({ rules: { transformFormula: "VALOR & TEXTO(1/0)" }, value: "x" }).expect(201)).body).toEqual({
      value: null,
      error: "«Nome fiscal»: erro na fórmula de transformar — divisão por zero",
      defaulted: false,
    });
    expect((await tryIt({ rules: { validateFormula: "TAMANHO(VALOR) > 3", validateMessage: "curto demais" }, value: "abc" }).expect(201)).body.error).toBe("«Nome fiscal»: curto demais");
    expect((await tryIt({ rules: { transformFormula: "{nada}" }, value: "x" }).expect(400)).body.message).toContain("O campo {nada} não existe");

    const found = (await api().get("/field-rules/COMPANY/records?search=acm").set("Authorization", admin).expect(200)).body;
    expect(found).toEqual([{ id: acme.id, label: "Acme" }]);
    expect((await api().get("/field-rules/COMPANY/records").set("Authorization", admin).expect(200)).body.map((r: { label: string }) => r.label)).toEqual(["Acme", "Beta"]);
    await api().get("/field-rules/COMPANY/records").set("Authorization", comercial).expect(403);
    const proposal = await prisma().proposal.create({ data: { title: "Impressoras", companyId: acme.id } });
    expect((await api().get(`/field-rules/PROPOSAL/records?search=${proposal.number}`).set("Authorization", admin).expect(200)).body).toEqual([
      { id: proposal.id, label: `Proposta n.º ${proposal.number} — Impressoras` },
    ]);
  });

  it("aplicar aos registos existentes com uma fórmula que lê outros campos (aplicada uma só vez)", async () => {
    const a = await prisma().company.create({ data: { name: "Alfa", city: "lisboa" } });
    const b = await prisma().company.create({ data: { name: "Beta", city: "porto" } });
    await prisma().company.create({ data: { name: "Sem cidade" } });
    await rules("COMPANY", "city", { transformFormula: 'INICIAIS(VALOR) & " (" & {nome} & ")"' });
    const preview = (await api().get("/field-rules/COMPANY/city/preview").set("Authorization", admin).expect(200)).body;
    expect(preview).toMatchObject({ total: 2, changed: 2, invalid: 0, transforms: true });
    expect(preview.examples).toEqual(expect.arrayContaining([{ id: a.id, before: "lisboa", after: "Lisboa (Alfa)" }]));
    const run = await waitRun((await api().post("/field-rules/COMPANY/city/apply").set("Authorization", admin).expect(201)).body.id);
    expect(run).toMatchObject({ status: "DONE", processed: 2, changed: 2, skipped: 0 });
    // A fórmula não é idempotente: aplicada uma só vez (a escrita não passa outra vez pelas regras).
    expect((await prisma().company.findUniqueOrThrow({ where: { id: b.id } })).city).toBe("Porto (Beta)");

    // Personalizado com fórmula que lê um campo de base; um registo cuja fórmula dá erro fica como está.
    const field = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", fieldLabel: "Sigla", fieldType: "TEXT" }).expect(201)).body;
    for (const [company, value] of [
      [a, "x"],
      [b, "y"],
    ] as const) {
      await prisma().customFieldValue.create({ data: { customFieldId: field.id, entityType: "COMPANY", entityId: company.id, valueText: value } });
    }
    await api()
      .patch(`/custom-fields/${field.id}`)
      .set("Authorization", admin)
      .send({ rules: { transformFormula: 'SE({nome} = "Beta"; TEXTO(1/0); MAIUSCULAS(ESQUERDA({nome}; 2)) & VALOR)' } })
      .expect(200);
    const customPreview = (await api().get(`/field-rules/COMPANY/${encodeURIComponent(`custom:${field.id}`)}/preview`).set("Authorization", admin).expect(200)).body;
    expect(customPreview).toMatchObject({ total: 2, changed: 1, invalid: 1 });
    const customRun = await waitRun((await api().post(`/field-rules/COMPANY/${encodeURIComponent(`custom:${field.id}`)}/apply`).set("Authorization", admin).expect(201)).body.id);
    expect(customRun).toMatchObject({ status: "DONE", processed: 2, changed: 1, skipped: 1 });
    const values = await prisma().customFieldValue.findMany({ where: { customFieldId: field.id }, orderBy: { valueText: "asc" } });
    expect(values.map((v) => v.valueText)).toEqual(["ALx", "y"]);
  });
});
