import { IsBoolean, IsDateString, IsIn, IsOptional, IsString, Matches, MaxLength, ValidateIf } from "class-validator";
import { PageQueryDto } from "../../common/pagination";

/** Equipamentos dos clientes (Fase 9a, docs/plano-fase-9-extras.md). Nos campos opcionais, `null` apaga. */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MESSAGE = "A data é um dia (AAAA-MM-DD)";

export class CreateEquipmentDto {
  /** Empresa e/ou contacto: pelo menos um (validado no serviço e por CHECK). */
  @IsOptional()
  @IsString()
  companyId?: string;

  @IsOptional()
  @IsString()
  contactId?: string;

  /** Produto do catálogo (opcional). */
  @IsOptional()
  @IsString()
  productId?: string;

  /** Nome livre (ex.: «Multifunções da receção»). */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  brand?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  model?: string;

  /** Único quando preenchido (sem distinguir maiúsculas nem espaços nas pontas). */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  serialNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(DAY, { message: DAY_MESSAGE })
  purchaseDate?: string;

  /** Último dia da garantia. */
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(DAY, { message: DAY_MESSAGE })
  warrantyUntil?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string;
}

export class UpdateEquipmentDto {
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
  productId?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(200)
  name?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(120)
  brand?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(120)
  model?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(120)
  serialNumber?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(200)
  location?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsDateString({ strict: true })
  @Matches(DAY, { message: DAY_MESSAGE })
  purchaseDate?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsDateString({ strict: true })
  @Matches(DAY, { message: DAY_MESSAGE })
  warrantyUntil?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(5000)
  notes?: string | null;

  /** `false` retira o equipamento (deixa de aparecer nos seletores, guarda o histórico); `true` reativa. */
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export type WarrantyState = "valid" | "expired" | "none";

/** Lista paginada de equipamentos. */
export class QueryEquipmentDto extends PageQueryDto {
  /** Número («EQ-0007», «7»), nome, marca, modelo, série, local ou o nome, NIF e email do cliente. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsString()
  companyId?: string;

  @IsOptional()
  @IsString()
  contactId?: string;

  @IsOptional()
  @IsString()
  productId?: string;

  /** Garantia pela data de hoje (fuso da empresa): em garantia, fora de garantia, sem data. */
  @IsOptional()
  @IsIn(["valid", "expired", "none"])
  warranty?: WarrantyState;

  /** Por omissão, só os ativos; «false» = só os retirados; «all» = todos. */
  @IsOptional()
  @IsIn(["true", "false", "all"])
  active?: "true" | "false" | "all";
}
