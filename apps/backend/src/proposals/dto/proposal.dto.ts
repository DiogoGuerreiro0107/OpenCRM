import { ProposalLineBilling, ProposalStatus } from "@prisma/client";
import { Type } from "class-transformer";
import { IsDateString, IsEnum, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from "class-validator";
import { PageQueryDto } from "../../common/pagination";

/** Propostas internas (Fase 8a). Nos campos opcionais, `null` apaga. */

const MAX_MONEY = 999_999_999;
const MAX_QUANTITY = 99_999_999;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class CreateProposalDto {
  @IsString()
  @Matches(/\S/, { message: "Indica o título da proposta" })
  @MaxLength(200)
  title!: string;

  /** Empresa e/ou contacto: pelo menos um (validado no serviço e por CHECK). */
  @IsOptional()
  @IsString()
  companyId?: string;

  @IsOptional()
  @IsString()
  contactId?: string;

  /** Negócio do mesmo cliente (opcional). */
  @IsOptional()
  @IsString()
  dealId?: string;

  @IsOptional()
  @IsString()
  assigneeId?: string;

  /** Válida até (AAAA-MM-DD). Por omissão, daqui a 30 dias. */
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(DAY, { message: "A validade é um dia (AAAA-MM-DD)" })
  validUntil?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "A duração é um número inteiro de meses" })
  @Min(1, { message: "A duração vai de 1 a 120 meses" })
  @Max(120, { message: "A duração vai de 1 a 120 meses" })
  termMonths?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  externalReference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string;
}

export class UpdateProposalDto {
  @IsOptional()
  @IsString()
  @Matches(/\S/, { message: "Indica o título da proposta" })
  @MaxLength(200)
  title?: string;

  /** O cliente e o negócio só se mudam em rascunho. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  companyId?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  contactId?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  dealId?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  assigneeId?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsDateString({ strict: true })
  @Matches(DAY, { message: "A validade é um dia (AAAA-MM-DD)" })
  validUntil?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsInt({ message: "A duração é um número inteiro de meses" })
  @Min(1, { message: "A duração vai de 1 a 120 meses" })
  @Max(120, { message: "A duração vai de 1 a 120 meses" })
  termMonths?: number | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(100)
  externalReference?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(5000)
  notes?: string | null;
}

export class QueryProposalsDto extends PageQueryDto {
  /** Número («PI-0007», «7»), título, referência externa, nome, NIF ou email do cliente. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsEnum(ProposalStatus)
  status?: ProposalStatus;

  @IsOptional()
  @IsString()
  companyId?: string;

  @IsOptional()
  @IsString()
  contactId?: string;

  @IsOptional()
  @IsString()
  dealId?: string;

  @IsOptional()
  @IsString()
  assigneeId?: string;

  /** Propostas enviadas com a validade passada ou a terminar nos próximos dias (Fase 8c). */
  @IsOptional()
  @IsIn(["expired", "ending"])
  validity?: "expired" | "ending";
}

export class CreateProposalLineDto {
  /** Produto do catálogo: copia a referência, o nome, o preço, o IVA e o custo (o que vier no pedido prevalece). */
  @IsOptional()
  @IsString()
  productId?: string;

  /** Obrigatória sem produto. */
  @ValidateIf((o: CreateProposalLineDto) => !o.productId || o.description !== undefined)
  @IsString()
  @Matches(/\S/, { message: "Descreve a linha" })
  @MaxLength(300)
  description?: string;

  /** Com produto, por omissão a referência dele; `null` ou vazio = sem referência. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(64)
  sku?: string | null;

  /** Pagamento único (por omissão) ou mensal. */
  @IsOptional()
  @IsEnum(ProposalLineBilling)
  billing?: ProposalLineBilling;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "A quantidade tem no máximo duas casas decimais" })
  @Min(0.01, { message: "A quantidade tem de ser positiva" })
  @Max(MAX_QUANTITY)
  quantity!: number;

  /** Sem IVA. Obrigatório sem produto, ou se o produto não tiver preço. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "O preço tem no máximo duas casas decimais" })
  @Min(0)
  @Max(MAX_MONEY)
  unitPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  discountPct?: number;

  /** Obrigatória sem produto. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  vatRate?: number;

  /** Custo unitário (4 casas). Por omissão o do fornecedor preferido do produto (senão o do único), ou 0. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 }, { message: "O custo tem no máximo quatro casas decimais" })
  @Min(0)
  @Max(MAX_MONEY)
  unitCost?: number;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

export class UpdateProposalLineDto {
  @IsOptional()
  @IsString()
  @Matches(/\S/, { message: "Descreve a linha" })
  @MaxLength(300)
  description?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(64)
  sku?: string | null;

  @IsOptional()
  @IsEnum(ProposalLineBilling)
  billing?: ProposalLineBilling;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "A quantidade tem no máximo duas casas decimais" })
  @Min(0.01, { message: "A quantidade tem de ser positiva" })
  @Max(MAX_QUANTITY)
  quantity?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "O preço tem no máximo duas casas decimais" })
  @Min(0)
  @Max(MAX_MONEY)
  unitPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  discountPct?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  vatRate?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 }, { message: "O custo tem no máximo quatro casas decimais" })
  @Min(0)
  @Max(MAX_MONEY)
  unitCost?: number;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

export class RejectProposalDto {
  @IsString()
  @Matches(/\S/, { message: "Indica o motivo da rejeição" })
  @MaxLength(500)
  reason!: string;
}
