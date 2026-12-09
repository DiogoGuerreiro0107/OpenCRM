/**
 * Regras das checklists (Fase 9e, docs/plano-fase-9-extras.md), sem base de dados.
 */

/** Itens no máximo no modelo de um tipo e numa tarefa. */
export const MAX_TEMPLATE_ITEMS = 50;
export const MAX_TASK_ITEMS = 100;
export const MAX_LABEL = 200;

export interface ChecklistItemState {
  fromTemplate: boolean;
  checked: boolean;
}

/**
 * Mudar o tipo de uma tarefa em aberto: saem os itens do modelo antigo que estão por marcar; os marcados e os
 * acrescentados à mão ficam (e entram os do modelo novo).
 */
export function staysOnTypeChange(item: ChecklistItemState) {
  return item.checked || !item.fromTemplate;
}

/**
 * Quantos itens ficariam por marcar ao concluir. Com o tipo a mudar na mesma escrita, conta a checklist como fica
 * depois da mudança (`newTemplateItems` itens novos, todos por marcar).
 */
export function uncheckedAfter(items: ChecklistItemState[], typeChange: { newTemplateItems: number } | null) {
  const kept = typeChange ? items.filter(staysOnTypeChange) : items;
  return kept.filter((i) => !i.checked).length + (typeChange?.newTemplateItems ?? 0);
}

/** O texto de um item como se grava: sem espaços à volta. */
export function cleanLabel(label: string) {
  return label.trim();
}
