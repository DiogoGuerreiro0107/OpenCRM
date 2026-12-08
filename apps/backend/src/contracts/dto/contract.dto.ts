import { Type } from "class-transformer";
import { IsDateString, IsEnum, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from "class-validator";
import { ContractBillingPeriod } from "@prisma/client";
import { PageQueryDto } from "../../common/pagination";

/** Contratos de impressão gerida e leituras dos contadores (Fase 9b, docs/plano-fase-9-extras.md). */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MESSAGE = "A data é um dia (AAAA-MM-DD)";
const MAX_MONEY = 10_000_000;
const MAX_PAGES = 100_000_000;
const MAX_COUNTER = 2_000_000_000;

export class CreateContractDto {
  /** Empresa e/ou contacto: pelo menos um (validado no serviço e por CHECK). */
  @IsOptional()
  @IsString()
  companyId?: string;

  @IsOptional()
  @IsString()
  contactId?: string;

  @IsString()
  @Matches(/\S/, { message: "Indica o título do contrato" })
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  assigneeId?: string;

  @IsDateString({ strict: true })
  @Matches(DAY, { message: DAY_MESSAGE })
  startDate!: string;

  /** Último dia do contrato (sem fim, até ser terminado). */
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(DAY, { message: DAY_MESSAGE })
  endDate?: string;

  @IsOptional()
  @IsEnum(ContractBillingPeriod, { message: "Periodicidade inválida" })
  billingPeriod?: ContractBillingPeriod;

  /** Renda de cada período, sem IVA. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "A renda tem no máximo duas casas decimais" })
  @Min(0, { message: "A renda não pode ser negativa" })
  @Max(MAX_MONEY)
  fee?: number;

  @IsOptional()
  @IsInt({ message: "As páginas incluídas são um número inteiro" })
  @Min(0, { message: "As páginas incluídas não podem ser negativas" })
  @Max(MAX_PAGES)
  includedMono?: number;

  @IsOptional()
  @IsInt({ message: "As páginas incluídas são um número inteiro" })
  @Min(0, { message: "As páginas incluídas não podem ser negativas" })
  @Max(MAX_PAGES)
  includedColor?: number;

  /** Preço de cada página a mais, sem IVA. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 5 }, { message: "O preço por página tem no máximo cinco casas decimais" })
  @Min(0, { message: "O preço por página não pode ser negativo" })
  @Max(1000)
  priceMono?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 5 }, { message: "O preço por página tem no máximo cinco casas decimais" })
  @Min(0, { message: "O preço por página não pode ser negativo" })
  @Max(1000)
  priceColor?: number;

  /** Política de SLA das assistências dos equipamentos do contrato (Fase 9c). */
  @IsOptional()
  @IsString()
  slaPolicyId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string;
}

/** Nos campos opcionais, `null` apaga. */
export class UpdateContractDto {
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  companyId?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  contactId?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/\S/, { message: "Indica o título do contrato" })
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  assigneeId?: string | null;

  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(DAY, { message: DAY_MESSAGE })
  startDate?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsDateString({ strict: true })
  @Matches(DAY, { message: DAY_MESSAGE })
  endDate?: string | null;

  @IsOptional()
  @IsEnum(ContractBillingPeriod, { message: "Periodicidade inválida" })
  billingPeriod?: ContractBillingPeriod;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "A renda tem no máximo duas casas decimais" })
  @Min(0, { message: "A renda não pode ser negativa" })
  @Max(MAX_MONEY)
  fee?: number;

  @IsOptional()
  @IsInt({ message: "As páginas incluídas são um número inteiro" })
  @Min(0, { message: "As páginas incluídas não podem ser negativas" })
  @Max(MAX_PAGES)
  includedMono?: number;

  @IsOptional()
  @IsInt({ message: "As páginas incluídas são um número inteiro" })
  @Min(0, { message: "As páginas incluídas não podem ser negativas" })
  @Max(MAX_PAGES)
  includedColor?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 5 }, { message: "O preço por página tem no máximo cinco casas decimais" })
  @Min(0, { message: "O preço por página não pode ser negativo" })
  @Max(1000)
  priceMono?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 5 }, { message: "O preço por página tem no máximo cinco casas decimais" })
  @Min(0, { message: "O preço por página não pode ser negativo" })
  @Max(1000)
  priceColor?: number;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(5000)
  notes?: string | null;

  /** `null` tira a política (Fase 9c). */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  slaPolicyId?: string | null;
}

export type ContractStateFilter = "future" | "active" | "ended";

export class QueryContractsDto extends PageQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @IsOptional()
  @IsString()
  companyId?: string;

  @IsOptional()
  @IsString()
  contactId?: string;

  @IsOptional()
  @IsString()
  equipmentId?: string;

  @IsOptional()
  @IsIn(["future", "active", "ended"])
  state?: ContractStateFilter;
}

export class AddContractEquipmentDto {
  @IsString()
  equipmentId!: string;
}

export class ClosePeriodDto {
  /** Início do período a fechar. */
  @IsDateString({ strict: true })
  @Matches(DAY, { message: DAY_MESSAGE })
  start!: string;
}

export class InvoicePeriodDto {
  /** N.º do documento emitido no programa de faturação (opcional). */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  documentNumber?: string;
}

export class QueryPeriodsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(60)
  limit?: number;

  /** Índice do período por onde continuar (o `nextCursor` da página anterior). */
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,5}$/)
  cursor?: string;
}

export class QueryBillingPeriodsDto extends PageQueryDto {
  @IsOptional()
  @IsIn(["CLOSED", "INVOICED"])
  status?: "CLOSED" | "INVOICED";
}

// ---- Leituras ----

export class QueryReadingsDto extends PageQueryDto {
  @IsString()
  equipmentId!: string;
}

export class CreateReadingDto {
  @IsString()
  equipmentId!: string;

  @IsDateString({ strict: true })
  @Matches(DAY, { message: DAY_MESSAGE })
  readingDate!: string;

  @IsInt({ message: "O contador é um número inteiro" })
  @Min(0, { message: "O contador não pode ser negativo" })
  @Max(MAX_COUNTER)
  mono!: number;

  /** Só nas que imprimem a cores. */
  @IsOptional()
  @IsInt({ message: "O contador é um número inteiro" })
  @Min(0, { message: "O contador não pode ser negativo" })
  @Max(MAX_COUNTER)
  color?: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class UpdateReadingDto {
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(DAY, { message: DAY_MESSAGE })
  readingDate?: string;

  @IsOptional()
  @IsInt({ message: "O contador é um número inteiro" })
  @Min(0, { message: "O contador não pode ser negativo" })
  @Max(MAX_COUNTER)
  mono?: number;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt({ message: "O contador é um número inteiro" })
  @Min(0, { message: "O contador não pode ser negativo" })
  @Max(MAX_COUNTER)
  color?: number | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}
