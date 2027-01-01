import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { MapAccuracy, MapLocationSource, Prisma, WorkItemStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { ExtensionSettingsService } from "../extensions/extension-settings.service";
import { ScopesService } from "../auth/scopes.service";
import { Viewer } from "../auth/read-scopes";
import { isTimeZone } from "../common/time-zone";
import { SERVICE_CASE_TYPE } from "../work-item-types/system-types";
import { RequestPacer } from "./geocoding.provider";
import { OsrmProvider, RouterError, RoutingProvider } from "./routing.provider";
import { validBaseUrl } from "./maps-rules";
import {
  LatLng,
  MAX_STOPS,
  PUBLIC_OSRM_URL,
  ROUTER_MIN_INTERVAL_MS,
  ROUTE_CACHE_MAX,
  ROUTE_CACHE_TTL_MS,
  RouteLeg,
  RouteResult,
  RouterChoice,
  TtlCache,
  googleDirectionsLinks,
  parseRouteBase,
  shortestOrder,
  straightMatrix,
  straightRoute,
} from "./route-rules";
import { MapRouteQueryDto, RouteOrder, RouteStart } from "./dto/maps.dto";

/**
 * A rota do dia (Fase 10g2, docs/plano-fase-10-modulos-adicionais.md): as tarefas de uma pessoa num dia (por omissão
 * as visitas e as assistências), juntas por empresa, por ordem, com os troços do OSRM (ou em linha reta), o aviso de
 * ausência e as ligações para a navegação. Só lê: nada se guarda.
 */

/** Os tipos da rota quando não se escolhe nenhum. */
export const DEFAULT_ROUTE_TYPES = ["VISITA", SERVICE_CASE_TYPE];

export interface RouteItem {
  id: string;
  title: string;
  typeId: string;
  typeName: string;
  status: WorkItemStatus;
  /** O início marcado, senão o prazo. */
  at: string;
  end: string | null;
  scheduled: boolean;
}

interface CompanyRef {
  id: string;
  name: string;
  address: string | null;
  postalCode: string | null;
  city: string | null;
}

export interface RouteStop extends LatLng {
  company: CompanyRef;
  accuracy: MapAccuracy | null;
  source: MapLocationSource | null;
  items: RouteItem[];
  /** O troço até esta paragem (nenhum na primeira, quando é a partida). */
  leg: RouteLeg | null;
}

@Injectable()
export class RouteService {
  /** Um caminho por fornecedor (o público a 1 pedido por segundo, somando todos os utilizadores). */
  private readonly pacers = new Map<string, RequestPacer>();
  private readonly cache = new TtlCache<unknown>(ROUTE_CACHE_TTL_MS, ROUTE_CACHE_MAX);

  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly settings: ExtensionSettingsService,
    private readonly scopes: ScopesService,
  ) {}

  private values() {
    const v = this.settings.get("mapas");
    const text = (k: string) => (typeof v[k] === "string" ? (v[k] as string) : "");
    return { router: (text("router") || "NONE") as RouterChoice, osrmUrl: text("osrmUrl"), routeBase: parseRouteBase(text("routeBase")) };
  }

  /** O fornecedor das rotas, ou o porquê de não haver (em linha reta). */
  private provider(): { provider: RoutingProvider | null; problem: string | null } {
    const v = this.values();
    if (v.router === "NONE") return { provider: null, problem: null };
    const base = v.router === "OSRM_PUBLIC" ? PUBLIC_OSRM_URL : validBaseUrl(v.osrmUrl);
    if (!base) return { provider: null, problem: "O endereço do OSRM próprio não serve: as distâncias são em linha reta" };
    const key = `${v.router}|${base}`;
    let pacer = this.pacers.get(key);
    if (!pacer) this.pacers.set(key, (pacer = new RequestPacer(ROUTER_MIN_INTERVAL_MS[v.router])));
    return { provider: new OsrmProvider(v.router, base, pacer, this.cache), problem: null };
  }

  config() {
    const v = this.values();
    return { router: v.router, routerProblem: this.provider().problem, hasRouteBase: v.routeBase !== null };
  }

  async route(q: MapRouteQueryDto, viewer: Viewer) {
    const tz = q.tz ?? "UTC";
    if (!isTimeZone(tz)) throw new BadRequestException("Fuso horário desconhecido");
    const day = new Date(`${q.date}T00:00:00Z`);
    if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== q.date) throw new BadRequestException("Dia inválido");
    const userId = q.userId ?? viewer.userId;
    const allowed = await this.scopes.workItemAssignees(viewer);
    if (allowed && !allowed.includes(userId)) throw new ForbiddenException("Não podes ver as tarefas desta pessoa");
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true } });
    if (!user) throw new NotFoundException("Pessoa não encontrada");

    const warnings: string[] = [];
    const { stops: allStops, noCompany, noPosition } = await this.stopsOf(userId, q.date, tz, this.typesOf(q.typeIds));
    const stops = allStops.slice(0, MAX_STOPS);
    const leftOut = allStops.length - stops.length;
    if (leftOut > 0) warnings.push(`Só cabem ${MAX_STOPS} paragens numa rota: ${leftOut} ${leftOut === 1 ? "ficou" : "ficaram"} de fora (as últimas pela hora)`);

    const { routeBase } = this.values();
    const start: RouteStart = q.start ?? (routeBase ? "BASE" : "FIRST");
    if (start === "BASE" && !routeBase) throw new BadRequestException("Não há sede nas definições do módulo: escolhe outra partida");
    const origin: LatLng | null = start === "BASE" ? routeBase : start === "HERE" ? { latitude: q.lat!, longitude: q.lng! } : null;
    const order: RouteOrder = q.order ?? "TIME";
    const roundTrip = q.roundTrip ?? false;

    const { provider, problem } = this.provider();
    if (problem) warnings.push(problem);
    let used: string = provider?.id ?? "STRAIGHT";
    const fallBack = () => {
      if (used !== "STRAIGHT") warnings.push("O OSRM não respondeu: as distâncias são em linha reta");
      used = "STRAIGHT";
    };

    // Os pontos: a partida (se houver) e as paragens pela hora. O índice 0 fica sempre no início.
    const points: LatLng[] = [...(origin ? [origin] : []), ...stops];
    let sequence = points.map((_, i) => i);
    if (order === "SHORTEST" && points.length > 2) {
      let matrix: number[][] | null = null;
      if (provider) matrix = await provider.matrix(points).catch((err) => (err instanceof RouterError ? null : Promise.reject(err)));
      if (!matrix) {
        fallBack();
        matrix = straightMatrix(points);
      }
      sequence = shortestOrder(matrix, roundTrip);
    }
    const path = sequence.map((i) => points[i]);
    if (roundTrip && path.length > 1) path.push(path[0]);

    let result: RouteResult = straightRoute(path);
    if (path.length > 1 && used !== "STRAIGHT" && provider) {
      const fromProvider = await provider.route(path).catch((err) => (err instanceof RouterError ? null : Promise.reject(err)));
      if (fromProvider) result = fromProvider;
      else fallBack();
    }

    // Os troços por paragem: o i-ésimo troço chega ao ponto i+1 do caminho.
    const legAt = (pathIndex: number) => (pathIndex > 0 ? result.legs[pathIndex - 1] : null);
    const ordered = sequence
      .map((pointIndex, pathIndex) => ({ pointIndex, pathIndex }))
      .filter(({ pointIndex }) => !origin || pointIndex > 0)
      .map(({ pointIndex, pathIndex }): RouteStop => ({ ...stops[pointIndex - (origin ? 1 : 0)], leg: legAt(pathIndex) ?? null }));
    const back = roundTrip && path.length > 1 ? result.legs[result.legs.length - 1] : null;
    const meters = result.legs.reduce((sum, leg) => sum + leg.meters, 0);
    const seconds = result.legs.every((leg) => leg.seconds !== null) ? result.legs.reduce((sum, leg) => sum + leg.seconds!, 0) : null;

    return {
      user,
      date: q.date,
      order,
      start,
      roundTrip,
      provider: used,
      origin,
      stops: ordered,
      back,
      totals: { meters, seconds: result.legs.length ? seconds : null },
      geometry: result.geometry,
      links: googleDirectionsLinks(path, origin !== null),
      absence: await this.absenceOf(userId, q.date, viewer),
      warnings,
      noCompany,
      noPosition,
    };
  }

  /** Os tipos pedidos (ou os por omissão), sem as assistências quando o módulo delas está desligado. */
  private typesOf(typeIds: string[] | undefined): string[] {
    const types = typeIds?.length ? [...new Set(typeIds)] : DEFAULT_ROUTE_TYPES;
    return this.modules.isEnabled("assistencias") ? types : types.filter((t) => t !== SERVICE_CASE_TYPE);
  }

  /** As tarefas do dia, juntas por empresa e pela hora; à parte as sem empresa e as de empresas sem posição. */
  private async stopsOf(userId: string, date: string, tz: string, typeIds: string[]) {
    if (typeIds.length === 0) return { stops: [] as Array<Omit<RouteStop, "leg">>, noCompany: [], noPosition: [] };
    // O dia no fuso pedido; o intervalo largo à volta só serve para usar o índice da agenda.
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT w.id FROM "WorkItem" w
      WHERE w."assigneeId" = ${userId} AND w."typeId" IN (${Prisma.join(typeIds)}) AND w.status <> 'CANCELLED'
        AND w."agendaAt" >= ${date}::date - interval '2 days' AND w."agendaAt" < ${date}::date + interval '3 days'
        AND to_char((w."agendaAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, 'YYYY-MM-DD') = ${date}`;
    const items = await this.prisma.workItem.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      select: {
        id: true,
        title: true,
        status: true,
        typeId: true,
        type: { select: { name: true } },
        scheduledStart: true,
        scheduledEnd: true,
        agendaAt: true,
        company: {
          select: {
            id: true,
            name: true,
            address: true,
            postalCode: true,
            city: true,
            mapLocation: { select: { status: true, latitude: true, longitude: true, accuracy: true, source: true } },
          },
        },
      },
    });
    items.sort((a, b) => a.agendaAt!.getTime() - b.agendaAt!.getTime() || a.title.localeCompare(b.title, "pt") || a.id.localeCompare(b.id));

    const stops = new Map<string, Omit<RouteStop, "leg">>();
    const noPosition = new Map<string, { company: CompanyRef; items: RouteItem[] }>();
    const noCompany: RouteItem[] = [];
    for (const w of items) {
      const item: RouteItem = {
        id: w.id,
        title: w.title,
        typeId: w.typeId,
        typeName: w.type.name,
        status: w.status,
        at: w.agendaAt!.toISOString(),
        end: w.scheduledStart ? (w.scheduledEnd?.toISOString() ?? null) : null,
        scheduled: w.scheduledStart !== null,
      };
      if (!w.company) {
        noCompany.push(item);
        continue;
      }
      const { mapLocation: loc, ...company } = w.company;
      if (loc?.status !== "FOUND" || loc.latitude === null || loc.longitude === null) {
        const entry = noPosition.get(company.id) ?? { company, items: [] };
        entry.items.push(item);
        noPosition.set(company.id, entry);
        continue;
      }
      const stop = stops.get(company.id) ?? { company, latitude: loc.latitude, longitude: loc.longitude, accuracy: loc.accuracy, source: loc.source, items: [] };
      stop.items.push(item);
      stops.set(company.id, stop);
    }
    // As paragens pela primeira tarefa de cada uma (os itens já vêm pela hora); empate pelo nome da empresa.
    const ordered = [...stops.values()].sort((a, b) => a.items[0].at.localeCompare(b.items[0].at) || a.company.name.localeCompare(b.company.name, "pt"));
    return { stops: ordered, noCompany, noPosition: [...noPosition.values()] };
  }

  /**
   * A ausência aprovada da pessoa nesse dia (módulo das férias), só para quem vê as ausências dela. O tipo só aparece
   * a quem o pode ver (a regra da agenda: os tipos sensíveis escondem-se aos outros).
   */
  private async absenceOf(userId: string, date: string, viewer: Viewer): Promise<string | null> {
    if (!this.modules.isEnabled("ferias")) return null;
    const users = await this.scopes.leaveUsers(viewer);
    if (users && !users.includes(userId)) return null;
    const day = new Date(`${date}T00:00:00Z`);
    const leave = await this.prisma.leaveRequest.findFirst({
      where: { userId, status: "APPROVED", startDate: { lte: day }, endDate: { gte: day } },
      orderBy: [{ startDate: "asc" }, { id: "asc" }],
      select: { startDate: true, endDate: true, startHalf: true, endHalf: true, type: { select: { name: true, sensitive: true } } },
    });
    if (!leave) return null;
    const hidden = leave.type.sensitive && userId !== viewer.userId && !this.scopes.managesLeave(viewer);
    const first = leave.startDate.getTime() === day.getTime();
    const last = leave.endDate.getTime() === day.getTime();
    const when = first && leave.startHalf ? "à tarde" : last && leave.endHalf ? "de manhã" : "neste dia";
    return `Ausente ${when}${hidden ? "" : ` (${leave.type.name})`}`;
  }
}
