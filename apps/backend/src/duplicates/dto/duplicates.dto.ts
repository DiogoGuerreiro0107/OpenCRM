import { ArrayMaxSize, ArrayMinSize, IsArray, IsObject, IsOptional, IsString, IsUUID, MaxLength } from "class-validator";
import { MAX_MERGE } from "../duplicates.service";

export class DuplicatesQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  cursor?: string;
}

export class CompareDuplicatesQueryDto {
  /** Os ids separados por vírgulas. */
  @IsString()
  @MaxLength(MAX_MERGE * 40)
  ids!: string;
}

export class MergeDuplicatesDto {
  @IsUUID()
  targetId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_MERGE - 1)
  @IsUUID("all", { each: true })
  sourceIds!: string[];

  /** Para cada campo («name», «custom:<id>»), o id do registo de onde vem o valor. Sem escolha: a regra por omissão. */
  @IsOptional()
  @IsObject()
  values?: Record<string, string>;
}

export class DismissDuplicatesDto {
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(50)
  @IsUUID("all", { each: true })
  ids!: string[];
}
