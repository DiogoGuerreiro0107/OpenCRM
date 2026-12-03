import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, Req, StreamableFile, UnsupportedMediaTypeException, UseGuards } from "@nestjs/common";
import { Role } from "@prisma/client";
import type { Request } from "express";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { ProductsService } from "./products.service";
import { ProductCategoriesService } from "./product-categories.service";
import { CatalogService } from "./catalog/catalog.service";
import { XLSX_MIME } from "./catalog/xlsx";
import { readRawBody } from "../common/raw-body";
import {
  AddProductSupplierDto,
  CreateProductCategoryDto,
  CreateProductDto,
  ImportCatalogQueryDto,
  QueryProductsDto,
  UpdateProductCategoryDto,
  UpdateProductDto,
  UpdateProductSupplierDto,
} from "./dto/product.dto";

type Actor = { userId: string; role: Role };

/** Tamanho máximo do Excel do catálogo (Fase 8b). */
const MAX_CATALOG_BYTES = 10 * 1024 * 1024;

const PRODUCT_FIELDS = ["sku", "name", "salePrice", "vatRate", "active", "tracksStock"];
const SUPPLIER_FIELDS = ["companyId", "supplierSku", "costPrice", "preferred"];

/**
 * Catálogo de produtos (módulo `produtos`, Fase 5a). Ler é para todos; escrever usa a área «Catálogo de produtos».
 * Preços e custos ficam na auditoria.
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("produtos")
@WriteArea("catalog")
@Controller("products")
export class ProductsController {
  constructor(
    private readonly products: ProductsService,
    private readonly catalog: CatalogService,
  ) {}

  @Get()
  findPage(@Query() query: QueryProductsDto, @CurrentUser() user: Actor) {
    return this.products.findPage(query, user.role);
  }

  /** O catálogo inteiro em Excel (Fase 8b); os custos só a quem os vê. Antes de `:id`. */
  @Get("export")
  @Audit("product.catalog_exported", { target: "product" })
  async exportCatalog(@CurrentUser() user: Actor) {
    const file = await this.catalog.exportWorkbook(user.role);
    return new StreamableFile(Buffer.from(file), { type: XLSX_MIME, disposition: `attachment; filename="catalogo-${new Date().toISOString().slice(0, 10)}.xlsx"` });
  }

  /** O modelo para começar um catálogo: as mesmas folhas, sem produtos. */
  @Get("export/template")
  async exportTemplate(@CurrentUser() user: Actor) {
    const file = await this.catalog.exportWorkbook(user.role, true);
    return new StreamableFile(Buffer.from(file), { type: XLSX_MIME, disposition: 'attachment; filename="modelo-catalogo.xlsx"' });
  }

  /**
   * Importa o Excel do catálogo, enviado como corpo do pedido. `dryRun=true` (por omissão) só pré-visualiza; com
   * `dryRun=false`, grava tudo ou nada (com erros, 400 e o mesmo relatório). A auditoria regista-a o serviço.
   */
  @Post("import")
  @HttpCode(HttpStatus.OK)
  @Audit("product.catalog_imported", { recordedByService: true })
  async importCatalog(@Req() req: Request, @Query() query: ImportCatalogQueryDto, @CurrentUser() user: Actor) {
    const type = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    if (type !== XLSX_MIME && type !== "application/octet-stream") {
      req.resume();
      throw new UnsupportedMediaTypeException("Envia o ficheiro Excel (.xlsx) do catálogo");
    }
    const data = await readRawBody(req, MAX_CATALOG_BYTES);
    return this.catalog.importWorkbook(new Uint8Array(data), {
      dryRun: query.dryRun !== "false",
      fileName: query.fileName?.trim() || null,
      actorId: user.userId,
      ip: req.ip ?? null,
    });
  }

  @Get(":id")
  findOne(@Param("id") id: string, @CurrentUser() user: Actor) {
    return this.products.findOne(id, user.role);
  }

  @Post()
  @Audit("product.created", { target: "product", fields: PRODUCT_FIELDS })
  create(@Body() dto: CreateProductDto, @CurrentUser() user: Actor) {
    return this.products.create(dto, user.role);
  }

  @Patch(":id")
  @Audit("product.updated", { target: "product", fields: PRODUCT_FIELDS })
  update(@Param("id") id: string, @Body() dto: UpdateProductDto, @CurrentUser() user: Actor) {
    return this.products.update(id, dto, user.role);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Audit("product.deleted", { target: "product" })
  remove(@Param("id") id: string) {
    return this.products.remove(id);
  }

  @Post(":id/suppliers")
  @Audit("product.supplier_added", { target: "product", fields: SUPPLIER_FIELDS })
  addSupplier(@Param("id") id: string, @Body() dto: AddProductSupplierDto, @CurrentUser() user: Actor) {
    return this.products.addSupplier(id, dto, user.role);
  }

  @Patch(":id/suppliers/:supplierId")
  @Audit("product.supplier_updated", { target: "product", fields: SUPPLIER_FIELDS })
  updateSupplier(@Param("id") id: string, @Param("supplierId") supplierId: string, @Body() dto: UpdateProductSupplierDto, @CurrentUser() user: Actor) {
    return this.products.updateSupplier(id, supplierId, dto, user.role);
  }

  @Delete(":id/suppliers/:supplierId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Audit("product.supplier_removed", { target: "product" })
  removeSupplier(@Param("id") id: string, @Param("supplierId") supplierId: string) {
    return this.products.removeSupplier(id, supplierId);
  }
}

/** Categorias de produtos (Fase 5a). */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("produtos")
@WriteArea("catalog")
@Controller("product-categories")
export class ProductCategoriesController {
  constructor(private readonly categories: ProductCategoriesService) {}

  @Get()
  list() {
    return this.categories.list();
  }

  @Post()
  create(@Body() dto: CreateProductCategoryDto) {
    return this.categories.create(dto);
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() dto: UpdateProductCategoryDto) {
    return this.categories.update(id, dto);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param("id") id: string) {
    return this.categories.remove(id);
  }
}
