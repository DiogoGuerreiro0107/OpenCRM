import { ApprovalEntity } from "@prisma/client";
import { IsBoolean, IsEnum, IsIn, IsNumber, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from "class-validator";
import { Transform } from "class-transformer";
import { PageQueryDto } from "../../common/pagination";

/** Aprovações (Fase 9h, docs/plano-fase-9-extras.md). */

export const MAX_APPROVAL_NOTE = 1000;
const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

export class QueryApprovalsDto extends PageQueryDto {
  /** À espera de decisão (por omissão) ou já decididos/cancelados. */
  @IsOptional()
  @IsIn(["pending", "decided"], { message: "Estado inválido" })
  status?: "pending" | "decided";

  @IsOptional()
  @IsEnum(ApprovalEntity, { message: "Tipo inválido" })
  entityType?: ApprovalEntity;

  /** Só os pedidos de quem está a ver. */
  @IsOptional()
  @IsIn(["true", "false"])
  mine?: "true" | "false";
}

/** Nas regras, `null` apaga a condição. */
export class UpdateApprovalPolicyDto {
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "O valor tem de ser um número com até 2 casas decimais" })
  @Min(0, { message: "O valor não pode ser negativo" })
  @Max(999_999_999, { message: "O valor é demasiado grande" })
  amountAbove?: number | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "A margem tem de ser um número com até 2 casas decimais" })
  @Min(-100, { message: "A margem mínima tem de estar entre -100 e 100 %" })
  @Max(100, { message: "A margem mínima tem de estar entre -100 e 100 %" })
  marginBelow?: number | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  flagFieldId?: string | null;

  @IsOptional()
  @IsBoolean()
  selfApproval?: boolean;
}

export class CreateApprovalRequestDto {
  @IsEnum(ApprovalEntity, { message: "Tipo inválido" })
  entityType!: ApprovalEntity;

  @IsString()
  @MaxLength(100)
  entityId!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(MAX_APPROVAL_NOTE, { message: `A nota tem no máximo ${MAX_APPROVAL_NOTE} caracteres` })
  note?: string;
}

export class DecideApprovalDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(MAX_APPROVAL_NOTE, { message: `O motivo tem no máximo ${MAX_APPROVAL_NOTE} caracteres` })
  note?: string;
}
