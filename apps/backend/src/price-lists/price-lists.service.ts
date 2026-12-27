import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ModulesService } from "../modules/modules.service";
import { RealtimeService } from "../realtime/realtime.service";
import { KeyField, orderByKey, readPage } from "../common/pagination";
import { monotonicNow } from "../common/monotonic-clock";
import { CustomerList, listPrice, PriceResult, sourceText } from "./price-rules";
import {
  CreatePriceListDto,
  CreatePriceListItemDto,
  QueryPriceDto,
  QueryPriceListCompaniesDto,
  QueryPriceListItemsDto,
  QueryPriceListsDto,
  UpdatePriceListDto,
  UpdatePriceListItemDto,
} from "./dto/price-list.dto";

export const PRICE_LISTS_MODULE = "listas-precos";

type Db = Prisma.TransactionClient | PrismaService;

/** Nome sem maiúsculas nem espaços nas pontas: «Revendedores» e « revendedores » são a mesma lista. */
const keyOf = (name: string) => name.trim().toLocaleLowerCase("pt-PT");

const LIST_KEY: KeyField[] = [
  { field: "name", dir: "asc", kind: "string" },
  { field: "id", dir: "asc", kind: "string" },
];
const ITEM_KEY: KeyField[] = [
  { field: "createdAt", dir: "desc", kind: "date" },
  { field: "id", dir: "desc", kind: "string" },
];
const COMPANY_KEY = LIST_KEY;

const ITEM_INCLUDE = {
  product: { select: { id: true, sku: true, name: true, salePrice: true, active: true, categoryId: true } },
  category: { select: { id: true, name: true, active: true } },
} satisfies Prisma.PriceListItemInclude;

const num = (d: Prisma.Decimal | null) => (d === null ? null : Number(d));

export interface CustomerRef {
  companyId?: string | null;
  contactId?: string | null;
}

/** O preço de uma linha nova com produto: o do pedido (manual) ou o da lista do cliente. */
export interface LinePrice {
  unitPrice: number | undefined;
  discountPct: number;
  /** «preço da lista «X»», para a nota da timeline; null quando não veio da lista. */
  from: string | null;
}

/**
 * Listas de preços (módulo `listas-precos`, Fase 9i). Configuração, como as categorias: não é um tipo de registo com
 * campos personalizados. Os preços ficam gravados nas linhas: mudar a lista não muda o que já existe.
 */
@Injectable()
export class PriceListsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModulesService,
    private readonly realtime: RealtimeService,
  ) {}

  // ── Que preço se usa ──────────────────────────────────────────────────────────────────────────────────────────

  /** O preço de um produto para um cliente (empresa do registo; sem ela, a do contacto). */
  async resolve(db: Db, product: { id: string; salePrice: Prisma.Decimal | number | null; categoryId: string | null }, customer: CustomerRef): Promise<PriceResult> {
    const priced = { id: product.id, salePrice: product.salePrice === null ? null : Number(product.salePrice), categoryId: product.categoryId };
    const list = this.modules.isEnabled(PRICE_LISTS_MODULE) ? await this.customerList(db, customer, product) : null;
    return listPrice(priced, list);
  }

  /**
   * Preço e desconto de uma linha nova com produto. Com o preço no pedido, fica esse (e o desconto do pedido, ou 0):
   * a lista só entra quando o preço não vem.
   */
  async linePrice(
    db: Db,
    product: { id: string; salePrice: Prisma.Decimal | number | null; categoryId: string | null },
    customer: CustomerRef,
    asked: { unitPrice?: number; discountPct?: number },
  ): Promise<LinePrice> {
    if (asked.unitPrice !== undefined) return { unitPrice: asked.unitPrice, discountPct: asked.discountPct ?? 0, from: null };
    const result = await this.resolve(db, product, customer);
    const discountPct = asked.discountPct ?? result.discountPct;
    // Com outro desconto no pedido, o preço da lista (fixo) ainda conta; o desconto da lista, não.
    const from = result.source && (result.source.kind === "product_price" || asked.discountPct === undefined) ? sourceText(result) : null;
    return { unitPrice: result.unitPrice ?? undefined, discountPct, from };
  }

  private async customerList(db: Db, customer: CustomerRef, product: { id: string; categoryId: string | null }): Promise<CustomerList | null> {
    let companyId = customer.companyId ?? null;
    if (!companyId && customer.contactId) {
      companyId = (await db.contact.findUnique({ where: { id: customer.contactId }, select: { companyId: true } }))?.companyId ?? null;
    }
    if (!companyId) return null;
    const company = await db.company.findUnique({
      where: { id: companyId },
      select: {
        priceList: {
          select: {
            id: true,
            name: true,
            active: true,
            items: {
              where: { OR: [{ productId: product.id }, ...(product.categoryId ? [{ categoryId: product.categoryId }] : [])] },
              select: { productId: true, categoryId: true, fixedPrice: true, discountPct: true },
            },
          },
        },
      },
    });
    const list = company?.priceList;
    if (!list) return null;
    return { ...list, items: list.items.map((i) => ({ ...i, fixedPrice: num(i.fixedPrice), discountPct: num(i.discountPct) })) };
  }

  /** `GET /price-lists/price`: o preço que a linha vai ter, com a indicação de onde vem. */
  async price(dto: QueryPriceDto) {
    const product = await this.prisma.product.findUnique({ where: { id: dto.productId }, select: { id: true, salePrice: true, categoryId: true } });
    if (!product) throw new NotFoundException("Produto não encontrado");
    const result = await this.resolve(this.prisma, product, { companyId: dto.companyId, contactId: dto.contactId });
    return { ...result, text: sourceText(result) };
  }

  // ── Listas ────────────────────────────────────────────────────────────────────────────────────────────────────

  async list(query: QueryPriceListsDto) {
    const where: Prisma.PriceListWhereInput = {};
    if (query.search?.trim()) where.name = { contains: query.search.trim(), mode: "insensitive" };
    if (query.active === "true") where.active = true;
    if (query.active === "false") where.active = false;
    const page = await readPage(LIST_KEY, query, (after, take) =>
      this.prisma.priceList.findMany({
        where: after ? { AND: [where, after] } : where,
        orderBy: orderByKey(LIST_KEY),
        take,
        include: { _count: { select: { items: true, companies: true } } },
      }),
    );
    return { ...page, items: page.items.map((l) => this.view(l)) };
  }

  async findOne(id: string) {
    const list = await this.prisma.priceList.findUnique({ where: { id }, include: { _count: { select: { items: true, companies: true } } } });
    if (!list) throw new NotFoundException("Lista de preços não encontrada");
    return this.view(list);
  }

  async create(dto: CreatePriceListDto) {
    const list = await this.unique(() =>
      this.prisma.priceList.create({ data: { name: dto.name.trim(), nameKey: keyOf(dto.name), active: dto.active ?? true, notes: dto.notes?.trim() || null } }),
    );
    this.changed();
    return this.findOne(list.id);
  }

  async update(id: string, dto: UpdatePriceListDto) {
    await this.findOne(id);
    await this.unique(() =>
      this.prisma.priceList.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          nameKey: dto.name === undefined ? undefined : keyOf(dto.name),
          active: dto.active,
          notes: dto.notes === undefined ? undefined : dto.notes?.trim() || null,
        },
      }),
    );
    this.changed();
    return this.findOne(id);
  }

  /** Apagar deixa os clientes sem lista (e as linhas já feitas ficam como estão). */
  async remove(id: string) {
    const list = await this.findOne(id);
    await this.prisma.priceList.delete({ where: { id } });
    this.changed();
    return { companies: list.companyCount };
  }

  // ── Regras ────────────────────────────────────────────────────────────────────────────────────────────────────

  async items(id: string, query: QueryPriceListItemsDto) {
    await this.findOne(id);
    const and: Prisma.PriceListItemWhereInput[] = [{ priceListId: id }];
    if (query.kind === "product") and.push({ productId: { not: null } });
    if (query.kind === "category") and.push({ categoryId: { not: null } });
    const search = query.search?.trim();
    if (search) {
      const contains = { contains: search, mode: "insensitive" as const };
      and.push({ OR: [{ product: { OR: [{ name: contains }, { sku: contains }] } }, { category: { name: contains } }] });
    }
    const page = await readPage(ITEM_KEY, query, (after, take) =>
      this.prisma.priceListItem.findMany({ where: { AND: after ? [...and, after] : and }, orderBy: orderByKey(ITEM_KEY), take, include: ITEM_INCLUDE }),
    );
    return { ...page, items: page.items.map((i) => this.itemView(i)) };
  }

  async addItem(id: string, dto: CreatePriceListItemDto) {
    await this.findOne(id);
    if (!!dto.productId === !!dto.categoryId) throw new BadRequestException("Escolhe um produto ou uma categoria");
    if (dto.productId) {
      if (!(await this.prisma.product.count({ where: { id: dto.productId } }))) throw new BadRequestException("Produto não encontrado");
    } else if (!(await this.prisma.productCategory.count({ where: { id: dto.categoryId } }))) {
      throw new BadRequestException("Categoria não encontrada");
    }
    const value = this.checkValue(!!dto.categoryId, dto.fixedPrice ?? null, dto.discountPct ?? null);
    const item = await this.unique(
      () => this.prisma.priceListItem.create({ data: { priceListId: id, productId: dto.productId ?? null, categoryId: dto.categoryId ?? null, ...value }, include: ITEM_INCLUDE }),
      dto.productId ? "Esse produto já tem uma regra nesta lista" : "Essa categoria já tem uma regra nesta lista",
    );
    this.changed();
    return this.itemView(item);
  }

  async updateItem(id: string, itemId: string, dto: UpdatePriceListItemDto) {
    const existing = await this.prisma.priceListItem.findFirst({ where: { id: itemId, priceListId: id } });
    if (!existing) throw new NotFoundException("Regra não encontrada");
    const value = this.checkValue(
      existing.categoryId !== null,
      dto.fixedPrice === undefined ? num(existing.fixedPrice) : dto.fixedPrice,
      dto.discountPct === undefined ? num(existing.discountPct) : dto.discountPct,
    );
    const item = await this.prisma.priceListItem.update({ where: { id: itemId }, data: value, include: ITEM_INCLUDE });
    this.changed();
    return this.itemView(item);
  }

  async removeItem(id: string, itemId: string) {
    const { count } = await this.prisma.priceListItem.deleteMany({ where: { id: itemId, priceListId: id } });
    if (!count) throw new NotFoundException("Regra não encontrada");
    this.changed();
  }

  /** Produto: o preço fixo OU o desconto. Categoria: só o desconto. */
  private checkValue(isCategory: boolean, fixedPrice: number | null, discountPct: number | null) {
    if (isCategory) {
      if (fixedPrice !== null) throw new BadRequestException("Numa categoria, a regra é um desconto: o preço fixo é por produto");
      if (discountPct === null) throw new BadRequestException("Indica o desconto da categoria");
    } else if ((fixedPrice === null) === (discountPct === null)) {
      throw new BadRequestException("Indica o preço fixo ou o desconto do produto (um dos dois)");
    }
    return { fixedPrice, discountPct };
  }

  // ── Clientes ──────────────────────────────────────────────────────────────────────────────────────────────────

  async companies(id: string, query: QueryPriceListCompaniesDto) {
    await this.findOne(id);
    const where: Prisma.CompanyWhereInput = { priceListId: id };
    if (query.search?.trim()) where.name = { contains: query.search.trim(), mode: "insensitive" };
    return readPage(COMPANY_KEY, query, (after, take) =>
      this.prisma.company.findMany({
        where: after ? { AND: [where, after] } : where,
        orderBy: orderByKey(COMPANY_KEY),
        take,
        select: { id: true, name: true, taxId: true, city: true },
      }),
    );
  }

  async companyList(companyId: string) {
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { priceList: { select: { id: true, name: true, active: true } } } });
    if (!company) throw new NotFoundException("Empresa não encontrada");
    return { priceList: company.priceList };
  }

  /** Escolhe (ou tira, com null) a lista de um cliente, com uma nota na timeline da empresa. */
  async setCompanyList(companyId: string, priceListId: string | null, userId: string) {
    await this.prisma.$transaction(async (tx) => {
      const company = await tx.company.findUnique({ where: { id: companyId }, select: { priceList: { select: { id: true, name: true } } } });
      if (!company) throw new NotFoundException("Empresa não encontrada");
      const next = priceListId ? await tx.priceList.findUnique({ where: { id: priceListId }, select: { id: true, name: true } }) : null;
      if (priceListId && !next) throw new BadRequestException("Lista de preços não encontrada");
      if ((company.priceList?.id ?? null) === (next?.id ?? null)) return;
      await tx.company.update({ where: { id: companyId }, data: { priceListId: next?.id ?? null } });
      const description = next
        ? `Lista de preços: «${next.name}»${company.priceList ? ` (era «${company.priceList.name}»)` : ""}`
        : `Lista de preços retirada (era «${company.priceList!.name}»)`;
      await tx.timelineEvent.create({ data: { entityType: "COMPANY", entityId: companyId, type: "SYSTEM", description, userId, createdAt: monotonicNow() } });
    });
    this.changed();
    return this.companyList(companyId);
  }

  // ── Auxiliares ────────────────────────────────────────────────────────────────────────────────────────────────

  private view(l: { _count: { items: number; companies: number } } & Prisma.PriceListGetPayload<object>) {
    const { _count, nameKey: _key, ...rest } = l;
    return { ...rest, itemCount: _count.items, companyCount: _count.companies };
  }

  private itemView(i: Prisma.PriceListItemGetPayload<{ include: typeof ITEM_INCLUDE }>) {
    return {
      id: i.id,
      priceListId: i.priceListId,
      kind: i.productId ? ("product" as const) : ("category" as const),
      product: i.product ? { ...i.product, salePrice: num(i.product.salePrice) } : null,
      category: i.category,
      fixedPrice: num(i.fixedPrice),
      discountPct: num(i.discountPct),
      createdAt: i.createdAt,
      updatedAt: i.updatedAt,
    };
  }

  private changed() {
    this.realtime.emit("price-lists", "CHANGED");
  }

  private async unique<T>(op: () => Promise<T>, message = "Já existe uma lista de preços com esse nome"): Promise<T> {
    try {
      return await op();
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw new ConflictException(message);
      throw err;
    }
  }
}
