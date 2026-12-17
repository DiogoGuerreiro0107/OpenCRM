import { Allow, IsIn, IsObject, IsOptional, IsString, IsUUID, MaxLength, MinLength } from "class-validator";
import { CUSTOM_FIELD_ENTITY_TYPES, CustomFieldEntityType } from "../../custom-fields/entity-registry";

export class UpdateFieldRulesDto {
  /** As regras do campo (vazio = sem regras). Ver src/field-rules/field-rules.ts. */
  @IsObject()
  rules!: Record<string, unknown>;
}

/** Experimentar regras num valor (diálogo das regras): não grava nada. */
export class TryFieldRulesDto {
  @IsIn(CUSTOM_FIELD_ENTITY_TYPES)
  entityType!: CustomFieldEntityType;

  /** Chave do campo de base, ou `custom:<id>`. */
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  field!: string;

  @IsOptional()
  @IsObject()
  rules?: Record<string, unknown>;

  /** O valor a experimentar (texto, número, sim/não, lista ou data em ISO). */
  @Allow()
  value?: unknown;

  /** Registo cujos campos as fórmulas leem (Fase F2a; só o Administrador). */
  @IsOptional()
  @IsUUID()
  entityId?: string;
}

/** Os campos que as fórmulas de um campo podem ler (Fase F2a). */
export class FormulaContextQueryDto {
  /** Chave do campo de base ou `custom:<id>`; vazio = um campo personalizado novo. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  field?: string;

  /** Âmbito do campo personalizado novo (nas tarefas, o tipo de tarefa). */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  scopeId?: string;
}

export class FormulaRecordsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class QueryFieldRuleRunsDto {
  @IsIn(CUSTOM_FIELD_ENTITY_TYPES)
  entityType!: CustomFieldEntityType;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  field!: string;
}
