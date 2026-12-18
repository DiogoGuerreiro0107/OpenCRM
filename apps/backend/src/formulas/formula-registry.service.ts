import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { FormulaFunction } from "@prisma/client";
import { FUNCTIONS, FormulaType, UserFunctionError, UserFunctionSource, buildUserFunctions } from "@opencrm/formulas";
import { PrismaService } from "../prisma/prisma.service";
import { setFormulaFunctions } from "./function-registry";

/** A função gravada no formato do motor. */
export function sourceOf(row: Pick<FormulaFunction, "name" | "params" | "returns" | "description" | "example" | "body">): UserFunctionSource {
  return {
    name: row.name,
    params: (Array.isArray(row.params) ? row.params : []) as unknown as UserFunctionSource["params"],
    returns: row.returns as FormulaType,
    description: row.description,
    example: row.example,
    body: row.body,
  };
}

/**
 * Carrega as funções do utilizador no catálogo em uso (Fase F3a). Corre no arranque ANTES das regras dos campos (o
 * módulo das regras importa este): as regras gravadas que chamam funções do utilizador leem-se com elas.
 */
@Injectable()
export class FormulaRegistryService implements OnModuleInit {
  private readonly logger = new Logger("Funções das fórmulas");
  private errors = new Map<string, UserFunctionError>();

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    await this.reload();
  }

  async reload() {
    const rows = await this.prisma.formulaFunction.findMany({ orderBy: { name: "asc" } });
    const built = buildUserFunctions(rows.map(sourceOf), FUNCTIONS);
    for (const [name, error] of built.errors) this.logger.warn(`Função ${name} fora do catálogo: ${error.message}`);
    this.errors = built.errors;
    setFormulaFunctions(built.functions);
  }

  /** O erro de uma função gravada que ficou fora do catálogo (não devia acontecer: as gravações verificam-se). */
  errorOf(name: string): UserFunctionError | undefined {
    return this.errors.get(name);
  }
}
