import { Transform } from "class-transformer";
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from "class-validator";
import { PageQueryDto } from "../../common/pagination";
import { MAX_NOTE, MAX_REPLY, REQUEST_VIEWS, RequestView } from "../request-rules";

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
