import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { BaseFieldRules, CustomFieldEntityType, FieldRules } from "@opencrm/shared-types";
import { saveBaseFieldRules } from "@/lib/field-rules-api";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { FieldRulesEditor } from "@/components/field-rules/FieldRulesEditor";
import { FieldRulesTry } from "@/components/field-rules/FieldRulesTry";
import { ApplyRulesPanel } from "@/components/field-rules/ApplyRulesPanel";
import { errorMessage } from "@/lib/errors";
import { KIND_LABELS } from "./field-kinds";

/** Regras de um campo de base (Fase F1): editar, experimentar, gravar e aplicar aos registos existentes. */
export function BaseFieldRulesDialog({ entityType, field, onClose }: { entityType: CustomFieldEntityType; field: BaseFieldRules; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [rules, setRules] = useState<FieldRules>(field.rules);
  const [saved, setSaved] = useState<FieldRules>(field.rules);
  const dirty = JSON.stringify(rules) !== JSON.stringify(saved);

  const save = useMutation({
    mutationFn: () => saveBaseFieldRules(entityType, field.key, rules),
    onSuccess: (updated) => {
      setRules(updated.rules);
      setSaved(updated.rules);
      queryClient.invalidateQueries({ queryKey: ["field-rules", entityType] });
    },
  });

  return (
    <Dialog open onClose={onClose} className="max-w-2xl">
      <DialogHeader>
        <DialogTitle>
          Regras de «{field.label}» <span className="text-sm font-normal text-muted-foreground">({KIND_LABELS[field.kind]})</span>
        </DialogTitle>
      </DialogHeader>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <FieldRulesEditor
          kind={field.kind}
          value={rules}
          onChange={setRules}
          baseRequired={field.baseRequired}
          scale={field.scale}
          storage={field.storage}
          idPrefix={`base-${field.key}`}
          formulas={{ entityType, field: field.key }}
        />
        <FieldRulesTry entityType={entityType} field={field.key} kind={field.kind} rules={rules} />
        {save.isError && <p className="text-sm text-red-600">{errorMessage(save.error, "Não foi possível gravar as regras.")}</p>}
        {save.isSuccess && !dirty && <p className="text-sm text-green-700">Regras gravadas: aplicam-se a tudo o que se gravar a partir de agora.</p>}
        <div className="flex justify-between">
          <Button type="button" variant="outline" onClick={onClose}>
            Fechar
          </Button>
          <Button type="submit" disabled={save.isPending || !dirty}>
            {save.isPending ? "A gravar…" : "Gravar regras"}
          </Button>
        </div>
      </form>
      <div className="mt-4">
        <ApplyRulesPanel entityType={entityType} field={field.key} blocked={dirty ? "Grava primeiro as regras para as aplicar aos registos que já existem." : undefined} />
      </div>
    </Dialog>
  );
}
