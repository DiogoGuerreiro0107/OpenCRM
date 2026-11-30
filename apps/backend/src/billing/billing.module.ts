import { Module } from "@nestjs/common";
import { BillingController } from "./billing.controller";
import { BillingService } from "./billing.service";

/** Módulo opcional «Faturação» (Fase 7a; depende de «Encomendas»). */
@Module({
  controllers: [BillingController],
  providers: [BillingService],
})
export class BillingModule {}
