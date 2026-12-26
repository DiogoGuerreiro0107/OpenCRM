import { Module } from "@nestjs/common";
import { BillingController } from "./billing.controller";
import { BillingService } from "./billing.service";
import { StockReconciliationController } from "./stock-reconciliation.controller";
import { StockReconciliationService } from "./stock-reconciliation.service";

/** Módulo opcional «Faturação» (Fase 7a; depende de «Encomendas»), com a comparação do stock (Fase 7c). */
@Module({
  controllers: [BillingController, StockReconciliationController],
  providers: [BillingService, StockReconciliationService],
  // As cobranças (Fase 9g) leem as dívidas pelo programa configurado.
  exports: [BillingService],
})
export class BillingModule {}
