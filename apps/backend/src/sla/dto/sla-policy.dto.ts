import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from "class-validator";
import { WorkItemPriority } from "@prisma/client";
import { PageQueryDto } from "../../common/pagination";
import { MAX_SLA_MINUTES } from "../sla-rules";

/** Políticas de SLA das assistências (Fase 9c, docs/plano-fase-9-extras.md). */

const MINUTES_MESSAGE = `Os prazos são minutos inteiros, de 1 a ${MAX_SLA_MINUTES} (60 dias)`;

/** Objetivos de uma prioridade; `null` (ou ausente) = sem esse prazo. */
export class SlaTargetDto {
  @IsEnum(WorkItemPriority, { message: "Prioridade inválida" })
  priority!: WorkItemPriority;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt({ message: MINUTES_MESSAGE })
  @Min(1, { message: MINUTES_MESSAGE })
  @Max(MAX_SLA_MINUTES, { message: MINUTES_MESSAGE })
  responseMinutes?: number | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt({ message: MINUTES_MESSAGE })
  @Min(1, { message: MINUTES_MESSAGE })
  @Max(MAX_SLA_MINUTES, { message: MINUTES_MESSAGE })
  resolutionMinutes?: number | null;
}

export class CreateSlaPolicyDto {
  @IsString()
  @Matches(/\S/, { message: "Indica o nome da política" })
  @MaxLength(100)
  name!: string;

  /** Conta só o horário de trabalho (por omissão); `false` = 24 horas por dia. */
  @IsOptional()
  @IsBoolean()
  businessHours?: boolean;

  /** A política geral (no máximo uma: marcar esta tira a marca à outra). */
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  /** A política dos pedidos de atendimento (Fase 10h3; no máximo uma: marcar esta tira a marca à outra). */
  @IsOptional()
  @IsBoolean()
  forRequests?: boolean;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  /** Uma linha por prioridade (as que faltam ficam sem prazos). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => SlaTargetDto)
  targets?: SlaTargetDto[];
}

/** Os objetivos, quando vêm, substituem os todos. */
export class UpdateSlaPolicyDto {
  @IsOptional()
  @IsString()
  @Matches(/\S/, { message: "Indica o nome da política" })
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsBoolean()
  businessHours?: boolean;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @IsOptional()
  @IsBoolean()
  forRequests?: boolean;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => SlaTargetDto)
  targets?: SlaTargetDto[];
}

export class QuerySlaPoliciesDto extends PageQueryDto {
  /** Pelo nome (sem acentos nem maiúsculas). */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  /** «true» = só as ativas; «false» = só as desativadas; sem filtro, todas. */
  @IsOptional()
  @IsIn(["true", "false"])
  active?: "true" | "false";
}
