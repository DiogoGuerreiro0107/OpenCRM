import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  Min,
  MaxLength,
  MinLength,
  ValidateNested,
} from "class-validator";

class IngestAttachmentDto {
  @IsString()
  filename!: string;

  @IsString()
  mimeType!: string;

  @IsInt()
  @Min(0)
  size!: number;

  @IsString()
  storageKey!: string;
}

export class IngestEmailDto {
  @IsString()
  accountEmail!: string;

  @IsString()
  @MinLength(1)
  messageId!: string;

  @IsEmail()
  fromAddress!: string;

  @IsOptional()
  @IsString()
  fromName?: string;

  @IsArray()
  @ArrayMinSize(0)
  @IsEmail({}, { each: true })
  toAddresses!: string[];

  @IsOptional()
  @IsString()
  subject?: string;

  @IsOptional()
  @IsString()
  textBody?: string;

  @IsOptional()
  @IsString()
  htmlBody?: string;

  @IsDateString()
  sentAt!: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => IngestAttachmentDto)
  attachments?: IngestAttachmentDto[];

  /** `In-Reply-To` (Fase 9f): para juntar a resposta à ficha criada pela mensagem original. */
  @IsOptional()
  @IsString()
  @MaxLength(998)
  inReplyTo?: string;

  /** `References` (Fase 9f), com o mesmo fim. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(998, { each: true })
  references?: string[];

  /** Resposta automática (Fase 9f; o worker vê os cabeçalhos): não cria nada. */
  @IsOptional()
  @IsBoolean()
  autoReply?: boolean;
}
