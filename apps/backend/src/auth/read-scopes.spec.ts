import "reflect-metadata";
import { ROUTE_ARGS_METADATA } from "@nestjs/common/constants";
import { teamOf } from "./read-scopes";
import { CurrentUser } from "./decorators/current-user.decorator";
import { LeadsController } from "../leads/leads.controller";
import { DealsController } from "../deals/deals.controller";
import { TimelineController } from "../timeline/timeline.controller";
import { DashboardController } from "../dashboard/dashboard.controller";
import { AgendaController } from "../agenda/agenda.controller";
import { LeadDuplicatesController } from "../duplicates/duplicates.controller";
import { CustomFieldsController } from "../custom-fields/custom-fields.controller";
import { EmailIntakeController } from "../email-intake/email-intake.controller";
import { TasksController } from "../tasks/tasks.controller";

describe("teamOf (Fase 10b1)", () => {
  const users = [
    { id: "ana", managerId: null },
    { id: "bruno", managerId: "ana" },
    { id: "carla", managerId: "bruno" },
    { id: "duarte", managerId: "carla" },
    { id: "eva", managerId: "ana" },
    { id: "filipe", managerId: null },
  ];

  it("diretos e indiretos, sem o próprio nem quem está ao lado ou acima", () => {
    expect(teamOf(users, "ana").sort()).toEqual(["bruno", "carla", "duarte", "eva"]);
    expect(teamOf(users, "bruno").sort()).toEqual(["carla", "duarte"]);
    expect(teamOf(users, "duarte")).toEqual([]);
    expect(teamOf(users, "filipe")).toEqual([]);
    expect(teamOf(users, "ninguém")).toEqual([]);
  });

  it("um ciclo nos dados não o faz rodar para sempre", () => {
    const loop = [
      { id: "a", managerId: "c" },
      { id: "b", managerId: "a" },
      { id: "c", managerId: "b" },
    ];
    expect(teamOf(loop, "a").sort()).toEqual(["b", "c"]);
  });
});

/**
 * Teste estrutural: as rotas que leem ou ligam leads e negócios recebem o utilizador (o `viewer`). Sem ele o serviço
 * trata o pedido como código do sistema e vê tudo — um esquecimento abriria o âmbito sem ninguém dar por isso.
 */
describe("Rotas com âmbito de leitura recebem o utilizador (Fase 10b1)", () => {
  class Probe {
    handler(@CurrentUser() _user: unknown) {}
  }
  const probe = Object.values(Reflect.getMetadata(ROUTE_ARGS_METADATA, Probe, "handler") as Record<string, { factory: unknown }>)[0];
  const currentUserFactory = probe.factory;

  const routesOf = (controller: { prototype: object }) =>
    Object.getOwnPropertyNames(controller.prototype).filter(
      (name) => name !== "constructor" && Reflect.getMetadata("method", (controller.prototype as Record<string, object>)[name]) !== undefined,
    );
  const receivesUser = (controller: { prototype: object }, name: string) =>
    Object.values((Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, name) ?? {}) as Record<string, { factory?: unknown }>).some(
      (arg) => arg.factory === currentUserFactory,
    );

  // Todas as rotas, menos as que não tocam em registos (o modo das leads é configuração do módulo).
  const ALL_ROUTES: Array<[{ name: string; prototype: object }, string[]]> = [
    [LeadsController, ["settings", "updateSettings"]],
    [DealsController, []],
    [TimelineController, []],
    [DashboardController, []],
    [AgendaController, []],
    [LeadDuplicatesController, []],
  ];
  // Só estas rotas, em controllers que também servem outras coisas.
  const SOME_ROUTES: Array<[{ name: string; prototype: object }, string[]]> = [
    [CustomFieldsController, ["getValues", "getDefaults", "upsertValues"]],
    [EmailIntakeController, ["messages"]],
    [TasksController, ["create", "update"]],
  ];

  it.each(ALL_ROUTES)("%p: todas as rotas", (controller, except) => {
    const routes = routesOf(controller).filter((r) => !except.includes(r));
    expect(routes.length).toBeGreaterThan(0);
    expect(routes.filter((r) => !receivesUser(controller, r))).toEqual([]);
  });

  it.each(SOME_ROUTES)("%p: as rotas indicadas", (controller, names) => {
    expect(names.filter((r) => !routesOf(controller).includes(r))).toEqual([]);
    expect(names.filter((r) => !receivesUser(controller, r))).toEqual([]);
  });
});
