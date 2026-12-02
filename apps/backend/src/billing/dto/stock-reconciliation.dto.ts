import { StockDifferenceKind } from "@prisma/client";
import { IsEnum, IsOptional, IsString, MaxLength } from "class-validator";
import { PageQueryDto } from "../../common/pagination";

/** Comparações do stock com o programa de faturação (Fase 7c). */

export class QueryStockReconciliationsDto extends PageQueryDto {}

export class QueryStockLinesDto extends PageQueryDto {
  @IsOptional()
  @IsEnum(StockDifferenceKind)
  kind?: StockDifferenceKind;

  /** Pesquisa na referência ou no nome. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}
