import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { BaseFieldRules, CustomField, CustomFieldEntityType } from "@opencrm/shared-types";
import { listCustomFields } from "@/lib/custom-fields-api";
import { listBaseFieldRules } from "@/lib/field-rules-api";
import { useUnavailableFunctions } from "@/lib/formula-functions-api";
import { rulesSummary } from "@/components/field-rules/FieldRulesEditor";
import { listWorkItemTypes } from "@/lib/work-item-types-api";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useModuleEnabled } from "@/lib/useModules";
import { CustomFieldDialog } from "./CustomFieldDialog";
import { BaseFieldRulesDialog } from "./BaseFieldRulesDialog";
import { KIND_LABELS } from "./field-kinds";

const ENTITY_TABS: { value: CustomFieldEntityType; label: string }[] = [
  { value: "COMPANY", label: "Empresas" },
  { value: "CONTACT", label: "Contactos" },
  { value: "LEAD", label: "Leads" },
  { value: "DEAL", label: "Oportunidades" },
  { value: "WORK_ITEM", label: "Tarefas" },
  { value: "PRODUCT", label: "Produtos" },
  { value: "ORDER", label: "Encomendas" },
  { value: "PROPOSAL", label: "Propostas" },
  { value: "EQUIPMENT", label: "Equipamentos" },
  { value: "CONTRACT", label: "Contratos" },
  { value: "RECEIVABLE", label: "Cobranças" },
  { value: "CUSTOMER_RETURN", label: "Devoluções" },
  { value: "SUPPLIER_RETURN", label: "Devoluções a fornecedores" },
  { value: "LEAVE_REQUEST", label: "Pedidos de ausência" },
  { value: "TIMECLOCK_CORRECTION", label: "Correções do ponto" },
  { value: "CHAT_CHANNEL", label: "Canais do chat" },
];

const isEntityTab = (value: string | null): value is CustomFieldEntityType => ENTITY_TABS.some((t) => t.value === value);

/**
 * Configurações > Campos (Fase F1: antes «Campos personalizados»). Em cima, os campos de base de cada tipo de registo,
 * com as regras; em baixo, os campos personalizados. Nas tarefas (Fase 2b), cada campo aplica-se a todas ou só a um tipo de tarefa
 * (âmbito). `?entidade=WORK_ITEM&ambito=VISITA` abre diretamente os campos de um tipo (ligação nos tipos de tarefa).
 */
export function CustomFieldsSettingsPage() {
  // O separador dos produtos só aparece com o módulo ligado (Fase 5a).
  const productsOn = useModuleEnabled("produtos");
  // E o das encomendas com o módulo delas (Fase 6a).
  const ordersOn = useModuleEnabled("encomendas");
  const proposalsOn = useModuleEnabled("propostas");
  const equipmentOn = useModuleEnabled("equipamentos");
  const contractsOn = useModuleEnabled("contratos");
  const collectionsOn = useModuleEnabled("cobrancas");
  const returnsOn = useModuleEnabled("devolucoes");
  const supplierReturnsOn = useModuleEnabled("devolucoes-fornecedor");
  const leaveOn = useModuleEnabled("ferias");
  const clockOn = useModuleEnabled("ponto");
  const chatOn = useModuleEnabled("chat");
  const [params, setParams] = useSearchParams();
  const requested = params.get("entidade");
  const entityType: CustomFieldEntityType = isEntityTab(requested) ? requested : "COMPANY";
  const scopeId = entityType === "WORK_ITEM" ? (params.get("ambito") ?? "") : "";
  const setEntityType = (value: CustomFieldEntityType) => setParams(value === "COMPANY" ? {} : { entidade: value }, { replace: true });
  const setScopeId = (value: string) => setParams(value ? { entidade: "WORK_ITEM", ambito: value } : { entidade: "WORK_ITEM" }, { replace: true });
  const [dialogState, setDialogState] = useState<{ field: CustomField | null } | null>(null);
  const [baseField, setBaseField] = useState<BaseFieldRules | null>(null);
  // Os campos com fórmulas que usam funções de extensões desligadas (Fase F3b): chave do campo → nomes.
  const unavailable = useUnavailableFunctions();
  const missingOf = (key: string) =>
    unavailable.filter((u) => u.usage.some((x) => x.kind === "field" && x.entityType === entityType && x.field === key)).map((u) => u.name);
  const { data: baseFields, isLoading: baseLoading } = useQuery({
    queryKey: ["field-rules", entityType],
    queryFn: () => listBaseFieldRules(entityType),
  });

  const { data: allFields, isLoading } = useQuery({
    queryKey: ["custom-fields", entityType],
    queryFn: () => listCustomFields(entityType),
  });
  const { data: types = [] } = useQuery({
    queryKey: ["work-item-types", "all"],
    queryFn: () => listWorkItemTypes(),
    enabled: entityType === "WORK_ITEM",
  });
  // Lista curta: vêm todos os campos do tipo de registo e mostram-se os do âmbito escolhido.
  const fields = allFields?.filter((f) => f.scopeId === scopeId);
  const scopeLabel = entityType !== "WORK_ITEM" ? undefined : scopeId ? `tarefas do tipo «${types.find((t) => t.id === scopeId)?.name ?? scopeId}»` : "todas as tarefas";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Campos</h1>
        <Button onClick={() => setDialogState({ field: null })}>Novo campo personalizado</Button>
      </div>
      <p className="text-sm text-muted-foreground">
        As regras de cada campo (maiúsculas, formatos, arredondamentos, limites, valor por omissão) aplicam-se sempre que se grava, venha de onde vier:
        fichas, importações, API, entrada por email, automações.
      </p>

      <div className="flex gap-2 border-b border-border">
        {ENTITY_TABS.filter((tab) => (tab.value !== "PRODUCT" || productsOn) && (tab.value !== "ORDER" || ordersOn) && (tab.value !== "PROPOSAL" || proposalsOn) && (tab.value !== "EQUIPMENT" || equipmentOn) && (tab.value !== "CONTRACT" || contractsOn) && (tab.value !== "RECEIVABLE" || collectionsOn) && (tab.value !== "CUSTOMER_RETURN" || returnsOn) && (tab.value !== "SUPPLIER_RETURN" || supplierReturnsOn) && (tab.value !== "LEAVE_REQUEST" || leaveOn) && (tab.value !== "TIMECLOCK_CORRECTION" || clockOn) && (tab.value !== "CHAT_CHANNEL" || chatOn)).map((tab) => (
          <button
            key={tab.value}
            onClick={() => setEntityType(tab.value)}
            className={cn(
              "border-b-2 px-3 py-2 text-sm font-medium",
              tab.value === entityType
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <section aria-labelledby="base-fields" className="space-y-2">
        <h2 id="base-fields" className="text-lg font-medium">
          Campos de base
        </h2>
        <div className="overflow-hidden rounded-lg border border-border bg-background">
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Campo</th>
                <th className="px-4 py-2 font-medium">Tipo</th>
                <th className="px-4 py-2 font-medium">Regras</th>
              </tr>
            </thead>
            <tbody>
              {baseLoading && (
                <tr>
                  <td colSpan={3} className="px-4 py-6 text-center text-muted-foreground">
                    A carregar...
                  </td>
                </tr>
              )}
              {baseFields?.map((field) => {
                const summary = rulesSummary(field.rules, field.baseRequired);
                const missing = missingOf(field.key);
                return (
                  <tr key={field.key} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/30" onClick={() => setBaseField(field)}>
                    <td className="px-4 py-2 font-medium">
                      <button type="button" className="text-left hover:underline" onClick={() => setBaseField(field)}>
                        {field.label}
                      </button>
                    </td>
                    <td className="px-4 py-2 text-muted-foreground">{KIND_LABELS[field.kind]}</td>
                    <td className="px-4 py-2">
                      <div className="flex flex-wrap gap-1">
                        {summary.length === 0 ? <span className="text-muted-foreground">—</span> : summary.map((s) => <Badge key={s}>{s}</Badge>)}
                        <UnavailableBadge names={missing} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <h2 className="text-lg font-medium">Campos personalizados</h2>

      {entityType === "WORK_ITEM" && (
        <div className="flex items-center gap-2 text-sm">
          <label htmlFor="cf-scope" className="text-muted-foreground">
            Campos de
          </label>
          <Select id="cf-scope" value={scopeId} onChange={(e) => setScopeId(e.target.value)} className="w-64">
            <option value="">Todas as tarefas</option>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                Só «{t.name}»
              </option>
            ))}
          </Select>
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-border bg-background">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Nome</th>
              <th className="px-4 py-2 font-medium">Tipo</th>
              <th className="px-4 py-2 font-medium">Secção</th>
              <th className="px-4 py-2 font-medium">Propriedades</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-muted-foreground">
                  A carregar...
                </td>
              </tr>
            )}
            {!isLoading && fields?.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-muted-foreground">
                  Nenhum campo personalizado para esta entidade.
                </td>
              </tr>
            )}
            {fields?.map((field) => (
              <tr
                key={field.id}
                className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/30"
                onClick={() => setDialogState({ field })}
              >
                <td className="px-4 py-2 font-medium">{field.fieldLabel}</td>
                <td className="px-4 py-2 text-muted-foreground">{KIND_LABELS[field.fieldType]}</td>
                <td className="px-4 py-2 text-muted-foreground">{field.sectionName ?? "—"}</td>
                <td className="px-4 py-2">
                  <div className="flex flex-wrap gap-1">
                    {field.isRequired && <Badge>Obrigatório</Badge>}
                    {!field.isVisible && <Badge>Oculto</Badge>}
                    {field.isSearchable && <Badge>Pesquisável</Badge>}
                    {field.isFilterable && <Badge>Filtrável</Badge>}
                    {rulesSummary(field.rules ?? {}).map((s) => (
                      <Badge key={s}>{s}</Badge>
                    ))}
                    <UnavailableBadge names={missingOf(`custom:${field.id}`)} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {baseField && <BaseFieldRulesDialog key={`${entityType}-${baseField.key}`} entityType={entityType} field={baseField} onClose={() => setBaseField(null)} />}

      {dialogState && (
        <CustomFieldDialog
          open
          onClose={() => setDialogState(null)}
          entityType={entityType}
          scopeId={scopeId}
          scopeLabel={scopeLabel}
          field={dialogState.field}
        />
      )}
    </div>
  );
}

/** Uma fórmula do campo usa funções de extensões que já não estão disponíveis (Fase F3b): dá erro ao correr. */
function UnavailableBadge({ names }: { names: string[] }) {
  if (names.length === 0) return null;
  return (
    <Badge className="border-amber-300 bg-amber-100 text-amber-900" title="A extensão que a dá está desligada ou já não a tem: a fórmula dá erro. Ver em Configurações › Funções.">
      Função indisponível: {names.join(", ")}
    </Badge>
  );
}
