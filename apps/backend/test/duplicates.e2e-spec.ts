import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { Role } from "@prisma/client";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { PermissionsService } from "../src/auth/permissions.service";
import { ComputedFieldsService } from "../src/field-rules/computed-fields.service";
import { FieldRulesService } from "../src/field-rules/field-rules.service";
import { MERGE_MAP } from "../src/duplicates/merge-map";

// Fase 9k2 (docs/plano-fase-9-extras.md): encontrar e juntar empresas, contactos e leads duplicados.
describe("Duplicados (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let adminId: string;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(PermissionsService).reload();
    await app.get(ModulesService).reload();
    await app.get(ComputedFieldsService).reload();
    await app.get(FieldRulesService).reload();
    const user = await createUser(prisma(), "ADMINISTRADOR", "Ana Admin");
    adminId = user.id;
    admin = await bearerFor(app, user);
  });

  afterAll(async () => {
    await app.close();
  });

  /** Datas de criação explícitas: a lista ordena por data e, no empate, pelo id (aleatório). */
  const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, n));
  const as = async (role: Role) => bearerFor(app, await createUser(prisma(), role));
  const groups = async (type: string, query: Record<string, string> = {}, auth = admin) => (await api().get(`/duplicates/${type}`).query(query).set("Authorization", auth).expect(200)).body;
  const merge = (type: string, body: Record<string, unknown>, auth = admin) => api().post(`/duplicates/${type}/merge`).set("Authorization", auth).send(body);

  /** Quantas linhas de cada tabela apontam para o id (as chaves estrangeiras do mapa da junção). */
  async function pointing(type: keyof typeof MERGE_MAP, id: string) {
    const out: Record<string, number> = {};
    for (const ref of MERGE_MAP[type].refs) {
      // A posição no mapa (Fase 10g1) não passa: tem o teste próprio na junção.
      if (ref.notMoved) continue;
      const [{ n }] = await prisma().$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM "${ref.table}" WHERE "${ref.column}" = $1`, id);
      out[`${ref.table}.${ref.column}`] = Number(n);
    }
    return out;
  }

  describe("empresas", () => {
    it("encontra pelo NIF, pelo nome sem a forma jurídica e pelo email; pesquisa; «não são duplicados» tira o grupo", async () => {
      const a = await prisma().company.create({ data: { name: "Gráfica São João", taxId: "509999990", createdAt: at(1) } });
      const b = await prisma().company.create({ data: { name: "GRAFICA SAO JOAO, LDA", email: "geral@sjoao.pt", createdAt: at(2) } });
      const c = await prisma().company.create({ data: { name: "Tipografia Nova", taxId: "PT 509 999 990", createdAt: at(3) } });
      const d = await prisma().company.create({ data: { name: "Papelaria Central", email: "Geral@SJoao.pt", createdAt: at(4) } });
      await prisma().company.create({ data: { name: "Sozinha", createdAt: at(5) } });
      await prisma().company.create({ data: { name: "Outra", createdAt: at(6) } });
      await prisma().company.create({ data: { name: "Outra Lda", createdAt: at(7) } });

      const list = await groups("companies");
      expect(list.total).toBe(2);
      const [first, second] = list.items;
      expect(first.records.map((r: { id: string }) => r.id)).toEqual([a.id, b.id, c.id, d.id]);
      expect(first.reasons.map((r: { label: string }) => r.label)).toEqual(["o mesmo NIF: 509999990", "o mesmo nome: Gráfica São João", "o mesmo email: geral@sjoao.pt"]);
      expect(second.records.map((r: { name: string }) => r.name)).toEqual(["Outra", "Outra Lda"]);
      expect((await groups("companies", { search: "papelaria" })).items).toHaveLength(1);
      expect((await groups("companies", { search: "nada disto" })).total).toBe(0);

      // Ignorar o grupo: todos os pares.
      const ids = second.records.map((r: { id: string }) => r.id);
      await api().post("/duplicates/companies/dismiss").set("Authorization", admin).send({ ids }).expect(200);
      expect((await groups("companies")).total).toBe(1);
      const audit = await prisma().auditEvent.findFirstOrThrow({ where: { action: "company.not_duplicates" } });
      expect(audit.metadata).toMatchObject({ ids });
      // Três de uma vez: todos os pares (o grupo desaparece); o mesmo id duas vezes não chega.
      expect((await api().post("/duplicates/companies/dismiss").set("Authorization", admin).send({ ids: [a.id, b.id, c.id, d.id] }).expect(200)).body).toEqual({ pairs: 6 });
      expect((await groups("companies")).total).toBe(0);
      await api().post("/duplicates/companies/dismiss").set("Authorization", admin).send({ ids: [a.id, a.id] }).expect(400);
    });

    it("junta: tudo o que apontava passa, nada fica órfão; campos escolhidos, observações juntas, personalizados, fornecedor", async () => {
      const owner = await createUser(prisma(), "COMERCIAL", "Carlos Comercial");
      const keep = await prisma().company.create({ data: { name: "Gráfica São João", taxId: "509999990", email: "geral@sjoao.pt", notes: "Cliente antigo", ownerId: owner.id } });
      const gone = await prisma().company.create({ data: { name: "Grafica S. Joao", taxId: "PT 509 999 990", email: "compras@sjoao.pt", phone: "210000000", notes: "Fornece papel", isSupplier: true } });
      const other = await prisma().company.create({ data: { name: "Outra" } });
      const id = gone.id;

      // Um registo em cada tabela que aponta para empresas.
      const contact = await prisma().contact.create({ data: { name: "Ana", companyId: id } });
      const pipeline = await prisma().workflow.create({ data: { name: "Vendas", entityType: "DEAL" } });
      const stage = await prisma().workflowStep.create({ data: { name: "Novo", order: 0, workflowId: pipeline.id } });
      await prisma().deal.create({ data: { title: "Negócio", pipelineId: pipeline.id, stageId: stage.id, ownerId: adminId, companyId: id } });
      await prisma().workItem.create({ data: { title: "Ligar", assigneeId: adminId, companyId: id } });
      const account = await prisma().emailAccount.create({ data: { email: "caixa@teste.local", imapHost: "i", imapPort: 993, smtpHost: "s", smtpPort: 465, username: "u", password: "x" } });
      await prisma().emailMessage.create({ data: { accountId: account.id, direction: "INBOUND", messageId: "<m1@t>", fromAddress: "a@b.pt", toAddresses: ["caixa@teste.local"], sentAt: new Date(), companyId: id } });
      await prisma().callRecord.create({ data: { externalId: "c1", direction: "INBOUND", fromNumber: "210000000", toNumber: "220000000", startedAt: new Date(), companyId: id } });
      await prisma().lead.create({ data: { name: "Lead convertida", status: "CONVERTIDO", companyId: id } });
      const p1 = await prisma().product.create({ data: { sku: "P1", name: "Papel" } });
      const p2 = await prisma().product.create({ data: { sku: "P2", name: "Toner" } });
      await prisma().productSupplier.create({ data: { productId: p1.id, companyId: keep.id } });
      await prisma().productSupplier.create({ data: { productId: p1.id, companyId: id, supplierSku: "SJ-1", costPrice: 2.5, preferredFor: p1.id } });
      await prisma().productSupplier.create({ data: { productId: p2.id, companyId: id, supplierSku: "SJ-2" } });
      await prisma().salesOrder.create({ data: { companyId: id } });
      await prisma().purchaseOrder.create({ data: { supplierId: id } });
      await prisma().proposal.create({ data: { title: "Proposta", companyId: id } });
      await prisma().equipment.create({ data: { companyId: id } });
      await prisma().contract.create({ data: { title: "Contrato", startDate: new Date("2026-01-01"), companyId: id } });
      await prisma().receivable.create({ data: { provider: "simulado", externalId: "r1", documentNumber: "FT 1", dueDate: new Date(), total: 10, openAmount: 10, companyId: id } });
      await prisma().supplierReturn.create({ data: { supplierId: id, reason: "Avariado" } });
      // Fase 10f2: um canal do chat ligado à empresa.
      await prisma().chatChannel.create({ data: { kind: "PUBLIC", name: "Canal da empresa", createdById: adminId, companyId: id } });
      const before = await pointing("companies", id);
      expect(Object.values(before).every((n) => n > 0)).toBe(true);

      // Polimórficas: timeline, personalizados, ligações externas, pares ignorados.
      await prisma().timelineEvent.create({ data: { entityType: "COMPANY", entityId: id, type: "NOTE", description: "Nota antiga", userId: adminId } });
      const setor = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", fieldLabel: "Setor", fieldType: "TEXT" }).expect(201)).body;
      const zona = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", fieldLabel: "Zona", fieldType: "TEXT" }).expect(201)).body;
      await prisma().customFieldValue.create({ data: { customFieldId: setor.id, entityType: "COMPANY", entityId: id, valueText: "Gráfico" } });
      await prisma().customFieldValue.createMany({
        data: [
          { customFieldId: zona.id, entityType: "COMPANY", entityId: keep.id, valueText: "Norte" },
          { customFieldId: zona.id, entityType: "COMPANY", entityId: id, valueText: "Sul" },
        ],
      });
      await prisma().externalLink.createMany({
        data: [
          { provider: "bitrix", entityType: "company", entityId: keep.id, externalId: "B1" },
          { provider: "bitrix", entityType: "company", entityId: id, externalId: "B2" },
          { provider: "loja", entityType: "company", entityId: id, externalId: "L2" },
        ],
      });
      // As posições no mapa (Fase 10g1): a do que fica mantém-se, a do outro apaga-se (não passa).
      await prisma().mapLocation.createMany({
        data: [
          { companyId: keep.id, addressKey: "k", status: "FOUND", latitude: 41, longitude: -8, source: "MANUAL" },
          { companyId: id, addressKey: "i", status: "FOUND", latitude: 38, longitude: -9, source: "MANUAL" },
        ],
      });
      const [x, y] = [id, other.id].sort();
      await prisma().duplicateDismissal.create({ data: { type: "COMPANY", aId: x, bId: y } });

      // Comparar: os campos lado a lado e o que está ligado a cada um.
      const cmp = (await api().get("/duplicates/companies/compare").query({ ids: `${keep.id},${id}` }).set("Authorization", admin).expect(200)).body;
      expect(cmp.records[1].linked).toEqual(expect.arrayContaining(["1 contacto", "2 produtos do fornecedor", "1 devolução ao fornecedor", "1 evento na timeline"]));
      expect(cmp.fields.find((f: { key: string }) => f.key === "ownerId")).toMatchObject({ differs: true, values: [{ id: keep.id, display: "Carlos Comercial" }, { id, display: null }] });
      expect(cmp.fields.find((f: { key: string }) => f.key === `custom:${zona.id}`)).toMatchObject({ label: "Zona", differs: true });

      // A regra do campo vale na junção (como na ficha).
      await api().put("/field-rules/COMPANY/name").set("Authorization", admin).send({ rules: { case: "UPPER" } }).expect(200);
      const res = await merge("companies", { targetId: keep.id, sourceIds: [id], values: { name: id, email: id, [`custom:${zona.id}`]: id } }).expect(200);
      expect(res.body).toMatchObject({ id: keep.id, removed: [id] });
      expect(cmp.records[1].linked.some((l: string) => l.includes("posição"))).toBe(false);
      expect(await prisma().mapLocation.findMany({ select: { companyId: true, latitude: true } })).toEqual([{ companyId: keep.id, latitude: 41 }]);

      expect(await prisma().company.findUnique({ where: { id } })).toBeNull();
      expect(Object.values(await pointing("companies", id)).every((n) => n === 0)).toBe(true);
      const after = await pointing("companies", keep.id);
      for (const [k, n] of Object.entries(before)) expect([k, after[k]]).toEqual([k, k === "ProductSupplier.companyId" ? 2 : n]);
      expect(await prisma().contact.findUniqueOrThrow({ where: { id: contact.id } })).toMatchObject({ companyId: keep.id });

      expect(await prisma().company.findUniqueOrThrow({ where: { id: keep.id } })).toMatchObject({
        name: "GRAFICA S. JOAO",
        taxId: "509999990",
        email: "compras@sjoao.pt",
        phone: "210000000",
        ownerId: owner.id,
        isSupplier: true,
        notes: "Cliente antigo\n\nFornece papel",
      });
      const supplied = await prisma().productSupplier.findMany({ where: { companyId: keep.id }, orderBy: { productId: "asc" } });
      expect(supplied.find((s) => s.productId === p1.id)).toMatchObject({ supplierSku: "SJ-1", preferredFor: p1.id });
      expect(supplied.find((s) => s.productId === p2.id)).toMatchObject({ supplierSku: "SJ-2" });

      const values = await prisma().customFieldValue.findMany({ where: { entityType: "COMPANY" }, orderBy: { valueText: "asc" } });
      expect(values.map((v) => [v.entityId, v.valueText])).toEqual([
        [keep.id, "Gráfico"],
        [keep.id, "Sul"],
      ]);
      expect((await prisma().externalLink.findMany({ orderBy: { provider: "asc" } })).map((l) => [l.provider, l.entityId, l.externalId])).toEqual([
        ["bitrix", keep.id, "B1"],
        ["loja", keep.id, "L2"],
      ]);
      expect(await prisma().duplicateDismissal.count()).toBe(0);

      const events = await prisma().timelineEvent.findMany({ where: { entityType: "COMPANY", entityId: keep.id }, orderBy: { createdAt: "asc" } });
      expect(events.map((e) => e.description)).toContain("Nota antiga");
      const merged = events.find((e) => e.type === "SYSTEM")!;
      expect(merged.description).toContain("Juntou-se «Grafica S. Joao» a este registo.");
      expect(merged.description).toContain("1 contacto");
      expect(merged.description).toContain("Valores que não ficaram: Nome comercial: Gráfica São João; Email: geral@sjoao.pt; Zona: Norte.");
      // O mesmo NIF escrito de outra maneira não é um valor que se perde.
      expect(merged.description).not.toContain("NIF:");

      const audit = await prisma().auditEvent.findFirstOrThrow({ where: { action: "company.merged" } });
      expect(audit).toMatchObject({ actorId: adminId, targetType: "company", targetId: keep.id });
      expect(audit.metadata).toMatchObject({ merged: [{ id, name: "Grafica S. Joao" }], moved: { "Contact.companyId": 1, "SupplierReturn.supplierId": 1 } });
    });

    it("o webhook diz o id que fica e os que desapareceram", async () => {
      const sub = (await api().post("/webhooks/subscriptions").set("Authorization", admin).send({ name: "n8n", url: "http://127.0.0.1:9/hook", events: ["company.merged"] }).expect(201)).body;
      const a = await prisma().company.create({ data: { name: "A" } });
      const b = await prisma().company.create({ data: { name: "A Lda" } });
      await merge("companies", { targetId: a.id, sourceIds: [b.id] }).expect(200);
      let delivery = null;
      for (let i = 0; i < 40 && !delivery; i++) {
        delivery = await prisma().webhookDelivery.findFirst({ where: { subscriptionId: sub.id } });
        if (!delivery) await new Promise((r) => setTimeout(r, 50));
      }
      expect(delivery).toMatchObject({ eventType: "company.merged" });
      expect(JSON.stringify(delivery!.payload)).toContain(`"company_id":"${a.id}"`);
      expect(JSON.stringify(delivery!.payload)).toContain(`"merged_ids":["${b.id}"]`);
    });

    it("os campos calculados recalculam-se no registo que fica", async () => {
      const size = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", fieldLabel: "Tamanho", fieldType: "NUMBER", rules: { computeFormula: "TAMANHO({nome})" } }).expect(201)).body;
      const zona = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", fieldLabel: "Zona", fieldType: "TEXT" }).expect(201)).body;
      const upper = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "COMPANY", fieldLabel: "Zona grande", fieldType: "TEXT", rules: { computeFormula: "MAIUSCULAS({zona})" } }).expect(201)).body;
      for (let i = 0; i < 200 && (await prisma().fieldRuleRun.count({ where: { status: "RUNNING" } })) > 0; i++) await new Promise((r) => setTimeout(r, 50));
      await app.get(ComputedFieldsService).reload();
      const a = await prisma().company.create({ data: { name: "AB" } });
      const b = await prisma().company.create({ data: { name: "AB Comercial Lda" } });
      await prisma().customFieldValue.create({ data: { customFieldId: zona.id, entityType: "COMPANY", entityId: b.id, valueText: "Sul" } });
      await merge("companies", { targetId: a.id, sourceIds: [b.id], values: { name: b.id } }).expect(200);
      expect((await prisma().customFieldValue.findMany({ where: { customFieldId: size.id } })).map((v) => [v.entityId, Number(v.valueNumber)])).toEqual([[a.id, 16]]);
      // O calculado que depende de um personalizado que veio do outro registo (sem mudar o nome).
      const c = await prisma().company.create({ data: { name: "C" } });
      const d = await prisma().company.create({ data: { name: "C Lda" } });
      await prisma().customFieldValue.create({ data: { customFieldId: zona.id, entityType: "COMPANY", entityId: d.id, valueText: "Norte" } });
      await merge("companies", { targetId: c.id, sourceIds: [d.id] }).expect(200);
      expect((await prisma().customFieldValue.findFirstOrThrow({ where: { customFieldId: upper.id, entityId: c.id } })).valueText).toBe("NORTE");
    });

    it("pedidos inválidos", async () => {
      const a = await prisma().company.create({ data: { name: "A" } });
      const b = await prisma().company.create({ data: { name: "B" } });
      const c = await prisma().company.create({ data: { name: "C" } });
      expect((await merge("companies", { targetId: a.id, sourceIds: [a.id] }).expect(400)).body.message).toBe("O registo que fica não pode estar também nos que desaparecem");
      expect((await merge("companies", { targetId: a.id, sourceIds: [b.id], values: { foo: a.id } }).expect(400)).body.message).toBe("Campo desconhecido: foo");
      expect((await merge("companies", { targetId: a.id, sourceIds: [b.id], values: { name: c.id } }).expect(400)).body.message).toBe("O valor de «name» tem de vir de um dos registos a juntar");
      await merge("companies", { targetId: a.id, sourceIds: ["00000000-0000-4000-8000-000000000000"] }).expect(404);
      await merge("companies", { targetId: a.id, sourceIds: [] }).expect(400);
      await api().get("/duplicates/companies/compare").query({ ids: a.id }).set("Authorization", admin).expect(400);
      await api().post("/duplicates/companies/dismiss").set("Authorization", admin).send({ ids: [a.id] }).expect(400);
      // Nada mudou.
      expect(await prisma().company.count()).toBe(3);
    });
  });

  describe("contactos", () => {
    it("pelo email, pelo telefone com o telemóvel e pelo nome na mesma empresa; junta contactos de empresas diferentes", async () => {
      const e1 = await prisma().company.create({ data: { name: "Empresa 1" } });
      const e2 = await prisma().company.create({ data: { name: "Empresa 2" } });
      const a = await prisma().contact.create({ data: { name: "Ana Silva", phone: "912345678", companyId: e1.id, createdAt: at(1) } });
      const b = await prisma().contact.create({ data: { name: "Ana M. Silva", mobilePhone: "+351 912 345 678", companyId: e2.id, isDecisionMaker: true, createdAt: at(2) } });
      const c = await prisma().contact.create({ data: { name: "ana silva", companyId: e1.id, createdAt: at(3) } });
      await prisma().contact.createMany({ data: [{ name: "Rui" }, { name: "Rui" }] });
      const list = await groups("contacts");
      expect(list.total).toBe(1);
      expect(list.items[0].records.map((r: { id: string }) => r.id)).toEqual([a.id, b.id, c.id]);

      const pipeline = await prisma().workflow.create({ data: { name: "Vendas", entityType: "DEAL" } });
      const stage = await prisma().workflowStep.create({ data: { name: "Novo", order: 0, workflowId: pipeline.id } });
      const deal = await prisma().deal.create({ data: { title: "Negócio", pipelineId: pipeline.id, stageId: stage.id, ownerId: adminId, companyId: e2.id, contactId: b.id } });
      await merge("contacts", { targetId: a.id, sourceIds: [b.id, c.id], values: { companyId: b.id } }).expect(200);
      expect(await prisma().contact.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ companyId: e2.id, mobilePhone: "+351 912 345 678", isDecisionMaker: false });
      // O negócio passa para o contacto que fica e mantém a sua empresa.
      expect(await prisma().deal.findUniqueOrThrow({ where: { id: deal.id } })).toMatchObject({ contactId: a.id, companyId: e2.id });
      expect(await prisma().contact.count({ where: { id: { in: [b.id, c.id] } } })).toBe(0);
      const ev = await prisma().timelineEvent.findFirstOrThrow({ where: { entityType: "CONTACT", entityId: a.id, type: "SYSTEM" } });
      expect(ev.description).toContain("Juntaram-se «Ana M. Silva», «ana silva» a este registo.");
      expect(ev.description).toContain("Empresa: Empresa 1");
      expect(ev.description).toContain("Decisor: Sim");
    });
  });

  describe("leads", () => {
    it("as convertidas ficam de fora; junta tarefas; o modo do módulo vale", async () => {
      const a = await prisma().lead.create({ data: { name: "Ana", email: "ana@x.pt", kind: "PERSON", createdAt: at(1) } });
      const b = await prisma().lead.create({ data: { name: "Ana Lda", email: "ANA@x.pt", kind: "COMPANY", companyName: "Ana Lda", createdAt: at(2) } });
      const conv = await prisma().lead.create({ data: { name: "Ana convertida", email: "ana@x.pt", status: "CONVERTIDO" } });
      const list = await groups("leads");
      expect(list.items[0].records.map((r: { id: string }) => r.id)).toEqual([a.id, b.id]);
      expect((await merge("leads", { targetId: a.id, sourceIds: [conv.id] }).expect(400)).body.message).toBe("As leads convertidas não se juntam (já são empresa, contacto e negócio)");

      await prisma().workItem.create({ data: { title: "Primeiro contacto", assigneeId: adminId, leadId: b.id } });
      const rule = await prisma().automationRule.create({ data: { name: "Regra", trigger: "lead.created", action: "create_task" } });
      await prisma().automationRun.create({ data: { ruleId: rule.id, entityType: "LEAD", entityId: b.id, trigger: "lead.created", outcome: "SUCCEEDED" } });
      await prisma().notification.create({ data: { userId: adminId, type: "AUTOMATION", title: "Lead nova", entityType: "LEAD", entityId: b.id } });
      await api().patch("/extensions/leads/settings").set("Authorization", admin).send({ mode: "COMPANY" }).expect(200);
      expect((await merge("leads", { targetId: a.id, sourceIds: [b.id] }).expect(400)).body.message).toContain("só para leads de empresa");
      await merge("leads", { targetId: a.id, sourceIds: [b.id], values: { kind: b.id } }).expect(200);
      expect(await prisma().lead.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ kind: "COMPANY", companyName: "Ana Lda" });
      expect(await prisma().workItem.count({ where: { leadId: a.id } })).toBe(1);
      expect(await prisma().automationRun.count({ where: { entityId: a.id } })).toBe(1);
      expect(await prisma().notification.count({ where: { entityId: a.id } })).toBe(1);
    });

    it("com o módulo das leads desligado, não há duplicados de leads", async () => {
      await api().patch("/modules/leads").set("Authorization", admin).send({ enabled: false }).expect(200);
      await api().get("/duplicates/leads").set("Authorization", admin).expect(404);
    });
  });

  it("permissões: ver com sessão; juntar e ignorar com a área de escrita de cada tipo", async () => {
    const a = await prisma().company.create({ data: { name: "A" } });
    const b = await prisma().company.create({ data: { name: "A Lda" } });
    const leitura = await as("LEITURA_APENAS");
    await groups("companies", {}, leitura);
    await merge("companies", { targetId: a.id, sourceIds: [b.id] }, leitura).expect(403);
    await api().post("/duplicates/companies/dismiss").set("Authorization", leitura).send({ ids: [a.id, b.id] }).expect(403);
    const financeiro = await as("FINANCEIRO");
    const c1 = await prisma().contact.create({ data: { name: "X", email: "x@x.pt" } });
    const c2 = await prisma().contact.create({ data: { name: "Y", email: "x@x.pt" } });
    await merge("contacts", { targetId: c1.id, sourceIds: [c2.id] }, financeiro).expect(403);
    await merge("companies", { targetId: a.id, sourceIds: [b.id] }, financeiro).expect(200);
  });
});
