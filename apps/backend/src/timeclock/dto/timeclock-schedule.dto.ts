import { TimeClockScheduleKind } from "@prisma/client";
import { Transform, Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from "class-validator";
import { PageQueryDto } from "../../common/pagination";

/** Horários e mapa do ponto (Fase 10e2, docs/plano-fase-10-modulos-adicionais.md). */

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const TIME_MESSAGE = "A hora tem de ser HH:MM";
const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

export class ScheduleDayDto {
  @IsInt({ message: "Dia da semana inválido" })
  @Min(1, { message: "Dia da semana inválido" })
  @Max(7, { message: "Dia da semana inválido" })
  weekday!: number;

  /** Horário fixo: a entrada e a saída. */
  @IsOptional()
  @Matches(TIME, { message: TIME_MESSAGE })
  start?: string;

  @IsOptional()
  @Matches(TIME, { message: TIME_MESSAGE })
  end?: string;

  @IsOptional()
  @IsInt({ message: "A pausa tem de ser um número inteiro de minutos" })
  @Min(0, { message: "A pausa não pode ser negativa" })
  @Max(720, { message: "A pausa não pode passar de 12 horas" })
  breakMinutes?: number;

  /** Horário flexível: as horas previstas (em minutos). */
  @IsOptional()
  @IsInt({ message: "As horas previstas têm de ser um número inteiro de minutos" })
  @Min(1, { message: "As horas previstas têm de ser mais de 0" })
  @Max(1440, { message: "As horas previstas não passam de 24" })
  expectedMinutes?: number;
}

export class SaveScheduleDto {
  @Transform(trim)
  @IsString({ message: "Indica o nome do horário" })
  @MinLength(1, { message: "Indica o nome do horário" })
  @MaxLength(80, { message: "O nome tem no máximo 80 caracteres" })
  name!: string;

  @IsIn(Object.values(TimeClockScheduleKind), { message: "Tipo de horário inválido" })
  kind!: TimeClockScheduleKind;

  @IsInt({ message: "A tolerância tem de ser um número inteiro de minutos" })
  @Min(0, { message: "A tolerância não pode ser negativa" })
  @Max(60, { message: "A tolerância não passa de 60 minutos" })
  toleranceMinutes!: number;

  @IsOptional()
  @IsBoolean({ message: "Ativo tem de ser sim ou não" })
  active?: boolean;

  @IsArray({ message: "Indica os dias do horário" })
  @ArrayMaxSize(7, { message: "Uma semana tem 7 dias" })
  @ValidateNested({ each: true })
  @Type(() => ScheduleDayDto)
  days!: ScheduleDayDto[];
}

export class AssignScheduleDto {
  @IsUUID("4", { message: "Pessoa inválida" })
  userId!: string;

  @IsUUID("4", { message: "Horário inválido" })
  scheduleId!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "A data tem de ser um dia (AAAA-MM-DD)" })
  startsOn!: string;
}

export class SchedulePeopleQueryDto extends PageQueryDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class ScheduleAssignmentsQueryDto {
  @IsUUID("4", { message: "Pessoa inválida" })
  userId!: string;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTH_MESSAGE = "O mês tem de ser AAAA-MM";

export class ClockSummaryQueryDto extends PageQueryDto {
  @Matches(MONTH, { message: MONTH_MESSAGE })
  month!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class ClockMonthQueryDto {
  @Matches(MONTH, { message: MONTH_MESSAGE })
  month!: string;
}

export class ClockMapQueryDto extends ClockMonthQueryDto {
  @IsOptional()
  @IsUUID("4", { message: "Pessoa inválida" })
  userId?: string;
}
