import { Transform } from "class-transformer";
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from "class-validator";
import { PageQueryDto } from "../../common/pagination";
import { PUNCH_KINDS, PunchKind } from "./timeclock.dto";

/** O quiosque do ponto com PIN (Fase 10e3, docs/plano-fase-10-modulos-adicionais.md). */

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);

export class SaveKioskDto {
  @Transform(trim)
  @IsString({ message: "Indica o nome do quiosque" })
  @MinLength(1, { message: "Indica o nome do quiosque" })
  @MaxLength(80, { message: "O nome tem no máximo 80 caracteres" })
  name!: string;

  @IsArray({ message: "Indica as pessoas do quiosque" })
  @ArrayMaxSize(500, { message: "No máximo 500 pessoas por quiosque" })
  @IsUUID("4", { each: true, message: "Pessoa inválida" })
  memberIds!: string[];

  @IsOptional()
  @IsBoolean({ message: "Ativo tem de ser sim ou não" })
  active?: boolean;
}

export class SearchPageQueryDto extends PageQueryDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;
}

/** O PIN vem como texto (pode começar por 0); o formato confirma-se no serviço, com a mensagem das regras. */
export class SetPinDto {
  @IsString({ message: "Indica a tua password" })
  @MinLength(1, { message: "Indica a tua password" })
  @MaxLength(200)
  password!: string;

  @IsString({ message: "O PIN tem de ter de 4 a 8 algarismos" })
  @MaxLength(20, { message: "O PIN tem de ter de 4 a 8 algarismos" })
  pin!: string;
}

export class KioskIdentifyDto {
  @IsUUID("4", { message: "Pessoa inválida" })
  userId!: string;

  @IsString({ message: "Indica o PIN" })
  @MinLength(1, { message: "Indica o PIN" })
  @MaxLength(20, { message: "PIN errado" })
  pin!: string;
}

export class KioskPunchDto extends KioskIdentifyDto {
  @IsIn(PUNCH_KINDS, { message: "Registo inválido" })
  kind!: PunchKind;
}
