import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength } from "class-validator";
import { PageQueryDto } from "../../common/pagination";
import { MAX_REQUEST_TAGS, TAG_COLORS } from "../queue-rules";

/** A fila do atendimento (Fase 10h3): a equipa e as etiquetas. */

export class AddServiceAgentDto {
  @IsUUID("all", { message: "Escolhe um utilizador" })
  userId!: string;
}

export class QueryServiceTagsDto extends PageQueryDto {
  /** Pelo nome (sem acentos nem maiúsculas). */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  /** «true» = só as ativas; «false» = só as desativadas; sem filtro, todas. */
  @IsOptional()
  @IsIn(["true", "false"])
  active?: "true" | "false";
}

export class CreateServiceTagDto {
  @IsString()
  @Matches(/\S/, { message: "Indica o nome da etiqueta" })
  @MaxLength(40, { message: "O nome tem no máximo 40 caracteres" })
  name!: string;

  @IsOptional()
  @IsIn(TAG_COLORS, { message: "Cor desconhecida" })
  color?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateServiceTagDto {
  @IsOptional()
  @IsString()
  @Matches(/\S/, { message: "Indica o nome da etiqueta" })
  @MaxLength(40, { message: "O nome tem no máximo 40 caracteres" })
  name?: string;

  @IsOptional()
  @IsIn(TAG_COLORS, { message: "Cor desconhecida" })
  color?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

/** As etiquetas de um pedido (substituem as que tinha). O limite de cada pedido conta sem repetidas (queue-rules.ts). */
export class SetServiceRequestTagsDto {
  @IsArray()
  @ArrayMaxSize(5 * MAX_REQUEST_TAGS, { message: `No máximo ${MAX_REQUEST_TAGS} etiquetas por pedido` })
  @IsUUID("all", { each: true, message: "Etiqueta não encontrada" })
  tagIds!: string[];
}
