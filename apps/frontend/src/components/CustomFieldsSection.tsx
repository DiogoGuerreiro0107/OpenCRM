import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CustomFieldEntityType, CustomFieldType, CustomFieldValue } from "@opencrm/shared-types";
import { getCustomFieldDefaults, getCustomFieldValues, listCustomFields, saveCustomFieldValues } from "@/lib/custom-fields-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { useCanWrite } from "@/lib/useCanWrite";
import { ReadOnlyFieldset } from "@/components/ReadOnly";
import { errorMessage } from "@/lib/errors";
import type { WriteArea } from "@/lib/permissions";

/**
 * Quem pode preencher os campos personalizados de cada tipo de registo: a MESMA regra que edita o próprio registo
 * (o backend aplica-a em custom-fields/entity-registry.ts; isto é só para a interface não oferecer o que vai falhar).
 */
const WRITE_AREA_BY_ENTITY: Record<CustomFieldEntityType, WriteArea> = {
  COMPANY: "companies",
  CONTACT: "contacts",
  LEAD: "leads",
  DEAL: "deals",
  WORK_ITEM: "dailyWork",
  PRODUCT: "catalog",
  ORDER: "orders",
  PROPOSAL: "proposals",
  EQUIPMENT: "equipment",
  CONTRACT: "contracts",
  RECEIVABLE: "collections",
  CUSTOMER_RETURN: "returns",
  SUPPLIER_RETURN: "purchases",
  // Pedidos de ausência (Fase 10d1): a gestão das férias; quem pediu escreve no seu enquanto está pendente (`canWrite`).
  LEAVE_REQUEST: "leave",
  // Correções do ponto (Fase 10e1): a área restrita; quem pediu escreve na sua enquanto está pendente (`canWrite`).
  TIMECLOCK_CORRECTION: "timeclock",
  // Canais do chat (Fase 10f1): quem gere o canal e, nos públicos, a moderação (`canWrite`).
  CHAT_CHANNEL: "chat",
};

interface CustomFieldsSectionProps {
  entityType: CustomFieldEntityType;
  entityId: string;
  /** Âmbito do registo (nas tarefas, o tipo): mostra os campos de todos e os deste âmbito. */
  scopeId?: string;
  /** Só de leitura mesmo com permissão (ex.: um registo anonimizado, Fase 10c2). */
  readOnly?: boolean;
  /** Quem escreve, quando não é só a área (ex.: o pedido de ausência de quem pediu, Fase 10d1). */
  canWrite?: boolean;
  /** Porque não se escreve, quando não é o papel (ex.: o pedido de ausência já decidido). */
  readOnlyNotice?: string;
}

export function CustomFieldsSection({ entityType, entityId, scopeId = "", readOnly = false, canWrite, readOnlyNotice }: CustomFieldsSectionProps) {
  const queryClient = useQueryClient();
  const areaWrite = useCanWrite(WRITE_AREA_BY_ENTITY[entityType]);
  const canEdit = (canWrite ?? areaWrite) && !readOnly;
  const { data: fields } = useQuery({
    queryKey: ["custom-fields", entityType],
    queryFn: () => listCustomFields(entityType),
  });
  const { data: values } = useQuery({
    // O âmbito entra na chave: mudar o tipo de uma tarefa muda os campos que se lhe aplicam.
    queryKey: ["custom-field-values", entityType, entityId, scopeId],
    queryFn: () => getCustomFieldValues(entityType, entityId),
  });
  // Fase F2a: os valores por omissão (fixos ou por fórmula, que podem ler os campos do registo) vêm do servidor.
  const hasDefaults = (fields ?? []).some((f) => f.rules?.default !== undefined || f.rules?.defaultFormula);
  const { data: defaults } = useQuery({
    queryKey: ["custom-field-values", entityType, entityId, scopeId, "defaults"],
    queryFn: () => getCustomFieldDefaults(entityType, entityId),
    enabled: hasDefaults,
  });

  const [form, setForm] = useState<Record<string, unknown>>({});
  // Campos sem valor guardado que vêm com o valor por omissão das regras (Fase F1): só ficam gravados ao guardar.
  const [defaulted, setDefaulted] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!values) return;
    const map: Record<string, unknown> = {};
    for (const v of values) map[v.customFieldId] = v.value;
    const fromDefaults = new Set<string>();
    for (const d of hasDefaults ? (defaults ?? []) : []) {
      if (!values.some((v) => v.customFieldId === d.customFieldId)) {
        map[d.customFieldId] = d.value;
        fromDefaults.add(d.customFieldId);
      }
    }
    setForm(map);
    setDefaulted(fromDefaults);
  }, [values, defaults, hasDefaults]);

  // Campos calculados (Fase F2b): só se mostram; não se enviam (o servidor calcula-os).
  const computedIds = new Set((fields ?? []).filter((f) => f.rules?.computeFormula).map((f) => f.id));
  const errors = new Map((values ?? []).filter((v) => v.computeError).map((v) => [v.customFieldId, v.computeError!]));

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload: CustomFieldValue[] = Object.entries(form)
        .filter(([customFieldId]) => !computedIds.has(customFieldId))
        .map(([customFieldId, value]) => ({
          customFieldId,
          value: value as CustomFieldValue["value"],
        }));
      return saveCustomFieldValues(entityType, entityId, payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["custom-field-values", entityType, entityId] });
      // Um campo sim/não pode pedir aprovação (Fase 9h).
      queryClient.invalidateQueries({ queryKey: ["approvals", "check"] });
    },
  });

  const visibleFields = fields?.filter((f) => f.isVisible && (f.scopeId === "" || f.scopeId === scopeId)) ?? [];
  if (visibleFields.length === 0) return null;
  const editable = visibleFields.some((f) => !computedIds.has(f.id));

  function setValue(fieldId: string, value: unknown) {
    setForm((prev) => ({ ...prev, [fieldId]: value }));
    setDefaulted((prev) => {
      if (!prev.has(fieldId)) return prev;
      const next = new Set(prev);
      next.delete(fieldId);
      return next;
    });
  }

  return (
    // Não é um <form> propositadamente — este componente é usado dentro de outros
    // formulários (ex: LeadDialog, DealDialog), e <form> aninhados são inválidos em
    // HTML: o browser associa o botão de submit ao formulário exterior em vez deste.
    <ReadOnlyFieldset disabled={!canEdit} notice={readOnly ? "Registo anonimizado: os campos já não se alteram." : readOnlyNotice}>
      {visibleFields.map((field) => {
        const value = form[field.id];
        if (computedIds.has(field.id)) {
          const error = errors.get(field.id);
          return (
            <div key={field.id} className="space-y-1">
              <p className="text-sm font-medium" id={field.id}>
                {field.fieldLabel}
                <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground" title="Calculado por fórmula: não se escreve">
                  calculado
                </span>
              </p>
              <p className="min-h-9 rounded-md border border-dashed border-border px-3 py-2 text-sm" aria-labelledby={field.id}>
                {error ? <span className="text-red-600">{error}</span> : computedText(field.fieldType, value)}
              </p>
            </div>
          );
        }
        return (
          <div key={field.id} className="space-y-2">
            <Label htmlFor={field.id}>
              {field.fieldLabel}
              {field.isRequired && " *"}
              {defaulted.has(field.id) && <span className="ml-2 text-xs font-normal text-muted-foreground">(valor por omissão, por guardar)</span>}
            </Label>
            {field.fieldType === "TEXTAREA" && (
              <Textarea
                id={field.id}
                value={(value as string) ?? ""}
                onChange={(e) => setValue(field.id, e.target.value)}
                required={field.isRequired}
              />
            )}
            {(field.fieldType === "TEXT" || field.fieldType === "EMAIL" || field.fieldType === "PHONE" || field.fieldType === "URL") && (
              <Input
                id={field.id}
                type={field.fieldType === "EMAIL" ? "email" : "text"}
                value={(value as string) ?? ""}
                onChange={(e) => setValue(field.id, e.target.value)}
                required={field.isRequired}
              />
            )}
            {(field.fieldType === "NUMBER" || field.fieldType === "CURRENCY") && (
              <Input
                id={field.id}
                type="number"
                step={field.fieldType === "CURRENCY" ? "0.01" : "1"}
                value={(value as number) ?? ""}
                onChange={(e) => setValue(field.id, e.target.value ? Number(e.target.value) : null)}
                required={field.isRequired}
              />
            )}
            {field.fieldType === "DATE" && (
              <Input
                id={field.id}
                type="date"
                value={value ? String(value).slice(0, 10) : ""}
                onChange={(e) => setValue(field.id, e.target.value || null)}
                required={field.isRequired}
              />
            )}
            {field.fieldType === "BOOLEAN" && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={Boolean(value)}
                  onChange={(e) => setValue(field.id, e.target.checked)}
                />
                Sim
              </label>
            )}
            {field.fieldType === "SELECT" && (
              <Select
                id={field.id}
                value={(value as string) ?? ""}
                onChange={(e) => setValue(field.id, e.target.value || null)}
                required={field.isRequired}
              >
                <option value="">Selecionar...</option>
                {field.options?.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </Select>
            )}
            {field.fieldType === "MULTISELECT" && (
              <div className="flex flex-wrap gap-3">
                {field.options?.map((option) => {
                  const selected = Array.isArray(value) ? (value as string[]) : [];
                  return (
                    <label key={option} className="flex items-center gap-1 text-sm">
                      <input
                        type="checkbox"
                        checked={selected.includes(option)}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? [...selected, option]
                            : selected.filter((o) => o !== option);
                          setValue(field.id, next);
                        }}
                      />
                      {option}
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}

      {saveMutation.isError && (
        <p className="text-sm text-red-600">{errorMessage(saveMutation.error, "Não foi possível guardar os campos.")}</p>
      )}
      {canEdit && editable && (
        <Button type="button" size="sm" disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
          {saveMutation.isPending ? "A guardar..." : "Guardar campos"}
        </Button>
      )}
    </ReadOnlyFieldset>
  );
}

/** O valor de um campo calculado, para ler (a ficha não o deixa escrever). */
function computedText(type: CustomFieldType, value: unknown): string {
  if (value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) return "—";
  if (Array.isArray(value)) return value.join(", ");
  if (type === "BOOLEAN") return value ? "Sim" : "Não";
  if (type === "CURRENCY" && typeof value === "number") return value.toLocaleString("pt-PT", { style: "currency", currency: "EUR" });
  if (type === "NUMBER" && typeof value === "number") return value.toLocaleString("pt-PT", { maximumFractionDigits: 6 });
  if (type === "DATE") return new Date(String(value)).toLocaleDateString("pt-PT", { timeZone: "UTC" });
  return String(value);
}
