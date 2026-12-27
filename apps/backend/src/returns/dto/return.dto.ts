import { Transform, Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEnum, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from "class-validator";
import { CustomerReturnStatus } from "@prisma/client";
import { PageQueryDto } from "../../common/pagination";

/** Devoluções de clientes (Fase 9j1, docs/plano-fase-9-extras.md). */

const MAX_QUANTITY = 999_999;
const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

export class QueryReturnsDto extends PageQueryDto {
  /** Pelo código («DV-0001»), pelo código da encomenda, pelo cliente ou pelo motivo. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsEnum(CustomerReturnStatus)
  status?: CustomerReturnStatus;

  @IsOptional()
  @IsString()
  orderId?: string;
}

export class ReturnLineDto {
  @IsString()
  orderLineId!: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "A quantidade tem no máximo duas casas decimais" })
  @Min(0.01, { message: "A quantidade a devolver tem de ser positiva" })
  @Max(MAX_QUANTITY)
  quantity!: number;
}

export class CreateReturnDto {
  @IsString()
  orderId!: string;

  @Transform(trim)
  @IsString()
  @Matches(/\S/, { message: "Indica o motivo da devolução" })
  @MaxLength(2000)
  reason!: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(4000)
  notes?: string | null;

  @IsArray()
  @ArrayMinSize(1, { message: "Indica o que o cliente devolve" })
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ReturnLineDto)
  lines!: ReturnLineDto[];
}

export class UpdateReturnDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(/\S/, { message: "Indica o motivo da devolução" })
  @MaxLength(2000)
  reason?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(4000)
  notes?: string | null;
}

export class ReceiveLineDto {
  @IsString()
  lineId!: string;

  @IsBoolean()
  restock!: boolean;
}

export class ReceiveReturnDto {
  /** «Volta ao stock» por linha. As que não vêm voltam (por omissão sim). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ReceiveLineDto)
  lines?: ReceiveLineDto[];

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(2000)
  note?: string | null;
}

export class CancelReturnDto {
  @Transform(trim)
  @IsString()
  @Matches(/\S/, { message: "Indica o motivo do cancelamento" })
  @MaxLength(2000)
  reason!: string;
}
