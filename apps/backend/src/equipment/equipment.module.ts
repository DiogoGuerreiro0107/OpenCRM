import { Module } from "@nestjs/common";
import { EquipmentController } from "./equipment.controller";
import { EquipmentService } from "./equipment.service";

/** Módulo opcional «Equipamentos» (Fase 9a, docs/plano-fase-9-extras.md). As assistências usam o serviço. */
@Module({
  controllers: [EquipmentController],
  providers: [EquipmentService],
  exports: [EquipmentService],
})
export class EquipmentModule {}
