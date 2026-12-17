import { INestApplication } from "@nestjs/common";
import * as request from "supertest";
import { bearerFor, createTestApp, createUser, prismaOf, resetDatabase } from "./helpers";

// Empresas e contactos: um email em branco conta como «sem email» (a ficha manda «» quando o campo fica vazio).
describe("Empresas e contactos (e2e)", () => {
  let app: INestApplication;
  const api = () => request(app.getHttpServer());
  const prisma = () => prismaOf(app);
  let comercial: string;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma());
    comercial = await bearerFor(app, await createUser(prisma(), "COMERCIAL"));
  });

  afterAll(async () => {
    await app.close();
  });

  it("email em branco: cria sem email, apaga ao alterar; um email inválido continua recusado", async () => {
    const company = (await api().post("/companies").set("Authorization", comercial).send({ name: "Sem email", email: "", website: "" }).expect(201)).body;
    expect(company.email).toBeNull();
    expect((await api().post("/companies").set("Authorization", comercial).send({ name: "Espaços", email: "   " }).expect(201)).body.email).toBeNull();
    expect((await api().post("/companies").set("Authorization", comercial).send({ name: "Mau", email: "não-é-email" }).expect(400)).body.message).toEqual(["O email não é válido"]);

    await api().patch(`/companies/${company.id}`).set("Authorization", comercial).send({ email: "geral@empresa.pt" }).expect(200);
    expect((await api().patch(`/companies/${company.id}`).set("Authorization", comercial).send({ email: "" }).expect(200)).body.email).toBeNull();

    const contact = (await api().post("/contacts").set("Authorization", comercial).send({ name: "Rui", email: "" }).expect(201)).body;
    expect(contact.email).toBeNull();
    expect((await api().post("/contacts").set("Authorization", comercial).send({ name: "Rui", email: "rui@" }).expect(400)).body.message).toEqual(["O email não é válido"]);
    await api().patch(`/contacts/${contact.id}`).set("Authorization", comercial).send({ email: "rui@empresa.pt" }).expect(200);
    expect((await api().patch(`/contacts/${contact.id}`).set("Authorization", comercial).send({ email: " " }).expect(200)).body.email).toBeNull();
  });
});
