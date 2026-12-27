import { BillingDocumentKind, BillingRequestStatus } from "@prisma/client";
import { IsEnum, IsOptional, IsString, MinLength } from "class-validator";
import { PageQueryDto } from "../../common/pagination";

/** Pedidos de fatura (Fase 7a). */

export class CreateBillingRequestDto {
  @IsString()
  @MinLength(1)
  orderId!: string;
}

export class QueryBillingRequestsDto extends PageQueryDto {
  @IsOptional()
  @IsEnum(BillingRequestStatus)
  status?: BillingRequestStatus;

  /** Faturas ou notas de crédito (Fase 9j1). */
  @IsOptional()
  @IsEnum(BillingDocumentKind)
  kind?: BillingDocumentKind;
}
