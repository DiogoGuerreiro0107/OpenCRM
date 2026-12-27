import { Transform, Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsEnum, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from "class-validator";
import { SupplierReturnKind, SupplierReturnOutcome, SupplierReturnStatus } from "@prisma/client";
import { PageQueryDto } from "../../common/pagination";

/** Devoluções ao fornecedor (Fase 9j2, docs/plano-fase-9-extras.md). */

const MAX_QUANTITY = 999_999;
const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

export class QuerySupplierReturnsDto extends PageQueryDto {
  /** Pelo código («DF-0001»), pelo RMA, pelo fornecedor ou pelo motivo. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsEnum(SupplierReturnStatus)
  status?: SupplierReturnStatus;

  @IsOptional()
  @IsEnum(SupplierReturnKind)
  kind?: SupplierReturnKind;

  @IsOptional()
  @IsString()
  supplierId?: string;
}

/** Uma linha: um produto do stock, ou uma linha de uma devolução de cliente (o produto vem dela). */
export class SupplierReturnLineDto {
  @IsOptional()
  @IsString()
  productId?: string;

  @IsOptional()
  @IsString()
  customerReturnLineId?: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "A quantidade tem no máximo duas casas decimais" })
  @Min(0.01, { message: "A quantidade tem de ser positiva" })
  @Max(MAX_QUANTITY)
  quantity!: number;
}

export class CreateSupplierReturnDto {
  @IsString()
  supplierId!: string;

  @IsOptional()
  @IsEnum(SupplierReturnKind)
  kind?: SupplierReturnKind;

  @Transform(trim)
  @IsString()
  @Matches(/\S/, { message: "Indica o motivo da devolução" })
  @MaxLength(2000)
  reason!: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(100)
  rmaNumber?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(4000)
  notes?: string | null;

  @IsArray()
  @ArrayMinSize(1, { message: "Indica o que segue para o fornecedor" })
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => SupplierReturnLineDto)
  lines!: SupplierReturnLineDto[];
}

export class UpdateSupplierReturnDto {
  @IsOptional()
  @IsEnum(SupplierReturnKind)
  kind?: SupplierReturnKind;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(/\S/, { message: "Indica o motivo da devolução" })
  @MaxLength(2000)
  reason?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(100)
  rmaNumber?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(4000)
  notes?: string | null;
}

export class SendSupplierReturnDto {
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(2000)
  note?: string | null;
}

export class CloseLineDto {
  @IsString()
  lineId!: string;

  @IsEnum(SupplierReturnOutcome, { message: "Escolhe o que o fornecedor fez" })
  outcome!: SupplierReturnOutcome;
}

export class CloseSupplierReturnDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => CloseLineDto)
  lines!: CloseLineDto[];

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(100)
  supplierDocument?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(2000)
  note?: string | null;
}

export class CancelSupplierReturnDto {
  @Transform(trim)
  @IsString()
  @Matches(/\S/, { message: "Indica o motivo do cancelamento" })
  @MaxLength(2000)
  reason!: string;
}
