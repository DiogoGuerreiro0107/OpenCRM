import { Allow, IsIn, IsObject, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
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
}

export class QueryFieldRuleRunsDto {
  @IsIn(CUSTOM_FIELD_ENTITY_TYPES)
  entityType!: CustomFieldEntityType;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  field!: string;
}
