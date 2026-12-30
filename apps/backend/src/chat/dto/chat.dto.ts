import { Transform, Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength } from "class-validator";
import { PageQueryDto } from "../../common/pagination";
import { ATTACHMENTS_PER_MESSAGE, CHANNEL_DESCRIPTION_MAX_LENGTH, CHANNEL_NAME_MAX_LENGTH, DIRECT_MAX_PEOPLE, MESSAGE_MAX_LENGTH, normalizeBody } from "../chat-rules";

/** O chat (Fase 10f1, docs/plano-fase-10-modulos-adicionais.md). */

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);
/** A descrição vazia guarda-se como `null`. */
const trimOrNull = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() || null : value);

export const CHANNEL_KINDS = ["PUBLIC", "PRIVATE"] as const;

export class ChatSearchQueryDto extends PageQueryDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;
}

class ChannelFieldsDto {
  @Transform(trim)
  @IsString({ message: "Indica o nome do canal" })
  @MinLength(1, { message: "Indica o nome do canal" })
  @MaxLength(CHANNEL_NAME_MAX_LENGTH, { message: `O nome tem no máximo ${CHANNEL_NAME_MAX_LENGTH} caracteres` })
  name!: string;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString({ message: "A descrição tem de ser texto" })
  @MaxLength(CHANNEL_DESCRIPTION_MAX_LENGTH, { message: `A descrição tem no máximo ${CHANNEL_DESCRIPTION_MAX_LENGTH} caracteres` })
  description?: string | null;

  /**
   * A ligação ao CRM (Fase 10f2): uma empresa ou um negócio. Ao alterar, sem os dois a ligação fica como está; `null`
   * desliga.
   */
  @IsOptional()
  @IsUUID("4", { message: "Empresa inválida" })
  companyId?: string | null;

  @IsOptional()
  @IsUUID("4", { message: "Negócio inválido" })
  dealId?: string | null;
}

export class CreateChannelDto extends ChannelFieldsDto {
  @IsIn(CHANNEL_KINDS, { message: "Escolhe se o canal é público ou privado" })
  kind!: (typeof CHANNEL_KINDS)[number];

  /** Quem entra já (além de quem cria). */
  @IsOptional()
  @IsArray({ message: "Indica as pessoas do canal" })
  @ArrayMaxSize(500, { message: "No máximo 500 pessoas de cada vez" })
  @IsUUID("4", { each: true, message: "Pessoa inválida" })
  memberIds?: string[];
}

export class UpdateChannelDto extends ChannelFieldsDto {}

export class DirectDto {
  /** As outras pessoas (quem pede entra sempre). */
  @IsArray({ message: "Escolhe com quem falar" })
  @ArrayMinSize(1, { message: "Escolhe com quem falar" })
  @ArrayMaxSize(DIRECT_MAX_PEOPLE - 1, { message: `Uma mensagem direta tem no máximo ${DIRECT_MAX_PEOPLE} pessoas` })
  @IsUUID("4", { each: true, message: "Pessoa inválida" })
  userIds!: string[];
}

export class AddMembersDto {
  @IsArray({ message: "Escolhe as pessoas" })
  @ArrayMinSize(1, { message: "Escolhe as pessoas" })
  @ArrayMaxSize(100, { message: "No máximo 100 pessoas de cada vez" })
  @IsUUID("4", { each: true, message: "Pessoa inválida" })
  userIds!: string[];
}

export class MessagesQueryDto {
  /** As anteriores a este `seq` (a página para trás). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  before?: number;

  /** As posteriores a este `seq` (a atualização ao vivo). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  after?: number;
}

/** O texto pode ficar vazio numa mensagem com anexos (Fase 10f2): o serviço verifica que há uma coisa ou outra. */
class MessageBodyDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? normalizeBody(value) : value))
  @IsString({ message: "Escreve a mensagem" })
  @MaxLength(MESSAGE_MAX_LENGTH, { message: `A mensagem tem no máximo ${MESSAGE_MAX_LENGTH} caracteres` })
  body?: string;

  /** As pessoas escolhidas com `@` (Fase 10f2): só contam os membros com `@Nome` no texto. */
  @IsOptional()
  @IsArray({ message: "Menções inválidas" })
  @ArrayMaxSize(50, { message: "No máximo 50 menções" })
  @IsUUID("4", { each: true, message: "Pessoa inválida" })
  mentionIds?: string[];
}

export class SendMessageDto extends MessageBodyDto {
  @IsUUID("4", { message: "Identificador da mensagem inválido" })
  clientMessageId!: string;

  /** Os ficheiros já carregados (Fase 10f2). */
  @IsOptional()
  @IsArray({ message: "Anexos inválidos" })
  @ArrayMaxSize(ATTACHMENTS_PER_MESSAGE, { message: `No máximo ${ATTACHMENTS_PER_MESSAGE} anexos por mensagem` })
  @IsUUID("4", { each: true, message: "Anexo inválido" })
  attachmentIds?: string[];
}

export class EditMessageDto extends MessageBodyDto {}

/** O cartão «Conversas» nas fichas (Fase 10f2): uma empresa ou um negócio. */
export class LinkedQueryDto extends PageQueryDto {
  @IsOptional()
  @IsUUID("4", { message: "Empresa inválida" })
  companyId?: string;

  @IsOptional()
  @IsUUID("4", { message: "Negócio inválido" })
  dealId?: string;
}

export class ReadDto {
  @Type(() => Number)
  @IsInt({ message: "Mensagem inválida" })
  @Min(0, { message: "Mensagem inválida" })
  seq!: number;
}
