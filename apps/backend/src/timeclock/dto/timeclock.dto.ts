import { TimeClockCorrectionStatus } from "@prisma/client";
import { Transform } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from "class-validator";
import { PageQueryDto } from "../../common/pagination";

/** O ponto (Fase 10e1, docs/plano-fase-10-modulos-adicionais.md). */

export const MAX_CLOCK_TEXT = 1000;
/** No máximo 62 dias por pedido dos dias (dois meses). */
export const CLOCK_DAYS_MAX = 62;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MESSAGE = "A data tem de ser um dia (AAAA-MM-DD)";
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);
const trimOrNull = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() || null : value);

export const PUNCH_KINDS = ["IN", "BREAK_START", "BREAK_END", "OUT"] as const;
export type PunchKind = (typeof PUNCH_KINDS)[number];

export const CLOCK_SCOPES = ["mine", "team", "all"] as const;
export type ClockScope = (typeof CLOCK_SCOPES)[number];

export class PunchDto {
  @IsIn(PUNCH_KINDS, { message: "Registo inválido" })
  kind!: PunchKind;
}

export class ClockDaysQueryDto {
  /** Por omissão, quem lê. */
  @IsOptional()
  @IsUUID("4", { message: "Pessoa inválida" })
  userId?: string;

  @IsString()
  @Matches(DAY, { message: DAY_MESSAGE })
  from!: string;

  @IsString()
  @Matches(DAY, { message: DAY_MESSAGE })
  to!: string;
}

export class QueryCorrectionsDto extends PageQueryDto {
  @IsOptional()
  @IsIn(CLOCK_SCOPES, { message: "Âmbito inválido" })
  scope?: ClockScope;

  @IsOptional()
  @IsIn(Object.values(TimeClockCorrectionStatus), { message: "Estado inválido" })
  status?: TimeClockCorrectionStatus;

  @IsOptional()
  @IsUUID("4", { message: "Pessoa inválida" })
  userId?: string;
}

/**
 * Uma correção: acrescentar (tipo, dia e hora), mudar ou indicar a saída (registo, tipo, dia e hora) ou tirar (só o
 * registo). O dia e a hora são de Lisboa.
 */
export class CreateCorrectionDto {
  /** Por omissão, quem pede; outra pessoa só por quem decide as correções dela (fica logo aprovada). */
  @IsOptional()
  @IsUUID("4", { message: "Pessoa inválida" })
  userId?: string;

  @IsOptional()
  @IsUUID("4", { message: "Registo inválido" })
  replacesEntryId?: string;

  @IsOptional()
  @IsIn(PUNCH_KINDS, { message: "Registo inválido" })
  kind?: PunchKind;

  @ValidateIf((o: CreateCorrectionDto) => o.kind !== undefined || o.day !== undefined)
  @IsString({ message: "Indica o dia" })
  @Matches(DAY, { message: DAY_MESSAGE })
  day?: string;

  @ValidateIf((o: CreateCorrectionDto) => o.kind !== undefined || o.time !== undefined)
  @IsString({ message: "Indica a hora" })
  @Matches(TIME, { message: "A hora tem de ser HH:MM" })
  time?: string;

  @Transform(trim)
  @IsString({ message: "Indica o motivo" })
  @MinLength(1, { message: "Indica o motivo" })
  @MaxLength(MAX_CLOCK_TEXT)
  reason!: string;
}

export class ClockDecisionDto {
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(MAX_CLOCK_TEXT)
  note?: string | null;
}

export class UpdateClockPolicyDto {
  @IsInt({ message: "As horas têm de ser um número inteiro" })
  @Min(4, { message: "Um turno tem de poder durar pelo menos 4 horas" })
  @Max(24, { message: "Um turno não passa de 24 horas" })
  maxShiftHours!: number;

  /** Vazio = sem limite. */
  @IsOptional()
  @IsInt({ message: "Os dias têm de ser um número inteiro" })
  @Min(0, { message: "Os dias não podem ser negativos" })
  @Max(366, { message: "No máximo 366 dias" })
  correctionMaxDays?: number | null;
}
