import { IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from "class-validator";
import { RecurrenceFrequency, RecurrenceMode, RecurrenceStatus } from "@prisma/client";
import { PageQueryDto } from "../../common/pagination";
import { MAX_INTERVAL, MAX_LEAD_DAYS, MAX_OCCURRENCES } from "../recurrence-rules";

/** Tarefas recorrentes (Fase 9d, docs/plano-fase-9-extras.md). */

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Começar ou mudar a repetição de uma tarefa (`PUT /tasks/:id/recurrence`). */
export class RecurrenceInputDto {
  @IsEnum(RecurrenceFrequency, { message: "Escolhe a frequência (diária, semanal, mensal ou anual)" })
  frequency!: RecurrenceFrequency;

  @IsInt({ message: `«A cada» é um número inteiro de 1 a ${MAX_INTERVAL}` })
  @Min(1, { message: `«A cada» é um número inteiro de 1 a ${MAX_INTERVAL}` })
  @Max(MAX_INTERVAL, { message: `«A cada» é um número inteiro de 1 a ${MAX_INTERVAL}` })
  interval!: number;

  @IsEnum(RecurrenceMode, { message: "Escolhe quando nasce a tarefa seguinte" })
  mode!: RecurrenceMode;

  /** Só no calendário: dias de antecedência com que nasce cada tarefa (0 = no dia do prazo). */
  @IsOptional()
  @IsInt({ message: `A antecedência é um número inteiro de dias, de 0 a ${MAX_LEAD_DAYS}` })
  @Min(0, { message: `A antecedência é um número inteiro de dias, de 0 a ${MAX_LEAD_DAYS}` })
  @Max(MAX_LEAD_DAYS, { message: `A antecedência é um número inteiro de dias, de 0 a ${MAX_LEAD_DAYS}` })
  leadDays?: number;

  /** Último dia em que pode cair um prazo; `null` = sem data final. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsDateString({ strict: true }, { message: "A data final é um dia (AAAA-MM-DD)" })
  @Matches(DAY, { message: "A data final é um dia (AAAA-MM-DD)" })
  endDate?: string | null;

  /** Número máximo de tarefas da série (com a primeira); `null` = sem limite. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt({ message: `O número de vezes é um inteiro de 1 a ${MAX_OCCURRENCES}` })
  @Min(1, { message: `O número de vezes é um inteiro de 1 a ${MAX_OCCURRENCES}` })
  @Max(MAX_OCCURRENCES, { message: `O número de vezes é um inteiro de 1 a ${MAX_OCCURRENCES}` })
  maxOccurrences?: number | null;
}

export class QueryRecurrencesDto extends PageQueryDto {
  /** Pelo título (ou descrição) das tarefas da série, sem acentos nem maiúsculas. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsIn(Object.values(RecurrenceStatus))
  status?: RecurrenceStatus;
}
