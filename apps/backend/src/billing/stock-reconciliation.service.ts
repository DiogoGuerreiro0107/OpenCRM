import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, StockDifferenceKind, StockReconciliation } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { RealtimeService } from "../realtime/realtime.service";
import { JobsService, shortError } from "../jobs/jobs.service";
import { JobOutcome } from "../jobs/job-catalog";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { BillingProvider } from "./billing-provider";
import { BillingService, withTimeout } from "./billing.service";
import { compareStock, normalizeProgramStock } from "./stock-compare";
import { QueryStockLinesDto, QueryStockReconciliationsDto } from "./dto/stock-reconciliation.dto";

/** Limite da leitura do stock do programa. */
export const STOCK_TIMEOUT_MS = 60_000;
/** Uma comparação «a correr» há mais do que isto foi interrompida (o backend parou a meio). */
export const STALE_RUNNING_MS = 15 * 60_000;
/** Quantos relatórios ficam (dois meses de comparações diárias). */
export const KEEP_REPORTS = 60;

const KINDS: StockDifferenceKind[] = ["DIFFERENT", "ONLY_IN_CRM", "ONLY_IN_PROGRAM", "NOT_TRACKED"];

const RECENT_FIRST: KeyField[] = [
  { field: "startedAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];
const BY_SKU: KeyField[] = [
  { field: "sku", dir: "asc", kind: "string" },
  { field: "id", dir: "asc", kind: "string" },
];

type Row = StockReconciliation & { requestedBy: { id: string; name: string } | null };

/**
 * Comparação do stock do CRM com o do programa de faturação (Fase 7c, docs/plano-fase-7-faturacao.md). A faturação
 * manda no stock (D3): aqui só se lê, compara e guarda o relatório das diferenças — nunca se corrige nada. Uma
 * comparação de cada vez (o trinco único na base de dados), e nunca sobre um stock incompleto.
 */
@Injectable()
export class StockReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly billing: BillingService,
    private readonly realtime: RealtimeService,
    jobs: JobsService,
  ) {
    jobs.handle("billing.stock-compare", () => this.scheduled());
  }

  /** Limite da leitura (método à parte para os testes o poderem encurtar). */
  protected stockTimeoutMs() {
    return STOCK_TIMEOUT_MS;
  }

  /** A tarefa agendada: compara se houver o que comparar; uma comparação falhada é uma falha da tarefa. */
  async scheduled(): Promise<JobOutcome> {
    if (!this.modules.isEnabled("faturacao")) return { summary: "Módulo desligado", idle: true };
    if (!this.modules.isEnabled("stock")) return { summary: "O módulo Stock está desligado", idle: true };
    const provider = this.billing.configuredProvider();
    if (!provider.readStock) return { summary: `O programa de faturação (${provider.label}) não dá o stock`, idle: true };
    let r: Awaited<ReturnType<StockReconciliationService["view"]>>;
    try {
      r = await this.run(provider, "job", null);
    } catch (err) {
      if (err instanceof ConflictException) return { summary: "Já estava a correr uma comparação", idle: true };
      throw err;
    }
    if (r.status === "FAILED") throw new Error(r.error ?? "A comparação do stock falhou");
    return { summary: r.differences ? `${r.differences} diferença(s); ${r.comparedProducts} produto(s) comparado(s)` : `Sem diferenças; ${r.comparedProducts} produto(s) comparado(s)` };
  }

  /** «Comparar agora»: responde com o relatório já feito (falhado, se o programa falhar). */
  async compareNow(userId: string) {
    if (!this.modules.isEnabled("stock")) throw new ConflictException("O módulo Stock está desligado: não há stock do CRM para comparar");
    const provider = this.billing.configuredProvider();
    if (!provider.readStock) throw new BadRequestException(`O programa de faturação (${provider.label}) não dá o stock`);
    return this.run(provider, "manual", userId);
  }

  private async run(provider: BillingProvider, trigger: "manual" | "job", userId: string | null) {
    await this.releaseStale();
    let id: string;
    try {
      ({ id } = await this.prisma.stockReconciliation.create({ data: { provider: provider.id, trigger, requestedById: userId, runningLock: "running" }, select: { id: true } }));
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw new ConflictException("Já está a correr uma comparação do stock");
      throw err;
    }
    this.realtime.emit("stock-reconciliation", "started");
    try {
      await this.compare(id, provider);
    } catch (err) {
      await this.prisma.stockReconciliation.updateMany({
        where: { id, status: "RUNNING" },
        data: { status: "FAILED", runningLock: null, finishedAt: new Date(), error: shortError(err) },
      });
    }
    await this.purge();
    this.realtime.emit("stock-reconciliation", "finished");
    return this.view(id);
  }

  private async compare(id: string, provider: BillingProvider) {
    const snapshot = await withTimeout(provider.readStock!(), this.stockTimeoutMs());
    if (!snapshot || !Array.isArray(snapshot.items)) throw new Error("O programa não devolveu uma lista de artigos");
    const { stock, errors } = normalizeProgramStock(snapshot.items);
    if (errors.length) {
      const more = errors.length > 5 ? ` (e mais ${errors.length - 5})` : "";
      throw new Error(`O stock do programa tem erros: ${errors.slice(0, 5).join("; ")}${more}`);
    }
    if (stock.size === 0) throw new Error("O programa não devolveu nenhum artigo: um stock vazio não se compara");
    // O stock do CRM lê-se depois de o programa responder (o mais perto possível do dele).
    const products = await this.prisma.product.findMany({ select: { id: true, sku: true, name: true, tracksStock: true, stockOnHand: true } });
    const { differences, comparedProducts } = compareStock(
      stock,
      products.map((p) => ({ productId: p.id, sku: p.sku, name: p.name, tracksStock: p.tracksStock, quantity: Number(p.stockOnHand) })),
    );
    const asOf = typeof snapshot.asOf === "string" && !Number.isNaN(Date.parse(snapshot.asOf)) ? new Date(snapshot.asOf) : null;
    const source = typeof snapshot.source === "string" && snapshot.source.trim() ? snapshot.source.trim().slice(0, 300) : null;
    await this.prisma.$transaction(
      async (tx) => {
        for (let i = 0; i < differences.length; i += 1000) {
          await tx.stockReconciliationLine.createMany({ data: differences.slice(i, i + 1000).map((d) => ({ reconciliationId: id, ...d })) });
        }
        const done = await tx.stockReconciliation.updateMany({
          where: { id, status: "RUNNING" },
          data: { status: "OK", runningLock: null, finishedAt: new Date(), programAsOf: asOf, source, programItems: stock.size, comparedProducts, differences: differences.length },
        });
        // Dada como interrompida entretanto: não se grava nada.
        if (done.count !== 1) throw new Error("A comparação foi dada como interrompida antes de acabar");
      },
      { timeout: 60_000 },
    );
  }

  /** As que ficaram «a correr» há muito (o backend parou a meio) passam a falhadas, para não prender o trinco. */
  private releaseStale() {
    const now = new Date();
    return this.prisma.stockReconciliation.updateMany({
      where: { status: "RUNNING", startedAt: { lt: new Date(now.getTime() - STALE_RUNNING_MS) } },
      data: { status: "FAILED", runningLock: null, finishedAt: now, error: "Interrompida (o servidor parou a meio da comparação)" },
    });
  }

  /** Ficam os KEEP_REPORTS relatórios mais recentes (as linhas vão com eles). */
  private async purge() {
    const old = await this.prisma.stockReconciliation.findMany({
      where: { status: { not: "RUNNING" } },
      orderBy: orderByKey(RECENT_FIRST),
      skip: KEEP_REPORTS,
      select: { id: true },
    });
    if (old.length) await this.prisma.stockReconciliation.deleteMany({ where: { id: { in: old.map((r) => r.id) } } });
  }

  // ------------------------------------------------------------------------------------------------------ ler

  private include = { requestedBy: { select: { id: true, name: true } } } as const;

  private async toViews(rows: Row[]) {
    const counts = rows.length
      ? await this.prisma.stockReconciliationLine.groupBy({ by: ["reconciliationId", "kind"], where: { reconciliationId: { in: rows.map((r) => r.id) } }, _count: { _all: true } })
      : [];
    return rows.map((r) => {
      const byKind = Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<StockDifferenceKind, number>;
      for (const c of counts) if (c.reconciliationId === r.id) byKind[c.kind] = c._count._all;
      return {
        id: r.id,
        provider: r.provider,
        status: r.status,
        trigger: r.trigger,
        requestedBy: r.requestedBy,
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
        programAsOf: r.programAsOf,
        source: r.source,
        error: r.error,
        programItems: r.programItems,
        comparedProducts: r.comparedProducts,
        differences: r.differences,
        byKind,
      };
    });
  }

  async view(id: string) {
    const r = await this.prisma.stockReconciliation.findUnique({ where: { id }, include: this.include });
    if (!r) throw new NotFoundException("Comparação do stock não encontrada");
    return (await this.toViews([r]))[0];
  }

  async list(query: QueryStockReconciliationsDto) {
    const page = await readPage(RECENT_FIRST, query, (after, take) =>
      this.prisma.stockReconciliation.findMany({ where: after ?? {}, orderBy: orderByKey(RECENT_FIRST), take, include: this.include }),
    );
    return { ...page, items: await this.toViews(page.items) };
  }

  async lines(id: string, query: QueryStockLinesDto) {
    const exists = await this.prisma.stockReconciliation.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw new NotFoundException("Comparação do stock não encontrada");
    const q = query.q?.trim();
    const where: Prisma.StockReconciliationLineWhereInput = {
      reconciliationId: id,
      ...(query.kind ? { kind: query.kind } : {}),
      ...(q ? { OR: [{ sku: { contains: q, mode: "insensitive" } }, { name: { contains: q, mode: "insensitive" } }] } : {}),
    };
    const page = await readPage(BY_SKU, query, (after, take) =>
      this.prisma.stockReconciliationLine.findMany({ where: after ? { AND: [where, after] } : where, orderBy: orderByKey(BY_SKU), take }),
    );
    return {
      ...page,
      items: page.items.map((l) => ({
        id: l.id,
        productId: l.productId,
        sku: l.sku,
        name: l.name,
        kind: l.kind,
        crmQuantity: l.crmQuantity === null ? null : Number(l.crmQuantity),
        programQuantity: l.programQuantity === null ? null : Number(l.programQuantity),
        difference: Number(l.difference),
      })),
    };
  }
}
