import { Transform } from "class-transformer";
import { IsBoolean, IsDateString, IsEmail, IsEnum, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from "class-validator";
import { ServiceChannel, WorkItemPriority } from "@prisma/client";
import { PageQueryDto } from "../../common/pagination";
import { MANUAL_CHANNELS, ManualChannel, MAX_MESSAGE, MAX_NOTE, MAX_REPLY, MAX_TITLE, REQUEST_VIEWS, RequestView } from "../request-rules";

const bool = ({ value }: { value: unknown }) => (value === "true" || value === true ? true : value === "false" || value === false ? false : value);

/** A caixa (Fase 10h1): o separador, «só os meus» e a pesquisa. */
export class QueryServiceRequestsDto extends PageQueryDto {
  @IsOptional()
  @IsIn(REQUEST_VIEWS, { message: "Separador desconhecido" })
  view?: RequestView;

  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  mine?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  /** Só os pedidos com esta etiqueta (Fase 10h3). */
  @IsOptional()
  @IsUUID("all", { message: "Etiqueta não encontrada" })
  tagId?: string;
}

export class ReplyServiceRequestDto {
  @IsString()
  @MinLength(1, { message: "A resposta não pode ficar vazia" })
  @MaxLength(MAX_REPLY, { message: `A resposta tem no máximo ${MAX_REPLY} caracteres` })
  body!: string;

  /** Resolver o pedido depois de a resposta sair. */
  @IsOptional()
  @IsBoolean()
  resolve?: boolean;
}

export class NoteServiceRequestDto {
  @IsString()
  @MinLength(1, { message: "A nota não pode ficar vazia" })
  @MaxLength(MAX_NOTE, { message: `A nota tem no máximo ${MAX_NOTE} caracteres` })
  body!: string;
}

export class ConvertServiceRequestDto {
  /** O responsável da assistência; por omissão, o do pedido. */
  @IsOptional()
  @IsUUID("all", { message: "Responsável inválido" })
  assigneeId?: string;

  /** Resolver o pedido depois de criar a assistência (por omissão, sim). */
  @IsOptional()
  @IsBoolean()
  resolve?: boolean;
}

/** Os indicadores (Fase 10h4): o período [from, to), a pessoa (o responsável) e o canal. */
export class ServiceRequestIndicatorsQueryDto {
  @IsOptional()
  @IsDateString({}, { message: "Data inválida" })
  from?: string;

  @IsOptional()
  @IsDateString({}, { message: "Data inválida" })
  to?: string;

  @IsOptional()
  @IsUUID("all", { message: "Pessoa inválida" })
  assigneeId?: string;

  @IsOptional()
  @IsEnum(ServiceChannel, { message: "Canal desconhecido" })
  channel?: ServiceChannel;
}

/** Um pedido registado à mão (Fase 10h2): telefone ou balcão. */
export class CreateServiceRequestDto {
  @IsIn(MANUAL_CHANNELS, { message: "O canal é «Telefone» ou «Balcão»" })
  channel!: ManualChannel;

  @IsString()
  @MinLength(1, { message: "O título não pode ficar vazio" })
  @MaxLength(MAX_TITLE, { message: `O título tem no máximo ${MAX_TITLE} caracteres` })
  title!: string;

  /** O que o cliente pediu: a primeira mensagem da conversa. */
  @IsOptional()
  @IsString()
  @MaxLength(MAX_MESSAGE, { message: `O pedido tem no máximo ${MAX_MESSAGE} caracteres` })
  body?: string;

  @IsOptional()
  @IsUUID("all", { message: "Contacto inválido" })
  contactId?: string;

  @IsOptional()
  @IsUUID("all", { message: "Empresa inválida" })
  companyId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  customerName?: string;

  @IsOptional()
  @IsEmail({}, { message: "O email do cliente não é válido" })
  @MaxLength(320)
  customerEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  customerPhone?: string;

  /** Por omissão, quem regista. */
  @IsOptional()
  @IsUUID("all", { message: "Responsável inválido" })
  assigneeId?: string;

  @IsOptional()
  @IsEnum(WorkItemPriority, { message: "Prioridade inválida" })
  priority?: WorkItemPriority;
}
