import { IsIn, IsOptional, IsString, MaxLength } from "class-validator";

export class ImportQueryDto {
  /** Por omissão `true`: só pré-visualiza (a importação é feita e desfeita). */
  @IsOptional()
  @IsIn(["true", "false"])
  dryRun?: "true" | "false";

  /** O nome do ficheiro, para o relatório, a timeline e a auditoria. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  fileName?: string;

  /** JSON: `{ mapping, existing, ownerId, createCompanies }`. Sem ele, o mapeamento sugerido e as opções por omissão. */
  @IsOptional()
  @IsString()
  @MaxLength(50_000)
  config?: string;
}
