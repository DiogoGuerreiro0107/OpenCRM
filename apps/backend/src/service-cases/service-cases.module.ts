import { Module } from "@nestjs/common";
import { TasksModule } from "../tasks/tasks.module";
import { WorkItemTypesModule } from "../work-item-types/work-item-types.module";
import { AutomationsModule } from "../automations/automations.module";
import { StockModule } from "../stock/stock.module";
import { OrderPreparationModule } from "../orders/order-preparation.module";
import { EquipmentModule } from "../equipment/equipment.module";
import { SlaModule } from "../sla/sla.module";
import { ServiceCasesController } from "./service-cases.controller";
import { ServiceCasesService } from "./service-cases.service";
import { ServicePartsService } from "./service-parts.service";
import { ServiceIndicatorsService } from "./service-indicators.service";

/** Módulo opcional «Assistências» (Fase 4a; peças e indicadores na 4c; peças do catálogo e stock na 5c; equipamentos na 9a). */
@Module({
  imports: [TasksModule, WorkItemTypesModule, AutomationsModule, StockModule, OrderPreparationModule, EquipmentModule, SlaModule],
  controllers: [ServiceCasesController],
  providers: [ServiceCasesService, ServicePartsService, ServiceIndicatorsService],
  exports: [ServiceCasesService],
})
export class ServiceCasesModule {}
