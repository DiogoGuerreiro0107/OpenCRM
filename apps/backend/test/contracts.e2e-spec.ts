import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { Role } from "@prisma/client";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { AutomationsService } from "../src/automations/automations.service";
import { dayIn } from "../src/common/time-zone";
import { DEFAULT_TIME_ZONE } from "../src/time-entries/time-entry-rules";
import { addDays, addMonths } from "../src/contracts/contract-rules";

// Fase 9b (docs/plano-fase-9-extras.md): contratos de impressão gerida, leituras dos contadores e períodos.
describe("Contratos e contadores (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let comercial: string;
  let tecnico: string;
  let rui: { id: string };
  const as = async (role: Role) => bearerFor(app, await createUser(prisma(), role));

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR"));
    rui = await createUser(prisma(), "COMERCIAL", "Rui Comercial");
    comercial = await bearerFor(app, rui as { id: string; email: string; role: string });
    tecnico = await bearerFor(app, await createUser(prisma(), "TECNICO", "Tó Técnico"));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  // Datas relativas a hoje (fuso da empresa): mês 0 = o atual, -1 = o anterior.
  const today = () => dayIn(new Date(), DEFAULT_TIME_ZONE);
  const monthStart = (offset: number) => addMonths(`${today().slice(0, 8)}01`, offset);
  const monthEnd = (offset: number) => addDays(monthStart(offset + 1), -1);

  const company = async (name = "Gráfica São João") => (await api().post("/companies").set("Authorization", admin).send({ name }).expect(201)).body as { id: string };
  const contact = async (name: string, companyId?: string) => (await api().post("/contacts").set("Authorization", admin).send({ name, companyId }).expect(201)).body as { id: string };
  const equipment = async (body: Record<string, unknown>) => (await api().post("/equipment").set("Authorization", admin).send(body).expect(201)).body as { id: string; code: string };
  const create = (body: Record<string, unknown>, auth = comercial) => api().post("/contracts").set("Authorization", auth).send(body);
  const newContract = async (body: Record<string, unknown>) =>
    (await create({ title: "Impressão gerida", startDate: monthStart(-3), ...body }).expect(201)).body as { id: string; code: string };
  const patch = (id: string, body: Record<string, unknown>, auth = comercial) => api().patch(`/contracts/${id}`).set("Authorization", auth).send(body);
  const addEq = (id: string, equipmentId: string, auth = comercial) => api().post(`/contracts/${id}/equipment`).set("Authorization", auth).send({ equipmentId });
  const read = (equipmentId: string, readingDate: string, mono: number, color?: number, auth = tecnico) =>
    api().post("/meter-readings").set("Authorization", auth).send({ equipmentId, readingDate, mono, ...(color === undefined ? {} : { color }) });
  const reading = async (equipmentId: string, readingDate: string, mono: number, color?: number) => (await read(equipmentId, readingDate, mono, color).expect(201)).body as { id: string };
  const periods = async (id: string, query: Record<string, string> = {}) => (await api().get(`/contracts/${id}/periods`).query(query).set("Authorization", tecnico).expect(200)).body;
  const close = (id: string, start: string, auth = comercial) => api().post(`/contracts/${id}/periods/close`).set("Authorization", auth).send({ start });
  const notes = async (entityType: "CONTRACT" | "EQUIPMENT", id: string) =>
    (await prisma().timelineEvent.findMany({ where: { entityType, entityId: id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((e) => e.description);
  const list = async (query: Record<string, string> = {}) => ((await api().get("/contracts").query(query).set("Authorization", tecnico).expect(200)).body.items as Array<{ code: string }>).map((c) => c.code).sort();
  const runScheduled = () => app.get(AutomationsService).runScheduled();
  /**
   * Tranca a linha numa transação do teste, faz o pedido e conta enquanto o trinco está preso: o pedido tem de esperar
   * (a contagem não muda) e acabar depois de o trinco sair.
   */
  const whileLocked = async (table: "Equipment" | "Contract", id: string, send: () => request.Test, count: () => Promise<number>) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let onLocked!: () => void;
    const locked = new Promise<void>((resolve) => (onLocked = resolve));
    const tx = prisma().$transaction(
      async (t) => {
        // NO KEY: colide com o FOR UPDATE do serviço, mas não com o trinco das chaves estrangeiras (as inserções
        // ligadas à linha não esperam por ele), para o teste só passar se o serviço trancar mesmo a linha.
        await t.$queryRawUnsafe(`SELECT 1 FROM "${table}" WHERE "id" = $1 FOR NO KEY UPDATE`, id);
        onLocked();
        await held;
      },
      { timeout: 15_000 },
    );
    await locked;
    const pending = send().then((r) => r);
    await new Promise((resolve) => setTimeout(resolve, 700));
    const during = await count();
    release();
    await tx;
    const response = await pending;
    return { during, status: response.status, body: response.body };
  };

  it("cria o contrato (CT-0001) com cliente, condições e estado pelas datas; valida; lista com pesquisa e filtros", async () => {
    const c = await company();
    const other = await company("Papelaria Sul");
    const ana = await contact("Ana Costa", other.id);

    const ct = (await create({
      companyId: c.id, title: " Impressão gerida — sede ", assigneeId: rui.id, startDate: monthStart(-3), billingPeriod: "QUARTERLY",
      fee: 49.9, includedMono: 3000, includedColor: 300, priceMono: 0.0085, priceColor: 0.05555, notes: "Renovação anual",
    }).expect(201)).body;
    expect(ct).toMatchObject({
      code: "CT-0001", title: "Impressão gerida — sede", company: { id: c.id, name: "Gráfica São João" }, contact: null, assignee: { id: rui.id, name: "Rui Comercial" },
      startDate: monthStart(-3), endDate: null, state: "active", billingPeriod: "QUARTERLY", fee: 49.9, includedMono: 3000, includedColor: 300,
      priceMono: 0.0085, priceColor: 0.05555, equipment: [], equipmentCount: 0, createdBy: { name: "Rui Comercial" }, lastClosedEnd: null,
    });
    expect(ct.searchText).toBeUndefined();
    expect(await notes("CONTRACT", ct.id)).toEqual(["Contrato CT-0001 criado"]);
    // Por omissão: mensal, sem renda nem incluídas.
    expect((await create({ contactId: ana.id, title: "Particular", startDate: monthStart(0) }).expect(201)).body).toMatchObject({ billingPeriod: "MONTHLY", fee: 0, includedMono: 0, priceColor: 0 });

    // Validações.
    expect((await create({ title: "X", startDate: monthStart(0) }).expect(400)).body.message).toBe("Indica o cliente (empresa ou contacto)");
    expect((await create({ companyId: c.id, contactId: ana.id, title: "X", startDate: monthStart(0) }).expect(400)).body.message).toBe("Esse contacto é de outra empresa");
    expect((await create({ companyId: c.id, title: "X", startDate: monthStart(0), endDate: monthEnd(-1) }).expect(400)).body.message).toBe("O fim do contrato não pode ser antes do início");
    await create({ companyId: c.id, title: "  ", startDate: monthStart(0) }).expect(400);
    await create({ companyId: c.id, title: "X", startDate: "2026-02-30" }).expect(400);
    await create({ companyId: c.id, title: "X", startDate: monthStart(0), fee: -1 }).expect(400);
    await create({ companyId: c.id, title: "X", startDate: monthStart(0), priceMono: 0.000001 }).expect(400);
    await create({ companyId: c.id, title: "X", startDate: monthStart(0), includedMono: 1.5 }).expect(400);
    await create({ companyId: c.id, title: "X", startDate: monthStart(0), billingPeriod: "WEEKLY" }).expect(400);
    await prisma().user.update({ where: { id: rui.id }, data: { active: false } });
    expect((await create({ companyId: c.id, title: "X", startDate: monthStart(0), assigneeId: rui.id }, admin).expect(400)).body.message).toBe("Responsável não encontrado ou inativo");
    await prisma().user.update({ where: { id: rui.id }, data: { active: true } });

    // Estado pelas datas: por começar e terminado.
    await newContract({ companyId: other.id, title: "Futuro", startDate: monthStart(2) });
    await newContract({ companyId: other.id, title: "Antigo", startDate: monthStart(-12), endDate: monthEnd(-1) });
    expect(await list({ state: "active" })).toEqual(["CT-0001", "CT-0002"]);
    expect(await list({ state: "future" })).toEqual(["CT-0003"]);
    expect(await list({ state: "ended" })).toEqual(["CT-0004"]);
    expect(await list()).toEqual(["CT-0001", "CT-0002", "CT-0003", "CT-0004"]);
    // Pesquisa: número, título sem acentos, nome do cliente; filtros do cliente.
    expect(await list({ search: "ct-1" })).toEqual(["CT-0001"]);
    expect(await list({ search: "4" })).toEqual(["CT-0004"]);
    expect(await list({ search: "IMPRESSAO GERIDA" })).toEqual(["CT-0001"]);
    expect(await list({ search: "papelaria" })).toEqual(["CT-0003", "CT-0004"]);
    expect(await list({ search: "ana costa" })).toEqual(["CT-0002"]);
    expect(await list({ companyId: c.id })).toEqual(["CT-0001"]);
    expect(await list({ contactId: ana.id })).toEqual(["CT-0002"]);

    // Editar: condições e responsável com notas; `null` apaga.
    const edited = (await patch(ct.id, { fee: 59.9, assigneeId: null, endDate: monthEnd(20) }).expect(200)).body;
    expect(edited).toMatchObject({ fee: 59.9, assignee: null, endDate: monthEnd(20) });
    expect((await notes("CONTRACT", ct.id)).slice(1)).toEqual([`Datas: ${monthStart(-3).split("-").reverse().join("/")} a ${monthEnd(20).split("-").reverse().join("/")}`, "Condições alteradas (contam para os períodos por fechar)", "Sem responsável"]);
    expect((await patch(ct.id, { endDate: monthEnd(-4) }).expect(400)).body.message).toBe("O fim do contrato não pode ser antes do início");
    // Apagar sem períodos fechados; a auditoria regista.
    await api().delete(`/contracts/${ct.id}`).set("Authorization", comercial).expect(204);
    expect(await prisma().auditEvent.count({ where: { action: "contract.deleted", targetId: ct.id } })).toBe(1);
    await api().get(`/contracts/${ct.id}`).set("Authorization", comercial).expect(404);
  });

  it("equipamentos do contrato: do cliente, ativos, sem datas sobrepostas (também ao mudar as datas); tirar; cliente só muda sem equipamentos", async () => {
    const c = await company();
    const other = await company("Papelaria Sul");
    const ana = await contact("Ana Costa", c.id);
    const e1 = await equipment({ companyId: c.id, brand: "Brother", model: "MFC-L8900" });
    const e2 = await equipment({ contactId: ana.id, companyId: c.id, brand: "HP" });
    const foreign = await equipment({ companyId: other.id, brand: "Epson" });
    const retired = await equipment({ companyId: c.id, brand: "Ricoh" });
    await api().patch(`/equipment/${retired.id}`).set("Authorization", admin).send({ active: false }).expect(200);

    const ct = await newContract({ companyId: c.id, endDate: monthEnd(2) });
    const withEq = (await addEq(ct.id, e1.id).expect(200)).body;
    expect(withEq.equipment).toEqual([{ id: e1.id, code: "EQ-0001", name: null, brand: "Brother", model: "MFC-L8900", serialNumber: null, active: true }]);
    expect(withEq.equipmentCount).toBe(1);
    await addEq(ct.id, e2.id).expect(200);
    expect((await addEq(ct.id, e1.id).expect(409)).body.message).toBe("O equipamento EQ-0001 já está no contrato");
    expect((await addEq(ct.id, foreign.id).expect(400)).body.message).toBe("O equipamento EQ-0003 é de outro cliente");
    expect((await addEq(ct.id, retired.id).expect(400)).body.message).toBe("O equipamento EQ-0004 está retirado");
    await addEq(ct.id, "nao-existe").expect(400);
    // Contrato só do contacto (antigo, sem sobreposição): o equipamento dele entra; o de outra empresa não.
    const ofAna = await newContract({ contactId: ana.id, startDate: monthStart(-20), endDate: monthEnd(-10) });
    expect((await addEq(ofAna.id, foreign.id).expect(400)).body.message).toBe("O equipamento EQ-0003 é de outro cliente");
    await addEq(ofAna.id, e2.id).expect(200);

    // Outro contrato com datas sobrepostas: recusado; depois do fim do primeiro: aceite.
    const overlap = await newContract({ companyId: c.id, startDate: monthStart(2) });
    expect((await addEq(overlap.id, e1.id).expect(409)).body.message).toBe("O equipamento EQ-0001 já está no contrato CT-0001 nessas datas");
    const next = await newContract({ companyId: c.id, startDate: monthStart(3) });
    await addEq(next.id, e1.id).expect(200);
    // Mudar as datas para se sobreporem: recusado (nos dois sentidos).
    expect((await patch(ct.id, { endDate: null }).expect(409)).body.message).toBe("O equipamento EQ-0001 já está no contrato CT-0004 nessas datas");
    expect((await patch(next.id, { startDate: monthStart(2) }).expect(409)).body.message).toBe("O equipamento EQ-0001 já está no contrato CT-0001 nessas datas");
    expect(await list({ equipmentId: e1.id })).toEqual(["CT-0001", "CT-0004"]);
    // Cliente só muda sem equipamentos.
    expect((await patch(ct.id, { companyId: other.id }).expect(409)).body.message).toBe("Tira os equipamentos do contrato antes de mudar o cliente");
    // Equipamentos, empresas e contactos com contratos não se apagam.
    expect((await api().delete(`/equipment/${e1.id}`).set("Authorization", admin).expect(409)).body.message).toBe("O equipamento tem contratos ou leituras: retira-o em vez de o apagar");
    expect((await api().delete(`/companies/${c.id}`).set("Authorization", admin).expect(409)).body.message).toMatch(/equipamentos|contratos/);
    const lone = await company("Sem equipamentos");
    await newContract({ companyId: lone.id });
    expect((await api().delete(`/companies/${lone.id}`).set("Authorization", admin).expect(409)).body.message).toBe("A empresa tem contratos: não se pode eliminar");
    const bea = await contact("Bea");
    await newContract({ contactId: bea.id });
    expect((await api().delete(`/contacts/${bea.id}`).set("Authorization", admin).expect(409)).body.message).toBe("O contacto tem contratos: não se pode eliminar");

    // Tirar: notas no contrato e no equipamento.
    const removed = (await api().delete(`/contracts/${ct.id}/equipment/${e2.id}`).set("Authorization", comercial).expect(200)).body;
    expect(removed.equipment.map((e: { code: string }) => e.code)).toEqual(["EQ-0001"]);
    await api().delete(`/contracts/${ct.id}/equipment/${e2.id}`).set("Authorization", comercial).expect(404);
    expect(await notes("CONTRACT", ct.id)).toEqual(["Contrato CT-0001 criado", "Equipamento EQ-0001 junto ao contrato", "Equipamento EQ-0002 junto ao contrato", "Equipamento EQ-0002 tirado do contrato"]);
    expect(await notes("EQUIPMENT", e2.id)).toEqual(["Equipamento EQ-0002 criado", "Junto ao contrato CT-0001", "Junto ao contrato CT-0002", "Tirado do contrato CT-0001"]);
    // Sem equipamentos, o cliente muda.
    await api().delete(`/contracts/${ofAna.id}/equipment/${e2.id}`).set("Authorization", comercial).expect(200);
    expect((await patch(ofAna.id, { companyId: other.id, contactId: null }).expect(200)).body).toMatchObject({ company: { id: other.id }, contact: null });
    // Apagar um contrato tira os equipamentos.
    await api().delete(`/contracts/${next.id}`).set("Authorization", comercial).expect(204);
    expect(await prisma().contractEquipment.count({ where: { contractId: next.id } })).toBe(0);

    // Dois ao mesmo tempo com o mesmo equipamento em contratos sobrepostos: um fica, o outro 409 (o equipamento é trancado).
    const e5 = await equipment({ companyId: c.id, brand: "Kyocera" });
    const results = await Promise.all([addEq(ct.id, e5.id), addEq(overlap.id, e5.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);

    // Juntar espera pelo trinco do equipamento (o mesmo das leituras e do fecho dos períodos).
    const e6 = await equipment({ companyId: c.id, brand: "Canon" });
    const joined = await whileLocked("Equipment", e6.id, () => addEq(ct.id, e6.id), () => prisma().contractEquipment.count({ where: { equipmentId: e6.id } }));
    expect(joined).toMatchObject({ during: 0, status: 200 });
  });

  it("leituras: uma por dia, contadores nunca descem, cores opcionais; o Técnico regista, a Leitura apenas não", async () => {
    const c = await company();
    const e = await equipment({ companyId: c.id, brand: "Brother" });
    const r1 = (await read(e.id, "2026-10-31", 1000, 200).expect(201)).body;
    expect(r1).toMatchObject({ equipmentId: e.id, readingDate: "2026-10-31", mono: 1000, color: 200, notes: null, locked: false, createdBy: { name: "Tó Técnico" } });
    expect((await read(e.id, "2026-10-31", 1100).expect(409)).body.message).toBe("Já há uma leitura deste equipamento nesse dia");
    expect((await read(e.id, "2026-11-30", 999).expect(400)).body.message).toBe("O contador a preto não pode ser menor que o da leitura de 31/10/2026 (1000)");
    expect((await read(e.id, "2026-11-30", 1500, 150).expect(400)).body.message).toBe("O contador a cores não pode ser menor que o da leitura de 31/10/2026 (200)");
    await reading(e.id, "2026-11-30", 1500);
    // Uma leitura sem cores não conta para as cores: a seguinte compara com a última que as tem.
    expect((await read(e.id, "2026-12-01", 1600, 199).expect(400)).body.message).toBe("O contador a cores não pode ser menor que o da leitura de 31/10/2026 (200)");
    const r3 = await reading(e.id, "2026-12-01", 1600, 260);
    // Pelo meio: não pode passar a seguinte.
    expect((await read(e.id, "2026-11-15", 1501).expect(400)).body.message).toBe("O contador a preto não pode ser maior que o da leitura de 30/11/2026 (1500)");
    expect((await read(e.id, "2026-11-15", 1200, 261).expect(400)).body.message).toBe("O contador a cores não pode ser maior que o da leitura de 01/12/2026 (260)");
    await reading(e.id, "2026-11-15", 1200, 230);
    await read(e.id, "2026-11-16", -1).expect(400);
    await read(e.id, "2026-11-16", 1.5).expect(400);
    await read("nao-existe", "2026-11-16", 1).expect(400);

    // Corrigir: mesmas regras, sem contar com ela própria; o dia de outra leitura não.
    expect((await api().patch(`/meter-readings/${r3.id}`).set("Authorization", tecnico).send({ mono: 1499 }).expect(400)).body.message).toMatch(/menor que o da leitura de 30\/11\/2026/);
    expect((await api().patch(`/meter-readings/${r3.id}`).set("Authorization", tecnico).send({ readingDate: "2026-11-30" }).expect(409)).body.message).toBe("Já há uma leitura deste equipamento nesse dia");
    expect((await api().patch(`/meter-readings/${r3.id}`).set("Authorization", tecnico).send({ mono: 1700, color: null, notes: " estimada " }).expect(200)).body).toMatchObject({ mono: 1700, color: null, notes: "estimada" });
    // Mudar o dia e baixar o contador: a própria leitura (ainda no dia antigo) não conta como a anterior.
    await api().patch(`/meter-readings/${r3.id}`).set("Authorization", tecnico).send({ readingDate: "2026-12-02", mono: 1650 }).expect(200);
    await api().patch(`/meter-readings/${r3.id}`).set("Authorization", tecnico).send({ readingDate: "2026-12-01", mono: 1700 }).expect(200);

    // Lista paginada, mais recentes primeiro.
    const page1 = (await api().get("/meter-readings").query({ equipmentId: e.id, limit: "3" }).set("Authorization", tecnico).expect(200)).body;
    expect(page1.items.map((r: { readingDate: string }) => r.readingDate)).toEqual(["2026-12-01", "2026-11-30", "2026-11-15"]);
    const page2 = (await api().get("/meter-readings").query({ equipmentId: e.id, limit: "3", cursor: page1.nextCursor }).set("Authorization", tecnico).expect(200)).body;
    expect(page2.items.map((r: { readingDate: string }) => r.readingDate)).toEqual(["2026-10-31"]);
    expect(page2.nextCursor).toBeNull();
    await api().get("/meter-readings").query({ equipmentId: "nao-existe" }).set("Authorization", tecnico).expect(404);

    // Permissões: área «Equipamentos» (o Comercial também; a Leitura apenas e o Financeiro não).
    const reader = await as("LEITURA_APENAS");
    const financeiro = await as("FINANCEIRO");
    await api().get("/meter-readings").query({ equipmentId: e.id }).set("Authorization", reader).expect(200);
    await read(e.id, "2026-12-05", 2000, undefined, reader).expect(403);
    await read(e.id, "2026-12-05", 2000, undefined, financeiro).expect(403);
    await read(e.id, "2026-12-05", 2000, undefined, comercial).expect(201);
    await api().delete(`/meter-readings/${r1.id}`).set("Authorization", reader).expect(403);

    // Apagar; o equipamento com leituras não se apaga.
    await api().delete(`/meter-readings/${r1.id}`).set("Authorization", tecnico).expect(204);
    await api().delete(`/meter-readings/${r1.id}`).set("Authorization", tecnico).expect(404);
    expect((await api().delete(`/equipment/${e.id}`).set("Authorization", admin).expect(409)).body.message).toBe("O equipamento tem contratos ou leituras: retira-o em vez de o apagar");
  });

  it("períodos: páginas, excedente, leituras em falta; fechar por ordem, leituras presas, reabrir, faturar; lista «por faturar»", async () => {
    const c = await company();
    const e1 = await equipment({ companyId: c.id, brand: "Brother", model: "Cores" });
    const e2 = await equipment({ companyId: c.id, brand: "HP", model: "Preto" });
    const ct = await newContract({ companyId: c.id, fee: 50, includedMono: 1000, includedColor: 100, priceMono: 0.01, priceColor: 0.05 });
    await addEq(ct.id, e1.id).expect(200);
    await addEq(ct.id, e2.id).expect(200);
    // Mês -3 (P0): instalação a 1 e leitura no fim; o HP só no fim (conta desde ela: 0 páginas).
    await reading(e1.id, monthStart(-3), 1000, 100);
    await reading(e1.id, monthEnd(-3), 1600, 160);
    await reading(e2.id, monthEnd(-3), 500);
    // Mês -2 (P1).
    const p1e1 = await reading(e1.id, monthEnd(-2), 2400, 230);
    const p1e2 = await reading(e2.id, addDays(monthEnd(-2), -5), 1000);

    let page = await periods(ct.id);
    expect(page.items.map((p: { index: number; status: string; closable: boolean }) => [p.index, p.status, p.closable])).toEqual([
      [3, "CURRENT", false], [2, "MISSING", false], [1, "OPEN", true], [0, "OPEN", true],
    ]);
    expect(page.nextCursor).toBeNull();
    const [current, missing, p1, p0] = page.items;
    expect(current).toMatchObject({ start: monthStart(0), end: monthEnd(0) });
    expect(p0).toMatchObject({ start: monthStart(-3), end: monthEnd(-3), monoPages: 600, colorPages: 60, excessMono: 0, excessColor: 0, excessAmount: 0, total: 50, id: null });
    expect(p0.lines.map((l: { state: string; monoPages: number }) => [l.state, l.monoPages])).toEqual([["FIRST", 600], ["FIRST", 0]]);
    // P1: 800 + 500 = 1300 a preto (300 a mais × 0,01 = 3,00); 70 a cores (incluídas).
    expect(p1).toMatchObject({ monoPages: 1300, colorPages: 70, excessMono: 300, excessColor: 0, excessAmount: 3, total: 53, fee: 50, includedMono: 1000 });
    expect(p1.lines[0]).toMatchObject({ state: "OK", start: { day: monthEnd(-3), mono: 1600, color: 160 }, end: { day: monthEnd(-2), mono: 2400, color: 230 }, monoPages: 800, colorPages: 70 });
    expect(missing.lines.map((l: { state: string }) => l.state)).toEqual(["MISSING", "MISSING"]);
    // Paginação pelo índice.
    const small = await periods(ct.id, { limit: "2" });
    expect(small.items.map((p: { index: number }) => p.index)).toEqual([3, 2]);
    expect((await periods(ct.id, { limit: "2", cursor: small.nextCursor })).items.map((p: { index: number }) => p.index)).toEqual([1, 0]);

    // Fechar: não em curso, não com falta, só no início de um período, não sem a área.
    expect((await close(ct.id, monthStart(0)).expect(400)).body.message).toMatch(/ainda não acabou/);
    expect((await close(ct.id, monthStart(-1)).expect(400)).body.message).toBe("Faltam leituras no período: EQ-0001, EQ-0002");
    expect((await close(ct.id, addDays(monthStart(-2), 1)).expect(400)).body.message).toBe("Essa data não é o início de um período do contrato");
    await close(ct.id, monthStart(-2), tecnico).expect(403);
    // Duas vezes ao mesmo tempo: um fecha, o outro 409.
    const both = await Promise.all([close(ct.id, monthStart(-2)), close(ct.id, monthStart(-2))]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const closed = both.find((r) => r.status === 200)!.body;
    expect(closed).toMatchObject({ status: "CLOSED", start: monthStart(-2), monoPages: 1300, excessMono: 300, excessAmount: 3, total: 53, closedBy: { name: "Rui Comercial" }, documentNumber: null });
    expect(closed.lines.map((l: { equipment: { code: string }; monoPages: number }) => [l.equipment.code, l.monoPages])).toEqual([["EQ-0001", 800], ["EQ-0002", 500]]);
    expect(await prisma().auditEvent.count({ where: { action: "contract.period_closed", targetId: ct.id } })).toBe(1);
    // Para trás não: P0 fica por fechar.
    expect((await close(ct.id, monthStart(-3)).expect(409)).body.message).toBe("Já há um período fechado depois deste: os períodos fecham-se por ordem");
    page = await periods(ct.id);
    expect(page.items.map((p: { status: string; closable: boolean; reopenable: boolean }) => [p.status, p.closable, p.reopenable])).toEqual([
      ["CURRENT", false, false], ["MISSING", false, false], ["CLOSED", false, true], ["OPEN", false, false],
    ]);

    // As leituras usadas ficam presas (só as notas mudam); as outras não.
    await api().patch(`/meter-readings/${p1e1.id}`).set("Authorization", tecnico).send({ mono: 2401 }).expect(409);
    expect((await api().delete(`/meter-readings/${p1e2.id}`).set("Authorization", tecnico).expect(409)).body.message).toBe("A leitura foi usada num período fechado: reabre o período para a corrigir");
    await api().patch(`/meter-readings/${p1e1.id}`).set("Authorization", tecnico).send({ notes: "Confirmada" }).expect(200);
    const readings = (await api().get("/meter-readings").query({ equipmentId: e1.id }).set("Authorization", tecnico).expect(200)).body.items;
    expect(readings.map((r: { readingDate: string; locked: boolean }) => [r.readingDate, r.locked])).toEqual([[monthEnd(-2), true], [monthEnd(-3), true], [monthStart(-3), false]]);

    // Mês -1: o HP tem uma leitura no período fechado depois da usada; a inicial continua a ser a do fecho.
    await reading(e2.id, monthEnd(-2), 1200);
    await reading(e1.id, monthEnd(-1), 3000, 300);
    await reading(e2.id, addDays(monthStart(-1), 5), 1400);
    const p2 = (await periods(ct.id)).items[1];
    expect(p2).toMatchObject({ status: "OPEN", closable: true, monoPages: 1000, colorPages: 70, excessAmount: 0, total: 50 });
    expect(p2.lines[1]).toMatchObject({ start: { day: addDays(monthEnd(-2), -5), mono: 1000 }, end: { mono: 1400 }, monoPages: 400 });

    // As condições novas contam só para os períodos por fechar.
    await patch(ct.id, { fee: 60 }).expect(200);
    expect((await periods(ct.id)).items.map((p: { fee: number }) => p.fee)).toEqual([60, 60, 50, 60]);
    // Com períodos fechados: o início e a periodicidade não mudam, o fim não fica antes do último fechado; não se apaga.
    expect((await patch(ct.id, { startDate: monthStart(-4) }).expect(409)).body.message).toBe("O contrato tem períodos fechados: o início e a periodicidade já não mudam");
    await patch(ct.id, { billingPeriod: "QUARTERLY" }).expect(409);
    expect((await patch(ct.id, { endDate: addDays(monthEnd(-2), -1) }).expect(409)).body.message).toMatch(/^O fim não pode ficar antes do fim do último período fechado/);
    await patch(ct.id, { endDate: monthEnd(-2) }).expect(200);
    await patch(ct.id, { endDate: null }).expect(200);
    expect((await api().delete(`/contracts/${ct.id}`).set("Authorization", comercial).expect(409)).body.message).toBe("O contrato tem períodos fechados: termina-o (data de fim) em vez de o apagar");

    // Faturar, desmarcar, reabrir (só o último, só não faturado).
    const invoice = (periodId: string, body: Record<string, unknown> = {}) => api().post(`/contracts/${ct.id}/periods/${periodId}/invoice`).set("Authorization", comercial).send(body);
    const reopen = (periodId: string) => api().post(`/contracts/${ct.id}/periods/${periodId}/reopen`).set("Authorization", comercial);
    expect((await invoice(closed.id, { documentNumber: " FT 2026/123 " }).expect(200)).body).toMatchObject({ status: "INVOICED", documentNumber: "FT 2026/123", invoicedBy: { name: "Rui Comercial" } });
    expect((await invoice(closed.id).expect(409)).body.message).toBe("O período já está faturado");
    expect((await reopen(closed.id).expect(409)).body.message).toBe("O período está faturado: desmarca-o primeiro");
    expect((await api().post(`/contracts/${ct.id}/periods/${closed.id}/uninvoice`).set("Authorization", comercial).expect(200)).body).toMatchObject({ status: "CLOSED", documentNumber: null, invoicedAt: null });
    await api().post(`/contracts/${ct.id}/periods/${closed.id}/uninvoice`).set("Authorization", comercial).expect(409);
    await reopen(closed.id).expect(204);
    expect(await prisma().contractPeriod.count()).toBe(0);
    await api().patch(`/meter-readings/${p1e1.id}`).set("Authorization", tecnico).send({ mono: 2401 }).expect(200);
    await close(ct.id, monthStart(-2)).expect(200);
    const second = (await close(ct.id, monthStart(-1)).expect(200)).body;
    const first = await prisma().contractPeriod.findFirstOrThrow({ where: { contractId: ct.id, periodStart: new Date(`${monthStart(-2)}T00:00:00Z`) } });
    expect((await reopen(first.id).expect(409)).body.message).toBe("Só se reabre o último período fechado");
    expect((await periods(ct.id)).items.map((p: { status: string; reopenable: boolean }) => [p.status, p.reopenable])).toEqual([
      ["CURRENT", false], ["CLOSED", true], ["CLOSED", false], ["OPEN", false],
    ]);
    await api().post(`/contracts/${ct.id}/periods/nao-existe/invoice`).set("Authorization", comercial).send({}).expect(404);

    // Por faturar (os mais antigos primeiro) e faturados.
    const toInvoice = (await api().get("/contract-periods").set("Authorization", tecnico).expect(200)).body.items;
    expect(toInvoice.map((p: { start: string; contract: { code: string } }) => [p.contract.code, p.start])).toEqual([["CT-0001", monthStart(-2)], ["CT-0001", monthStart(-1)]]);
    // Fechado outra vez: a renda nova e a leitura do HP no último dia do período (1200), que passou a ser a final.
    expect(toInvoice[0]).toMatchObject({ status: "CLOSED", fee: 60, monoPages: 1501, total: 65.01, contract: { title: "Impressão gerida", company: { name: "Gráfica São João" } } });
    await invoice(second.id, { documentNumber: "FT 2026/200" }).expect(200);
    expect((await api().get("/contract-periods").query({ status: "INVOICED" }).set("Authorization", tecnico).expect(200)).body.items.map((p: { documentNumber: string }) => p.documentNumber)).toEqual(["FT 2026/200"]);
    expect((await api().get("/contract-periods").set("Authorization", tecnico).expect(200)).body.items).toHaveLength(1);

    expect((await notes("CONTRACT", ct.id)).filter((n) => n?.startsWith("Período"))).toEqual([
      `Período ${monthStart(-2).split("-").reverse().join("/")}–${monthEnd(-2).split("-").reverse().join("/")} fechado: 1300 páginas a preto e 70 a cores (a mais: 300 a preto, 0 a cores); total 53,00 €`,
      `Período ${monthStart(-2).split("-").reverse().join("/")}–${monthEnd(-2).split("-").reverse().join("/")} faturado: FT 2026/123`,
      `Período ${monthStart(-2).split("-").reverse().join("/")}–${monthEnd(-2).split("-").reverse().join("/")} desmarcado como faturado`,
      `Período ${monthStart(-2).split("-").reverse().join("/")}–${monthEnd(-2).split("-").reverse().join("/")} reaberto`,
      `Período ${monthStart(-2).split("-").reverse().join("/")}–${monthEnd(-2).split("-").reverse().join("/")} fechado: 1501 páginas a preto e 70 a cores (a mais: 501 a preto, 0 a cores); total 65,01 €`,
      `Período ${monthStart(-1).split("-").reverse().join("/")}–${monthEnd(-1).split("-").reverse().join("/")} fechado: 799 páginas a preto e 70 a cores; total 60,00 €`,
      `Período ${monthStart(-1).split("-").reverse().join("/")}–${monthEnd(-1).split("-").reverse().join("/")} faturado: FT 2026/200`,
    ]);
    expect(await prisma().auditEvent.count({ where: { action: { in: ["contract.period_reopened", "contract.period_invoiced", "contract.period_uninvoiced"] }, targetId: ct.id } })).toBe(4);
  });

  it("um contrato sem equipamentos fecha só com a renda; um futuro não tem períodos; o fim corta o último período", async () => {
    const c = await company();
    const empty = await newContract({ companyId: c.id, fee: 25 });
    // Fechar espera pelo trinco do contrato (fechos, datas e equipamentos não se cruzam).
    const closing = await whileLocked("Contract", empty.id, () => close(empty.id, monthStart(-1)), () => prisma().contractPeriod.count({ where: { contractId: empty.id } }));
    expect(closing).toMatchObject({ during: 0, status: 200, body: { monoPages: 0, total: 25, lines: [] } });
    const future = await newContract({ companyId: c.id, startDate: monthStart(1) });
    expect(await periods(future.id)).toEqual({ items: [], nextCursor: null });
    const ended = await newContract({ companyId: c.id, startDate: monthStart(-2), endDate: addDays(monthStart(-1), 9) });
    expect((await periods(ended.id)).items.map((p: { start: string; end: string; status: string }) => [p.start, p.end, p.status])).toEqual([
      [monthStart(-1), addDays(monthStart(-1), 9), "OPEN"],
      [monthStart(-2), monthEnd(-2), "OPEN"],
    ]);
    // Começa e acaba hoje: ativo (não «por começar» nem terminado); o período só se fecha amanhã.
    const todayOnly = await newContract({ companyId: c.id, startDate: today(), endDate: today() });
    expect((await api().get(`/contracts/${todayOnly.id}`).set("Authorization", tecnico).expect(200)).body.state).toBe("active");
    expect(await list({ state: "future" })).toEqual([future.code]);
    expect(await list({ state: "active" })).toContain(todayOnly.code);
    expect((await close(todayOnly.id, today()).expect(400)).body.message).toMatch(/ainda não acabou/);
  });

  it("gatilho «leitura em falta»: uma vez por contrato e período; a regra do sistema cria a tarefa para o responsável", async () => {
    const system = await prisma().automationRule.findUniqueOrThrow({ where: { systemKey: "contract.missing_reading" } });
    expect(system).toMatchObject({ entityType: "CONTRACT", trigger: "READING_MISSING", triggerConfig: { days: 2 }, active: true, action: "CREATE_WORK_ITEM" });
    // Um dia depois do fim (o teste não depende do dia do mês em que corre).
    await prisma().automationRule.update({ where: { id: system.id }, data: { triggerConfig: { days: 1 } } });
    const c = await company();
    const e = await equipment({ companyId: c.id, brand: "Brother" });
    const ct = await newContract({ companyId: c.id, title: "Sede", assigneeId: rui.id });
    // Sem equipamentos não dispara; com equipamento e sem leitura no mês passado, sim.
    await runScheduled();
    expect(await prisma().workItem.count()).toBe(0);
    await addEq(ct.id, e.id).expect(200);
    await reading(e.id, monthEnd(-2), 100);
    // Antes do prazo (60 dias depois do fim do mês passado), não.
    await prisma().automationRule.update({ where: { id: system.id }, data: { triggerConfig: { days: 60 } } });
    await runScheduled();
    expect(await prisma().workItem.count()).toBe(0);
    await prisma().automationRule.update({ where: { id: system.id }, data: { triggerConfig: { days: 1 } } });
    await runScheduled();
    await runScheduled();
    const tasks = await prisma().workItem.findMany();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ title: "Registar leituras do contrato CT-0001: Sede", assigneeId: rui.id, companyId: c.id });
    const runs = await prisma().automationRun.findMany({ where: { ruleId: system.id } });
    expect(runs.map((r) => [r.outcome, r.occasion])).toEqual([["SUCCEEDED", `leituras:${monthEnd(-1)}`]]);

    // Outro contrato com a leitura do mês passado: não; um com o período já fechado: não; sem responsável: quem o criou.
    const e2 = await equipment({ companyId: c.id, brand: "HP" });
    const e3 = await equipment({ companyId: c.id, brand: "Ricoh" });
    const fine = await newContract({ companyId: c.id, title: "Com leitura" });
    await addEq(fine.id, e2.id).expect(200);
    await reading(e2.id, addDays(monthStart(-1), 3), 10);
    const noOwner = await newContract({ companyId: c.id, title: "Sem responsável" });
    await addEq(noOwner.id, e3.id).expect(200);
    await runScheduled();
    const titles = (await prisma().workItem.findMany({ orderBy: { createdAt: "asc" } })).map((t) => [t.title, t.assigneeId]);
    expect(titles).toEqual([["Registar leituras do contrato CT-0001: Sede", rui.id], ["Registar leituras do contrato CT-0003: Sem responsável", rui.id]]);

    // Regras: dias de 1 a 60, só para contratos; «criado» também.
    const rule = (body: Record<string, unknown>) => api().post("/automation-rules").set("Authorization", admin).send({ name: "Regra", entityType: "CONTRACT", conditions: [], action: "ASSIGN", actionConfig: { userId: rui.id }, ...body });
    for (const days of [0, 61, 1.5, "3"]) await rule({ trigger: "READING_MISSING", triggerConfig: { days } }).expect(400);
    await rule({ trigger: "READING_MISSING", triggerConfig: { days: 60 } }).expect(201);
    await rule({ entityType: "DEAL", trigger: "READING_MISSING", triggerConfig: { days: 3 } }).expect(400);
    const catalog = (await api().get("/automation-rules/catalog").set("Authorization", admin).expect(200)).body;
    const entity = catalog.entities.find((x: { id: string }) => x.id === "CONTRACT");
    expect(entity.triggers.map((t: { id: string }) => t.id)).toEqual(["READING_MISSING", "CREATED"]);
    expect(entity.actions.map((a: { id: string }) => a.id)).toEqual(["WEBHOOK", "CREATE_WORK_ITEM", "ASSIGN", "NOTIFY"]);
    const admUser = await prisma().user.findFirstOrThrow({ where: { role: "ADMINISTRADOR" } });
    await rule({ trigger: "CREATED", actionConfig: { userId: admUser.id } }).expect(201);
    const created = await newContract({ companyId: c.id, title: "Novo" });
    expect((await api().get(`/contracts/${created.id}`).set("Authorization", admin).expect(200)).body.assignee).toMatchObject({ id: admUser.id });

    // Fechar o período em falta (depois da leitura) deixa de disparar.
    await prisma().automationRun.deleteMany();
    await prisma().workItem.deleteMany();
    await reading(e3.id, monthEnd(-1), 5);
    await reading(e3.id, monthStart(-1), 1);
    await close(noOwner.id, monthStart(-1)).expect(200);
    // Um equipamento junto depois do fecho não tem leituras nesse período, mas o período já está fechado.
    const e4 = await equipment({ companyId: c.id, brand: "Xerox" });
    await addEq(noOwner.id, e4.id).expect(200);
    await runScheduled();
    expect((await prisma().workItem.findMany()).map((t) => t.title)).toEqual(["Registar leituras do contrato CT-0001: Sede"]);
  });

  it("permissões e módulo: ver é para todos, escrever com a área; módulo desligado → 404; depende dos equipamentos", async () => {
    const c = await company();
    const ct = await newContract({ companyId: c.id });
    const reader = await as("LEITURA_APENAS");
    await api().get("/contracts").set("Authorization", reader).expect(200);
    await api().get(`/contracts/${ct.id}`).set("Authorization", tecnico).expect(200);
    await api().get(`/contracts/${ct.id}/periods`).set("Authorization", reader).expect(200);
    await api().get("/contract-periods").set("Authorization", reader).expect(200);
    await create({ companyId: c.id, title: "X", startDate: monthStart(0) }, reader).expect(403);
    await create({ companyId: c.id, title: "X", startDate: monthStart(0) }, tecnico).expect(403);
    await patch(ct.id, { title: "X" }, tecnico).expect(403);
    await api().delete(`/contracts/${ct.id}`).set("Authorization", tecnico).expect(403);
    await create({ companyId: c.id, title: "X", startDate: monthStart(0) }, await as("FINANCEIRO")).expect(201);
    await create({ companyId: c.id, title: "X", startDate: monthStart(0) }, await as("BACKOFFICE")).expect(201);
    // Campos personalizados do contrato: a mesma área.
    const field = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "CONTRACT", fieldLabel: "Ref. cliente", fieldType: "TEXT" }).expect(201)).body;
    await api().post("/custom-fields/values").set("Authorization", tecnico).send({ entityType: "CONTRACT", entityId: ct.id, values: [{ customFieldId: field.id, value: "x" }] }).expect(403);
    await api().post("/custom-fields/values").set("Authorization", comercial).send({ entityType: "CONTRACT", entityId: ct.id, values: [{ customFieldId: field.id, value: "x" }] }).expect(201);

    // Os equipamentos não se desligam com os contratos ligados.
    await api().patch("/modules/equipamentos").set("Authorization", admin).send({ enabled: false }).expect(400);
    await api().patch("/modules/contratos").set("Authorization", admin).send({ enabled: false }).expect(200);
    await api().get("/contracts").set("Authorization", admin).expect(404);
    await api().get("/contract-periods").set("Authorization", admin).expect(404);
    const e = await equipment({ companyId: c.id, brand: "Brother" });
    await api().get("/meter-readings").query({ equipmentId: e.id }).set("Authorization", admin).expect(404);
    await read(e.id, monthStart(0), 10, undefined, admin).expect(404);
    await api().get("/custom-fields/values").query({ entityType: "CONTRACT", entityId: ct.id }).set("Authorization", admin).expect(404);
    const catalog = (await api().get("/automation-rules/catalog").set("Authorization", admin).expect(200)).body;
    expect(catalog.entities.map((e: { id: string }) => e.id)).not.toContain("CONTRACT");
    // Os equipamentos continuam.
    await api().get("/equipment").set("Authorization", admin).expect(200);
  });
});
