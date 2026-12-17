import { Global, Module } from "@nestjs/common";
import { FieldRulesController } from "./field-rules.controller";
import { FieldRulesService } from "./field-rules.service";
import { ComputedFieldsService } from "./computed-fields.service";

/** Regras dos campos (Fase F1). Núcleo: o middleware aplica-se a todos os módulos. */
@Global()
@Module({
  controllers: [FieldRulesController],
  providers: [FieldRulesService, ComputedFieldsService],
  exports: [FieldRulesService, ComputedFieldsService],
})
export class FieldRulesModule {}
