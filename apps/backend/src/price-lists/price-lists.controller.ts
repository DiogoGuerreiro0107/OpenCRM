import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Put, Query, UseGuards } from "@nestjs/common";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { PRICE_LISTS_MODULE, PriceListsService } from "./price-lists.service";
import {
  CreatePriceListDto,
  CreatePriceListItemDto,
  QueryPriceDto,
  QueryPriceListCompaniesDto,
  QueryPriceListItemsDto,
  QueryPriceListsDto,
  SetCompanyPriceListDto,
  UpdatePriceListDto,
  UpdatePriceListItemDto,
} from "./dto/price-list.dto";

type Actor = { userId: string; role: Role };

const LIST_FIELDS = ["name", "active"];
const ITEM_FIELDS = ["productId", "categoryId", "fixedPrice", "discountPct"];

/**
 * Listas de preços (módulo `listas-precos`, Fase 9i). Ver é para todos; criar e alterar as listas e escolher a lista
 * de cada cliente usa a área «Listas de preços» (quem faz propostas não dá descontos a si mesmo sem ela).
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule(PRICE_LISTS_MODULE)
@WriteArea("priceLists")
@Controller("price-lists")
export class PriceListsController {
  constructor(private readonly lists: PriceListsService) {}

  @Get()
  list(@Query() query: QueryPriceListsDto) {
    return this.lists.list(query);
  }

  /** O preço de um produto para um cliente (as linhas das propostas e encomendas pedem-no ao escolher o produto). */
  @Get("price")
  price(@Query() query: QueryPriceDto) {
    return this.lists.price(query);
  }

  @Get("company/:companyId")
  companyList(@Param("companyId") companyId: string) {
    return this.lists.companyList(companyId);
  }

  @Put("company/:companyId")
  @Audit("price_list.company_set", { target: "company", param: "companyId", fields: ["priceListId"] })
  setCompanyList(@Param("companyId") companyId: string, @Body() dto: SetCompanyPriceListDto, @CurrentUser() user: Actor) {
    return this.lists.setCompanyList(companyId, dto.priceListId, user.userId);
  }

  @Post()
  @Audit("price_list.created", { target: "price_list", fields: LIST_FIELDS })
  create(@Body() dto: CreatePriceListDto) {
    return this.lists.create(dto);
  }

  @Get(":id")
  findOne(@Param("id") id: string) {
    return this.lists.findOne(id);
  }

  @Patch(":id")
  @Audit("price_list.updated", { target: "price_list", fields: LIST_FIELDS })
  update(@Param("id") id: string, @Body() dto: UpdatePriceListDto) {
    return this.lists.update(id, dto);
  }

  @Delete(":id")
  @Audit("price_list.deleted", { target: "price_list" })
  remove(@Param("id") id: string) {
    return this.lists.remove(id);
  }

  @Get(":id/items")
  items(@Param("id") id: string, @Query() query: QueryPriceListItemsDto) {
    return this.lists.items(id, query);
  }

  @Post(":id/items")
  @Audit("price_list.item_added", { target: "price_list", fields: ITEM_FIELDS })
  addItem(@Param("id") id: string, @Body() dto: CreatePriceListItemDto) {
    return this.lists.addItem(id, dto);
  }

  @Patch(":id/items/:itemId")
  @Audit("price_list.item_updated", { target: "price_list", fields: ITEM_FIELDS })
  updateItem(@Param("id") id: string, @Param("itemId") itemId: string, @Body() dto: UpdatePriceListItemDto) {
    return this.lists.updateItem(id, itemId, dto);
  }

  @Delete(":id/items/:itemId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Audit("price_list.item_removed", { target: "price_list" })
  removeItem(@Param("id") id: string, @Param("itemId") itemId: string) {
    return this.lists.removeItem(id, itemId);
  }

  @Get(":id/companies")
  companies(@Param("id") id: string, @Query() query: QueryPriceListCompaniesDto) {
    return this.lists.companies(id, query);
  }
}
