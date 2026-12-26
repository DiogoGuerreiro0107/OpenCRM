import { CollectionChannel, CollectionEntryKind } from "@prisma/client";
import { IsDateString, IsEnum, IsIn, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from "class-validator";
import { PageQueryDto } from "../../common/pagination";

/** Cobranças (Fase 9g, docs/plano-fase-9-extras.md). */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MESSAGE = "A data é um dia (AAAA-MM-DD)";
export const MAX_NOTES = 5000;
export const MAX_SUMMARY = 2000;

export const RECEIVABLE_VIEWS = ["overdue", "open", "settled"] as const;
export type ReceivableView = (typeof RECEIVABLE_VIEWS)[number];
export const PROMISE_FILTERS = ["pending", "broken"] as const;

export class QueryReceivablesDto extends PageQueryDto {
  /** Vencidas, em aberto (por omissão) ou pagas. */
  @IsOptional()
  @IsIn(RECEIVABLE_VIEWS, { message: "Vista inválida" })
  view?: ReceivableView;

  /** Pesquisa no número, no nome e NIF do programa e no nome da empresa ou do contacto. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsString()
  companyId?: string;

  @IsOptional()
  @IsString()
  contactId?: string;

  @IsOptional()
  @IsString()
  assigneeId?: string;

  /** Só os documentos sem cliente no CRM. */
  @IsOptional()
  @IsIn(["true", "false"])
  unlinked?: string;

  /** Pelo estado da promessa mais recente. */
  @IsOptional()
  @IsIn(PROMISE_FILTERS, { message: "Filtro das promessas inválido" })
  promise?: (typeof PROMISE_FILTERS)[number];
}

export class ReceivableSummaryQueryDto {
  @IsOptional()
  @IsString()
  companyId?: string;

  @IsOptional()
  @IsString()
  contactId?: string;
}

export class UpdateReceivableDto {
  @IsOptional()
  @ValidateIf((o) => o.assigneeId !== null)
  @IsString()
  assigneeId?: string | null;

  @IsOptional()
  @ValidateIf((o) => o.notes !== null)
  @IsString()
  @MaxLength(MAX_NOTES)
  notes?: string | null;

  /** Ligar (ou desligar) o documento a uma empresa e/ou contacto do CRM. */
  @IsOptional()
  @ValidateIf((o) => o.companyId !== null)
  @IsString()
  companyId?: string | null;

  @IsOptional()
  @ValidateIf((o) => o.contactId !== null)
  @IsString()
  contactId?: string | null;
}

export class CreateCollectionEntryDto {
  @IsEnum(CollectionEntryKind, { message: "Indica se é um contacto ou uma promessa" })
  kind!: CollectionEntryKind;

  @IsOptional()
  @IsEnum(CollectionChannel, { message: "Canal inválido" })
  channel?: CollectionChannel;

  /** O que se falou (obrigatório nos contactos). */
  @IsOptional()
  @IsString()
  @MaxLength(MAX_SUMMARY)
  summary?: string;

  /** Promessa: o dia em que o cliente diz que paga. */
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(DAY, { message: DAY_MESSAGE })
  promisedDate?: string;

  /** Promessa: quanto (por omissão, o que está em dívida). */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "O valor prometido tem no máximo duas casas decimais" })
  @Min(0.01, { message: "O valor prometido tem de ser positivo" })
  @Max(10_000_000)
  promisedAmount?: number;
}

export class QueryReceivableSyncsDto extends PageQueryDto {}
