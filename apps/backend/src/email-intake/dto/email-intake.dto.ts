import { EmailIntakeStatus, EmailIntakeTarget } from "@prisma/client";
import { Transform } from "class-transformer";
import { IsBoolean, IsEmail, IsEnum, IsIn, IsOptional, IsString, Matches, MaxLength, ValidateIf } from "class-validator";
import { PageQueryDto } from "../../common/pagination";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);
const trimLower = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim().toLowerCase() : value);
/** Texto vazio conta como «sem valor» (`null`), para limpar a condição. */
const emptyToNull = ({ value }: { value: unknown }) => (typeof value === "string" && value.trim() === "" ? null : value);

/** Regra da entrada por email (Fase 9f). Nos campos opcionais, `null` (ou texto vazio) limpa a condição. */
export class EmailIntakeRuleDto {
  @Transform(trim)
  @IsString()
  @Matches(/\S/, { message: "Dá um nome à regra" })
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  accountId?: string | null;

  @IsOptional()
  @Transform((p) => emptyToNull({ value: trimLower(p) }))
  @ValidateIf((_, v) => v !== null)
  @IsEmail({}, { message: "O endereço de destino não é um email válido" })
  @MaxLength(254)
  recipient?: string | null;

  @IsOptional()
  @Transform((p) => emptyToNull({ value: trim(p) }))
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(100)
  subjectContains?: string | null;

  @IsOptional()
  @IsBoolean()
  knownSendersOnly?: boolean;

  @IsEnum(EmailIntakeTarget)
  target!: EmailIntakeTarget;

  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  taskTypeId?: string | null;

  @IsString()
  assigneeId!: string;
}

/** Alterar uma regra: só os campos enviados mudam (as mesmas validações). */
export class UpdateEmailIntakeRuleDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(/\S/, { message: "Dá um nome à regra" })
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  accountId?: string | null;

  @IsOptional()
  @Transform((p) => emptyToNull({ value: trimLower(p) }))
  @ValidateIf((_, v) => v !== null)
  @IsEmail({}, { message: "O endereço de destino não é um email válido" })
  @MaxLength(254)
  recipient?: string | null;

  @IsOptional()
  @Transform((p) => emptyToNull({ value: trim(p) }))
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(100)
  subjectContains?: string | null;

  @IsOptional()
  @IsBoolean()
  knownSendersOnly?: boolean;

  @IsOptional()
  @IsEnum(EmailIntakeTarget)
  target?: EmailIntakeTarget;

  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  taskTypeId?: string | null;

  @IsOptional()
  @IsString()
  assigneeId?: string;
}

export class MoveEmailIntakeRuleDto {
  @IsIn(["up", "down"])
  direction!: "up" | "down";
}

export class QueryEmailIntakeLogDto extends PageQueryDto {
  @IsOptional()
  @IsEnum(EmailIntakeStatus)
  status?: EmailIntakeStatus;
}

/** Os emails de uma ficha: de uma tarefa (também assistência) ou de uma lead. */
export class QueryEmailIntakeMessagesDto {
  @IsOptional()
  @IsString()
  workItemId?: string;

  @IsOptional()
  @IsString()
  leadId?: string;
}
