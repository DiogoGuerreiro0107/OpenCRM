import { Transform, Type } from "class-transformer";
import { IsBoolean, IsIn, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from "class-validator";
import { PageQueryDto } from "../../common/pagination";

/** Listas de preços (Fase 9i, docs/plano-fase-9-extras.md). */

const MAX_MONEY = 999_999_999;
const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

export class QueryPriceListsDto extends PageQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  /** Por omissão, todas. */
  @IsOptional()
  @IsIn(["true", "false", "all"])
  active?: "true" | "false" | "all";
}

export class CreatePriceListDto {
  @Transform(trim)
  @IsString()
  @Matches(/\S/, { message: "Indica o nome" })
  @MaxLength(80)
  name!: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class UpdatePriceListDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(/\S/, { message: "Indica o nome" })
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class QueryPriceListItemsDto extends PageQueryDto {
  /** Pelo nome ou referência do produto, ou pelo nome da categoria. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsIn(["product", "category"])
  kind?: "product" | "category";
}

/** Um produto (preço fixo OU desconto) ou uma categoria (só desconto). */
export class CreatePriceListItemDto {
  @IsOptional()
  @IsString()
  productId?: string;

  @IsOptional()
  @IsString()
  categoryId?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "O preço tem no máximo duas casas decimais" })
  @Min(0, { message: "O preço não pode ser negativo" })
  @Max(MAX_MONEY)
  fixedPrice?: number | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "O desconto tem no máximo duas casas decimais" })
  @Min(0.01, { message: "O desconto tem de ser maior que 0 %" })
  @Max(100, { message: "O desconto não pode passar de 100 %" })
  discountPct?: number | null;
}

/** Muda o valor da regra (o produto ou a categoria não mudam: apaga-se e cria-se outra). */
export class UpdatePriceListItemDto {
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "O preço tem no máximo duas casas decimais" })
  @Min(0, { message: "O preço não pode ser negativo" })
  @Max(MAX_MONEY)
  fixedPrice?: number | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "O desconto tem no máximo duas casas decimais" })
  @Min(0.01, { message: "O desconto tem de ser maior que 0 %" })
  @Max(100, { message: "O desconto não pode passar de 100 %" })
  discountPct?: number | null;
}

export class QueryPriceListCompaniesDto extends PageQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class SetCompanyPriceListDto {
  @ValidateIf((_, v) => v !== null)
  @IsString({ message: "Indica a lista (ou null para tirar)" })
  priceListId!: string | null;
}

export class QueryPriceDto {
  @IsString()
  productId!: string;

  @IsOptional()
  @IsString()
  companyId?: string;

  /** Sem empresa: a empresa do contacto. */
  @IsOptional()
  @IsString()
  contactId?: string;
}
