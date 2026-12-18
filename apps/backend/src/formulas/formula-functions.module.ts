import { Module } from "@nestjs/common";
import { FormulaRegistryModule } from "./formula-registry.module";
import { FormulaFunctionsController } from "./formula-functions.controller";
import { FormulaFunctionsService } from "./formula-functions.service";

/** Funções do utilizador nas fórmulas (Fase F3a). As regras dos campos vêm do módulo global delas. */
@Module({
  imports: [FormulaRegistryModule],
  controllers: [FormulaFunctionsController],
  providers: [FormulaFunctionsService],
})
export class FormulaFunctionsModule {}
