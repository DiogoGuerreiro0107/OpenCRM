import { Global, Module } from "@nestjs/common";
import { FieldRulesController } from "./field-rules.controller";
import { FieldRulesService } from "./field-rules.service";

/** Regras dos campos (Fase F1). Núcleo: o middleware aplica-se a todos os módulos. */
@Global()
@Module({
  controllers: [FieldRulesController],
  providers: [FieldRulesService],
  exports: [FieldRulesService],
})
export class FieldRulesModule {}
