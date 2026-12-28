import { Module } from "@nestjs/common";
import { DuplicatesController, LeadDuplicatesController } from "./duplicates.controller";
import { DuplicatesService } from "./duplicates.service";

/** Encontrar e juntar empresas, contactos e leads duplicados (Fase 9k2). */
@Module({
  controllers: [DuplicatesController, LeadDuplicatesController],
  providers: [DuplicatesService],
})
export class DuplicatesModule {}
