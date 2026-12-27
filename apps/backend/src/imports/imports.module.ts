import { Module } from "@nestjs/common";
import { ImportsController, LeadImportsController } from "./imports.controller";
import { ImportsService } from "./imports.service";

/** Importar empresas, contactos e leads de CSV (Fase 9k1). */
@Module({
  controllers: [ImportsController, LeadImportsController],
  providers: [ImportsService],
})
export class ImportsModule {}
