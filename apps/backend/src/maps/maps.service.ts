import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from "@nestjs/common";
import { MapLocation, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { RealtimeService } from "../realtime/realtime.service";
import { JobsService } from "../jobs/jobs.service";
import { JobOutcome } from "../jobs/job-catalog";
import { ModulesService } from "../modules/modules.service";
import { ExtensionSettingsService } from "../extensions/extension-settings.service";
import { foldSearch } from "../common/search-text";
import { KeyField, readPage } from "../common/pagination";
import { OPEN_WORK_ITEM_STATUSES } from "../tasks/work-item-status";
import { SERVICE_CASE_TYPE } from "../work-item-types/system-types";
import { GeocoderError, GeocodingProvider, NominatimProvider, RequestPacer } from "./geocoding.provider";
import {
  AddressParts,
  DEFAULT_TILE_URL,
  GEOCODER_LIMITS,
  GeocoderChoice,
  MAX_ATTEMPTS,
  MAX_CELLS,
  NO_CLUSTER_ZOOM,
  PUBLIC_NOMINATIM_URL,
  boxError,
  cellSizeDeg,
  hasAddress,
  retryDelayMs,
  validBaseUrl,
  validTileUrl,
} from "./maps-rules";
import { MapCompaniesQueryDto, MapPendingQueryDto, PendingProblem } from "./dto/maps.dto";

/**
 * Mapas (Fase 10g1, docs/plano-fase-10-modulos-adicionais.md): a posição de cada empresa (tabela do módulo), a fila
 * que a localiza ao ritmo do fornecedor, a correção à mão e o agrupamento do mapa por quadrículas.
 */

const IMPRECISE = ["POSTCODE", "LOCALITY", "REGION"] as const;
const COMPANY_ADDRESS = { address: true, postalCode: true, city: true, country: true } as const;
const keyOf = (a: AddressParts) => Prisma.sql`maps_address_key(${a.address}, ${a.postalCode}, ${a.city}, ${a.country})`;

type LocateOutcome = "FOUND" | "NOT_FOUND" | "RETRY" | "FAILED" | "SKIPPED";

@Injectable()
export class MapsService implements OnModuleInit {
  /** Um caminho por fornecedor (o público é o mesmo para a fila e para o «Localizar agora»). */
  private readonly pacers = new Map<string, RequestPacer>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly jobs: JobsService,
    private readonly modules: ModulesService,
    private readonly settings: ExtensionSettingsService,
  ) {}

  onModuleInit() {
    this.jobs.handle("maps.geocode", () => this.runQueue());
  }

  // --- Definições e fornecedor ---

  private values() {
    const v = this.settings.get("mapas");
    const text = (k: string) => (typeof v[k] === "string" ? (v[k] as string) : "");
    return {
      geocoder: (text("geocoder") || "NONE") as GeocoderChoice,
      nominatimUrl: text("nominatimUrl"),
      defaultCountry: text("defaultCountry"),
      tileUrl: text("tileUrl"),
      tileAttribution: text("tileAttribution").trim(),
    };
  }

  /** O fornecedor configurado, ou o porquê de não haver. */
  private provider(): { provider: GeocodingProvider | null; problem: string | null } {
    const v = this.values();
    if (v.geocoder === "NONE") return { provider: null, problem: "Sem fornecedor de localização: posiciona à mão" };
    const base = v.geocoder === "NOMINATIM_PUBLIC" ? PUBLIC_NOMINATIM_URL : validBaseUrl(v.nominatimUrl);
    if (!base) return { provider: null, problem: "O endereço do Nominatim próprio não serve: corrige-o nas definições do módulo" };
    const limits = GEOCODER_LIMITS[v.geocoder];
    const pacerKey = `${v.geocoder}|${base}`;
    let pacer = this.pacers.get(pacerKey);
    if (!pacer) this.pacers.set(pacerKey, (pacer = new RequestPacer(limits.minIntervalMs)));
    return { provider: new NominatimProvider(v.geocoder, base, v.defaultCountry, pacer), problem: null };
  }

  config() {
    const v = this.values();
    const { provider, problem } = this.provider();
    const tileUrl = validTileUrl(v.tileUrl || DEFAULT_TILE_URL);
    return {
      tileUrl,
      tileProblem: tileUrl ? null : "O endereço dos mosaicos não serve: corrige-o nas definições do módulo",
      tileAttribution: v.tileAttribution || null,
      geocoder: v.geocoder,
      geocoderReady: provider !== null,
      geocoderProblem: problem,
      serviceCases: this.modules.isEnabled("assistencias"),
    };
  }

  // --- A fila ---

  /**
   * Acerta as linhas com as empresas, só por SQL: volta a pôr «À espera» as de morada mudada (a posição era da
   * antiga, mesmo a posta à mão), apaga as de empresas sem morada (menos as postas à mão) e cria as que faltam.
   */
  async sync(now = new Date()): Promise<number> {
    const blank = Prisma.sql`maps_address_key(NULL, NULL, NULL, NULL)`;
    const changed = await this.prisma.$executeRaw`
      UPDATE "MapLocation" m
      SET "addressKey" = k.key, "status" = 'PENDING', "latitude" = NULL, "longitude" = NULL, "accuracy" = NULL,
          "source" = NULL, "provider" = NULL, "setById" = NULL, "locatedAt" = NULL, "attempts" = 0,
          "nextAttemptAt" = ${now}, "updatedAt" = ${now}
      FROM (SELECT c."id", maps_address_key(c."address", c."postalCode", c."city", c."country") AS key FROM "Company" c) k
      WHERE k."id" = m."companyId" AND m."addressKey" <> k.key`;
    const removed = await this.prisma.$executeRaw`
      DELETE FROM "MapLocation" m
      WHERE m."source" IS DISTINCT FROM 'MANUAL' AND m."addressKey" = ${blank}`;
    const created = await this.prisma.$executeRaw`
      INSERT INTO "MapLocation" ("id", "companyId", "addressKey", "status", "attempts", "nextAttemptAt", "createdAt", "updatedAt")
      SELECT gen_random_uuid()::text, c."id", maps_address_key(c."address", c."postalCode", c."city", c."country"), 'PENDING', 0, ${now}, ${now}, ${now}
      FROM "Company" c
      WHERE maps_address_key(c."address", c."postalCode", c."city", c."country") <> ${blank}
        AND NOT EXISTS (SELECT 1 FROM "MapLocation" m WHERE m."companyId" = c."id")
      ON CONFLICT ("companyId") DO NOTHING`;
    return changed + removed + created;
  }

  /** A tarefa `maps.geocode`: acerta e localiza as que estão à espera, ao ritmo do fornecedor. */
  async runQueue(): Promise<JobOutcome> {
    const now = new Date();
    const synced = await this.sync(now);
    const { provider } = this.provider();
    const counts = { FOUND: 0, NOT_FOUND: 0, RETRY: 0, FAILED: 0, SKIPPED: 0 } as Record<LocateOutcome, number>;
    let stopped = false;
    if (provider) {
      let budget = GEOCODER_LIMITS[provider.id as keyof typeof GEOCODER_LIMITS].perRun;
      const due = await this.prisma.mapLocation.findMany({
        where: { status: "PENDING", nextAttemptAt: { lte: now } },
        orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }],
        take: budget,
        include: { company: { select: COMPANY_ADDRESS } },
      });
      for (const row of due) {
        // A mesma morada já localizada (noutra empresa): copia-se, sem pedir outra vez.
        if (await this.copyCached(row, now)) {
          counts.FOUND++;
          continue;
        }
        const cost = provider.requestsFor(row.company);
        if (cost > budget) break;
        budget -= cost;
        try {
          counts[await this.locate(row, row.company, provider, now)]++;
        } catch (err) {
          if (!(err instanceof GeocoderError)) throw err;
          counts[await this.failed(row, now)]++;
          if (err.stopRun) {
            stopped = true;
            break;
          }
        }
      }
    }
    const touched = counts.FOUND + counts.NOT_FOUND + counts.RETRY + counts.FAILED;
    if (synced + touched > 0) this.realtime.emit("maps", "changed");
    if (touched === 0 && synced === 0) return { idle: true, summary: provider ? "Nada à espera" : "Só à mão: nada a localizar" };
    if (!provider) return { summary: `Só à mão: ${synced} acertada(s) com as moradas` };
    const parts = [
      `${counts.FOUND} localizada(s)`,
      `${counts.NOT_FOUND} não encontrada(s)`,
      `${counts.RETRY + counts.FAILED} com falha`,
    ];
    if (stopped) parts.push("o fornecedor pediu para parar");
    return { summary: parts.join(", ") };
  }

  /** A mesma chave de morada já com resultado do fornecedor (encontrada ou não): copia-o. */
  private async copyCached(row: MapLocation, now: Date) {
    const cached = await this.prisma.mapLocation.findFirst({
      where: {
        addressKey: row.addressKey,
        id: { not: row.id },
        OR: [{ source: "GEOCODER" }, { status: "NOT_FOUND" }],
      },
      orderBy: [{ locatedAt: "desc" }, { id: "asc" }],
    });
    if (!cached) return false;
    await this.prisma.mapLocation.updateMany({
      where: { id: row.id, addressKey: row.addressKey, status: "PENDING" },
      data: {
        status: cached.status,
        latitude: cached.latitude,
        longitude: cached.longitude,
        accuracy: cached.accuracy,
        source: cached.source,
        provider: cached.provider,
        locatedAt: now,
        attempts: 0,
      },
    });
    return true;
  }

  /** Pede ao fornecedor e grava, se a linha não tiver mudado entretanto (outra morada ou posta à mão). */
  private async locate(row: MapLocation, address: AddressParts, provider: GeocodingProvider, now: Date): Promise<LocateOutcome> {
    if (provider.requestsFor(address) === 0) {
      await this.save(row, { status: "NOT_FOUND", provider: provider.id, locatedAt: now, attempts: 0 });
      return "NOT_FOUND";
    }
    const hit = await provider.geocode(address);
    if (!hit) {
      await this.save(row, { status: "NOT_FOUND", provider: provider.id, locatedAt: now, attempts: 0 });
      return "NOT_FOUND";
    }
    await this.save(row, { status: "FOUND", ...hit, source: "GEOCODER", provider: provider.id, locatedAt: now, attempts: 0 });
    return "FOUND";
  }

  private async failed(row: MapLocation, now: Date): Promise<LocateOutcome> {
    const attempts = row.attempts + 1;
    if (attempts >= MAX_ATTEMPTS) {
      await this.save(row, { status: "FAILED", attempts });
      return "FAILED";
    }
    await this.save(row, { attempts, nextAttemptAt: new Date(now.getTime() + retryDelayMs(attempts)) });
    return "RETRY";
  }

  private save(row: MapLocation, data: Prisma.MapLocationUpdateManyMutationInput) {
    return this.prisma.mapLocation.updateMany({ where: { id: row.id, addressKey: row.addressKey, status: "PENDING" }, data });
  }

  // --- Uma empresa ---

  private async company(companyId: string) {
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true, ...COMPANY_ADDRESS } });
    if (!company) throw new NotFoundException("Empresa não encontrada");
    return company;
  }

  async location(companyId: string) {
    const company = await this.company(companyId);
    const location = await this.prisma.mapLocation.findUnique({
      where: { companyId },
      include: { setBy: { select: { id: true, name: true } } },
    });
    return {
      companyId,
      name: company.name,
      hasAddress: hasAddress(company),
      location: location ? this.view(location) : null,
    };
  }

  private view(l: MapLocation & { setBy?: { id: string; name: string } | null }) {
    return {
      status: l.status,
      latitude: l.latitude,
      longitude: l.longitude,
      accuracy: l.accuracy,
      source: l.source,
      provider: l.provider,
      setBy: l.setBy ?? null,
      locatedAt: l.locatedAt,
      attempts: l.attempts,
      nextAttemptAt: l.status === "PENDING" ? l.nextAttemptAt : null,
    };
  }

  /** Corrigir à mão: a posição fica da morada atual (se a morada mudar, volta a «À espera»). */
  async setManual(companyId: string, latitude: number, longitude: number, actorId: string) {
    const company = await this.company(companyId);
    const now = new Date();
    const [{ key }] = await this.prisma.$queryRaw<Array<{ key: string }>>`SELECT ${keyOf(company)} AS key`;
    const data = {
      addressKey: key,
      status: "FOUND" as const,
      latitude,
      longitude,
      accuracy: null,
      source: "MANUAL" as const,
      provider: null,
      setById: actorId,
      locatedAt: now,
      attempts: 0,
      nextAttemptAt: now,
    };
    await this.prisma.mapLocation.upsert({ where: { companyId }, create: { companyId, ...data }, update: data });
    await this.audit.record({ action: "maps.location.manual", actorId, targetType: "company", targetId: companyId, metadata: { latitude, longitude } });
    return this.location(companyId);
  }

  /** Localizar outra vez: tira a correção à mão e pede já ao fornecedor (sem copiar resultados guardados). */
  async relocate(companyId: string, actorId: string) {
    const company = await this.company(companyId);
    const { provider, problem } = this.provider();
    if (!provider) throw new BadRequestException(problem);
    if (!hasAddress(company)) throw new BadRequestException("A empresa não tem morada");
    const now = new Date();
    const [{ key }] = await this.prisma.$queryRaw<Array<{ key: string }>>`SELECT ${keyOf(company)} AS key`;
    const reset = {
      addressKey: key,
      status: "PENDING" as const,
      latitude: null,
      longitude: null,
      accuracy: null,
      source: null,
      provider: null,
      setById: null,
      locatedAt: null,
      attempts: 0,
      nextAttemptAt: now,
    };
    const row = await this.prisma.mapLocation.upsert({ where: { companyId }, create: { companyId, ...reset }, update: reset });
    await this.audit.record({ action: "maps.location.relocate", actorId, targetType: "company", targetId: companyId, metadata: { provider: provider.id } });
    try {
      await this.locate(row, company, provider, now);
    } catch (err) {
      if (!(err instanceof GeocoderError)) throw err;
      await this.failed(row, now);
    }
    return this.location(companyId);
  }

  // --- O mapa ---

  async companies(q: MapCompaniesQueryDto) {
    const box = { south: q.south, west: q.west, north: q.north, east: q.east };
    const error = boxError(box);
    if (error) throw new BadRequestException(error);
    if (q.openService && !this.modules.isEnabled("assistencias")) throw new BadRequestException("O módulo das assistências está desligado");
    const filters: Prisma.Sql[] = [
      Prisma.sql`m."status" = 'FOUND'`,
      Prisma.sql`m."latitude" BETWEEN ${box.south} AND ${box.north}`,
      Prisma.sql`m."longitude" BETWEEN ${box.west} AND ${box.east}`,
    ];
    if (q.status?.length) filters.push(Prisma.sql`c."status"::text IN (${Prisma.join(q.status)})`);
    if (q.ownerId) filters.push(Prisma.sql`c."ownerId" = ${q.ownerId}`);
    if (q.openService) {
      filters.push(Prisma.sql`EXISTS (SELECT 1 FROM "WorkItem" w WHERE w."companyId" = c."id" AND w."typeId" = ${SERVICE_CASE_TYPE}
        AND w."status"::text IN (${Prisma.join(OPEN_WORK_ITEM_STATUSES)}))`);
    }
    const where = Prisma.join(filters, " AND ");
    const cell = cellSizeDeg(q.zoom);
    // Acima do NO_CLUSTER_ZOOM, cada empresa é a sua quadrícula.
    const group = q.zoom >= NO_CLUSTER_ZOOM ? Prisma.sql`c."id"` : Prisma.sql`floor(m."latitude" / ${cell}), floor(m."longitude" / ${cell})`;
    const cells = await this.prisma.$queryRaw<Array<{ n: number; lat: number; lng: number; one: string }>>`
      SELECT count(*)::int AS n, avg(m."latitude") AS lat, avg(m."longitude") AS lng, min(c."id") AS one
      FROM "MapLocation" m JOIN "Company" c ON c."id" = m."companyId"
      WHERE ${where}
      GROUP BY ${group}
      ORDER BY n DESC, one
      LIMIT ${MAX_CELLS + 1}`;
    const truncated = cells.length > MAX_CELLS;
    const kept = cells.slice(0, MAX_CELLS);
    const singles = kept.filter((c) => c.n === 1).map((c) => c.one);
    const rows = singles.length
      ? await this.prisma.company.findMany({
          where: { id: { in: singles } },
          select: { id: true, name: true, status: true, ...COMPANY_ADDRESS, mapLocation: { select: { latitude: true, longitude: true, accuracy: true, source: true } } },
        })
      : [];
    const points = rows.map((r) => ({
      companyId: r.id,
      name: r.name,
      status: r.status,
      address: r.address,
      postalCode: r.postalCode,
      city: r.city,
      latitude: r.mapLocation!.latitude!,
      longitude: r.mapLocation!.longitude!,
      accuracy: r.mapLocation!.accuracy,
      source: r.mapLocation!.source,
    }));
    const clusters = kept.filter((c) => c.n > 1).map((c) => ({ latitude: Number(c.lat), longitude: Number(c.lng), count: c.n }));
    return { clusters, points, total: kept.reduce((s, c) => s + c.n, 0), truncated };
  }

  // --- Por localizar ---

  private problemWhere(problem?: PendingProblem): Prisma.MapLocationWhereInput {
    const byProblem: Record<PendingProblem, Prisma.MapLocationWhereInput> = {
      PENDING: { status: "PENDING" },
      NOT_FOUND: { status: "NOT_FOUND" },
      FAILED: { status: "FAILED" },
      IMPRECISE: { status: "FOUND", source: "GEOCODER", accuracy: { in: [...IMPRECISE] } },
    };
    return problem ? byProblem[problem] : { OR: Object.values(byProblem) };
  }

  async pending(q: MapPendingQueryDto) {
    const key: KeyField[] = [
      { field: "updatedAt", dir: "desc", kind: "date" },
      { field: "id", dir: "desc", kind: "string" },
    ];
    const term = q.q ? foldSearch(q.q) : "";
    const where: Prisma.MapLocationWhereInput = {
      AND: [this.problemWhere(q.problem), ...(term ? [{ company: { searchText: { contains: term } } }] : [])],
    };
    const page = await readPage(key, q, (after, take) =>
      this.prisma.mapLocation.findMany({
        where: after ? { AND: [where, after] } : where,
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        take,
        include: { company: { select: { id: true, name: true, ...COMPANY_ADDRESS } } },
      }),
    );
    return {
      items: page.items.map((l) => ({
        id: l.id,
        companyId: l.companyId,
        name: l.company.name,
        address: l.company.address,
        postalCode: l.company.postalCode,
        city: l.company.city,
        country: l.company.country,
        status: l.status,
        accuracy: l.accuracy,
        latitude: l.latitude,
        longitude: l.longitude,
        attempts: l.attempts,
        updatedAt: l.updatedAt,
      })),
      nextCursor: page.nextCursor,
    };
  }

  /** Quantas há de cada problema (para os separadores da lista). */
  async summary() {
    const entries = await Promise.all(
      (["PENDING", "NOT_FOUND", "FAILED", "IMPRECISE"] as const).map(async (p) => [p, await this.prisma.mapLocation.count({ where: this.problemWhere(p) })] as const),
    );
    return Object.fromEntries(entries) as Record<PendingProblem, number>;
  }
}
