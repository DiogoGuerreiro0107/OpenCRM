import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from "class-validator";

/**
 * Funções do utilizador (Fase F3a). Aqui só a forma do pedido: as regras dos nomes, dos tipos e do corpo são as do motor
 * (`userFunctionShapeError`/`buildUserFunctions` em @opencrm/formulas), as mesmas que o browser usa.
 */
export class FormulaFunctionParamDto {
  @IsString()
  @MaxLength(40)
  name!: string;

  @IsString()
  @MaxLength(20)
  type!: string;
}

export class UpdateFormulaFunctionDto {
  /** O nome não muda: se vier, tem de ser o mesmo (sem distinguir maiúsculas). */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  name?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => FormulaFunctionParamDto)
  params?: FormulaFunctionParamDto[];

  @IsOptional()
  @IsString()
  @MaxLength(20)
  returns?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  example?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  body?: string;
}

export class CreateFormulaFunctionDto {
  @IsString()
  @MaxLength(40)
  name!: string;

  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => FormulaFunctionParamDto)
  params!: FormulaFunctionParamDto[];

  @IsString()
  @MaxLength(20)
  returns!: string;

  @IsString()
  @MaxLength(500)
  description!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  example?: string | null;

  @IsString()
  @MaxLength(2000)
  body!: string;
}

/** Experimentar: uma fórmula sem campos, com as funções gravadas e (opcional) a função em edição, ainda por gravar. */
export class TryFormulaFunctionDto {
  @IsString()
  @MaxLength(2000)
  formula!: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => CreateFormulaFunctionDto)
  draft?: CreateFormulaFunctionDto;

  /** A função gravada que o rascunho substitui (ao editar). */
  @IsOptional()
  @IsUUID()
  id?: string;
}
