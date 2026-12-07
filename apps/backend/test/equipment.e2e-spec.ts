import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { Role } from "@prisma/client";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";
import { ModulesService } from "../src/modules/modules.service";
import { dayIn } from "../src/common/time-zone";
import { DEFAULT_TIME_ZONE } from "../src/time-entries/time-entry-rules";

// Fase 9a (docs/plano-fase-9-extras.md): equipamentos dos clientes e garantias, ligados às assistências.
describe("Equipamentos (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let admin: string;
  let tecnico: string;
  const as = async (role: Role) => bearerFor(app, await createUser(prisma(), role));

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    await app.get(ModulesService).reload();
    admin = await bearerFor(app, await createUser(prisma(), "ADMINISTRADOR"));
    tecnico = await bearerFor(app, await createUser(prisma(), "TECNICO", "Rui Técnico"));
  });

  afterAll(async () => {
    await app.close();
  });

  const company = async (name = "Gráfica São João") => (await api().post("/companies").set("Authorization", admin).send({ name }).expect(201)).body as { id: string };
  const contact = async (name: string, companyId?: string) => (await api().post("/contacts").set("Authorization", admin).send({ name, companyId }).expect(201)).body as { id: string };
  const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const create = (body: Record<string, unknown>, auth = tecnico) => api().post("/equipment").set("Authorization", auth).send(body);
  const newEquipment = async (body: Record<string, unknown>) => (await create(body).expect(201)).body;
  const list = async (query: Record<string, string> = {}) => (await api().get("/equipment").query(query).set("Authorization", tecnico).expect(200)).body.items as Array<{ code: string }>;
  const codes = async (query: Record<string, string> = {}) => (await list(query)).map((e) => e.code).sort();
  const newCase = (body: Record<string, unknown>) => api().post("/service-cases").set("Authorization", tecnico).send({ reportedProblem: "Encrava o papel", ...body });
  const patchCase = (id: string, body: Record<string, unknown>) => api().patch(`/service-cases/${id}`).set("Authorization", tecnico).send(body);
  const notes = async (entityType: "EQUIPMENT" | "TASK", id: string) =>
    (await prisma().timelineEvent.findMany({ where: { entityType, entityId: id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((e) => e.description);

  it("cria a ficha (EQ-0001) com cliente, datas e garantia pela data; valida o cliente, as datas e a série única", async () => {
    const c = await company();
    const other = await company("Papelaria Sul");
    const ana = await contact("Ana Costa", other.id);

    const e = await newEquipment({ companyId: c.id, name: " Multifunções da receção ", brand: "Brother", model: "MFC-L8900", serialNumber: " E78-001 ", location: "Receção", purchaseDate: plusDays(-100), warrantyUntil: plusDays(10), notes: "Contrato antigo" });
    expect(e).toMatchObject({
      code: "EQ-0001",
      company: { id: c.id, name: "Gráfica São João" },
      contact: null,
      name: "Multifunções da receção",
      serialNumber: "E78-001",
      purchaseDate: plusDays(-100),
      warrantyUntil: plusDays(10),
      warranty: "valid",
      active: true,
      serviceCaseCount: 0,
      createdBy: { name: "Rui Técnico" },
    });
    expect(e.searchText).toBeUndefined();
    expect(e.serialKey).toBeUndefined();
    expect(await notes("EQUIPMENT", e.id)).toEqual(["Equipamento EQ-0001 criado"]);

    // Cliente: pelo menos um; o contacto da empresa certa.
    expect((await create({ brand: "HP" }).expect(400)).body.message).toBe("Indica o cliente (empresa ou contacto)");
    expect((await create({ companyId: c.id, contactId: ana.id }).expect(400)).body.message).toBe("Esse contacto é de outra empresa");
    await create({ companyId: "nao-existe" }).expect(400);
    // A garantia não acaba antes da compra; dias, não horas.
    expect((await create({ companyId: c.id, purchaseDate: plusDays(0), warrantyUntil: plusDays(-1) }).expect(400)).body.message).toBe("A garantia não pode acabar antes da compra");
    await create({ companyId: c.id, warrantyUntil: "2026-02-30" }).expect(400);
    await create({ companyId: c.id, warrantyUntil: "2026-12-01T10:00:00Z" }).expect(400);

    // Série única sem distinguir maiúsculas nem espaços; a mensagem diz de quem é.
    expect((await create({ contactId: ana.id, serialNumber: "e78-001  " }).expect(409)).body.message).toBe("Esse n.º de série já é do equipamento EQ-0001");
    // Só de contacto, sem série (várias sem série podem existir); garantia sem data e passada.
    const a = await newEquipment({ contactId: ana.id, brand: "Epson" });
    const b = await newEquipment({ contactId: ana.id, brand: "Canon", warrantyUntil: plusDays(-1) });
    expect(a).toMatchObject({ code: "EQ-0002", warranty: "none", contact: { id: ana.id }, company: null });
    expect(b.warranty).toBe("expired");
    // Ao editar: a série de outro é recusada; a própria (com outra caixa) não.
    expect((await api().patch(`/equipment/${a.id}`).set("Authorization", tecnico).send({ serialNumber: "E78-001" }).expect(409)).body.message).toBe("Esse n.º de série já é do equipamento EQ-0001");
    await api().patch(`/equipment/${e.id}`).set("Authorization", tecnico).send({ serialNumber: "e78-001" }).expect(200);
    // A data nova tem de bater com a que fica.
    await api().patch(`/equipment/${e.id}`).set("Authorization", tecnico).send({ warrantyUntil: plusDays(-200) }).expect(400);
    // A base de dados também recusa (CHECKs e índice único), mesmo sem passar pelo serviço.
    await expect(prisma().equipment.create({ data: { brand: "Sem dono" } })).rejects.toThrow(/Equipment_tem_cliente/);
    await expect(prisma().equipment.create({ data: { companyId: c.id, serialNumber: " E78-001" } })).rejects.toThrow(/Unique constraint/);

    // Ao mesmo tempo, com a mesma série: um fica, os outros recebem 409 (nunca 500).
    const statuses = (await Promise.all(Array.from({ length: 6 }, () => create({ companyId: c.id, serialNumber: "SIMULTANEO-1" })))).map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409, 409, 409, 409]);
    // Outro pedido gravou a série entre a verificação e a gravação (simulado): 409 do índice único, não 500.
    const spy = jest.spyOn(prisma().equipment, "findUnique").mockResolvedValueOnce(null);
    expect((await create({ companyId: c.id, serialNumber: "simultaneo-1" }).expect(409)).body.message).toBe("Esse n.º de série já é de outro equipamento");
    spy.mockRestore();
  });

  it("edita: cliente, garantia, série e retirar/reativar ficam na timeline; retirado sai da lista por omissão", async () => {
    const c = await company();
    const d = await company("Distribuidora Norte");
    const e = await newEquipment({ companyId: c.id, brand: "HP", serialNumber: "CN1", warrantyUntil: plusDays(5) });
    const patch = (body: Record<string, unknown>) => api().patch(`/equipment/${e.id}`).set("Authorization", tecnico).send(body).expect(200);

    expect((await patch({ warrantyUntil: plusDays(-5), location: "Armazém" })).body).toMatchObject({ warranty: "expired", location: "Armazém" });
    await patch({ warrantyUntil: null });
    await patch({ serialNumber: "CN2" });
    await patch({ serialNumber: null });
    await patch({ companyId: d.id });
    expect((await patch({ active: false })).body.active).toBe(false);
    expect(await codes()).toEqual([]);
    expect(await codes({ active: "false" })).toEqual(["EQ-0001"]);
    expect(await codes({ active: "all" })).toEqual(["EQ-0001"]);
    await patch({ active: true });
    await patch({ name: "Sem mudanças na timeline" });

    const d2 = plusDays(-5).split("-").reverse().join("/");
    expect(await notes("EQUIPMENT", e.id)).toEqual([
      "Equipamento EQ-0001 criado",
      `Garantia até ${d2}`,
      "Data da garantia apagada",
      "N.º de série: CN2",
      "N.º de série apagado",
      "Cliente alterado: Distribuidora Norte",
      "Equipamento retirado",
      "Equipamento reativado",
    ]);
    // Tirar o cliente todo não pode.
    await api().patch(`/equipment/${e.id}`).set("Authorization", tecnico).send({ companyId: null }).expect(400);
  });

  it("lista: pesquisa sem acentos (número, nome, marca, série, cliente) e filtros por cliente e garantia", async () => {
    const c = await company("Gráfica São João");
    const d = await company("Papelaria Sul");
    const joana = await contact("Joana Antunes");
    await newEquipment({ companyId: c.id, name: "Multifunções da receção", brand: "Brother", serialNumber: "BR-77", warrantyUntil: plusDays(30) });
    await newEquipment({ companyId: d.id, brand: "Kyocera", model: "TASKalfa 2554ci", warrantyUntil: plusDays(-30) });
    await newEquipment({ contactId: joana.id, brand: "HP", location: "Escritório" });
    // O último dia da garantia (hoje, no fuso da empresa) ainda conta como «em garantia».
    const lastDay = await newEquipment({ companyId: d.id, brand: "Ricoh", warrantyUntil: dayIn(new Date(), DEFAULT_TIME_ZONE) });
    expect(lastDay.warranty).toBe("valid");

    expect(await codes({ search: "multifuncoes da RECECAO" })).toEqual(["EQ-0001"]);
    expect(await codes({ search: "eq-2" })).toEqual(["EQ-0002"]);
    expect(await codes({ search: "0003" })).toEqual(["EQ-0003"]);
    expect(await codes({ search: "br-77" })).toEqual(["EQ-0001"]);
    expect(await codes({ search: "taskalfa" })).toEqual(["EQ-0002"]);
    expect(await codes({ search: "sao joao" })).toEqual(["EQ-0001"]);
    expect(await codes({ search: "antunes" })).toEqual(["EQ-0003"]);
    expect(await codes({ search: "escritorio" })).toEqual(["EQ-0003"]);
    expect(await codes({ companyId: d.id })).toEqual(["EQ-0002", "EQ-0004"]);
    expect(await codes({ contactId: joana.id })).toEqual(["EQ-0003"]);
    expect(await codes({ warranty: "valid" })).toEqual(["EQ-0001", "EQ-0004"]);
    expect(await codes({ warranty: "expired" })).toEqual(["EQ-0002"]);
    expect(await codes({ warranty: "none" })).toEqual(["EQ-0003"]);
    await api().get("/equipment").query({ warranty: "talvez" }).set("Authorization", tecnico).expect(400);

    // Paginada: mais recentes primeiro.
    const page = (await api().get("/equipment").query({ limit: 2 }).set("Authorization", tecnico).expect(200)).body;
    expect(page.items.map((e: { code: string }) => e.code)).toEqual(["EQ-0004", "EQ-0003"]);
    const next = (await api().get("/equipment").query({ limit: 2, cursor: page.nextCursor }).set("Authorization", tecnico).expect(200)).body;
    expect(next.items.map((e: { code: string }) => e.code)).toEqual(["EQ-0002", "EQ-0001"]);
    expect(next.nextCursor).toBeNull();
  });

  it("assistência nova com equipamento: copia os dados, garantia pela data, cliente herdado ou validado, retirado recusado", async () => {
    const c = await company();
    const other = await company("Papelaria Sul");
    const ana = await contact("Ana Costa", c.id);
    const rui = await contact("Rui Silva");
    const valid = await newEquipment({ companyId: c.id, contactId: ana.id, brand: "Brother", model: "MFC-L8900", serialNumber: "E78", warrantyUntil: plusDays(10) });
    const expired = await newEquipment({ companyId: c.id, brand: "HP", warrantyUntil: plusDays(-10) });
    const noDate = await newEquipment({ contactId: rui.id, brand: "Epson" });

    // Sem cliente no pedido: fica com o do equipamento. Os dados do equipamento por cima dos do pedido.
    const s1 = (await newCase({ equipmentId: valid.id, brand: "Outra", serialNumber: "XPTO" }).expect(201)).body;
    expect(s1).toMatchObject({
      code: "AS-0001",
      brand: "Brother",
      model: "MFC-L8900",
      serialNumber: "E78",
      underWarranty: "YES",
      equipmentId: valid.id,
      equipment: { code: "EQ-0001", warranty: "valid", warrantyUntil: plusDays(10) },
      workItem: { company: { id: c.id }, contact: { id: ana.id } },
    });
    expect(await notes("EQUIPMENT", valid.id)).toEqual(["Equipamento EQ-0001 criado", "Assistência AS-0001 ligada"]);

    // Com cliente: tem de ser o dono (a empresa, também pela do contacto; sem empresa no equipamento, o contacto).
    expect((await newCase({ equipmentId: expired.id, contactId: ana.id }).expect(201)).body).toMatchObject({ underWarranty: "NO", brand: "HP" });
    expect((await newCase({ equipmentId: expired.id, companyId: other.id }).expect(400)).body.message).toBe("O equipamento EQ-0002 é de outro cliente");
    expect((await newCase({ equipmentId: noDate.id, contactId: rui.id }).expect(201)).body.underWarranty).toBe("UNKNOWN");
    expect((await newCase({ equipmentId: noDate.id, companyId: c.id }).expect(400)).body.message).toBe("O equipamento EQ-0003 é de outro cliente");
    // A garantia do pedido prevalece.
    expect((await newCase({ equipmentId: valid.id, underWarranty: "NO" }).expect(201)).body.underWarranty).toBe("NO");
    await newCase({ equipmentId: "nao-existe" }).expect(400);

    // Retirado: não se liga a assistências novas.
    await api().patch(`/equipment/${noDate.id}`).set("Authorization", tecnico).send({ active: false }).expect(200);
    expect((await newCase({ equipmentId: noDate.id }).expect(400)).body.message).toBe("O equipamento EQ-0003 está retirado");

    // Assistências do equipamento e contagem na ficha.
    const cases = (await api().get("/service-cases").query({ equipmentId: valid.id }).set("Authorization", tecnico).expect(200)).body.items;
    expect(cases.map((s: { code: string }) => s.code).sort()).toEqual(["AS-0001", "AS-0004"]);
    expect((await api().get(`/equipment/${valid.id}`).set("Authorization", tecnico).expect(200)).body.serviceCaseCount).toBe(2);
  });

  it("ligar e desligar numa assistência existente: copia, herda o cliente se não tiver, notas nas duas timelines", async () => {
    const c = await company();
    const e1 = await newEquipment({ companyId: c.id, brand: "Brother", serialNumber: "E1", warrantyUntil: plusDays(3) });
    const e2 = await newEquipment({ companyId: c.id, model: "Só modelo" });
    const s = (await newCase({ brand: "Escrita à mão", underWarranty: "NO" }).expect(201)).body;
    expect(s.equipment).toBeNull();

    const linked = (await patchCase(s.workItemId, { equipmentId: e1.id }).expect(200)).body;
    expect(linked).toMatchObject({ brand: "Brother", serialNumber: "E1", underWarranty: "YES", equipment: { code: "EQ-0001" }, workItem: { company: { id: c.id } } });
    // Trocar para um equipamento sem data: a garantia e a marca ficam (o equipamento não as tem); o modelo vem.
    const swapped = (await patchCase(s.workItemId, { equipmentId: e2.id }).expect(200)).body;
    expect(swapped).toMatchObject({ brand: "Brother", model: "Só modelo", underWarranty: "YES", equipment: { code: "EQ-0002" } });
    // Repetir o mesmo não volta a copiar nem a escrever notas.
    await patchCase(s.workItemId, { equipmentId: e2.id, model: "Corrigido" }).expect(200);
    // Desligar: os dados copiados ficam.
    const unlinked = (await patchCase(s.workItemId, { equipmentId: null }).expect(200)).body;
    expect(unlinked).toMatchObject({ equipmentId: null, equipment: null, brand: "Brother", model: "Corrigido" });

    expect(await notes("EQUIPMENT", e1.id)).toEqual(["Equipamento EQ-0001 criado", "Assistência AS-0001 ligada", "Assistência AS-0001 desligada"]);
    expect(await notes("EQUIPMENT", e2.id)).toEqual(["Equipamento EQ-0002 criado", "Assistência AS-0001 ligada", "Assistência AS-0001 desligada"]);
    const caseNotes = await notes("TASK", s.workItemId);
    expect(caseNotes.filter((n) => n?.startsWith("Equipamento"))).toEqual(["Equipamento EQ-0001 ligado", "Equipamento EQ-0001 desligado", "Equipamento EQ-0002 ligado", "Equipamento EQ-0002 desligado"]);

    // Com cliente diferente do do equipamento: recusa.
    const other = await company("Papelaria Sul");
    const s2 = (await newCase({ companyId: other.id }).expect(201)).body;
    expect((await patchCase(s2.workItemId, { equipmentId: e1.id }).expect(400)).body.message).toBe("O equipamento EQ-0001 é de outro cliente");
  });

  it("«Criar ficha do equipamento» a partir da assistência: nova, reaproveitada do mesmo cliente, recusada de outro cliente", async () => {
    const c = await company();
    const other = await company("Papelaria Sul");
    const s1 = (await newCase({ companyId: c.id, brand: "Ricoh", model: "MP 2014", serialNumber: " R-55 " }).expect(201)).body;
    const fromCase = (id: string, auth = tecnico) => api().post(`/service-cases/${id}/equipment`).set("Authorization", auth);

    const r1 = (await fromCase(s1.workItemId).expect(200)).body;
    expect(r1).toMatchObject({ equipment: { code: "EQ-0001", brand: "Ricoh", model: "MP 2014", serialNumber: "R-55", warranty: "none" } });
    const eq = (await api().get(`/equipment/${r1.equipmentId}`).set("Authorization", tecnico).expect(200)).body;
    expect(eq).toMatchObject({ company: { id: c.id }, warrantyUntil: null, serviceCaseCount: 1 });
    expect(await notes("EQUIPMENT", eq.id)).toEqual(["Equipamento EQ-0001 criado a partir da assistência AS-0001", "Assistência AS-0001 ligada"]);
    // Já tem equipamento.
    expect((await fromCase(s1.workItemId).expect(409)).body.message).toBe("A assistência já tem equipamento");

    // Mesma série (outra caixa), mesmo cliente: liga ao existente.
    const s2 = (await newCase({ companyId: c.id, serialNumber: "r-55" }).expect(201)).body;
    expect((await fromCase(s2.workItemId).expect(200)).body.equipmentId).toBe(eq.id);
    expect(await prisma().equipment.count()).toBe(1);
    // Mesma série, outro cliente: 409.
    const s3 = (await newCase({ companyId: other.id, serialNumber: "R-55" }).expect(201)).body;
    expect((await fromCase(s3.workItemId).expect(409)).body.message).toBe("Esse n.º de série é do equipamento EQ-0001, de outro cliente");
    // Sem cliente ou sem dados: 400.
    const s4 = (await newCase({ brand: "HP" }).expect(201)).body;
    expect((await fromCase(s4.workItemId).expect(400)).body.message).toBe("A assistência não tem cliente: indica-o antes de criar a ficha");
    const s5 = (await newCase({ companyId: c.id }).expect(201)).body;
    expect((await fromCase(s5.workItemId).expect(400)).body.message).toBe("A assistência não tem marca, modelo nem n.º de série");
    // Retirado com essa série: pede para reativar.
    await api().patch(`/equipment/${eq.id}`).set("Authorization", tecnico).send({ active: false }).expect(200);
    const s6 = (await newCase({ companyId: c.id, serialNumber: "R-55" }).expect(201)).body;
    expect((await fromCase(s6.workItemId).expect(409)).body.message).toBe("Esse n.º de série é do equipamento EQ-0001, que está retirado: reativa-o primeiro");

    // Área «Equipamentos»: o Financeiro escreve tarefas, mas não equipamentos.
    const s7 = (await newCase({ companyId: c.id, brand: "Canon" }).expect(201)).body;
    await fromCase(s7.workItemId, await as("FINANCEIRO")).expect(403);
    await fromCase("nao-existe").expect(404);
  });

  it("apagar: só sem assistências; empresa, contacto e produto com equipamentos não se apagam; campos personalizados vão juntamente", async () => {
    const c = await company();
    const ana = await contact("Ana Costa");
    const product = (await api().post("/products").set("Authorization", admin).send({ sku: "IMP-1", name: "Impressora", salePrice: 100, vatRate: 23 }).expect(201)).body;
    const e = await newEquipment({ companyId: c.id, productId: product.id, brand: "HP" });
    expect(e.product).toMatchObject({ id: product.id, sku: "IMP-1", name: "Impressora" });
    const f = await newEquipment({ contactId: ana.id, brand: "Epson" });
    await create({ companyId: c.id, productId: "nao-existe" }).expect(400);

    await api().delete(`/companies/${c.id}`).set("Authorization", admin).expect(409);
    await api().delete(`/contacts/${ana.id}`).set("Authorization", admin).expect(409);
    expect((await api().delete(`/products/${product.id}`).set("Authorization", admin).expect(409)).body.message).toBe("O produto está em equipamentos de clientes: desativa-o em vez de o apagar");

    const field = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "EQUIPMENT", fieldLabel: "Contador inicial", fieldType: "NUMBER" }).expect(201)).body;
    await api().post("/custom-fields/values").set("Authorization", tecnico).send({ entityType: "EQUIPMENT", entityId: f.id, values: [{ customFieldId: field.id, value: 1200 }] }).expect(201);

    await newCase({ equipmentId: e.id }).expect(201);
    expect((await api().delete(`/equipment/${e.id}`).set("Authorization", tecnico).expect(409)).body.message).toBe("O equipamento tem assistências: retira-o em vez de o apagar");
    await api().delete(`/equipment/${f.id}`).set("Authorization", tecnico).expect(204);
    expect(await prisma().customFieldValue.count({ where: { entityType: "EQUIPMENT", entityId: f.id } })).toBe(0);
    await api().get(`/equipment/${f.id}`).set("Authorization", tecnico).expect(404);
    await api().delete(`/contacts/${ana.id}`).set("Authorization", admin).expect(204);
    // Apagar fica na auditoria.
    expect(await prisma().auditEvent.count({ where: { action: "equipment.deleted", targetId: f.id } })).toBe(1);
  });

  it("permissões e módulo: ver é para todos, escrever com a área; módulo desligado → 404 e as assistências não se ligam", async () => {
    const c = await company();
    const e = await newEquipment({ companyId: c.id, brand: "HP" });
    const reader = await as("LEITURA_APENAS");
    const financeiro = await as("FINANCEIRO");
    await api().get("/equipment").set("Authorization", reader).expect(200);
    await api().get(`/equipment/${e.id}`).set("Authorization", financeiro).expect(200);
    await create({ companyId: c.id }, reader).expect(403);
    await create({ companyId: c.id }, financeiro).expect(403);
    await api().patch(`/equipment/${e.id}`).set("Authorization", financeiro).send({ name: "x" }).expect(403);
    await api().delete(`/equipment/${e.id}`).set("Authorization", reader).expect(403);
    await create({ companyId: c.id }, await as("COMERCIAL")).expect(201);
    await create({ companyId: c.id }, await as("BACKOFFICE")).expect(201);
    // Os campos personalizados do equipamento seguem a mesma área.
    const field = (await api().post("/custom-fields").set("Authorization", admin).send({ entityType: "EQUIPMENT", fieldLabel: "Cor", fieldType: "TEXT" }).expect(201)).body;
    await api().post("/custom-fields/values").set("Authorization", financeiro).send({ entityType: "EQUIPMENT", entityId: e.id, values: [{ customFieldId: field.id, value: "x" }] }).expect(403);

    const s = (await newCase({ companyId: c.id, brand: "HP" }).expect(201)).body;
    // Os contratos (9b) dependem dos equipamentos: desligam-se primeiro.
    await api().patch("/modules/contratos").set("Authorization", admin).send({ enabled: false }).expect(200);
    await api().patch("/modules/equipamentos").set("Authorization", admin).send({ enabled: false }).expect(200);
    await api().get("/equipment").set("Authorization", admin).expect(404);
    await api().get("/custom-fields/values").query({ entityType: "EQUIPMENT", entityId: e.id }).set("Authorization", admin).expect(404);
    expect((await newCase({ equipmentId: e.id }).expect(400)).body.message).toBe("O módulo «Equipamentos» está desligado");
    await patchCase(s.workItemId, { equipmentId: e.id }).expect(400);
    await api().post(`/service-cases/${s.workItemId}/equipment`).set("Authorization", tecnico).expect(404);
    // As assistências continuam (sem equipamento).
    await newCase({ companyId: c.id }).expect(201);
  });
});
