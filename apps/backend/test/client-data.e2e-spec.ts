import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { ComputedFieldsService } from "../src/field-rules/computed-fields.service";

// Fase 10c2 (docs/plano-fase-10-modulos-adicionais.md): exportar e anonimizar contactos e leads; prazos de conservação.
describe("Dados pessoais dos clientes e conservação (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let comercial: string;
  let adminId: string;
  let accountId: string;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await prisma().moduleSetting.deleteMany();
    await prisma().retentionSetting.deleteMany();
    await app.get(ModulesService).reload();
    await app.get(ComputedFieldsService).reload();
    const a = await createUser(prisma(), "ADMINISTRADOR", "Ana Admin");
    adminId = a.id;
    admin = await bearerFor(app, a);
    comercial = await bearerFor(app, await createUser(prisma(), "COMERCIAL", "Carla Comercial"));
    accountId = (await prisma().emailAccount.create({ data: { email: "caixa@teste.local", imapHost: "i", imapPort: 993, smtpHost: "s", smtpPort: 465, username: "u", password: "x" } })).id;
  });

  afterAll(async () => {
    await prisma().moduleSetting.deleteMany();
    await prisma().retentionSetting.deleteMany();
    await app.close();
  });

  const DAY = 86_400_000;
  const ago = (days: number) => new Date(Date.now() - days * DAY);
  let seq = 0;

  const email = (data: { contactId?: string; sentAt?: Date; subject?: string; attachment?: string }) =>
    prisma().emailMessage.create({
      data: {
        accountId,
        direction: "INBOUND",
        messageId: `<m${++seq}@teste>`,
        fromAddress: "joao@cliente.pt",
        fromName: "João Cliente",
        toAddresses: ["caixa@teste.local"],
        subject: data.subject ?? "Pedido de orçamento",
        textBody: "Olá, sou o João.",
        htmlBody: "<p>Olá, sou o João.</p>",
        contactId: data.contactId,
        sentAt: data.sentAt ?? new Date(),
        ...(data.attachment ? { attachments: { create: { filename: "cc.pdf", mimeType: "application/pdf", size: 10, storageKey: data.attachment } } } : {}),
      },
    });

  const call = (data: { contactId?: string; startedAt?: Date }) =>
    prisma().callRecord.create({
      data: { externalId: `c${++seq}`, direction: "INBOUND", fromNumber: "912345678", toNumber: "100", duration: 30, recordingUrl: "https://gravacoes/1.mp3", contactId: data.contactId, startedAt: data.startedAt ?? new Date() },
    });

  /** O João (contacto), a lead de onde veio, e tudo o que aponta para eles. */
  async function joao() {
    const p = prisma();
    const company = await p.company.create({ data: { name: "Cliente Lda" } });
    const contact = await p.contact.create({
      data: { name: "João Cliente", email: "joao@cliente.pt", phone: "212345678", mobilePhone: "912345678", jobTitle: "Diretor", department: "Compras", notes: "Prefere manhãs", preferredChannel: "EMAIL", isDecisionMaker: true, marketingConsent: true, companyId: company.id, ownerId: adminId },
    });
    const lead = await p.lead.create({ data: { name: "João Cliente", email: "joao@cliente.pt", phone: "912345678", taxId: "123456789", jobTitle: "Diretor", notes: "Veio da feira", status: "CONVERTIDO", contactId: contact.id } });
    const contactMail = await email({ contactId: contact.id, attachment: "caixa/1/cc.pdf" });
    const leadMail = await email({ subject: "Primeiro contacto" });
    await p.emailIntake.create({ data: { messageId: leadMail.id, status: "CREATED", leadId: lead.id, actorId: adminId } });
    const otherMail = await email({ subject: "De outra pessoa" });
    const contactCall = await call({ contactId: contact.id });
    await p.timelineEvent.create({ data: { entityType: "CONTACT", entityId: contact.id, userId: adminId, type: "NOTE", title: "Nota", description: "Ligou o João" } });
    await p.timelineEvent.create({ data: { entityType: "LEAD", entityId: lead.id, userId: adminId, type: "NOTE", description: "Lead do João" } });
    await p.timelineEvent.create({ data: { entityType: "COMPANY", entityId: company.id, userId: adminId, type: "NOTE", description: "Da empresa" } });
    await p.notification.create({ data: { userId: adminId, type: "AUTOMATION", title: "Ligar ao João", entityType: "CONTACT", entityId: contact.id } });
    await p.notification.create({ data: { userId: adminId, type: "AUTOMATION", title: "Lead do João", entityType: "LEAD", entityId: lead.id } });
    const pipeline = await p.workflow.create({ data: { name: "Vendas", entityType: "DEAL" } });
    const stage = await p.workflowStep.create({ data: { name: "Novo", order: 0, workflowId: pipeline.id } });
    const deal = await p.deal.create({ data: { title: "Impressoras", pipelineId: pipeline.id, stageId: stage.id, ownerId: adminId, companyId: company.id, contactId: contact.id } });
    const task = await p.workItem.create({ data: { title: "Ligar ao João", assigneeId: adminId, contactId: contact.id } });
    const leadTask = await p.workItem.create({ data: { title: "Primeiro contacto", assigneeId: adminId, leadId: lead.id } });
    const equipment = await p.equipment.create({ data: { companyId: company.id, contactId: contact.id } });
    return { company, contact, lead, contactMail, leadMail, otherMail, contactCall, deal, task, leadTask, equipment };
  }

  async function customFields() {
    const cargo = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "CONTACT", fieldLabel: "Hobby", fieldType: "TEXT" }).expect(201)).body;
    const size = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "CONTACT", fieldLabel: "Tamanho", fieldType: "NUMBER", rules: { computeFormula: "TAMANHO({nome})" } }).expect(201)).body;
    const origem = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "LEAD", fieldLabel: "Feira", fieldType: "TEXT" }).expect(201)).body;
    for (let i = 0; i < 200 && (await prisma().fieldRuleRun.count({ where: { status: "RUNNING" } })) > 0; i++) await new Promise((r) => setTimeout(r, 50));
    await app.get(ComputedFieldsService).reload();
    return { cargo, size, origem };
  }

  describe("exportar", () => {
    it("o contacto e a lead, com emails, chamadas, timeline e o que está ligado; só o Administrador", async () => {
      const j = await joao();
      const f = await customFields();
      await prisma().customFieldValue.create({ data: { customFieldId: f.cargo.id, entityType: "CONTACT", entityId: j.contact.id, valueText: "Pesca" } });
      await prisma().customFieldValue.create({ data: { customFieldId: f.origem.id, entityType: "LEAD", entityId: j.lead.id, valueText: "Feira de Lisboa" } });
      // Uma chamada de outra pessoa não entra.
      await call({});

      const c = (await api().get(`/contacts/${j.contact.id}/personal-data`).set("Authorization", admin).expect(200)).body;
      expect(Object.keys(c).sort()).toEqual(["calls", "contact", "customFields", "emails", "exportedAt", "leads", "linked", "serviceRequestMessages", "timeline"]);
      expect(c.contact).toMatchObject({ id: j.contact.id, name: "João Cliente", email: "joao@cliente.pt", mobilePhone: "912345678", notes: "Prefere manhãs", company: { name: "Cliente Lda" }, owner: { name: "Ana Admin" }, anonymizedAt: null });
      expect(c.contact.searchText).toBeUndefined();
      // O calculado também (TAMANHO do nome).
      expect(c.customFields).toEqual([
        { label: "Hobby", value: "Pesca" },
        { label: "Tamanho", value: "João Cliente".length },
      ]);
      expect(c.leads.map((l: { id: string }) => l.id)).toEqual([j.lead.id]);
      expect(c.emails).toHaveLength(1);
      expect(c.emails[0]).toMatchObject({ id: j.contactMail.id, fromAddress: "joao@cliente.pt", subject: "Pedido de orçamento", textBody: "Olá, sou o João.", attachments: [{ filename: "cc.pdf", mimeType: "application/pdf", size: 10 }] });
      expect(c.calls).toEqual([expect.objectContaining({ id: j.contactCall.id, fromNumber: "912345678", recordingUrl: "https://gravacoes/1.mp3" })]);
      expect(c.timeline).toEqual([expect.objectContaining({ type: "NOTE", description: "Ligou o João", by: "Ana Admin" })]);
      expect(c.linked).toEqual({
        Negócios: [{ id: j.deal.id, title: "Impressoras" }],
        "Tarefas e assistências": [{ id: j.task.id, title: "Ligar ao João" }],
        Equipamentos: [{ id: j.equipment.id, title: String(j.equipment.number) }],
      });

      const l = (await api().get(`/leads/${j.lead.id}/personal-data`).set("Authorization", admin).expect(200)).body;
      expect(Object.keys(l).sort()).toEqual(["customFields", "emails", "exportedAt", "lead", "linked", "timeline"]);
      expect(l.lead).toMatchObject({ id: j.lead.id, taxId: "123456789", contact: { id: j.contact.id } });
      expect(l.lead.searchText).toBeUndefined();
      expect(l.lead.nextActionSort).toBeUndefined();
      expect(l.customFields).toEqual([{ label: "Feira", value: "Feira de Lisboa" }]);
      expect(l.emails.map((e: { id: string }) => e.id)).toEqual([j.leadMail.id]);
      expect(l.timeline).toEqual([expect.objectContaining({ description: "Lead do João" })]);
      expect(l.linked).toEqual({ "Tarefas e assistências": [{ id: j.leadTask.id, title: "Primeiro contacto" }] });

      const audit = await prisma().auditEvent.findMany({ where: { action: { endsWith: "personal_data_exported" } }, orderBy: { createdAt: "asc" } });
      expect(audit.map((a) => [a.action, a.targetType, a.targetId, a.actorId])).toEqual([
        ["contact.personal_data_exported", "contact", j.contact.id, adminId],
        ["lead.personal_data_exported", "lead", j.lead.id, adminId],
      ]);

      await api().get(`/contacts/${j.contact.id}/personal-data`).set("Authorization", comercial).expect(403);
      await api().get(`/leads/${j.lead.id}/personal-data`).set("Authorization", comercial).expect(403);
      await api().get("/contacts/00000000-0000-4000-8000-000000000000/personal-data").set("Authorization", admin).expect(404);
      await api().get("/leads/00000000-0000-4000-8000-000000000000/personal-data").set("Authorization", admin).expect(404);
    });
  });

  describe("anonimizar", () => {
    it("o contacto leva as suas leads; emails, chamadas, timeline e notificações; depois só de leitura", async () => {
      const j = await joao();
      const f = await customFields();
      await prisma().customFieldValue.create({ data: { customFieldId: f.cargo.id, entityType: "CONTACT", entityId: j.contact.id, valueText: "Pesca" } });
      await prisma().customFieldValue.create({ data: { customFieldId: f.origem.id, entityType: "LEAD", entityId: j.lead.id, valueText: "Feira de Lisboa" } });
      const other = await prisma().contact.create({ data: { name: "Maria", email: "maria@x.pt" } });

      await api().post(`/contacts/${j.contact.id}/anonymize`).set("Authorization", comercial).expect(403);
      const res = (await api().post(`/contacts/${j.contact.id}/anonymize`).set("Authorization", admin).expect(200)).body;
      expect(res).toMatchObject({ id: j.contact.id, name: "Contacto anonimizado 1" });
      // Os valores apagados contam também o calculado (volta a calcular-se a seguir).
      expect(res.counts).toMatchObject({ leads: 1, customValues: 3, emails: 2, calls: 1, timeline: 2, notifications: 2 });
      // Sem MinIO nos testes o ficheiro conta como por apagar; com ele, como apagado.
      expect(res.counts.files + res.counts.filesNotRemoved).toBe(1);

      const contact = await prisma().contact.findUniqueOrThrow({ where: { id: j.contact.id } });
      expect(contact).toMatchObject({
        name: "Contacto anonimizado 1",
        email: null,
        phone: null,
        mobilePhone: null,
        jobTitle: null,
        department: null,
        notes: null,
        preferredChannel: null,
        isDecisionMaker: false,
        marketingConsent: false,
        companyId: j.company.id,
        ownerId: adminId,
      });
      expect(contact.anonymizedAt).not.toBeNull();
      // A pesquisa (trigger) já não o encontra pelo nome, email ou telefone antigos.
      for (const t of ["joao", "912345678"]) expect(await prisma().contact.count({ where: { searchText: { contains: t } } })).toBe(0);
      // Os valores personalizados apagam-se; o calculado recalcula-se com o nome novo.
      expect(await prisma().customFieldValue.count({ where: { customFieldId: { in: [f.cargo.id, f.origem.id] } } })).toBe(0);
      expect(Number((await prisma().customFieldValue.findFirstOrThrow({ where: { customFieldId: f.size.id, entityId: j.contact.id } })).valueNumber)).toBe("Contacto anonimizado 1".length);

      const lead = await prisma().lead.findUniqueOrThrow({ where: { id: j.lead.id } });
      expect(lead).toMatchObject({ name: "Lead anonimizada 1", email: null, phone: null, taxId: null, jobTitle: null, notes: null, contactId: j.contact.id, status: "CONVERTIDO" });
      expect(lead.anonymizedAt).not.toBeNull();

      for (const m of [j.contactMail, j.leadMail]) {
        const e = await prisma().emailMessage.findUniqueOrThrow({ where: { id: m.id } });
        expect(e).toMatchObject({ messageId: m.messageId, fromAddress: "", fromName: null, toAddresses: [], subject: null, textBody: null, htmlBody: null, direction: "INBOUND", accountId });
        expect(e.redactedAt).not.toBeNull();
        expect(e.sentAt).toEqual(m.sentAt);
      }
      expect(await prisma().attachment.count()).toBe(0);
      expect(await prisma().emailMessage.findUniqueOrThrow({ where: { id: j.otherMail.id } })).toMatchObject({ subject: "De outra pessoa", fromAddress: "joao@cliente.pt", redactedAt: null });
      expect(await prisma().emailMessage.findUniqueOrThrow({ where: { id: j.contactMail.id } })).toMatchObject({ contactId: j.contact.id });
      expect(await prisma().callRecord.findUniqueOrThrow({ where: { id: j.contactCall.id } })).toMatchObject({ fromNumber: "", toNumber: "", recordingUrl: null, duration: 30, contactId: j.contact.id });
      expect(await prisma().timelineEvent.findMany({ select: { entityType: true } })).toEqual([{ entityType: "COMPANY" }]);
      expect(await prisma().notification.count()).toBe(0);
      // Os registos do negócio ficam ligados.
      expect(await prisma().deal.findUniqueOrThrow({ where: { id: j.deal.id } })).toMatchObject({ contactId: j.contact.id, title: "Impressoras" });
      expect(await prisma().workItem.findUniqueOrThrow({ where: { id: j.leadTask.id } })).toMatchObject({ leadId: j.lead.id });
      expect(await prisma().contact.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ name: "Maria", email: "maria@x.pt", anonymizedAt: null });

      const audit = await prisma().auditEvent.findFirstOrThrow({ where: { action: "contact.anonymized" } });
      expect(audit).toMatchObject({ actorId: adminId, targetType: "contact", targetId: j.contact.id });
      expect(audit.metadata).toMatchObject({ leads: 1, customValues: 3, emails: 2, calls: 1, timeline: 2, notifications: 2 });
      expect(JSON.stringify(audit.metadata)).not.toContain("João");

      // Depois: só de leitura.
      expect((await api().post(`/contacts/${j.contact.id}/anonymize`).set("Authorization", admin).expect(400)).body.message).toBe("Este contacto já foi anonimizado");
      expect((await api().patch(`/contacts/${j.contact.id}`).set("Authorization", admin).send({ email: "novo@x.pt" }).expect(400)).body.message).toBe("Este contacto foi anonimizado e já não se pode alterar");
      expect((await api().patch(`/leads/${j.lead.id}`).set("Authorization", admin).send({ notes: "x" }).expect(400)).body.message).toBe("Esta lead foi anonimizada e já não se pode alterar");
      expect((await api().post(`/leads/${j.lead.id}/anonymize`).set("Authorization", admin).expect(400)).body.message).toBe("Esta lead já foi anonimizada");
      await api()
        .post("/custom-fields/values")
        .set("Authorization", admin)
        .send({ entityType: "CONTACT", entityId: j.contact.id, values: [{ customFieldId: f.cargo.id, value: "Golfe" }] })
        .expect(400);
      await api()
        .post("/custom-fields/values")
        .set("Authorization", admin)
        .send({ entityType: "LEAD", entityId: j.lead.id, values: [{ customFieldId: f.origem.id, value: "Outra" }] })
        .expect(400);
      // Nem notas novas no histórico (repunham dados pessoais); a empresa continua a aceitá-las.
      const note = (entityType: string, entityId: string) =>
        api().post("/timeline").set("Authorization", comercial).send({ entityType, entityId, type: "NOTE", description: "O João ligou" });
      expect((await note("CONTACT", j.contact.id).expect(400)).body.message).toBe("Este contacto foi anonimizado e já não se pode alterar");
      expect((await note("LEAD", j.lead.id).expect(400)).body.message).toBe("Esta lead foi anonimizada e já não se pode alterar");
      await note("COMPANY", j.company.id).expect(201);
      // A base de dados também não deixa voltar a pôr dados de contacto.
      await expect(prisma().contact.update({ where: { id: j.contact.id }, data: { phone: "1" } })).rejects.toThrow(/Contact_anonymized_check/);
      await expect(prisma().lead.update({ where: { id: j.lead.id }, data: { email: "a@b.pt" } })).rejects.toThrow(/Lead_anonymized_check/);
      await api().post("/contacts/00000000-0000-4000-8000-000000000000/anonymize").set("Authorization", admin).expect(404);

      // Fora dos duplicados (e não se juntam).
      // O mesmo nome na mesma empresa seria um duplicado.
      const twin = await prisma().contact.create({ data: { name: "Contacto anonimizado 1", companyId: j.company.id } });
      expect((await api().get("/duplicates/contacts").set("Authorization", admin).expect(200)).body.total).toBe(0);
      expect((await api().post("/duplicates/contacts/merge").set("Authorization", admin).send({ targetId: twin.id, sourceIds: [j.contact.id] }).expect(400)).body.message).toBe("Os registos anonimizados não se juntam");
    });

    it("lead: a convertida vai com o contacto; a de empresa guarda o NIF; recusas; o módulo desligado", async () => {
      const j = await joao();
      expect((await api().post(`/leads/${j.lead.id}/anonymize`).set("Authorization", admin).expect(400)).body.message).toBe(
        "Esta lead foi convertida no contacto «João Cliente»: anonimiza o contacto (a lead vai com ele)",
      );
      expect(await prisma().lead.findUniqueOrThrow({ where: { id: j.lead.id } })).toMatchObject({ anonymizedAt: null, email: "joao@cliente.pt" });

      const empresa = await prisma().lead.create({ data: { kind: "COMPANY", name: "Rui Sousa", companyName: "Sousa Lda", taxId: "509999990", email: "rui@sousa.pt", phone: "213", status: "PERDIDO" } });
      await prisma().timelineEvent.create({ data: { entityType: "LEAD", entityId: empresa.id, userId: adminId, description: "Não quis" } });
      await api().post(`/leads/${empresa.id}/anonymize`).set("Authorization", comercial).expect(403);
      const res = (await api().post(`/leads/${empresa.id}/anonymize`).set("Authorization", admin).expect(200)).body;
      expect(res).toMatchObject({ id: empresa.id, name: "Lead anonimizada 1", counts: { timeline: 1, emails: 0, files: 0, filesNotRemoved: 0 } });
      expect(await prisma().lead.findUniqueOrThrow({ where: { id: empresa.id } })).toMatchObject({ companyName: "Sousa Lda", taxId: "509999990", email: null, phone: null, status: "PERDIDO" });
      expect(await prisma().auditEvent.findFirstOrThrow({ where: { action: "lead.anonymized" } })).toMatchObject({ actorId: adminId, targetId: empresa.id });
      await api().post(`/leads/${empresa.id}/convert`).set("Authorization", admin).expect(400);
      // O número continua: a seguinte é a 2.
      const solta = await prisma().lead.create({ data: { name: "Solta", email: "s@x.pt" } });
      expect((await api().post(`/leads/${solta.id}/anonymize`).set("Authorization", admin).expect(200)).body.name).toBe("Lead anonimizada 2");
      await api().post("/leads/00000000-0000-4000-8000-000000000000/anonymize").set("Authorization", admin).expect(404);

      await api().patch("/modules/leads").set("Authorization", admin).send({ enabled: false }).expect(200);
      await api().post(`/leads/${j.lead.id}/anonymize`).set("Authorization", admin).expect(404);
      await api().get(`/leads/${j.lead.id}/personal-data`).set("Authorization", admin).expect(404);
      // A do contacto não depende do módulo das leads (e leva as leads na mesma).
      await api().post(`/contacts/${j.contact.id}/anonymize`).set("Authorization", admin).expect(200);
      expect((await prisma().lead.findUniqueOrThrow({ where: { id: j.lead.id } })).name).toBe("Lead anonimizada 3");
    });
  });

  describe("prazos de conservação", () => {
    const put = (settings: Array<{ category: string; days: number | null }>, auth = admin) => api().put("/privacy/retention").set("Authorization", auth).send({ settings });
    const runJob = async () => (await api().post("/jobs/privacy.retention/run").set("Authorization", admin).expect(200)).body.run;

    it("configuração: por omissão nada; mínimos; só o Administrador; a auditoria só com o que mudou", async () => {
      const list = (await api().get("/privacy/retention").set("Authorization", admin).expect(200)).body;
      expect(list.map((c: { category: string; days: number | null; minDays: number }) => [c.category, c.days, c.minDays])).toEqual([
        ["AUDIT", null, 365],
        ["EMAILS", null, 90],
        ["CALL_RECORDINGS", null, 30],
        ["LOST_LEADS", null, 30],
      ]);
      await api().get("/privacy/retention").set("Authorization", comercial).expect(403);
      await put([{ category: "EMAILS", days: 120 }], comercial).expect(403);
      expect((await put([{ category: "AUDIT", days: 100 }]).expect(400)).body.message).toContain("entre 365 e 36500");
      await put([{ category: "EMAILS", days: 12.5 }]).expect(400);
      await put([{ category: "NADA", days: null }]).expect(400);
      expect(await prisma().retentionSetting.count()).toBe(0);

      const after = (await put([{ category: "EMAILS", days: 120 }, { category: "AUDIT", days: null }]).expect(200)).body;
      expect(after.find((c: { category: string }) => c.category === "EMAILS").days).toBe(120);
      await put([{ category: "EMAILS", days: 120 }]).expect(200);
      await put([{ category: "EMAILS", days: null }]).expect(200);
      const audit = await prisma().auditEvent.findMany({ where: { action: "retention.updated" }, orderBy: { createdAt: "asc" } });
      expect(audit.map((a) => a.metadata)).toEqual([{ changes: [{ category: "EMAILS", before: null, after: 120 }] }, { changes: [{ category: "EMAILS", before: 120, after: null }] }]);
      expect(audit[0]).toMatchObject({ actorId: adminId, targetType: "retention" });
    });

    it("a auditoria continua só de acrescentar: o DELETE só com o limite declarado e nunca com menos de 365 dias", async () => {
      const p = prisma();
      const old = await p.auditEvent.create({ data: { action: "user.updated", createdAt: ago(400) } });
      const recent = await p.auditEvent.create({ data: { action: "user.updated", createdAt: ago(300) } });
      await expect(p.auditEvent.delete({ where: { id: old.id } })).rejects.toThrow(/só de acrescentar \(DELETE recusado\)/);
      const purge = (id: string, before: Date) =>
        p.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT set_config('opencrm.audit_purge_before', ${before.toISOString()}, true)`;
          return tx.auditEvent.delete({ where: { id } });
        });
      // Mesmo pedindo «até agora», o mínimo de 365 dias vale na base de dados.
      await expect(purge(recent.id, new Date())).rejects.toThrow(/DELETE recusado/);
      await expect(purge(old.id, ago(450))).rejects.toThrow(/DELETE recusado/);
      await expect(
        p.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT set_config('opencrm.audit_purge_before', ${new Date().toISOString()}, true)`;
          return tx.auditEvent.update({ where: { id: old.id }, data: { action: "x" } });
        }),
      ).rejects.toThrow(/UPDATE recusado/);
      await purge(old.id, new Date());
      expect(await p.auditEvent.findUnique({ where: { id: old.id } })).toBeNull();
      // O limite é da transação: a seguir volta a recusar.
      const older = await p.auditEvent.create({ data: { action: "user.updated", createdAt: ago(500) } });
      await expect(p.auditEvent.delete({ where: { id: older.id } })).rejects.toThrow(/DELETE recusado/);
    });

    it("a tarefa: sem prazos não faz nada; com prazos, cada categoria só o que passou do prazo", async () => {
      const p = prisma();
      expect(await runJob()).toMatchObject({ status: "SUCCESS", summary: "Sem prazos definidos" });

      const oldAudit = await p.auditEvent.create({ data: { action: "user.updated", createdAt: ago(400) } });
      const newAudit = await p.auditEvent.create({ data: { action: "user.updated", createdAt: ago(300) } });
      const oldMail = await email({ sentAt: ago(100), attachment: "caixa/9/velho.pdf" });
      const newMail = await email({ sentAt: ago(80) });
      const oldCall = await call({ startedAt: ago(40) });
      const newCall = await call({ startedAt: ago(20) });
      const lostOld = await p.lead.create({ data: { name: "Perdida velha", email: "v@x.pt", status: "PERDIDO" } });
      const lostNew = await p.lead.create({ data: { name: "Perdida nova", email: "n@x.pt", status: "PERDIDO" } });
      const openOld = await p.lead.create({ data: { name: "Aberta velha", email: "a@x.pt", status: "NOVO" } });
      await p.$executeRaw`UPDATE "Lead" SET "updatedAt" = ${ago(40)} WHERE id IN (${lostOld.id}, ${openOld.id})`;
      await p.$executeRaw`UPDATE "Lead" SET "updatedAt" = ${ago(20)} WHERE id = ${lostNew.id}`;

      await put([
        { category: "AUDIT", days: 365 },
        { category: "EMAILS", days: 90 },
        { category: "CALL_RECORDINGS", days: 30 },
        { category: "LOST_LEADS", days: 30 },
      ]).expect(200);
      const run = await runJob();
      expect(run.error).toBeNull();
      expect(run.status).toBe("SUCCESS");
      expect(run.summary).toBe("Registo de auditoria: 1; Emails: 1; Gravações das chamadas: 1; Leads perdidas: 1" + (run.summary.includes("MinIO") ? "; 1 ficheiros por apagar no MinIO" : ""));

      expect(await p.auditEvent.findUnique({ where: { id: oldAudit.id } })).toBeNull();
      expect(await p.auditEvent.findUnique({ where: { id: newAudit.id } })).not.toBeNull();
      expect(await p.emailMessage.findUniqueOrThrow({ where: { id: oldMail.id } })).toMatchObject({ subject: null, fromAddress: "", messageId: oldMail.messageId });
      expect(await p.emailMessage.findUniqueOrThrow({ where: { id: newMail.id } })).toMatchObject({ subject: "Pedido de orçamento", redactedAt: null });
      expect(await p.attachment.count()).toBe(0);
      expect(await p.callRecord.findUniqueOrThrow({ where: { id: oldCall.id } })).toMatchObject({ recordingUrl: null, fromNumber: "912345678" });
      expect(await p.callRecord.findUniqueOrThrow({ where: { id: newCall.id } })).toMatchObject({ recordingUrl: "https://gravacoes/1.mp3" });
      expect(await p.lead.findUniqueOrThrow({ where: { id: lostOld.id } })).toMatchObject({ name: "Lead anonimizada 1", email: null });
      expect(await p.lead.findUniqueOrThrow({ where: { id: lostNew.id } })).toMatchObject({ name: "Perdida nova", anonymizedAt: null });
      expect(await p.lead.findUniqueOrThrow({ where: { id: openOld.id } })).toMatchObject({ name: "Aberta velha", anonymizedAt: null });

      const purged = await p.auditEvent.findFirstOrThrow({ where: { action: "retention.purged" } });
      expect(purged).toMatchObject({ actorId: null, targetType: "retention" });
      expect(purged.metadata).toMatchObject({ AUDIT: 1, EMAILS: 1, CALL_RECORDINGS: 1, LOST_LEADS: 1 });
      expect(await p.auditEvent.findFirstOrThrow({ where: { action: "lead.anonymized" } })).toMatchObject({ actorId: null, targetId: lostOld.id });

      // A segunda passagem já não tem nada.
      const again = await runJob();
      expect(again.summary).toBe("Registo de auditoria: 0; Emails: 0; Gravações das chamadas: 0; Leads perdidas: 0");
      expect(await p.auditEvent.count({ where: { action: "retention.purged" } })).toBe(1);
    });
  });
});
