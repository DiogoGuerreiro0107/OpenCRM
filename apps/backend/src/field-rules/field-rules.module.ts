import { Global, Module } from "@nestjs/common";
import { FieldRulesController } from "./field-rules.controller";
import { FieldRulesService } from "./field-rules.service";
import { ComputedFieldsService } from "./computed-fields.service";
import { FormulaRegistryModule } from "../formulas/formula-registry.module";

/** Regras dos campos (Fase F1). Núcleo: o middleware aplica-se a todos os módulos. */
@Global()
@Module({
  // Fase F3a: as funções do utilizador carregam-se antes das regras gravadas que as chamam.
  imports: [FormulaRegistryModule],
  controllers: [FieldRulesController],
  providers: [FieldRulesService, ComputedFieldsService],
  exports: [FieldRulesService, ComputedFieldsService],
})
export class FieldRulesModule {}
