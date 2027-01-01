import { Transform, Type } from "class-transformer";
import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from "class-validator";
import { CompanyStatus } from "@prisma/client";
import { PageQueryDto } from "../../common/pagination";
import { MAX_ZOOM, MIN_ZOOM } from "../maps-rules";

/** Os mapas (Fase 10g1, docs/plano-fase-10-modulos-adicionais.md). */

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);
const bool = ({ value }: { value: unknown }) => (value === "true" ? true : value === "false" ? false : value);
/** «ATIVO,POTENCIAL» ou repetido (`status=ATIVO&status=POTENCIAL`) → lista. */
const list = ({ value }: { value: unknown }) =>
  (Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : value) as unknown;

const COMPANY_STATUSES = Object.values(CompanyStatus);

export class MapCompaniesQueryDto {
  @Type(() => Number)
  @IsNumber({}, { message: "south tem de ser um número" })
  south!: number;

  @Type(() => Number)
  @IsNumber({}, { message: "west tem de ser um número" })
  west!: number;

  @Type(() => Number)
  @IsNumber({}, { message: "north tem de ser um número" })
  north!: number;

  @Type(() => Number)
  @IsNumber({}, { message: "east tem de ser um número" })
  east!: number;

  @Type(() => Number)
  @IsInt({ message: "zoom tem de ser um inteiro" })
  @Min(MIN_ZOOM)
  @Max(MAX_ZOOM)
  zoom!: number;

  @IsOptional()
  @Transform(list)
  @IsIn(COMPANY_STATUSES, { each: true, message: "Estado de empresa desconhecido" })
  status?: CompanyStatus[];

  @IsOptional()
  @IsUUID("4", { message: "Responsável inválido" })
  ownerId?: string;

  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  openService?: boolean;
}

export const PENDING_PROBLEMS = ["PENDING", "NOT_FOUND", "FAILED", "IMPRECISE"] as const;
export type PendingProblem = (typeof PENDING_PROBLEMS)[number];

export class MapPendingQueryDto extends PageQueryDto {
  @IsOptional()
  @IsIn(PENDING_PROBLEMS, { message: "Problema desconhecido" })
  problem?: PendingProblem;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class ManualLocationDto {
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: "A latitude tem de ser um número" })
  @Min(-90, { message: "A latitude vai de -90 a 90" })
  @Max(90, { message: "A latitude vai de -90 a 90" })
  latitude!: number;

  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: "A longitude tem de ser um número" })
  @Min(-180, { message: "A longitude vai de -180 a 180" })
  @Max(180, { message: "A longitude vai de -180 a 180" })
  longitude!: number;
}
