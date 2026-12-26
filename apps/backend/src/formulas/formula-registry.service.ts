import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { FormulaFunction } from "@prisma/client";
import { CodeFunctionSignature, FUNCTIONS, FormulaType, FunctionDef, UserFunctionError, UserFunctionSource, buildUserFunctions } from "@opencrm/formulas";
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

/** Uma função em código (Fase F3b): a assinatura (o que se mostra) e a definição com o código. */
export interface CodeFunction {
  signature: CodeFunctionSignature;
  def: FunctionDef;
}

/**
 * O catálogo das funções em uso (Fase F3a, F3b): as pré-definidas, as em código das extensões ligadas e as do
 * utilizador (construídas por cima das outras). Corre no arranque ANTES das regras dos campos (o módulo das regras
 * importa este). Quando o catálogo muda, avisa quem depende (`onChanged`: as regras de base e os calculados).
 */
@Injectable()
export class FormulaRegistryService implements OnModuleInit {
  private readonly logger = new Logger("Funções das fórmulas");
  private sources: UserFunctionSource[] = [];
  private readonly code = new Map<string, CodeFunction[]>();
  private errors = new Map<string, UserFunctionError>();
  private unavailable = new Map<string, string[]>();
  private readonly hooks: Array<() => Promise<void>> = [];

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    await this.reload();
  }

  /** Quem guarda alguma coisa calculada com o catálogo (regras, calculados) relê-a quando ele muda. */
  onChanged(hook: () => Promise<void>) {
    this.hooks.push(hook);
  }

  /** Relê as funções do utilizador (mudaram) e volta a montar o catálogo. */
  async reload() {
    const rows = await this.prisma.formulaFunction.findMany({ orderBy: { name: "asc" } });
    this.sources = rows.map(sourceOf);
    await this.rebuild();
  }

  /** As funções em código de uma fonte (o id de uma extensão); `null` tira-as (a extensão desligou-se). */
  async setCodeFunctions(source: string, functions: CodeFunction[] | null) {
    if (!functions || functions.length === 0) {
      if (!this.code.delete(source)) return;
    } else this.code.set(source, functions);
    await this.rebuild();
  }

  /** As pré-definidas e as em código: a base das funções do utilizador (os nomes que elas não podem usar). */
  baseFunctions(): ReadonlyMap<string, FunctionDef> {
    const base = new Map(FUNCTIONS);
    for (const list of this.code.values()) for (const f of list) base.set(f.def.name, f.def);
    return base;
  }

  /** As funções em código em uso, pela ordem do nome. */
  codeSignatures(): CodeFunctionSignature[] {
    return [...this.code.values()].flat().map((f) => f.signature).sort((a, b) => a.name.localeCompare(b.name));
  }

  private async rebuild() {
    // As funções do utilizador que chamam funções de extensões desligadas ficam: só falham ao correr.
    const built = buildUserFunctions(this.sources, this.baseFunctions(), { allowMissing: true });
    for (const [name, error] of built.errors) this.logger.warn(`Função ${name} fora do catálogo: ${error.message}`);
    this.errors = built.errors;
    this.unavailable = built.unavailable;
    setFormulaFunctions(built.functions);
    for (const hook of this.hooks) await hook();
  }

  /** O erro de uma função gravada que ficou fora do catálogo (não devia acontecer: as gravações verificam-se). */
  errorOf(name: string): UserFunctionError | undefined {
    return this.errors.get(name);
  }

  /** As funções de extensões que uma função do utilizador chama e que não estão disponíveis. */
  unavailableOf(name: string): string[] {
    return this.unavailable.get(name) ?? [];
  }
}
