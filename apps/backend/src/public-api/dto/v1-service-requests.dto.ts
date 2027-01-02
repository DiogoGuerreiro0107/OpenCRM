import { IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { MAX_MESSAGE, MAX_TITLE } from "../../service-requests/request-rules";

/**
 * Corpo de `POST /api/v1/service-requests` (Fase 10h2): o formulário do site. Pelo menos o email ou o telefone; o
 * responsável é quem criou a chave.
 */
export class V1CreateServiceRequestDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name!: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(320)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_TITLE)
  subject?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(MAX_MESSAGE)
  message!: string;
}

/** Corpo de `POST /api/v1/whatsapp/messages`: uma mensagem que chegou ao WhatsApp (o n8n com o WAHA). */
export class V1WhatsAppMessageDto {
  /** O id da mensagem no WhatsApp: a mesma duas vezes não entra duas vezes. */
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  external_id!: string;

  /** O número de quem enviou (`351912345678@c.us`, `+351 912 345 678`…). */
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  from!: string;

  /** O nome do perfil, se o WhatsApp o der. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(MAX_MESSAGE)
  text!: string;
}

/** Corpo de `POST /api/v1/whatsapp/outbox/{id}/result`: o que aconteceu ao envio. */
export class V1DeliveryResultDto {
  @IsIn(["sent", "failed"])
  status!: "sent" | "failed";

  /** O id da mensagem enviada no WhatsApp (com `sent`). */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  external_id?: string;

  /** A razão (com `failed`). */
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  error?: string;
}
