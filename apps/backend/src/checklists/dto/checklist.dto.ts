import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString, Matches, MaxLength, ValidateNested } from "class-validator";
import { MAX_LABEL, MAX_TEMPLATE_ITEMS } from "../checklist-rules";

/** Checklists (Fase 9e, docs/plano-fase-9-extras.md). */

const LABEL_MESSAGE = `O texto de um item tem de 1 a ${MAX_LABEL} caracteres`;

export class ChecklistLabelDto {
  @IsString({ message: LABEL_MESSAGE })
  @Matches(/\S/, { message: LABEL_MESSAGE })
  @MaxLength(MAX_LABEL, { message: LABEL_MESSAGE })
  label!: string;
}

/** Substituir o modelo de um tipo (`PUT /work-item-types/:id/checklist`). */
export class ChecklistTemplateDto {
  /** Portão: as tarefas do tipo só se concluem com a checklist completa. */
  @IsBoolean({ message: "Indica se a checklist é obrigatória" })
  required!: boolean;

  @IsArray({ message: "Os itens vêm numa lista" })
  @ArrayMaxSize(MAX_TEMPLATE_ITEMS, { message: `O modelo tem no máximo ${MAX_TEMPLATE_ITEMS} itens` })
  @ValidateNested({ each: true })
  @Type(() => ChecklistLabelDto)
  items!: ChecklistLabelDto[];
}

/** Mudar um item da checklist de uma tarefa: marcar/desmarcar e/ou o texto. */
export class UpdateChecklistItemDto {
  @IsOptional()
  @IsBoolean({ message: "«checked» é verdadeiro ou falso" })
  checked?: boolean;

  @IsOptional()
  @IsString({ message: LABEL_MESSAGE })
  @Matches(/\S/, { message: LABEL_MESSAGE })
  @MaxLength(MAX_LABEL, { message: LABEL_MESSAGE })
  label?: string;
}
