import { Module } from "@nestjs/common";
import { AutomationsModule } from "../automations/automations.module";
import { ContractPeriodsController, ContractsController, MeterReadingsController } from "./contracts.controller";
import { ContractsService } from "./contracts.service";
import { MeterReadingsService } from "./meter-readings.service";

/** Módulo opcional «Contratos» (Fase 9b, docs/plano-fase-9-extras.md): contratos, leituras dos contadores e períodos. */
@Module({
  imports: [AutomationsModule],
  controllers: [ContractsController, ContractPeriodsController, MeterReadingsController],
  providers: [ContractsService, MeterReadingsService],
})
export class ContractsModule {}
