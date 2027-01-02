import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ScopesService } from "../auth/scopes.service";
import { Viewer } from "../auth/read-scopes";
import { SlaService } from "../sla/sla.service";
import { indicatorPeriod } from "../service-cases/service-indicators.service";
import { ServiceRequestIndicatorsQueryDto } from "./dto/service-requests.dto";
import { hoursOf, measureOf } from "./indicator-rules";

type Summary = {
  received: bigint;
  resolved: bigint;
  closed: bigint;
  open: bigint;
  waitingUs: bigint;
  waitingCustomer: bigint;
  queued: bigint;
  firstAvg: number | null;
  firstMedian: number | null;
  firstCount: bigint;
  resolutionAvg: number | null;
  resolutionMedian: number | null;
  responseMet: bigint;
  responseMissed: bigint;
  resolutionMet: bigint;
  resolutionMissed: bigint;
  openAtRisk: bigint;
  openBreached: bigint;
  toServiceCase: bigint;
  toLead: bigint;
  toOrder: bigint;
};
type Group = { key: string | null; name: string | null; received: bigint; resolved: bigint; open: bigint; firstMedian: number | null };

/**
 * Indicadores do atendimento (Fase 10h4, docs/plano-fase-10-modulos-adicionais.md), num período [from, to) e,
 * opcionalmente, de uma pessoa (o responsável atual) e de um canal. Contam os pedidos que quem lê vê na caixa: os dos
 * responsáveis do seu âmbito e os por atribuir. Os números «agora» (em aberto, em risco, falhados) não têm período.
 */
@Injectable()
export class ServiceRequestIndicatorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scopes: ScopesService,
    private readonly sla: SlaService,
  ) {}

  async indicators(query: ServiceRequestIndicatorsQueryDto, viewer: Viewer) {
    const { from, to } = indicatorPeriod(query);
    const now = new Date();
    const allowed = await this.scopes.workItemAssignees(viewer);
    const scope = !allowed
      ? Prisma.empty
      : allowed.length
        ? Prisma.sql`AND (w."assigneeId" IN (${Prisma.join(allowed)}) OR sr."queuedAt" IS NOT NULL)`
        : Prisma.sql`AND sr."queuedAt" IS NOT NULL`;
    const assignee = query.assigneeId ? Prisma.sql`AND w."assigneeId" = ${query.assigneeId}` : Prisma.empty;
    const channel = query.channel ? Prisma.sql`AND sr."channel"::text = ${query.channel}` : Prisma.empty;
    const base = Prisma.sql`
      SELECT sr."workItemId", sr."channel"::text AS channel, sr."awaiting"::text AS awaiting, sr."queuedAt", sr."createdAt",
             sr."firstResponseAt", sr."respondedAt", sr."responseDueAt", sr."responseRiskAt", sr."resolutionDueAt", sr."resolutionRiskAt",
             sr."serviceCaseId", sr."leadId", sr."orderId", w."status"::text AS status, w."closedAt", w."assigneeId"
      FROM "ServiceRequest" sr JOIN "WorkItem" w ON w."id" = sr."workItemId"
      WHERE TRUE ${scope} ${assignee} ${channel}`;

    // As condições, pelo nome da coluna na CTE «b».
    const created = Prisma.sql`b."createdAt" >= ${from} AND b."createdAt" < ${to}`;
    const doneIn = Prisma.sql`b.status = 'DONE' AND b."closedAt" >= ${from} AND b."closedAt" < ${to}`;
    const open = Prisma.sql`b.status IN ('PENDING', 'IN_PROGRESS')`;
    const firstIn = Prisma.sql`b."firstResponseAt" >= ${from} AND b."firstResponseAt" < ${to}`;
    const firstSecs = Prisma.sql`EXTRACT(EPOCH FROM (b."firstResponseAt" - b."createdAt"))`;
    const doneSecs = Prisma.sql`EXTRACT(EPOCH FROM (b."closedAt" - b."createdAt"))`;
    const breached = Prisma.sql`COALESCE((b."respondedAt" IS NULL AND b."responseDueAt" <= ${now}) OR b."resolutionDueAt" <= ${now}, FALSE)`;
    const risk = Prisma.sql`COALESCE((b."respondedAt" IS NULL AND b."responseRiskAt" <= ${now}) OR b."resolutionRiskAt" <= ${now}, FALSE)`;

    const [summary] = await this.prisma.$queryRaw<Summary[]>`
      WITH b AS (${base})
      SELECT
        count(*) FILTER (WHERE ${created}) AS received,
        count(*) FILTER (WHERE ${doneIn}) AS resolved,
        count(*) FILTER (WHERE b.status = 'CANCELLED' AND b."closedAt" >= ${from} AND b."closedAt" < ${to}) AS closed,
        count(*) FILTER (WHERE ${open}) AS open,
        count(*) FILTER (WHERE ${open} AND b.awaiting = 'US') AS "waitingUs",
        count(*) FILTER (WHERE ${open} AND b.awaiting = 'CUSTOMER') AS "waitingCustomer",
        count(*) FILTER (WHERE ${open} AND b."queuedAt" IS NOT NULL) AS queued,
        (avg(${firstSecs}) FILTER (WHERE ${firstIn}))::float8 AS "firstAvg",
        (percentile_cont(0.5) WITHIN GROUP (ORDER BY ${firstSecs}) FILTER (WHERE ${firstIn}))::float8 AS "firstMedian",
        count(*) FILTER (WHERE ${firstIn}) AS "firstCount",
        (avg(${doneSecs}) FILTER (WHERE ${doneIn}))::float8 AS "resolutionAvg",
        (percentile_cont(0.5) WITHIN GROUP (ORDER BY ${doneSecs}) FILTER (WHERE ${doneIn}))::float8 AS "resolutionMedian",
        count(*) FILTER (WHERE b."responseDueAt" IS NOT NULL AND b."respondedAt" >= ${from} AND b."respondedAt" < ${to} AND b."respondedAt" <= b."responseDueAt") AS "responseMet",
        count(*) FILTER (WHERE b."responseDueAt" IS NOT NULL AND b."respondedAt" >= ${from} AND b."respondedAt" < ${to} AND b."respondedAt" > b."responseDueAt") AS "responseMissed",
        count(*) FILTER (WHERE b."resolutionDueAt" IS NOT NULL AND ${doneIn} AND b."closedAt" <= b."resolutionDueAt") AS "resolutionMet",
        count(*) FILTER (WHERE b."resolutionDueAt" IS NOT NULL AND ${doneIn} AND b."closedAt" > b."resolutionDueAt") AS "resolutionMissed",
        count(*) FILTER (WHERE ${open} AND NOT ${breached} AND ${risk}) AS "openAtRisk",
        count(*) FILTER (WHERE ${open} AND ${breached}) AS "openBreached",
        count(sc."workItemId") FILTER (WHERE sc."createdAt" >= ${from} AND sc."createdAt" < ${to}) AS "toServiceCase",
        count(l."id") FILTER (WHERE l."createdAt" >= ${from} AND l."createdAt" < ${to}) AS "toLead",
        count(o."id") FILTER (WHERE o."createdAt" >= ${from} AND o."createdAt" < ${to}) AS "toOrder"
      FROM b
      LEFT JOIN "ServiceCase" sc ON sc."workItemId" = b."serviceCaseId"
      LEFT JOIN "Lead" l ON l."id" = b."leadId"
      LEFT JOIN "SalesOrder" o ON o."id" = b."orderId"`;

    // Por canal e por pessoa: as linhas com alguma coisa no período, ou em aberto agora.
    const active = Prisma.sql`(${created}) OR (${doneIn}) OR (${firstIn}) OR ${open}`;
    const groupColumns = Prisma.sql`
        count(*) FILTER (WHERE ${created}) AS received,
        count(*) FILTER (WHERE ${doneIn}) AS resolved,
        count(*) FILTER (WHERE ${open}) AS open,
        (percentile_cont(0.5) WITHIN GROUP (ORDER BY ${firstSecs}) FILTER (WHERE ${firstIn}))::float8 AS "firstMedian"`;
    const [byChannel, byPerson] = await Promise.all([
      this.prisma.$queryRaw<Group[]>`
        WITH b AS (${base})
        SELECT b.channel AS key, NULL AS name, ${groupColumns}
        FROM b WHERE ${active}
        GROUP BY b.channel ORDER BY received DESC, b.channel`,
      this.prisma.$queryRaw<Group[]>`
        WITH b AS (${base})
        SELECT b."assigneeId" AS key, u."name" AS name, ${groupColumns}
        FROM b LEFT JOIN "User" u ON u."id" = b."assigneeId"
        WHERE ${active}
        GROUP BY b."assigneeId", u."name" ORDER BY received DESC, u."name" NULLS LAST`,
    ]);

    const n = (v: bigint) => Number(v);
    const s = summary;
    return {
      period: { from, to },
      received: n(s.received),
      resolved: n(s.resolved),
      closed: n(s.closed),
      open: { total: n(s.open), waitingUs: n(s.waitingUs), waitingCustomer: n(s.waitingCustomer), queued: n(s.queued) },
      firstResponse: { averageHours: hoursOf(s.firstAvg), medianHours: hoursOf(s.firstMedian), count: n(s.firstCount) },
      resolution: { averageHours: hoursOf(s.resolutionAvg), medianHours: hoursOf(s.resolutionMedian) },
      sla: this.sla.enabled()
        ? {
            response: measureOf(s.responseMet, s.responseMissed),
            resolution: measureOf(s.resolutionMet, s.resolutionMissed),
            openAtRisk: n(s.openAtRisk),
            openBreached: n(s.openBreached),
          }
        : null,
      conversions: { serviceCase: n(s.toServiceCase), lead: n(s.toLead), order: n(s.toOrder) },
      byChannel: byChannel.map((g) => ({ channel: g.key!, received: n(g.received), resolved: n(g.resolved), open: n(g.open), firstResponseMedianHours: hoursOf(g.firstMedian) })),
      byPerson: byPerson.map((g) => ({
        user: g.key ? { id: g.key, name: g.name ?? "" } : null,
        received: n(g.received),
        resolved: n(g.resolved),
        open: n(g.open),
        firstResponseMedianHours: hoursOf(g.firstMedian),
      })),
    };
  }
}
