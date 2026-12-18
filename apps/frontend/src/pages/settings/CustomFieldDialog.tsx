import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CustomField, CustomFieldEntityType, CustomFieldType, FieldRules } from "@opencrm/shared-types";
import { createCustomField, deleteCustomField, updateCustomField } from "@/lib/custom-fields-api";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { errorMessage } from "@/lib/errors";
import { FieldRulesEditor } from "@/components/field-rules/FieldRulesEditor";
import { FieldRulesTry } from "@/components/field-rules/FieldRulesTry";
import { ApplyRulesPanel } from "@/components/field-rules/ApplyRulesPanel";
import { customFieldKey } from "@/lib/field-rules-api";

const TYPE_LABELS: Record<CustomFieldType, string> = {
  TEXT: "Texto curto",
  TEXTAREA: "Texto longo",
  NUMBER: "Número",
  CURRENCY: "Valor monetário",
  DATE: "Data",
  BOOLEAN: "Sim/Não",
  SELECT: "Lista de opções",
  MULTISELECT: "Seleção múltipla",
  EMAIL: "Email",
  PHONE: "Telefone",
  URL: "URL",
};

interface CustomFieldDialogProps {
  open: boolean;
  onClose: () => void;
  entityType: CustomFieldEntityType;
  /** Âmbito de um campo novo ("" = todos os registos; nas tarefas, um tipo). */
  scopeId?: string;
  /** Texto do âmbito, para quem cria saber a que se aplica o campo. */
  scopeLabel?: string;
  field?: CustomField | null;
}

export function CustomFieldDialog({ open, onClose, entityType, scopeId = "", scopeLabel, field }: CustomFieldDialogProps) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    fieldLabel: "",
    fieldType: "TEXT" as CustomFieldType,
    sectionName: "",
    optionsText: "",
    isRequired: false,
    isVisible: true,
    isSearchable: false,
    isFilterable: false,
  });
  // Regras do campo (Fase F1). As gravadas, para saber se há alterações por gravar antes de as aplicar.
  const [rules, setRules] = useState<FieldRules>({});
  const [showRules, setShowRules] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm({
      fieldLabel: field?.fieldLabel ?? "",
      fieldType: field?.fieldType ?? "TEXT",
      sectionName: field?.sectionName ?? "",
      optionsText: field?.options?.join(", ") ?? "",
      isRequired: field?.isRequired ?? false,
      isVisible: field?.isVisible ?? true,
      isSearchable: field?.isSearchable ?? false,
      isFilterable: field?.isFilterable ?? false,
    });
    setRules(field?.rules ?? {});
    setShowRules(Object.keys(field?.rules ?? {}).length > 0);
  }, [open, field]);
  const rulesDirty = JSON.stringify(rules) !== JSON.stringify(field?.rules ?? {});
  // Campo calculado (Fase F2b): não se escreve, por isso não é obrigatório.
  const computed = Boolean(rules.computeFormula);

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: ["custom-fields", entityType] });
    // Gravar a fórmula de um calculado começa um recálculo: a linha do progresso aparece no painel.
    queryClient.invalidateQueries({ queryKey: ["field-rule-runs", entityType] });
  }

  const needsOptions = form.fieldType === "SELECT" || form.fieldType === "MULTISELECT";

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        fieldLabel: form.fieldLabel,
        fieldType: form.fieldType,
        sectionName: form.sectionName || undefined,
        options: needsOptions
          ? form.optionsText.split(",").map((o) => o.trim()).filter(Boolean)
          : undefined,
        isRequired: computed ? false : form.isRequired,
        isVisible: form.isVisible,
        isSearchable: form.isSearchable,
        isFilterable: form.isFilterable,
        rules,
      };
      return field ? updateCustomField(field.id, payload) : createCustomField({ ...payload, entityType, scopeId: scopeId || undefined });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteCustomField(field!.id),
    onSuccess: () => {
      invalidate();
      onClose();
    },
  });

  function handleChange(field: keyof typeof form) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      const value = e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value;
      setForm((prev) => ({ ...prev, [field]: value }));
    };
  }

  return (
    <Dialog open={open} onClose={onClose} className="max-w-2xl">
      <DialogHeader>
        <DialogTitle>{field ? "Editar campo" : "Novo campo personalizado"}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          saveMutation.mutate();
        }}
      >
        {scopeLabel && <p className="text-sm text-muted-foreground">Aplica-se a: {scopeLabel}</p>}
        <div className="space-y-2">
          <Label htmlFor="fieldLabel">Nome do campo *</Label>
          <Input id="fieldLabel" value={form.fieldLabel} onChange={handleChange("fieldLabel")} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="fieldType">Tipo *</Label>
          <Select
            id="fieldType"
            value={form.fieldType}
            onChange={(e) => {
              // As regras dependem do tipo: mudar o tipo de um campo novo recomeça-as.
              handleChange("fieldType")(e);
              setRules({});
            }}
            disabled={!!field}
          >
            {Object.entries(TYPE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </div>
        {needsOptions && (
          <div className="space-y-2">
            <Label htmlFor="optionsText">Opções (separadas por vírgula) *</Label>
            <Input
              id="optionsText"
              value={form.optionsText}
              onChange={handleChange("optionsText")}
              placeholder="Opção A, Opção B, Opção C"
              required
            />
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="sectionName">Secção</Label>
          <Input
            id="sectionName"
            value={form.sectionName}
            onChange={handleChange("sectionName")}
            placeholder="ex: Informação fiscal"
          />
        </div>
        <div className="grid grid-cols-2 gap-2 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={form.isRequired && !computed} disabled={computed} onChange={handleChange("isRequired")} />
            Obrigatório{computed ? " (não num calculado)" : ""}
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={form.isVisible} onChange={handleChange("isVisible")} />
            Visível
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={form.isSearchable} onChange={handleChange("isSearchable")} />
            Pesquisável
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={form.isFilterable} onChange={handleChange("isFilterable")} />
            Filtrável
          </label>
        </div>

        <div className="space-y-3 rounded-md border border-border p-3">
          <button type="button" className="text-sm font-medium hover:underline" aria-expanded={showRules} onClick={() => setShowRules((v) => !v)}>
            {showRules ? "▾" : "▸"} Regras do campo
          </button>
          {showRules && (
            <>
              <FieldRulesEditor
                kind={form.fieldType}
                value={rules}
                onChange={setRules}
                showRequired={false}
                options={needsOptions ? form.optionsText.split(",").map((o) => o.trim()).filter(Boolean) : []}
                idPrefix="custom-rules"
                formulas={{ entityType, field: field ? customFieldKey(field.id) : undefined, scopeId: field ? undefined : scopeId }}
              />
              {field ? (
                <FieldRulesTry entityType={entityType} field={customFieldKey(field.id)} kind={form.fieldType} rules={rules} />
              ) : (
                <p className="text-xs text-muted-foreground">Grava o campo para experimentar as regras.</p>
              )}
            </>
          )}
        </div>

        {saveMutation.isError && (
          <p className="text-sm text-red-600">{errorMessage(saveMutation.error, "Não foi possível guardar o campo. Verifica se o nome já existe.")}</p>
        )}

        <div className="flex justify-between pt-2">
          {field ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (confirm("Eliminar este campo? Os valores guardados serão perdidos.")) deleteMutation.mutate();
              }}
            >
              Eliminar
            </Button>
          ) : (
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
          )}
          <Button type="submit" disabled={saveMutation.isPending || !form.fieldLabel.trim()}>
            {saveMutation.isPending ? "A guardar..." : "Guardar"}
          </Button>
        </div>
      </form>
      {field && showRules && (
        <div className="mt-4">
          <ApplyRulesPanel
            entityType={entityType}
            field={customFieldKey(field.id)}
            computed={Boolean(field.rules?.computeFormula)}
            blocked={rulesDirty ? "Grava primeiro as regras para as aplicar aos valores que já existem." : undefined}
          />
        </div>
      )}
    </Dialog>
  );
}
