import { LeaveStatus, LeaveUnit } from "@prisma/client";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { PageQueryDto } from "../../common/pagination";

/** Férias e ausências (Fase 10d1, docs/plano-fase-10-modulos-adicionais.md). */

export const MAX_LEAVE_NOTE = 1000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MESSAGE = "A data tem de ser um dia (AAAA-MM-DD)";
const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);
const trimOrNull = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() || null : value);
/** Nas perguntas (query) os sim/não chegam como texto. */
const bool = ({ value }: { value: unknown }) => (value === "true" ? true : value === "false" ? false : value);

export const LEAVE_SCOPES = ["mine", "team", "all"] as const;
export type LeaveScope = (typeof LEAVE_SCOPES)[number];

class YearDto {
  @Type(() => Number)
  @IsInt({ message: "O ano tem de ser um número inteiro" })
  @Min(2000, { message: "O ano tem de estar entre 2000 e 2100" })
  @Max(2100, { message: "O ano tem de estar entre 2000 e 2100" })
  year!: number;
}

export class QueryLeaveRequestsDto extends PageQueryDto {
  @IsOptional()
  @IsIn(LEAVE_SCOPES, { message: "Âmbito inválido" })
  scope?: LeaveScope;

  @IsOptional()
  @IsEnum(LeaveStatus, { message: "Estado inválido" })
  status?: LeaveStatus;

  @IsOptional()
  @IsUUID("4", { message: "Pessoa inválida" })
  userId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "O ano tem de ser um número inteiro" })
  @Min(2000, { message: "O ano tem de estar entre 2000 e 2100" })
  @Max(2100, { message: "O ano tem de estar entre 2000 e 2100" })
  year?: number;
}

/** O período de uma ausência (pedir e pré-visualizar). */
export class LeavePeriodDto {
  /** Por omissão, quem pede; outra pessoa só pela gestão das férias. */
  @IsOptional()
  @IsUUID("4", { message: "Pessoa inválida" })
  userId?: string;

  @IsUUID("4", { message: "Escolhe o tipo de ausência" })
  typeId!: string;

  @IsString()
  @Matches(DAY, { message: DAY_MESSAGE })
  startDate!: string;

  @IsString()
  @Matches(DAY, { message: DAY_MESSAGE })
  endDate!: string;

  @IsOptional()
  @Transform(bool)
  @IsBoolean({ message: "«Começa à tarde» tem de ser sim ou não" })
  startHalf?: boolean;

  @IsOptional()
  @Transform(bool)
  @IsBoolean({ message: "«Acaba ao meio-dia» tem de ser sim ou não" })
  endHalf?: boolean;
}

export class CreateLeaveRequestDto extends LeavePeriodDto {
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(MAX_LEAVE_NOTE, { message: `As observações têm no máximo ${MAX_LEAVE_NOTE} caracteres` })
  note?: string | null;
}

export class LeaveDecisionDto {
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(MAX_LEAVE_NOTE, { message: `A nota tem no máximo ${MAX_LEAVE_NOTE} caracteres` })
  note?: string | null;
}

export class LeaveBalancesQueryDto {
  @IsOptional()
  @IsIn(LEAVE_SCOPES, { message: "Âmbito inválido" })
  scope?: LeaveScope;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "O ano tem de ser um número inteiro" })
  @Min(2000, { message: "O ano tem de estar entre 2000 e 2100" })
  @Max(2100, { message: "O ano tem de estar entre 2000 e 2100" })
  year?: number;
}

/** Calendário da equipa (Fase 10d2): no máximo `LEAVE_CALENDAR_MAX_DAYS` dias. */
export const LEAVE_CALENDAR_MAX_DAYS = 62;

class DayRangeDto {
  @IsString()
  @Matches(DAY, { message: DAY_MESSAGE })
  from!: string;

  @IsString()
  @Matches(DAY, { message: DAY_MESSAGE })
  to!: string;
}

export class LeaveCalendarQueryDto extends DayRangeDto {
  @IsOptional()
  @IsIn(LEAVE_SCOPES, { message: "Âmbito inválido" })
  scope?: LeaveScope;
}

/** As ausências aprovadas de uma pessoa num intervalo (o aviso ao marcar trabalho, Fase 10d2). */
export class LeaveAbsentQueryDto extends DayRangeDto {
  @IsUUID("4", { message: "Pessoa inválida" })
  userId!: string;
}

export class LeaveMapQueryDto extends YearDto {
  @IsOptional()
  @IsIn(LEAVE_SCOPES, { message: "Âmbito inválido" })
  scope?: LeaveScope;
}

export class LeaveLedgerQueryDto extends YearDto {
  @IsUUID("4", { message: "Pessoa inválida" })
  userId!: string;
}

const DAYS = { maxDecimalPlaces: 1 };
/** Um dia do ano (MM-DD), como na base (CHECK): sem o 29 de fevereiro, que só existe nos anos bissextos. */
const MONTH_DAY = /^(01-(0[1-9]|[12][0-9]|3[01])|02-(0[1-9]|1[0-9]|2[0-8])|(0[469]|11)-(0[1-9]|[12][0-9]|30)|(0[3578]|1[02])-(0[1-9]|[12][0-9]|3[01]))$/;

class GrantEntryDto {
  @IsUUID("4", { message: "Pessoa inválida" })
  userId!: string;

  @IsNumber(DAYS, { message: "Os dias têm de ser um número (meios dias: 0,5)" })
  @Min(0, { message: "Os dias do direito não podem ser negativos" })
  @Max(366, { message: "Os dias do direito não podem passar de 366" })
  days!: number;

  /** A data de admissão (Fase 10d3), guardada na pessoa; `null` apaga-a; sem o campo, fica. */
  @IsOptional()
  @IsString()
  @Matches(DAY, { message: DAY_MESSAGE })
  hiredOn?: string | null;
}

export class GrantLeaveDto extends YearDto {
  @IsArray()
  @ArrayMinSize(1, { message: "Escolhe pelo menos uma pessoa" })
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => GrantEntryDto)
  entries!: GrantEntryDto[];
}

export class AdjustLeaveDto extends YearDto {
  @IsUUID("4", { message: "Pessoa inválida" })
  userId!: string;

  @IsNumber(DAYS, { message: "Os dias têm de ser um número (meios dias: 0,5)" })
  @Min(-366, { message: "O acerto tem de estar entre -366 e 366 dias" })
  @Max(366, { message: "O acerto tem de estar entre -366 e 366 dias" })
  days!: number;

  @Transform(trim)
  @IsString({ message: "Indica o motivo do acerto" })
  @MinLength(1, { message: "Indica o motivo do acerto" })
  @MaxLength(500, { message: "O motivo tem no máximo 500 caracteres" })
  note!: string;
}

const COLOR = /^#[0-9a-fA-F]{6}$/;

export class CreateLeaveTypeDto {
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: "Indica o nome" })
  @MaxLength(80, { message: "O nome tem no máximo 80 caracteres" })
  name!: string;

  @IsOptional()
  @Matches(COLOR, { message: "A cor tem de ser #RRGGBB" })
  color?: string;

  @IsEnum(LeaveUnit, { message: "Unidade inválida" })
  unit!: LeaveUnit;

  @IsBoolean()
  requiresApproval!: boolean;

  @IsBoolean()
  deductsBalance!: boolean;

  @IsBoolean()
  sensitive!: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  sortOrder?: number;
}

export class UpdateLeaveTypeDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1, { message: "Indica o nome" })
  @MaxLength(80, { message: "O nome tem no máximo 80 caracteres" })
  name?: string;

  @IsOptional()
  @Matches(COLOR, { message: "A cor tem de ser #RRGGBB" })
  color?: string;

  @IsOptional()
  @IsEnum(LeaveUnit, { message: "Unidade inválida" })
  unit?: LeaveUnit;

  @IsOptional()
  @IsBoolean()
  requiresApproval?: boolean;

  @IsOptional()
  @IsBoolean()
  deductsBalance?: boolean;

  @IsOptional()
  @IsBoolean()
  sensitive?: boolean;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  sortOrder?: number;
}

export class HolidaysQueryDto extends YearDto {}

export class CreateHolidayDto {
  @IsString()
  @Matches(DAY, { message: DAY_MESSAGE })
  date!: string;

  @Transform(trim)
  @IsString()
  @MinLength(1, { message: "Indica o nome do feriado" })
  @MaxLength(80, { message: "O nome tem no máximo 80 caracteres" })
  name!: string;
}

export class NationalHolidaysDto extends YearDto {}

export class UpdateLeavePolicyDto {
  @IsNumber(DAYS, { message: "Os dias por ano têm de ser um número (meios dias: 0,5)" })
  @Min(0, { message: "Os dias por ano têm de estar entre 0 e 366" })
  @Max(366, { message: "Os dias por ano têm de estar entre 0 e 366" })
  annualDays!: number;

  @IsBoolean()
  allowNegative!: boolean;

  /** Máximo de pessoas da mesma equipa ausentes no mesmo dia (Fase 10d2); `null` = sem limite; sem o campo, fica. */
  @IsOptional()
  @IsInt({ message: "O limite de ausências tem de ser um número inteiro" })
  @Min(1, { message: "O limite de ausências tem de ser pelo menos 1 (vazio = sem limite)" })
  @Max(1000, { message: "O limite de ausências tem no máximo 1000" })
  maxAbsentPerTeam?: number | null;

  /** Fecho do ano (Fase 10d3): o máximo de dias que passam para o ano seguinte; `null` = todos; 0 = nenhum. */
  @IsOptional()
  @IsNumber(DAYS, { message: "O máximo transportado tem de ser um número (meios dias: 0,5)" })
  @Min(0, { message: "O máximo transportado tem de estar entre 0 e 366" })
  @Max(366, { message: "O máximo transportado tem de estar entre 0 e 366" })
  carryOverMaxDays?: number | null;

  /** Até quando se gozam os dias transportados, no ano seguinte (MM-DD); `null` = não caducam. */
  @IsOptional()
  @IsString()
  @Matches(MONTH_DAY, { message: "O prazo tem de ser um dia e mês que existam em todos os anos (sem o 29 de fevereiro)" })
  carryOverUntil?: string | null;

  @IsOptional()
  @IsNumber(DAYS, { message: "Os dias por mês do primeiro ano têm de ser um número (meios dias: 0,5)" })
  @Min(0.5, { message: "Os dias por mês do primeiro ano têm de estar entre 0,5 e 31" })
  @Max(31, { message: "Os dias por mês do primeiro ano têm de estar entre 0,5 e 31" })
  firstYearDaysPerMonth?: number;

  @IsOptional()
  @IsNumber(DAYS, { message: "O máximo do primeiro ano tem de ser um número (meios dias: 0,5)" })
  @Min(0, { message: "O máximo do primeiro ano tem de estar entre 0 e 366" })
  @Max(366, { message: "O máximo do primeiro ano tem de estar entre 0 e 366" })
  firstYearMaxDays?: number;
}

/** Fechar um ano (Fase 10d3). */
export class LeaveYearCloseDto extends YearDto {}
export class LeaveYearCloseQueryDto extends YearDto {}
