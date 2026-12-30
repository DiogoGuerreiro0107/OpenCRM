import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { CUSTOM_FIELD_ENTITY_TYPES, CustomFieldEntityType } from "../src/custom-fields/entity-registry";
import { FieldRulesService } from "../src/field-rules/field-rules.service";
import { ModulesService } from "../src/modules/modules.service";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";

// Fase F1 (docs/plano-fase-f-campos-formulas.md): regras dos campos de base e personalizados.
describe("Regras dos campos (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let comercial: string;
  let adminId: string;
  let companyId: string;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    await app.get(FieldRulesService).reload();
    const a = await createUser(prisma(), "ADMINISTRADOR", "Ana Admin");
    adminId = a.id;
    admin = await bearerFor(app, a);
    comercial = await bearerFor(app, await createUser(prisma(), "COMERCIAL"));
    companyId = (await prisma().company.create({ data: { name: "Gráfica São João" } })).id;
  });

  afterAll(async () => {
    await app.close();
  });

  const setRules = (entityType: string, field: string, rules: Record<string, unknown>, auth = admin) =>
    api().put(`/field-rules/${entityType}/${encodeURIComponent(field)}`).set("Authorization", auth).send({ rules });
  const rules = async (entityType: string, field: string, body: Record<string, unknown>) => (await setRules(entityType, field, body).expect(200)).body;
  const waitRun = async (id: string) => {
    for (let i = 0; i < 100; i++) {
      const run = (await api().get(`/field-rules/runs/${id}`).set("Authorization", admin).expect(200)).body;
      if (run.status !== "RUNNING") return run;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("a aplicação das regras não acabou");
  };

  it("regras dos campos de base: só o Administrador, validadas pelo tipo, recarregadas e na auditoria", async () => {
    const list = (await api().get("/field-rules/COMPANY").set("Authorization", admin).expect(200)).body as Array<{ key: string; kind: string; baseRequired: boolean; rules: object }>;
    expect(list.find((f) => f.key === "name")).toMatchObject({ kind: "TEXT", baseRequired: true, rules: {} });
    expect(list.map((f) => f.key)).toEqual(expect.arrayContaining(["taxId", "phone", "email", "website", "notes"]));
    await api().get("/field-rules/COMPANY").set("Authorization", comercial).expect(403);
    await setRules("COMPANY", "name", { case: "UPPER" }, comercial).expect(403);
    await api().get("/field-rules/NADA").set("Authorization", admin).expect(404);
    await setRules("COMPANY", "nada", { case: "UPPER" }).expect(404);

    expect((await setRules("COMPANY", "name", { decimals: 2 }).expect(400)).body.message).toBe("Regras de «Nome»: Regras que não se aplicam a este tipo de campo: decimals");
    expect((await setRules("COMPANY", "name", { default: "X" }).expect(400)).body.message).toContain("Um campo obrigatório de base não tem valor por omissão");
    expect((await setRules("CONTRACT", "fee", { decimals: 3 }).expect(400)).body.message).toContain("As casas decimais tem de ser um número inteiro de 0 a 2");

    expect(await rules("COMPANY", "name", { trim: true, case: "COMPANY", required: true })).toMatchObject({ key: "name", rules: { trim: true, case: "COMPANY" } });
    expect((await prisma().fieldSetting.findFirstOrThrow({ where: { entityType: "COMPANY", field: "name" } })).updatedById).toBe(adminId);
    const created = (await api().post("/companies").set("Authorization", comercial).send({ name: "  tintas & cia lda " }).expect(201)).body;
    expect(created.name).toBe("Tintas & Cia. Lda.");
    // Regras vazias: apaga a linha, e o campo volta ao comportamento de sempre.
    await rules("COMPANY", "name", {});
    expect(await prisma().fieldSetting.count()).toBe(0);
    expect((await api().post("/companies").set("Authorization", comercial).send({ name: "  tal e qual " }).expect(201)).body.name).toBe("  tal e qual ");

    const audit = await prisma().auditEvent.findMany({ where: { action: "field_rule.updated" }, orderBy: { createdAt: "asc" } });
    expect(audit).toHaveLength(2);
    expect(audit[0]).toMatchObject({ targetType: "field_rule", targetId: "name", actorId: adminId });
  });

  /**
   * Um registo de cada tipo, criado pela API, e o campo de texto em que se põe «MAIÚSCULAS» (num texto longo, que só
   * aceita «frases», «Maiúscula no início»).
   */
  const CASES: Record<CustomFieldEntityType, { field: string; sentences?: true; create: () => Promise<Record<string, unknown>>; read: (row: Record<string, unknown>) => Promise<unknown> }> = {
    COMPANY: {
      field: "name",
      create: async () => (await api().post("/companies").set("Authorization", admin).send({ name: "acme" }).expect(201)).body,
      read: async (r) => (await prisma().company.findUniqueOrThrow({ where: { id: r.id as string } })).name,
    },
    CONTACT: {
      field: "name",
      create: async () => (await api().post("/contacts").set("Authorization", admin).send({ name: "ana costa" }).expect(201)).body,
      read: async (r) => (await prisma().contact.findUniqueOrThrow({ where: { id: r.id as string } })).name,
    },
    LEAD: {
      field: "name",
      create: async () => (await api().post("/leads").set("Authorization", admin).send({ name: "rui lopes" }).expect(201)).body,
      read: async (r) => (await prisma().lead.findUniqueOrThrow({ where: { id: r.id as string } })).name,
    },
    DEAL: {
      field: "title",
      create: async () => {
        const pipeline = (await api().post("/pipelines").set("Authorization", admin).send({ name: "Vendas" }).expect(201)).body;
        return (await api().post("/deals").set("Authorization", admin).send({ title: "renting", pipelineId: pipeline.id, stageId: pipeline.stages[0].id, companyId }).expect(201)).body;
      },
      read: async (r) => (await prisma().deal.findUniqueOrThrow({ where: { id: r.id as string } })).title,
    },
    WORK_ITEM: {
      field: "title",
      create: async () => (await api().post("/tasks").set("Authorization", admin).send({ title: "ligar ao cliente" }).expect(201)).body,
      read: async (r) => (await prisma().workItem.findUniqueOrThrow({ where: { id: r.id as string } })).title,
    },
    PRODUCT: {
      field: "name",
      create: async () => (await api().post("/products").set("Authorization", admin).send({ sku: "TN-1", name: "toner preto", vatRate: 23 }).expect(201)).body,
      read: async (r) => (await prisma().product.findUniqueOrThrow({ where: { id: r.id as string } })).name,
    },
    ORDER: {
      field: "customerReference",
      create: async () => (await api().post("/orders").set("Authorization", admin).send({ companyId, customerReference: "enc-77" }).expect(201)).body,
      read: async (r) => (await prisma().salesOrder.findUniqueOrThrow({ where: { id: r.id as string } })).customerReference,
    },
    PROPOSAL: {
      field: "title",
      create: async () => (await api().post("/proposals").set("Authorization", admin).send({ title: "proposta de renting", companyId }).expect(201)).body,
      read: async (r) => (await prisma().proposal.findUniqueOrThrow({ where: { id: r.id as string } })).title,
    },
    EQUIPMENT: {
      field: "brand",
      create: async () => (await api().post("/equipment").set("Authorization", admin).send({ companyId, brand: "kyocera" }).expect(201)).body,
      read: async (r) => (await prisma().equipment.findUniqueOrThrow({ where: { id: r.id as string } })).brand,
    },
    CONTRACT: {
      field: "title",
      create: async () => (await api().post("/contracts").set("Authorization", admin).send({ companyId, title: "impressão gerida", startDate: "2026-01-01" }).expect(201)).body,
      read: async (r) => (await prisma().contract.findUniqueOrThrow({ where: { id: r.id as string } })).title,
    },
    // Os documentos em dívida vêm do programa de faturação (Fase 9g): no CRM escrevem-se as observações.
    RECEIVABLE: {
      field: "notes",
      sentences: true,
      create: async () => {
        const r = await prisma().receivable.create({ data: { provider: "simulado", externalId: "f1-1", documentNumber: "FT 1", dueDate: new Date("2026-01-31"), total: 10, openAmount: 10 } });
        return (await api().patch(`/receivables/${r.id}`).set("Authorization", admin).send({ notes: "pagará em parte" }).expect(200)).body;
      },
      read: async (r) => (await prisma().receivable.findUniqueOrThrow({ where: { id: r.id as string } })).notes,
    },
    // Devoluções (Fase 9j1): a devolução nasce de uma encomenda enviada; aqui muda-se o motivo pela API.
    CUSTOMER_RETURN: {
      field: "reason",
      sentences: true,
      create: async () => {
        const order = await prisma().salesOrder.create({ data: { companyId, status: "SHIPPED" } });
        const r = await prisma().customerReturn.create({ data: { orderId: order.id, reason: "x" } });
        return (await api().patch(`/returns/${r.id}`).set("Authorization", admin).send({ reason: "pagará em parte" }).expect(200)).body;
      },
      read: async (r) => (await prisma().customerReturn.findUniqueOrThrow({ where: { id: r.id as string } })).reason,
    },
    // Devoluções ao fornecedor (Fase 9j2): criada pela API, de um produto do stock.
    SUPPLIER_RETURN: {
      field: "reason",
      sentences: true,
      create: async () => {
        await prisma().company.update({ where: { id: companyId }, data: { isSupplier: true } });
        const product = await prisma().product.create({ data: { sku: "RMA-1", name: "Toner" } });
        return (
          await api()
            .post("/supplier-returns")
            .set("Authorization", admin)
            .send({ supplierId: companyId, reason: "pagará em parte", lines: [{ productId: product.id, quantity: 1 }] })
            .expect(201)
        ).body;
      },
      read: async (r) => (await prisma().supplierReturn.findUniqueOrThrow({ where: { id: r.id as string } })).reason,
    },
    // Pedidos de ausência (Fase 10d1): as observações de quem pede.
    LEAVE_REQUEST: {
      field: "note",
      sentences: true,
      create: async () => {
        const type = await prisma().leaveType.create({ data: { name: "Formação", unit: "WORKING_DAYS" } });
        return (
          await api()
            .post("/leave/requests")
            .set("Authorization", admin)
            .send({ typeId: type.id, startDate: "2031-03-03", endDate: "2031-03-07", note: "pagará em parte" })
            .expect(201)
        ).body;
      },
      read: async (r) => (await prisma().leaveRequest.findUniqueOrThrow({ where: { id: r.id as string } })).note,
    },
    // Correções do ponto (Fase 10e1): o motivo de quem pede.
    TIMECLOCK_CORRECTION: {
      field: "reason",
      sentences: true,
      create: async () =>
        (
          await api()
            .post("/timeclock/corrections")
            .set("Authorization", admin)
            .send({ kind: "IN", day: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), time: "09:00", reason: "pagará em parte" })
            .expect(201)
        ).body,
      read: async (r) => (await prisma().timeClockCorrection.findUniqueOrThrow({ where: { id: r.id as string } })).reason,
    },
    // Canais do chat (Fase 10f1): a descrição.
    CHAT_CHANNEL: {
      field: "description",
      sentences: true,
      create: async () => (await api().post("/chat/channels").set("Authorization", admin).send({ kind: "PUBLIC", name: "Geral", description: "pagará em parte" }).expect(201)).body,
      read: async (r) => (await prisma().chatChannel.findUniqueOrThrow({ where: { id: r.id as string } })).description,
    },
  };

  it("todos os tipos de registo: uma regra «MAIÚSCULAS» aplica-se ao criar pela API (o teste falha se faltar um tipo)", async () => {
    expect(Object.keys(CASES).sort()).toEqual([...CUSTOM_FIELD_ENTITY_TYPES].sort());
    for (const id of ["faturacao", "cobrancas", "devolucoes", "devolucoes-fornecedor", "ferias", "ponto", "chat"]) await api().patch(`/modules/${id}`).set("Authorization", admin).send({ enabled: true }).expect(200);
    for (const type of CUSTOM_FIELD_ENTITY_TYPES) {
      const c = CASES[type];
      await rules(type, c.field, { case: c.sentences ? "SENTENCES" : "UPPER" });
      const row = await c.create();
      const value = await c.read(row);
      if (c.sentences) expect({ type, value }).toEqual({ type, value: "Pagará em parte" });
      else expect({ type, value }).toEqual({ type, value: (value as string).toUpperCase() });
      expect({ type, upper: value !== (value as string).toLowerCase() }).toEqual({ type, upper: true });
    }
  });

  it("caminhos indiretos: conversão da lead, lead pela API pública e campo de outro modelo (assistência)", async () => {
    await rules("COMPANY", "name", { case: "COMPANY" });
    await rules("CONTACT", "email", { trim: true, lowercase: true });
    await rules("CONTACT", "phone", { phoneFormat: "INTERNATIONAL" });
    // Conversão da lead: a empresa e o contacto passam pelas regras.
    await api().post("/pipelines").set("Authorization", admin).send({ name: "Vendas" }).expect(201);
    const lead = (await api().post("/leads").set("Authorization", comercial).send({ name: "Rita Lopes", companyName: "tintas do norte lda", email: "Rita@Tintas.PT", phone: "912345678" }).expect(201)).body;
    const converted = (await api().post(`/leads/${lead.id}/convert`).set("Authorization", comercial).expect(201)).body;
    expect(converted.company).toMatchObject({ name: "Tintas do Norte Lda." });
    expect(converted.contact).toMatchObject({ email: "rita@tintas.pt", phone: "+351 912 345 678" });

    // API pública (chave de API): a lead que entra passa pelas mesmas regras.
    await rules("LEAD", "name", { case: "TITLE" });
    const key = (await api().post("/api-keys").set("Authorization", admin).send({ name: "Loja online", scopes: ["leads:write"], rateLimitPerMinute: 100 }).expect(201)).body.key as string;
    await api().post("/api/v1/leads").set({ Authorization: `Bearer ${key}`, "Idempotency-Key": "f1-lead-1" }).send({ name: "MARIA DA SILVA", email: "maria@exemplo.pt" }).expect(201);
    expect(await prisma().lead.findFirstOrThrow({ where: { email: "maria@exemplo.pt" } })).toMatchObject({ name: "Maria da Silva" });

    // Assistência: um campo do modelo ServiceCase, no tipo de registo das tarefas.
    await rules("WORK_ITEM", "serviceCase.brand", { case: "UPPER" });
    await rules("WORK_ITEM", "serviceCase.reportedProblem", { trim: true, case: "SENTENCES" });
    const sc = (await api().post("/service-cases").set("Authorization", admin).send({ reportedProblem: "  não imprime. faz barulho ", brand: "hp", companyId }).expect(201)).body;
    expect(sc).toMatchObject({ brand: "HP", reportedProblem: "Não imprime. Faz barulho" });
    expect(await prisma().serviceCase.findFirstOrThrow()).toMatchObject({ brand: "HP", reportedProblem: "Não imprime. Faz barulho" });
  });

  it("escritas de vários registos (createMany e updateMany) também passam pelas regras", async () => {
    await rules("CONTACT", "name", { case: "TITLE" });
    await prisma().contact.createMany({ data: [{ name: "ana lopes" }, { name: "RUI COSTA" }] });
    expect((await prisma().contact.findMany({ orderBy: { name: "asc" } })).map((c) => c.name)).toEqual(["Ana Lopes", "Rui Costa"]);
    await prisma().contact.updateMany({ where: { name: "Ana Lopes" }, data: { name: "ana maria lopes" } });
    expect(await prisma().contact.count({ where: { name: "Ana Maria Lopes" } })).toBe(1);
  });

  it("valida só quando o valor muda; obrigatório; valor por omissão; números e datas", async () => {
    const old = await prisma().company.create({ data: { name: "Antiga", taxId: "123" } }); // de antes da regra
    await rules("COMPANY", "taxId", { format: "NIF" });
    // Editar outro campo, reenviando o NIF antigo (como o formulário): passa.
    await api().patch(`/companies/${old.id}`).set("Authorization", comercial).send({ name: "Antiga SA", taxId: "123" }).expect(200);
    // Mudar o NIF para outro inválido: recusa. Para um válido: normaliza.
    expect((await api().patch(`/companies/${old.id}`).set("Authorization", comercial).send({ taxId: "124" }).expect(400)).body.message).toBe("«NIF»: não é um NIF válido");
    expect((await api().patch(`/companies/${old.id}`).set("Authorization", comercial).send({ taxId: "PT 501 964 843" }).expect(200)).body.taxId).toBe("501964843");
    // Ao criar, um NIF inválido recusa-se, e nada se grava.
    const before = await prisma().company.count();
    await api().post("/companies").set("Authorization", comercial).send({ name: "Nova", taxId: "999" }).expect(400);
    expect(await prisma().company.count()).toBe(before);

    // Obrigatório e valor por omissão (campos opcionais de base).
    await rules("COMPANY", "phone", { required: true });
    expect((await api().post("/companies").set("Authorization", comercial).send({ name: "Sem telefone" }).expect(400)).body.message).toBe("«Telefone»: é obrigatório");
    await api().patch(`/companies/${old.id}`).set("Authorization", comercial).send({ phone: "" }).expect(200); // já estava vazio: passa
    await rules("COMPANY", "phone", {});
    await rules("COMPANY", "country", { default: "Portugal" });
    expect((await api().post("/companies").set("Authorization", comercial).send({ name: "Com país" }).expect(201)).body.country).toBe("Portugal");
    expect((await api().post("/companies").set("Authorization", comercial).send({ name: "Com outro país", country: "Espanha" }).expect(201)).body.country).toBe("Espanha");

    // Números: Float (negócio), Decimal (contrato) e mínimo.
    await rules("CONTRACT", "fee", { multiple: 0.05, roundMode: "UP", min: 10 });
    const contract = (await api().post("/contracts").set("Authorization", admin).send({ companyId, title: "Renting", startDate: "2026-01-01", fee: 12.31 }).expect(201)).body;
    expect(Number((await prisma().contract.findUniqueOrThrow({ where: { id: contract.id } })).fee)).toBe(12.35);
    expect((await api().patch(`/contracts/${contract.id}`).set("Authorization", admin).send({ fee: 9 }).expect(400)).body.message).toBe("«Mensalidade»: tem de ser pelo menos 10");

    // Data e hora: arredondar e só dias úteis (14/12/2026 é segunda; 19/12 sábado).
    await rules("WORK_ITEM", "dueDate", { roundMinutes: 15, weekdaysOnly: true });
    const task = (await api().post("/tasks").set("Authorization", comercial).send({ title: "Visita", dueDate: "2026-12-14T10:07:00.000Z" }).expect(201)).body;
    expect(new Date(task.dueDate).toISOString()).toBe("2026-12-14T10:00:00.000Z");
    expect((await api().post("/tasks").set("Authorization", comercial).send({ title: "Sábado", dueDate: "2026-12-19T10:00:00.000Z" }).expect(400)).body.message).toBe(
      "«Prazo»: tem de ser num dia útil (segunda a sexta)",
    );
  });

  it("campos personalizados: regras ao gravar o campo e os valores, validação só quando muda", async () => {
    const create = (body: Record<string, unknown>) => api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", fieldLabel: "IBAN", fieldType: "TEXT", ...body });
    expect((await create({ rules: { decimals: 2 } }).expect(400)).body.message).toContain("Regras do campo:");
    expect((await create({ rules: { required: true } }).expect(400)).body.message).toBe("«Obrigatório» é uma propriedade do campo, não uma regra");
    const field = (await create({ rules: { format: "IBAN" } }).expect(201)).body;
    expect(field.rules).toEqual({ format: "IBAN" });
    const save = (value: unknown, auth = comercial) =>
      api().post("/custom-fields/values").set("Authorization", auth).send({ entityType: "COMPANY", entityId: companyId, values: [{ customFieldId: field.id, value }] });
    expect((await save("pt50000201231234567890154").expect(201)).body).toEqual([{ customFieldId: field.id, value: "PT50 0002 0123 1234 5678 9015 4" }]);
    expect((await save("PT50 0002 0123 1234 5678 9015 5").expect(400)).body.message).toBe("«IBAN»: não é um IBAN válido");
    // Um valor antigo inválido (de antes da regra) pode voltar a gravar-se tal como está.
    await prisma().customFieldValue.updateMany({ where: { customFieldId: field.id }, data: { valueText: "antigo" } });
    await save("antigo").expect(201);
    // As regras acompanham o tipo e as opções: uma lista com um valor por omissão que deixa de ser opção, recusa.
    const list = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", fieldLabel: "Setor", fieldType: "SELECT", options: ["Saúde", "Ensino"], rules: { default: "Saúde" } }).expect(201)).body;
    expect((await api().patch(`/custom-fields/${list.id}`).set("Authorization", admin).send({ options: ["Ensino"] }).expect(400)).body.message).toBe(
      "Regras do campo: O valor por omissão não é uma das opções",
    );
    // Experimentar: com as regras que vêm (não grava nada).
    expect((await api().post("/field-rules/try").set("Authorization", comercial).send({ entityType: "COMPANY", field: `custom:${field.id}`, value: "pt50 0002 0123 1234 5678 9015 4" }).expect(201)).body).toEqual({
      value: "PT50 0002 0123 1234 5678 9015 4",
      error: null,
      defaulted: false,
    });
    expect((await api().post("/field-rules/try").set("Authorization", comercial).send({ entityType: "COMPANY", field: "name", rules: { case: "TITLE" }, value: "ANA DA SILVA" }).expect(201)).body).toEqual({
      value: "Ana da Silva",
      error: null,
      defaulted: false,
    });
    expect((await api().post("/field-rules/try").set("Authorization", comercial).send({ entityType: "COMPANY", field: "taxId", rules: { format: "NIF" }, value: "1" }).expect(201)).body.error).toBe("«NIF»: não é um NIF válido");
  });

  it("aplicar aos registos existentes: pré-visualizar, aplicar em segundo plano, escrita condicional, uma de cada vez", async () => {
    for (const name of ["ana costa", "RUI LOPES", "Já Está Bem"]) await prisma().contact.create({ data: { name } });
    await prisma().contact.create({ data: { name: "x", email: "a@b.pt" } });
    await rules("CONTACT", "name", { case: "TITLE" });
    const preview = (await api().get("/field-rules/CONTACT/name/preview").set("Authorization", admin).expect(200)).body;
    expect(preview).toMatchObject({ total: 4, changed: 3, invalid: 0, transforms: true });
    expect(preview.examples.map((e: { before: string; after: string }) => `${e.before} → ${e.after}`).sort()).toEqual(["RUI LOPES → Rui Lopes", "ana costa → Ana Costa", "x → X"]);
    await api().get("/field-rules/CONTACT/name/preview").set("Authorization", comercial).expect(403);

    const run = (await api().post("/field-rules/CONTACT/name/apply").set("Authorization", admin).expect(201)).body;
    expect(run).toMatchObject({ status: "RUNNING", field: "name", startedById: adminId });
    const done = await waitRun(run.id);
    expect(done).toMatchObject({ status: "DONE", total: 4, processed: 4, changed: 3, skipped: 0 });
    expect((await prisma().contact.findMany({ orderBy: { name: "asc" } })).map((c) => c.name)).toEqual(["Ana Costa", "Já Está Bem", "Rui Lopes", "X"]);
    expect(await prisma().auditEvent.count({ where: { action: "field_rule.applied", targetId: "name" } })).toBe(1);
    expect((await api().get("/field-rules/runs?entityType=CONTACT&field=name").set("Authorization", admin).expect(200)).body).toHaveLength(1);

    // Só validações: não há o que aplicar.
    await rules("CONTACT", "email", { blockedDomains: ["b.pt"] });
    expect((await api().post("/field-rules/CONTACT/email/apply").set("Authorization", admin).expect(400)).body.message).toBe("Estas regras não transformam nada: não há o que aplicar");
    // Uma de cada vez por campo (índice único parcial), e uma a meio quando o servidor reinicia fica interrompida.
    await prisma().fieldRuleRun.create({ data: { entityType: "CONTACT", field: "name", startedById: adminId } });
    expect((await api().post("/field-rules/CONTACT/name/apply").set("Authorization", admin).expect(409)).body.message).toBe("Estas regras já se estão a aplicar a este campo");
    await app.get(FieldRulesService).onModuleInit();
    expect(await prisma().fieldRuleRun.findFirstOrThrow({ where: { status: "INTERRUPTED" } })).toMatchObject({ error: "O servidor reiniciou a meio" });
  });

  it("aplicar: um valor que mudou entretanto ou que não cumpre as validações fica como está; campos personalizados", async () => {
    await prisma().company.update({ where: { id: companyId }, data: { taxId: "pt501964843" } });
    // Muda de formato mas não é um NIF válido (o dígito de controlo): não conta como «muda» e fica como está.
    const bad = await prisma().company.create({ data: { name: "B", taxId: "PT 123 456 788" } });
    await rules("COMPANY", "taxId", { format: "NIF" });
    const preview = (await api().get("/field-rules/COMPANY/taxId/preview").set("Authorization", admin).expect(200)).body;
    expect(preview).toMatchObject({ total: 2, changed: 1, invalid: 1 });
    const done = await waitRun((await api().post("/field-rules/COMPANY/taxId/apply").set("Authorization", admin).expect(201)).body.id);
    expect(done).toMatchObject({ status: "DONE", processed: 2, changed: 1, skipped: 1 });
    expect((await prisma().company.findUniqueOrThrow({ where: { id: companyId } })).taxId).toBe("501964843");
    expect((await prisma().company.findUniqueOrThrow({ where: { id: bad.id } })).taxId).toBe("PT 123 456 788");

    // Escrita condicional: um valor lido que entretanto mudou não se escreve por cima.
    await rules("COMPANY", "name", { case: "UPPER" });
    const service = app.get(FieldRulesService) as unknown as { target(e: string, k: string): Promise<unknown>; write(t: unknown, row: { id: string; value: unknown }, after: unknown): Promise<boolean> };
    const target = await service.target("COMPANY", "name");
    expect(await service.write(target, { id: bad.id, value: "b antigo" }, "B ANTIGO")).toBe(false);
    expect((await prisma().company.findUniqueOrThrow({ where: { id: bad.id } })).name).toBe("B");
    expect(await service.write(target, { id: bad.id, value: "B" }, "B!")).toBe(true);

    // Campo personalizado: arredonda os números guardados.
    const field = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", fieldLabel: "Volume", fieldType: "NUMBER" }).expect(201)).body;
    await prisma().customFieldValue.create({ data: { customFieldId: field.id, entityType: "COMPANY", entityId: companyId, valueNumber: 1234 } });
    await api().patch(`/custom-fields/${field.id}`).set("Authorization", admin).send({ rules: { multiple: 100 } }).expect(200);
    const key = `custom:${field.id}`;
    expect((await api().get(`/field-rules/COMPANY/${encodeURIComponent(key)}/preview`).set("Authorization", admin).expect(200)).body).toMatchObject({ total: 1, changed: 1 });
    const run = await waitRun((await api().post(`/field-rules/COMPANY/${encodeURIComponent(key)}/apply`).set("Authorization", admin).expect(201)).body.id);
    expect(run).toMatchObject({ status: "DONE", changed: 1, customFieldId: field.id });
    expect((await prisma().customFieldValue.findFirstOrThrow({ where: { customFieldId: field.id } })).valueNumber).toBe(1200);
    // Personalizado com um valor que, transformado, não cumpre as validações: fica como está.
    const nif = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", fieldLabel: "NIF do grupo", fieldType: "TEXT" }).expect(201)).body;
    await prisma().customFieldValue.create({ data: { customFieldId: nif.id, entityType: "COMPANY", entityId: companyId, valueText: "PT 123 456 788" } });
    await prisma().customFieldValue.create({ data: { customFieldId: nif.id, entityType: "COMPANY", entityId: bad.id, valueText: "pt501964843" } });
    await api().patch(`/custom-fields/${nif.id}`).set("Authorization", admin).send({ rules: { format: "NIF" } }).expect(200);
    const nifKey = encodeURIComponent(`custom:${nif.id}`);
    const nifRun = await waitRun((await api().post(`/field-rules/COMPANY/${nifKey}/apply`).set("Authorization", admin).expect(201)).body.id);
    expect(nifRun).toMatchObject({ status: "DONE", processed: 2, changed: 1, skipped: 1 });
    expect((await prisma().customFieldValue.findMany({ where: { customFieldId: nif.id }, orderBy: { valueText: "asc" } })).map((v) => v.valueText)).toEqual(["501964843", "PT 123 456 788"]);
    // Outro tipo de registo, ou um campo que não existe: 404.
    await api().get(`/field-rules/CONTACT/${encodeURIComponent(key)}/preview`).set("Authorization", admin).expect(404);
    await api().get("/field-rules/COMPANY/custom:nada/preview").set("Authorization", admin).expect(404);
  });

  it("módulo desligado: o tipo de registo dele não aparece", async () => {
    await api().patch("/modules/contratos").set("Authorization", admin).send({ enabled: false }).expect(200);
    await api().get("/field-rules/CONTRACT").set("Authorization", admin).expect(404);
    await setRules("CONTRACT", "title", { case: "UPPER" }).expect(404);
  });
});
