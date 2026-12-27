import { Module } from "@nestjs/common";
import { CarriersController, OrdersController } from "./orders.controller";
import { OrdersService } from "./orders.service";
import { CarriersService } from "./carriers.service";
import { OrderPreparationModule } from "./order-preparation.module";
import { ApprovalsModule } from "../approvals/approvals.module";
import { PriceListsModule } from "../price-lists/price-lists.module";

/** Módulo opcional «Encomendas» (Fase 6a; depende de «Produtos»). */
@Module({
  imports: [OrderPreparationModule, ApprovalsModule, PriceListsModule],
  controllers: [OrdersController, CarriersController],
  providers: [OrdersService, CarriersService],
  exports: [OrdersService],
})
export class OrdersModule {}
