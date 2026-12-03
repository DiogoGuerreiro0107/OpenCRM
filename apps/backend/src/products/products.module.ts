import { Module } from "@nestjs/common";
import { ProductCategoriesController, ProductsController } from "./products.controller";
import { ProductsService } from "./products.service";
import { ProductCategoriesService } from "./product-categories.service";
import { CatalogService } from "./catalog/catalog.service";

/** Módulo opcional «Produtos» (Fase 5a): catálogo, categorias e fornecedores dos produtos; o catálogo em Excel (8b). */
@Module({
  controllers: [ProductsController, ProductCategoriesController],
  providers: [ProductsService, ProductCategoriesService, CatalogService],
  exports: [ProductsService],
})
export class ProductsModule {}
