import { Module } from "@nestjs/common";
import { FormulaRegistryService } from "./formula-registry.service";

/** O catálogo das funções em uso (Fase F3a). O módulo das regras dos campos importa-o, para arrancar depois dele. */
@Module({
  providers: [FormulaRegistryService],
  exports: [FormulaRegistryService],
})
export class FormulaRegistryModule {}
