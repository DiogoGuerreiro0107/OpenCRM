import { Module } from "@nestjs/common";
import { OrderPreparationModule } from "../orders/order-preparation.module";
import { ReturnsController } from "./returns.controller";
import { ReturnsService } from "./returns.service";

/** Módulo opcional «Devoluções de clientes» (Fase 9j1; depende das encomendas). */
@Module({
  imports: [OrderPreparationModule],
  controllers: [ReturnsController],
  providers: [ReturnsService],
  exports: [ReturnsService],
})
export class ReturnsModule {}
