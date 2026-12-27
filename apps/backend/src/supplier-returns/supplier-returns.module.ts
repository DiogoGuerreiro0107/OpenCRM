import { Module } from "@nestjs/common";
import { OrderPreparationModule } from "../orders/order-preparation.module";
import { SupplierReturnsController } from "./supplier-returns.controller";
import { SupplierReturnsService } from "./supplier-returns.service";

/** Módulo opcional «Devoluções ao fornecedor» (Fase 9j2; depende das compras). */
@Module({
  imports: [OrderPreparationModule],
  controllers: [SupplierReturnsController],
  providers: [SupplierReturnsService],
})
export class SupplierReturnsModule {}
