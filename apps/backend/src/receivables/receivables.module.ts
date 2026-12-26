import { Module } from "@nestjs/common";
import { BillingModule } from "../billing/billing.module";
import { ReceivablesController } from "./receivables.controller";
import { ReceivablesService } from "./receivables.service";
import { ReceivablesSyncService } from "./receivables-sync.service";

/** Módulo opcional «Cobranças» (Fase 9g, docs/plano-fase-9-extras.md): documentos em dívida e o registo da cobrança. */
@Module({
  imports: [BillingModule],
  controllers: [ReceivablesController],
  providers: [ReceivablesService, ReceivablesSyncService],
})
export class ReceivablesModule {}
