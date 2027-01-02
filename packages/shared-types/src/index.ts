export type Role = "ADMINISTRADOR" | "COMERCIAL" | "TECNICO" | "BACKOFFICE" | "FINANCEIRO" | "LEITURA_APENAS";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export type TimelineEventType = "NOTE" | "CALL" | "EMAIL" | "MEETING" | "FILE" | "SYSTEM";

/** `ORDER`: encomendas de cliente (Fase 6a). */
export type TimelineEntityType = "COMPANY" | "CONTACT" | "LEAD" | "DEAL" | "TASK" | "ORDER" | "PURCHASE_ORDER" | "PROPOSAL" | "EQUIPMENT" | "CONTRACT" | "CUSTOMER_RETURN" | "SUPPLIER_RETURN";

export interface TimelineEvent {
  id: string;
  entityType: TimelineEntityType;
  entityId: string;
  type: TimelineEventType;
  title: string | null;
  description: string | null;
  metadata: unknown;
  userId: string;
  user: { id: string; name: string };
  createdAt: string;
}

export type CompanyStatus = "ATIVO" | "POTENCIAL" | "INATIVO" | "PERDIDO";

export type CompanySource = "SITE" | "LOJA" | "CHAMADA" | "CAMPANHA" | "IMPORTACAO" | "RECOMENDACAO" | "OUTRO";

export interface Company {
  id: string;
  name: string;
  legalName: string | null;
  taxId: string | null;
  website: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  postalCode: string | null;
  city: string | null;
  country: string | null;
  status: CompanyStatus;
  source: CompanySource | null;
  ownerId: string | null;
  notes: string | null;
  /** Também fornecedor (Fase 5a). */
  isSupplier: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CompanySummary extends Company {
  _count: { contacts: number };
}

/** Ficha da empresa. Os contactos dela vêm à parte, paginados (GET /contacts?companyId). */
export interface CompanyDetail extends Company {
  _count: { contacts: number };
}

export type PreferredChannel = "TELEFONE" | "EMAIL" | "WHATSAPP" | "PRESENCIAL";

export interface Contact {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  mobilePhone: string | null;
  jobTitle: string | null;
  department: string | null;
  preferredChannel: PreferredChannel | null;
  isDecisionMaker: boolean;
  marketingConsent: boolean;
  notes: string | null;
  companyId: string | null;
  ownerId: string | null;
  /** Anonimizado (Fase 10c2): a ficha fica só de leitura. */
  anonymizedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContactSummary extends Contact {
  company?: { id: string; name: string } | null;
}

export interface ContactDetail extends Contact {
  company: { id: string; name: string } | null;
}

export type StageType = "OPEN" | "WON" | "LOST";

/** Categoria fixa de um passo de fluxo (Fase 0c). Nos negócios, OPEN = aberto; DONE + outcome = ganho/perdido. */
export type WorkflowStepCategory = "OPEN" | "IN_PROGRESS" | "DONE" | "CANCELLED";

export interface Stage {
  id: string;
  name: string;
  order: number;
  /** Visão dos negócios: OPEN/WON/LOST (calculada a partir de category + outcome). */
  type: StageType;
  category: WorkflowStepCategory;
  outcome: "WON" | "LOST" | null;
  pipelineId: string;
}

export interface StageWithCount extends Stage {
  _count: { deals: number };
}

export interface Pipeline {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface PipelineWithStages extends Pipeline {
  stages: StageWithCount[];
}

export interface Deal {
  id: string;
  title: string;
  value: number;
  probability: number;
  order: number;
  type: BusinessArea | null;
  estimatedMargin: number | null;
  lossReason: string | null;
  pipelineId: string;
  stageId: string;
  contactId: string | null;
  contact: { id: string; name: string } | null;
  companyId: string | null;
  company: { id: string; name: string } | null;
  ownerId: string;
  owner: { id: string; name: string };
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Concluída e cancelada estão fechadas; as outras estão em aberto (Fase 2a). */
export type TaskStatus = "PENDING" | "IN_PROGRESS" | "DONE" | "CANCELLED";

/** Tipo de tarefa (item de trabalho), configurável pelo Administrador. O id é o código estável (ex.: "VISITA"). */
export interface WorkItemType {
  id: string;
  name: string;
  /** Nome de um ícone da lista fechada (ver WORK_ITEM_ICONS no frontend). */
  icon: string;
  /** Nome de uma cor da paleta fechada. */
  color: string;
  isSystem: boolean;
  isDefault: boolean;
  active: boolean;
  sortOrder: number;
  itemCount: number;
  /** Tem item próprio no menu principal (Fase 2c). */
  showInMenu: boolean;
  /** Fluxo de passos (Fase 2b); `null` = o tipo só usa o estado. */
  workflowId: string | null;
  /** Passos do fluxo, pela ordem (vazio sem fluxo). */
  steps: WorkItemStep[];
}

/** Passo de um tipo de tarefa com passos. O estado da tarefa deriva da categoria (OPEN → PENDING). */
export interface WorkItemStep {
  id: string;
  name: string;
  order: number;
  category: WorkflowStepCategory;
}

/** Fluxo lido pelas rotas genéricas (GET /workflows/:id), com quantos itens há em cada passo. */
export interface WorkflowView {
  id: string;
  entityType: string;
  name: string;
  steps: Array<WorkItemStep & { outcome: "WON" | "LOST" | null; itemCount: number }>;
}

export type WorkItemTypeSummary = Pick<WorkItemType, "id" | "name" | "icon" | "color">;

export type TaskPriority = "BAIXA" | "NORMAL" | "ALTA" | "URGENTE";

export interface Reminder {
  id: string;
  remindAt: string;
  message: string | null;
  workItemId: string;
  createdAt: string;
}

export interface UserSummary {
  id: string;
  name: string;
  email: string;
  role: Role;
}

/** Utilizador na página de gestão (Administrador). Nunca inclui hashes nem tokens. */
export interface ManagedUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  createdAt: string;
  /** Responsável direto (Fase 10b1). */
  managerId: string | null;
  manager: { id: string; name: string } | null;
  /** Anonimizado (Fase 10c1): nome e email substituídos; já não se altera. */
  anonymizedAt: string | null;
}

/** O que passaria para outra pessoa na saída de um colaborador (Fase 10c1). */
export interface OffboardingPreview {
  user: { id: string; name: string; active: boolean; anonymized: boolean };
  items: Array<{ key: string; label: string; count: number }>;
  total: number;
  /** Para onde vão as pessoas que estavam abaixo: o responsável direto de quem sai. */
  reportsMoveTo: { id: string; name: string } | null;
  /** Os pedidos de ausência que ficam cancelados (Fase 10d3): os pendentes e os aprovados que ainda não começaram. */
  leaveToCancel: number;
  /** Regras e definições que referem a pessoa (não mudam sozinhas). */
  warnings: { automationRules: Array<{ id: string; name: string }>; modules: Array<{ id: string; label: string }> };
}

export interface Task {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  typeId: string;
  type: WorkItemTypeSummary;
  /** Passo (só em tipos com passos). */
  stepId: string | null;
  step: Pick<WorkItemStep, "id" | "name" | "category"> | null;
  priority: TaskPriority;
  result: string | null;
  dueDate: string | null;
  /** Horário marcado (Fase 2d), além do prazo. */
  scheduledStart: string | null;
  scheduledEnd: string | null;
  assigneeId: string;
  assignee: { id: string; name: string };
  contactId: string | null;
  contact: { id: string; name: string } | null;
  companyId: string | null;
  company: { id: string; name: string } | null;
  dealId: string | null;
  deal: { id: string; title: string } | null;
  /** Encomenda da tarefa «Preparar encomenda» (Fase 6c). */
  salesOrderId?: string | null;
  salesOrder?: { id: string; number: number } | null;
  /** Proposta interna acompanhada pela tarefa (Fase 8c). */
  proposalId?: string | null;
  proposal?: { id: string; number: number; title: string } | null;
  reminders: Reminder[];
  /** Quando fechou (concluída ou cancelada); vazio em aberto. Fase 4c. */
  closedAt?: string | null;
  /** Série de repetição (Fase 9d) e o n.º da tarefa nela. */
  recurrenceId?: string | null;
  occurrence?: number | null;
  recurrence?: TaskRecurrenceRef | null;
  /** Resumo da checklist (Fase 9e): quantos itens e quantos marcados. */
  checklist?: { total: number; done: number };
  createdAt: string;
  updatedAt: string;
}

export type EmailDirection = "INBOUND" | "OUTBOUND";

export interface EmailAttachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  storageKey: string;
  createdAt: string;
}

export interface EmailMessage {
  id: string;
  accountId: string;
  direction: EmailDirection;
  messageId: string;
  fromAddress: string;
  fromName: string | null;
  toAddresses: string[];
  subject: string | null;
  textBody: string | null;
  htmlBody: string | null;
  contactId: string | null;
  contact: { id: string; name: string } | null;
  companyId: string | null;
  company: { id: string; name: string } | null;
  attachments: EmailAttachment[];
  sentAt: string;
  /** Conteúdo apagado (Fase 10c2: anonimização do contacto ou prazo de conservação). */
  redactedAt: string | null;
  createdAt: string;
}

/** Um prazo de conservação (Fase 10c2). `days` vazio = nunca. */
export interface RetentionSetting {
  category: "AUDIT" | "EMAILS" | "CALL_RECORDINGS" | "LOST_LEADS" | "CHAT_MESSAGES" | "SERVICE_MESSAGES";
  label: string;
  description: string;
  minDays: number;
  days: number | null;
}

export type BusinessArea =
  | "IMPRESSAO"
  | "SOFTWARE"
  | "INFORMATICA"
  | "PAPELARIA"
  | "POS"
  | "ASSISTENCIA"
  | "OUTRO";

export type LeadStatus = "NOVO" | "CONTACTADO" | "SEM_RESPOSTA" | "CONVERTIDO" | "PERDIDO";

/** Lead de empresa ou de pessoa (Fase 1). */
export type LeadKind = "COMPANY" | "PERSON";

/** Modo do módulo de leads: só empresas, só pessoas, ou os dois. */
export type LeadMode = "COMPANY" | "PERSON" | "BOTH";

/**
 * Numa lead de empresa, `companyName` é a empresa e `name` o contacto principal (igual ao nome da empresa quando não
 * há contacto). Numa lead de pessoa, `name` é a pessoa e a empresa é opcional.
 */
export interface Lead {
  id: string;
  kind: LeadKind;
  name: string;
  companyName: string | null;
  taxId: string | null;
  jobTitle: string | null;
  companyId: string | null;
  company: { id: string; name: string } | null;
  contactId: string | null;
  contact: { id: string; name: string } | null;
  phone: string | null;
  email: string | null;
  source: string | null;
  interest: BusinessArea | null;
  status: LeadStatus;
  responsavelId: string | null;
  responsavel: { id: string; name: string } | null;
  nextActionAt: string | null;
  notes: string | null;
  convertedDealId: string | null;
  convertedDeal: { id: string; title: string } | null;
  /** Anonimizada (Fase 10c2): a ficha fica só de leitura. */
  anonymizedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Página de uma listagem paginada por cursor (docs/plano-paginacao-listagens.md). */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export type LeadPage = Page<Lead>;

/** Cabeçalho de uma coluna do quadro de negócios (coluna inteira, não só os cartões carregados). */
export interface DealStageSummary {
  stageId: string;
  count: number;
  totalValue: number;
}

export interface LeadCounts {
  total: number;
  byStatus: Partial<Record<LeadStatus, number>>;
}

/** Como cada registo da conversão foi obtido: já ligado à lead, duplicado encontrado, ou criado. */
export type ConversionOutcome = "LINKED" | "MATCHED" | "CREATED";

export interface LeadConversionResult {
  lead: Lead;
  company: { id: string; name: string } | null;
  /** `null` numa lead de empresa sem contacto principal. */
  contact: { id: string; name: string } | null;
  /** `null` sem o módulo de negócios. */
  deal: { id: string; title: string } | null;
  outcome: { company: ConversionOutcome | null; contact: ConversionOutcome | null };
}

export type CustomFieldEntityType = "COMPANY" | "CONTACT" | "LEAD" | "DEAL" | "WORK_ITEM" | "PRODUCT" | "ORDER" | "PROPOSAL" | "EQUIPMENT" | "CONTRACT" | "RECEIVABLE" | "CUSTOMER_RETURN" | "SUPPLIER_RETURN" | "LEAVE_REQUEST" | "TIMECLOCK_CORRECTION" | "CHAT_CHANNEL";

export type CustomFieldType =
  | "TEXT"
  | "TEXTAREA"
  | "NUMBER"
  | "CURRENCY"
  | "DATE"
  | "BOOLEAN"
  | "SELECT"
  | "MULTISELECT"
  | "EMAIL"
  | "PHONE"
  | "URL";

export interface CustomField {
  id: string;
  entityType: CustomFieldEntityType;
  /** "" = todos os registos do tipo; nas tarefas, o id de um tipo de tarefa (Fase 2b). */
  scopeId: string;
  sectionName: string | null;
  fieldName: string;
  fieldLabel: string;
  fieldType: CustomFieldType;
  options: string[] | null;
  isRequired: boolean;
  isVisible: boolean;
  isSearchable: boolean;
  isFilterable: boolean;
  isAutomationEnabled: boolean;
  sortOrder: number;
  /** Regras do campo por tipo (Fase F1). */
  rules: FieldRules;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------------------------------------------
// Regras dos campos (Fase F1, docs/plano-fase-f-campos-formulas.md)

/** Tipo de um campo para as regras: os dos personalizados, mais «data e hora» (campos de base). */
export type FieldKind = CustomFieldType | "DATETIME";
export type TextCase = "TITLE" | "COMPANY" | "UPPER" | "LOWER" | "FIRST" | "SENTENCES";
export type TextFormat = "NIF" | "POSTAL_CODE" | "IBAN" | "PLATE" | "MASK";
export type RoundMode = "NEAREST" | "UP" | "DOWN";
export type PhoneFormat = "INTERNATIONAL" | "DIGITS";

export interface FieldRules {
  required?: boolean;
  default?: string | number | boolean | string[];
  trim?: boolean;
  collapseSpaces?: boolean;
  stripAccents?: boolean;
  case?: TextCase;
  format?: TextFormat;
  mask?: string;
  minLength?: number;
  maxLength?: number;
  decimals?: number;
  roundMode?: RoundMode;
  multiple?: number;
  min?: number;
  max?: number;
  notPast?: boolean;
  notFuture?: boolean;
  maxDaysAhead?: number;
  weekdaysOnly?: boolean;
  roundMinutes?: 5 | 10 | 15 | 30 | 60;
  lowercase?: boolean;
  blockedDomains?: string[];
  phoneFormat?: PhoneFormat;
  addHttps?: boolean;
  maxChoices?: number;
  /** Fase F2a: fórmula de transformar (em vez das transformações do modo fácil). */
  transformFormula?: string;
  /** Fase F2a: valor por omissão por fórmula (em vez do fixo). */
  defaultFormula?: string;
  /** Fase F2a: validação por fórmula (VERDADEIRO passa) e a mensagem quando falha. */
  validateFormula?: string;
  validateMessage?: string;
  /** Fase F2b: campo calculado (só personalizados): não se escreve; junta-se só às transformações do modo fácil. */
  computeFormula?: string;
}

/** Um campo de base (do dicionário) com as regras. */
export interface BaseFieldRules {
  key: string;
  /** Nome do campo nas fórmulas: {ref}. */
  ref: string;
  label: string;
  kind: FieldKind;
  /** Obrigatório de base: a regra «obrigatório» está sempre ligada e não tem valor por omissão. */
  baseRequired: boolean;
  maxLength: number | null;
  /** Casas decimais da coluna. */
  scale: number | null;
  storage: "int" | "float" | "decimal" | null;
  rules: FieldRules;
}

export interface FieldRulesTryResult {
  value: unknown;
  error: string | null;
  /** O valor veio do valor por omissão (o que se escreveu estava vazio). */
  defaulted: boolean;
}

/** Um campo que as fórmulas de um campo podem ler (Fase F2a). */
export interface FormulaFieldInfo {
  ref: string;
  label: string;
  kind: FieldKind;
  source: "base" | "custom";
}

/** Os campos que as fórmulas de um campo podem ler; `self` é o próprio (lê-se com VALOR). */
export interface FormulaContext {
  fields: FormulaFieldInfo[];
  self?: string;
}

/** Tipos de um parâmetro ou do resultado de uma função do utilizador (Fase F3a). */
export type FormulaValueType = "text" | "number" | "date" | "boolean" | "list" | "any";

export interface FormulaFunctionParam {
  name: string;
  type: FormulaValueType;
}

/** Função do utilizador nas fórmulas (Fase F3a): o corpo é uma fórmula que lê os parâmetros pelo nome. */
export interface FormulaFunction {
  id: string;
  /** Em maiúsculas; não muda depois de criada. */
  name: string;
  params: FormulaFunctionParam[];
  returns: FormulaValueType;
  description: string;
  example: string | null;
  body: string;
  updatedAt: string;
  /** Ficou fora do catálogo por um erro (não devia acontecer: as gravações verificam-se). */
  error: string | null;
}

/** Uma função de uma extensão ligada (Fase F3b): só a assinatura e a documentação (corre no servidor). */
export interface FormulaCodeFunction {
  /** O nome completo, com o prefixo da extensão (`OLA_MUNDO.SAUDAR`). */
  name: string;
  params: Array<{ name: string; type: FormulaValueType; optional?: boolean }>;
  returns: FormulaValueType;
  description: string;
  example: string | null;
  volatile: boolean;
  /** O id da extensão. */
  source: string;
  /** O nome da extensão. */
  sourceLabel: string;
}

export interface FormulaFunctionList {
  items: FormulaFunction[];
  /** As funções das extensões ligadas (Fase F3b). */
  code: FormulaCodeFunction[];
}

export interface FormulaFunctionInput {
  name?: string;
  params: FormulaFunctionParam[];
  returns: FormulaValueType;
  description: string;
  example?: string | null;
  body: string;
}

/** Um campo calculado (personalizado) que usa uma função. */
export interface FormulaFunctionComputedField {
  entityType: CustomFieldEntityType;
  entityLabel: string;
  /** `custom:<id>`. */
  field: string;
  label: string;
}

export interface FormulaFunctionUpdateResult extends FormulaFunction {
  /** Os campos calculados que a usam (direta ou indiretamente): a interface oferece recalculá-los. */
  computedFields: FormulaFunctionComputedField[];
}

/** Onde se usa uma função: numa fórmula de um campo (chave de base ou `custom:<id>`), ou no corpo de outra função. */
export type FormulaFunctionUsage =
  | {
      kind: "field";
      entityType: CustomFieldEntityType;
      entityLabel: string;
      field: string;
      label: string;
      scopeId: string;
      uses: ("transform" | "default" | "compute" | "validate")[];
    }
  | { kind: "function"; name: string };

export type FormulaFunctionTryResult = { ok: true; value: string; type: string } | { ok: false; error: string; start: number; end: number };

/** Um registo para «Experimentar» com os campos dele. */
export interface FormulaRecordOption {
  id: string;
  label: string;
}

/** Valor por omissão de um campo personalizado sem valor (fixo ou por fórmula), para pré-preencher a ficha. */
export interface CustomFieldDefault {
  customFieldId: string;
  value: unknown;
}

export interface FieldRulesPreview {
  /** Registos com valor. */
  total: number;
  /** Os que mudam com as transformações. */
  changed: number;
  /** Os que não cumprem as validações (ficam como estão). */
  invalid: number;
  /** As regras transformam alguma coisa (só então há o que aplicar). */
  transforms: boolean;
  examples: { id: string; before: unknown; after: unknown }[];
  /** Campo calculado (Fase F2b): registos com erro (`invalid` é quantos). */
  errors?: { id: string; error: string }[];
}

export type FieldRuleRunStatus = "RUNNING" | "DONE" | "FAILED" | "INTERRUPTED";
/** Aplicar as transformações, ou recalcular um campo calculado (Fase F2b: `changed` = registos que mudaram, `skipped` = com erro). */
export type FieldRuleRunKind = "APPLY" | "RECOMPUTE";

export interface FieldRuleRun {
  id: string;
  entityType: CustomFieldEntityType;
  field: string;
  customFieldId: string | null;
  status: FieldRuleRunStatus;
  kind: FieldRuleRunKind;
  total: number;
  processed: number;
  changed: number;
  skipped: number;
  error: string | null;
  startedById: string;
  startedAt: string;
  finishedAt: string | null;
}

export interface CustomFieldValue {
  customFieldId: string;
  value: string | number | boolean | string[] | null;
  /** Campo calculado (Fase F2b) cuja fórmula deu erro: o valor vem vazio. */
  computeError?: string;
}

export interface PipelineSummaryStats {
  id: string;
  name: string;
  open: number;
  won: number;
  lost: number;
  conversionRate: number;
}

export interface DashboardSummary {
  companiesTotal: number;
  contactsTotal: number;
  /** Os indicadores de um módulo desligado vêm a `null` e não se mostram. */
  leadsNew: number | null;
  dealsOpen: number | null;
  dealsWon: number | null;
  dealsLost: number | null;
  openValue: number | null;
  tasksToday: number;
  tasksOverdue: number;
  staleDeals: number | null;
  staleDealDays: number;
  pipelines: PipelineSummaryStats[];
  modules: { leads: boolean; deals: boolean };
}

export interface EmailTemplate {
  id: string;
  name: string;
  subject: string;
  body: string;
  category: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Gatilhos e ações das automações (Fase 3a): códigos dos registos do servidor (src/automations/registry/). */
export type AutomationTriggerType = "IDLE_IN_STEP" | "ALL_TASKS_CLOSED" | "FIELD_CHANGED" | "CREATED" | "ENTERED_STEP" | "CLOSED" | "TIMER_STOPPED" | "VALIDITY_ENDING" | "READING_MISSING" | "SLA_AT_RISK" | "SLA_BREACHED" | "RECEIVABLE_OVERDUE" | "PROMISE_BROKEN";

export type AutomationActionType = "MOVE_TO_STEP" | "WEBHOOK" | "CREATE_WORK_ITEM" | "ASSIGN" | "NOTIFY";

export interface AutomationCondition {
  field: string;
  operator: "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "empty" | "not_empty";
  value?: string | number | null;
}

export interface AutomationRule {
  id: string;
  name: string;
  active: boolean;
  /** Regra do sistema (ex.: primeiro contacto da lead): desativa-se, mas não se apaga. */
  systemKey: string | null;
  entityType: string;
  workflowId: string | null;
  workflow: { id: string; name: string } | null;
  stepId: string | null;
  step: { id: string; name: string } | null;
  trigger: AutomationTriggerType;
  triggerConfig: Record<string, unknown>;
  conditions: AutomationCondition[];
  action: AutomationActionType;
  actionConfig: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export type CallDirection = "INBOUND" | "OUTBOUND";

export interface CallRecord {
  id: string;
  externalId: string;
  direction: CallDirection;
  fromNumber: string;
  toNumber: string;
  duration: number;
  disposition: string | null;
  recordingUrl: string | null;
  contactId: string | null;
  companyId: string | null;
  startedAt: string;
  createdAt: string;
}

/** Evento do registo de auditoria (só Administrador). `metadata` nunca contém segredos. */
export interface AuditEvent {
  id: string;
  createdAt: string;
  actorId: string | null;
  actorName: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
  ip: string | null;
}

export interface AuditPage {
  items: AuditEvent[];
  nextCursor: string | null;
}

export type ApiKeyStatus = "active" | "expired" | "revoked";

/** Chave de API na página de gestão (Administrador). Nunca inclui a chave nem o hash. */
export interface ApiKeyView {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  rateLimitPerMinute: number;
  createdById: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  status: ApiKeyStatus;
}

/** Resposta de criar: a chave completa só existe aqui, uma única vez. */
export interface CreatedApiKey extends ApiKeyView {
  key: string;
}

export interface ApiScopeInfo {
  scope: string;
  description: string;
}

/** Subscrição de webhook de saída (Administrador). Nunca inclui o segredo. */
export interface WebhookSubscriptionView {
  id: string;
  name: string;
  url: string;
  events: string[];
  active: boolean;
  disabledReason: string | null;
  consecutiveFailures: number;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Resposta de criar ou de rodar o segredo: o segredo só existe aqui, uma única vez. */
export interface WebhookSubscriptionWithSecret extends WebhookSubscriptionView {
  secret: string;
}

export type WebhookDeliveryStatus = "PENDING" | "DELIVERED" | "FAILED";

export interface WebhookDeliveryView {
  id: string;
  subscriptionId: string;
  eventId: string;
  eventType: string;
  status: WebhookDeliveryStatus;
  attempts: number;
  nextAttemptAt: string | null;
  lastStatusCode: number | null;
  lastError: string | null;
  createdAt: string;
  deliveredAt: string | null;
}

export interface WebhookEventInfo {
  type: string;
  description: string;
}

/**
 * Entrada das preferências do menu principal (Fase 2c), pela ordem: um item (renomeado e/ou oculto) ou um cabeçalho de
 * grupo (os itens a seguir ficam nesse grupo). Os itens em si vivem no frontend (src/modules/).
 */
export type MenuEntry =
  | { type: "item"; id: string; label?: string; hidden?: boolean }
  | { type: "group"; id: string; label: string };

export interface MenuSettings {
  entries: MenuEntry[];
  updatedAt: string | null;
}

/** Fontes da agenda (Fase 2d). Cada módulo pode acrescentar a sua (backend: src/agenda/agenda-sources.ts). */
export type AgendaSourceId = "WORK_ITEM" | "LEAD_NEXT_ACTION" | "LEAVE";

export interface AgendaEntry {
  source: AgendaSourceId;
  id: string;
  title: string;
  /** Dia (AAAA-MM-DD) no fuso do browser. */
  day: string;
  start: string;
  end: string | null;
  /** «scheduled» = horário marcado; «due» = prazo; «date» = dia inteiro. */
  kind: "scheduled" | "due" | "date";
  closed: boolean;
  cancelled: boolean;
  type: WorkItemTypeSummary | null;
  assignee: { id: string; name: string } | null;
}

export interface AgendaResponse {
  /** Fontes que entraram (as pedidas, sem as de módulos desligados). */
  sources: AgendaSourceId[];
  entries: AgendaEntry[];
  countsByDay: Record<string, number>;
}

/** Catálogo das automações (GET /automation-rules/catalog, Fase 3a/3c): o que os registos do servidor oferecem. */
export interface AutomationCatalogField {
  name: string;
  label: string;
  kind: "number" | "text" | "option" | "user";
  options?: Array<{ value: string; label: string }>;
}

export interface AutomationCatalogEntity {
  id: string;
  label: string;
  /** Tipo de fluxo (DEAL, WORK_ITEM) ou null (sem passos). */
  workflowEntity: string | null;
  fields: AutomationCatalogField[];
  /** Campos cuja mudança o gatilho «campo alterado» pode acompanhar. */
  changeTracked: string[];
  /** Variáveis dos modelos de texto (nome → descrição). */
  variables: Record<string, string>;
  triggers: Array<{ id: AutomationTriggerType; label: string; step: "required" | "optional" }>;
  actions: Array<{ id: AutomationActionType; label: string }>;
}

export interface AutomationCatalog {
  entities: AutomationCatalogEntity[];
  operators: Record<AutomationCondition["operator"], string>;
  operatorsByKind: Record<AutomationCatalogField["kind"], Array<AutomationCondition["operator"]>>;
}

/** Execução de uma regra (histórico, GET /automation-runs). */
export interface AutomationRun {
  id: string;
  ruleId: string;
  rule: { id: string; name: string };
  entityType: string;
  entityId: string;
  /** Nome do registo; null se já foi apagado. */
  entityLabel: string | null;
  trigger: string;
  outcome: "SUCCEEDED" | "SKIPPED" | "FAILED";
  message: string | null;
  depth: number;
  createdAt: string;
}

/** Garantia do equipamento de uma assistência (Fase 4a). */
export type ServiceWarranty = "YES" | "NO" | "UNKNOWN";

/** Assistência: dados próprios de uma tarefa do tipo «Assistência» (módulo assistencias, Fase 4a). */
export interface ServiceCase {
  workItemId: string;
  /** Número sequencial; `code` = AS-0001. */
  number: number;
  code: string;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  underWarranty: ServiceWarranty;
  reportedProblem: string;
  diagnosis: string | null;
  resolution: string | null;
  /** Equipamento do cliente (Fase 9a), com a garantia de hoje. */
  equipmentId: string | null;
  equipment: ServiceCaseEquipment | null;
  /** SLA (Fase 9c); null com o módulo «sla» desligado. */
  sla: ServiceCaseSla | null;
  createdAt: string;
  updatedAt: string;
  workItem: {
    id: string;
    title: string;
    status: TaskStatus;
    priority: TaskPriority;
    dueDate: string | null;
    scheduledStart: string | null;
    scheduledEnd: string | null;
    typeId: string;
    stepId: string | null;
    step: { id: string; name: string; category: WorkflowStepCategory } | null;
    assignee: { id: string; name: string };
    company: { id: string; name: string } | null;
    contact: { id: string; name: string } | null;
  };
}

/** Estado de um prazo do SLA (Fase 9c): sem prazo; em aberto (a cumprir, em risco, falhado); feito (cumprido, falhado). */
export type SlaState = "NONE" | "ON_TRACK" | "AT_RISK" | "BREACHED" | "MET" | "MISSED";
export type SlaOpenState = "ON_TRACK" | "AT_RISK" | "BREACHED";

export interface SlaMeasureView {
  dueAt: string | null;
  riskAt: string | null;
  /** A resposta (ou o fecho, na resolução). */
  doneAt: string | null;
  state: SlaState;
}

/** SLA de uma assistência (Fase 9c): a política e os prazos de resposta e de resolução. */
export interface ServiceCaseSla {
  policy: { id: string; name: string } | null;
  response: SlaMeasureView;
  resolution: SlaMeasureView;
  /** O pior dos dois em aberto; sem nenhum em aberto, null. */
  open: SlaOpenState | null;
}

/** Prazos de uma prioridade, em minutos (de trabalho, se a política só conta o horário). */
export interface SlaTarget {
  priority: TaskPriority;
  responseMinutes: number | null;
  resolutionMinutes: number | null;
}

/** Política de SLA das assistências (Fase 9c, módulo sla). No máximo uma é a geral. */
export interface SlaPolicy {
  id: string;
  name: string;
  /** Contar só o horário de trabalho (as definições do módulo); senão 24 horas por dia. */
  businessHours: boolean;
  isDefault: boolean;
  /** A política dos pedidos de atendimento (Fase 10h3; no máximo uma). */
  forRequests: boolean;
  active: boolean;
  /** Sempre as quatro prioridades, da mais baixa para a mais alta. */
  targets: SlaTarget[];
  createdAt: string;
  updatedAt: string;
}

export interface SlaPolicyDetail extends SlaPolicy {
  usage: { contracts: number; serviceCases: number; serviceRequests: number };
}

/** Garantia de um equipamento pela data de hoje (Fase 9a): em garantia, fora de garantia, sem data. */
export type WarrantyState = "valid" | "expired" | "none";

/** O equipamento ligado a uma assistência (Fase 9a). */
export interface ServiceCaseEquipment {
  id: string;
  number: number;
  /** EQ-0001 */
  code: string;
  name: string | null;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  /** AAAA-MM-DD */
  warrantyUntil: string | null;
  warranty: WarrantyState;
  active: boolean;
}

/** Equipamento de um cliente (Fase 9a, módulo equipamentos): ficha própria com as assistências ligadas. */
export interface Equipment {
  id: string;
  number: number;
  /** EQ-0001 */
  code: string;
  companyId: string | null;
  contactId: string | null;
  productId: string | null;
  company: { id: string; name: string } | null;
  contact: { id: string; name: string; companyId: string | null } | null;
  product: { id: string; sku: string; name: string } | null;
  name: string | null;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  location: string | null;
  /** AAAA-MM-DD */
  purchaseDate: string | null;
  /** Último dia da garantia (AAAA-MM-DD). */
  warrantyUntil: string | null;
  warranty: WarrantyState;
  notes: string | null;
  /** `false` = retirado (fora dos seletores; guarda o histórico). */
  active: boolean;
  serviceCaseCount: number;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

/** Periodicidade de um contrato (Fase 9b). */
export type ContractBillingPeriod = "MONTHLY" | "QUARTERLY" | "SEMIANNUAL" | "ANNUAL";
/** Estado de um contrato pelas datas. */
export type ContractState = "future" | "active" | "ended";

/** Equipamento coberto por um contrato (Fase 9b). */
export interface ContractEquipmentItem {
  id: string;
  /** EQ-0001 */
  code: string;
  name: string | null;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  active: boolean;
}

/** Contrato de impressão gerida (Fase 9b, módulo contratos). Valores sem IVA. */
export interface Contract {
  id: string;
  number: number;
  /** CT-0001 */
  code: string;
  companyId: string | null;
  contactId: string | null;
  company: { id: string; name: string } | null;
  contact: { id: string; name: string } | null;
  title: string;
  assigneeId: string | null;
  assignee: { id: string; name: string } | null;
  /** AAAA-MM-DD */
  startDate: string;
  endDate: string | null;
  state: ContractState;
  billingPeriod: ContractBillingPeriod;
  /** Renda por período. */
  fee: number;
  includedMono: number;
  includedColor: number;
  /** Preço por página a mais. */
  priceMono: number;
  priceColor: number;
  notes: string | null;
  equipmentCount: number;
  /** Política de SLA das assistências dos equipamentos do contrato (Fase 9c). */
  slaPolicyId: string | null;
  slaPolicy: { id: string; name: string; active: boolean } | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContractDetail extends Contract {
  createdBy: { id: string; name: string } | null;
  equipment: ContractEquipmentItem[];
  /** Fim do último período fechado (AAAA-MM-DD). */
  lastClosedEnd: string | null;
}

/** Em curso, por fechar, com leituras em falta, fechado, faturado. */
export type ContractPeriodStatus = "CURRENT" | "OPEN" | "MISSING" | "CLOSED" | "INVOICED";
/** OK = com leitura anterior; FIRST = desde a primeira do período; MISSING = sem leitura no período. */
export type UsageState = "OK" | "FIRST" | "MISSING";

export interface ReadingRef {
  /** AAAA-MM-DD */
  day: string;
  mono: number;
  color: number | null;
}

export interface ContractPeriodLine {
  equipment: ContractEquipmentItem;
  state: UsageState;
  start: ReadingRef | null;
  end: ReadingRef | null;
  monoPages: number;
  colorPages: number;
}

/** Um período de um contrato: fechado (fotografia) ou calculado agora pelas leituras. */
export interface ContractPeriod {
  index: number;
  start: string;
  end: string;
  /** Só nos fechados. */
  id: string | null;
  status: ContractPeriodStatus;
  closable: boolean;
  reopenable: boolean;
  fee: number;
  includedMono: number;
  includedColor: number;
  priceMono: number;
  priceColor: number;
  monoPages: number;
  colorPages: number;
  excessMono: number;
  excessColor: number;
  excessAmount: number;
  total: number;
  closedAt: string | null;
  closedBy: { id: string; name: string } | null;
  invoicedAt: string | null;
  invoicedBy: { id: string; name: string } | null;
  documentNumber: string | null;
  lines: ContractPeriodLine[];
}

/** Período fechado na lista «Por faturar» / «Faturados». */
export interface BillingPeriodItem {
  id: string;
  status: "CLOSED" | "INVOICED";
  start: string;
  end: string;
  contract: { id: string; code: string; title: string; company: { id: string; name: string } | null; contact: { id: string; name: string } | null };
  monoPages: number;
  colorPages: number;
  excessMono: number;
  excessColor: number;
  fee: number;
  excessAmount: number;
  total: number;
  closedAt: string;
  invoicedAt: string | null;
  invoicedBy: { id: string; name: string } | null;
  documentNumber: string | null;
}

/** Leitura do contador de um equipamento (Fase 9b). */
export interface MeterReading {
  id: string;
  equipmentId: string;
  /** AAAA-MM-DD */
  readingDate: string;
  mono: number;
  color: number | null;
  notes: string | null;
  /** Usada num período fechado: só as notas mudam. */
  locked: boolean;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
}

/** Registo de tempo num item de trabalho (Fase 4b). Sem fim = a correr. */
export interface TimeEntry {
  id: string;
  workItemId: string;
  user: { id: string; name: string };
  startedAt: string;
  endedAt: string | null;
  running: boolean;
  durationSeconds: number;
  note: string | null;
  billable: boolean;
  manual: boolean;
  editReason: string | null;
  editedAt: string | null;
  editedBy: { id: string; name: string } | null;
  createdAt: string;
}

/** O item de um cronómetro (com o número, se for uma assistência). */
export interface TimeEntryWorkItem {
  id: string;
  title: string;
  typeId: string;
  status: TaskStatus;
  serviceCaseCode: string | null;
}

/** O meu cronómetro a correr (ou nenhum), com a hora do servidor para o contador do ecrã. */
export interface ActiveTimer {
  entry: (TimeEntry & { workItem: TimeEntryWorkItem; forgotten: boolean }) | null;
  serverNow: string;
}

export interface StartTimerResult {
  entry: TimeEntry;
  /** O cronómetro que estava a correr noutro item e parou. */
  stopped: (TimeEntry & { workItem: TimeEntryWorkItem }) | null;
}

export interface TimeSummary {
  totalSeconds: number;
  billableSeconds: number;
  byUser: Array<{ user: { id: string; name: string }; totalSeconds: number; billableSeconds: number }>;
}

/** Peça usada numa assistência (Fase 4c). Texto até existirem produtos. */
export interface ServicePart {
  id: string;
  serviceCaseId: string;
  description: string;
  reference: string | null;
  quantity: number;
  /** Produto do catálogo de onde a peça veio (Fase 5c). */
  productId: string | null;
  product: { id: string; sku: string; name: string; tracksStock: boolean; stockOnHand: number } | null;
  /** Quanto a peça tirou do stock (Fase 5c). */
  stockTaken: number;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

/** Indicadores das assistências num período [from, to) (Fase 4c). */
export interface ServiceIndicators {
  period: { from: string; to: string };
  openTotal: number;
  openByStep: Array<{ stepId: string | null; name: string; count: number }>;
  created: number;
  resolved: number;
  notRepaired: number;
  resolution: { averageHours: number | null; medianHours: number | null };
  timeByTechnician: Array<{ user: { id: string; name: string }; totalSeconds: number; billableSeconds: number }>;
  /** As do catálogo agrupadas pelo produto (`productId`, Fase 5c); as avulsas pela descrição. */
  topParts: Array<{ productId: string | null; description: string; reference: string | null; quantity: number; cases: number }>;
  /** SLA (Fase 9c), null com o módulo desligado: cumpridos e falhados no período; em aberto em risco e falhados agora. */
  sla: {
    response: ServiceSlaMeasure;
    resolution: ServiceSlaMeasure;
    openAtRisk: number;
    openBreached: number;
  } | null;
}

export interface ServiceSlaMeasure {
  met: number;
  missed: number;
  /** Percentagem dos cumpridos (uma casa); sem nenhum, null. */
  percent: number | null;
}

/** Catálogo de produtos (Fase 5a). */
export type ProductUnit = "UN" | "CX" | "PACK" | "KG" | "M" | "L" | "H";

export interface ProductCategory {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
  productCount: number;
}

/** Fornecedor de um produto. `costPrice` só vem a quem pode escrever no catálogo. */
export interface ProductSupplier {
  id: string;
  company: { id: string; name: string };
  supplierSku: string | null;
  preferred: boolean;
  costPrice?: number | null;
}

export interface Product {
  id: string;
  sku: string;
  barcode: string | null;
  name: string;
  description: string | null;
  unit: ProductUnit;
  /** Sem IVA; `null` = sob consulta. */
  salePrice: number | null;
  vatRate: number;
  salePriceWithVat: number | null;
  categoryId: string | null;
  category: { id: string; name: string } | null;
  active: boolean;
  tracksStock: boolean;
  minStock: number | null;
  /** Stock atual = soma dos movimentos (Fase 5b). */
  stockOnHand: number;
  /** Abaixo do mínimo (Fase 5b). */
  belowMin: boolean;
  /** Reservado para encomendas confirmadas (Fase 6b). */
  reserved: number;
  /** Em stock − reservado; pode ser negativo. */
  available: number;
  /** Em compra (rascunho ou enviada, por receber). Só na ficha e com o módulo «Compras» ligado (Fase 6c). */
  onOrder?: number;
  suppliers: ProductSupplier[];
  preferredSupplier: { id: string; name: string } | null;
  /** % sobre o preço de venda, com o custo do preferido. Só vem a quem pode escrever no catálogo. */
  margin?: number | null;
  createdAt: string;
  updatedAt: string;
}

/** Importação do catálogo em Excel (Fase 8b): o relatório da pré-visualização e da importação. */
export interface CatalogImportError {
  sheet: string;
  /** Linha do Excel (1 = a primeira); null para um erro da folha toda. */
  row: number | null;
  /** Letra da coluna, se o erro é de uma célula. */
  column: string | null;
  message: string;
}

/** Duplicados (Fase 9k2): o tipo de registo. */
export type DuplicateType = "companies" | "contacts" | "leads";

/** Um grupo de registos que parecem o mesmo, com os motivos. */
export interface DuplicateGroup {
  records: Array<{ id: string; name: string; detail: string[]; createdAt: string }>;
  reasons: Array<{ kind: "taxId" | "name" | "email" | "phone"; label: string; ids: string[] }>;
}

export interface DuplicateGroupPage extends Page<DuplicateGroup> {
  total: number;
}

/** Os registos lado a lado (GET /duplicates/:tipo/compare). */
export interface DuplicateComparison {
  records: Array<{ id: string; name: string; createdAt: string; linked: string[] }>;
  fields: Array<{ key: string; label: string; values: Array<{ id: string; display: string | null }>; differs: boolean; joined: boolean }>;
}

export interface MergeResult {
  id: string;
  removed: string[];
  linked: string[];
}

/** Importar de CSV (Fase 9k1): o tipo de registo. */
export type ImportEntity = "companies" | "contacts" | "leads";
export type ImportExistingMode = "skip" | "update";

/** Mapeamento (um campo por coluna do ficheiro, ou null) e opções da importação de CSV. */
export interface ImportConfig {
  mapping?: Array<string | null>;
  existing?: ImportExistingMode;
  ownerId?: string | null;
  createCompanies?: boolean;
}

/** Resultado de POST /imports/:tipo (pré-visualização ou importação). */
export interface ImportResult {
  file: { fileName: string | null; encoding: string; delimiter: string; headers: string[]; samples: string[][]; rowCount: number };
  fields: Array<{ key: string; label: string; required: boolean; multi: boolean }>;
  mapping: Array<string | null>;
  options: { existing: ImportExistingMode; ownerId: string | null; createCompanies: boolean };
  report: {
    applied: boolean;
    created: number;
    updated: number;
    unchanged: number;
    skipped: number;
    newCompanies: string[];
    changes: Array<{ row: number; name: string; action: "created" | "updated"; fields: string[] }>;
    changeCount: number;
    errors: Array<{ row: number | null; column: string | null; message: string }>;
    errorCount: number;
  };
}

export interface CatalogImportReport {
  applied: boolean;
  fileName: string | null;
  products: { created: number; updated: number; unchanged: number };
  suppliers: { created: number; updated: number; unchanged: number };
  newCategories: string[];
  companiesMarkedAsSuppliers: number;
  /** As primeiras alterações; `changeCount` é o total. */
  changes: Array<{ sku: string; name: string; action: "created" | "updated"; fields: string[] }>;
  changeCount: number;
  /** Os primeiros erros; `errorCount` é o total. */
  errors: CatalogImportError[];
  errorCount: number;
}

/** Movimentos de stock (Fase 5b). Só se acrescentam; a quantidade tem sinal. */
export type StockMovementType = "INITIAL" | "PURCHASE_IN" | "SALE_OUT" | "RETURN" | "ADJUSTMENT" | "SERVICE_PART" | "SUPPLIER_RETURN";

export interface StockMovement {
  id: string;
  productId: string;
  product: { id: string; sku: string; name: string };
  quantity: number;
  type: StockMovementType;
  reason: string | null;
  note: string | null;
  sourceType: string | null;
  sourceId: string | null;
  user: { id: string; name: string };
  createdAt: string;
}

/** Encomendas de cliente (Fase 6a). Valores indicativos, sem IVA por linha; a fatura sai do programa de faturação. */
export type SalesOrderStatus = "DRAFT" | "CONFIRMED" | "SHIPPED" | "DELIVERED" | "CANCELLED";

export interface SalesOrderLine {
  id: string;
  position: number;
  productId: string | null;
  sku: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  discountPct: number;
  vatRate: number;
  /** Sem IVA, já com o desconto. */
  lineTotal: number;
  vatAmount: number;
  /** Stock reservado para a linha (Fase 6b). */
  reservedQuantity: number;
  /** Já enviado em expedições e o que falta enviar (Fase 6d). */
  shippedQuantity: number;
  unshippedQuantity: number;
  /** Devolvido em devoluções não canceladas (Fase 9j1). */
  returnedQuantity: number;
  /** O que falta enviar e não está reservado, numa encomenda confirmada com produto que controla stock. */
  waitingQuantity: number;
  /** `onOrder` (Fase 6c): em compra, só nas linhas à espera e com o módulo «Compras» ligado. */
  product: { id: string; tracksStock: boolean; stockOnHand: number; reserved: number; available: number; onOrder?: number } | null;
}

interface SalesOrderBase {
  id: string;
  number: number;
  code: string;
  status: SalesOrderStatus;
  companyId: string | null;
  company: { id: string; name: string; taxId: string | null } | null;
  contactId: string | null;
  contact: { id: string; name: string; email: string | null } | null;
  assigneeId: string | null;
  assignee: { id: string; name: string } | null;
  customerReference: string | null;
  deliveryAddress: string | null;
  notes: string | null;
  subtotal: number;
  vatTotal: number;
  total: number;
  confirmedAt: string | null;
  shippedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Na lista: sem as linhas, com quantas são. */
export interface SalesOrderSummary extends SalesOrderBase {
  lineCount: number;
  /** Linhas a aguardar stock (Fase 6b; só nas confirmadas). */
  waitingLines: number;
  /** Confirmada com parte já enviada (Fase 6d). */
  partiallyShipped: boolean;
}

/** Transportadora (Fase 6d). O link de seguimento tem `{codigo}` no sítio do código. */
export interface Carrier {
  id: string;
  name: string;
  trackingUrlTemplate: string | null;
  active: boolean;
  sortOrder: number;
  shipmentCount: number;
}

/** Expedição de uma encomenda (Fase 6d): um envio, total ou parcial. */
export interface Shipment {
  id: string;
  carrier: { id: string; name: string } | null;
  trackingCode: string | null;
  /** O link da transportadora com o código; sem um dos dois, null. */
  trackingUrl: string | null;
  packages: number | null;
  weightKg: number | null;
  cost: number | null;
  notes: string | null;
  shippedAt: string;
  createdBy: { id: string; name: string } | null;
  lines: Array<{ id: string; orderLineId: string; productId: string | null; sku: string | null; description: string; quantity: number }>;
}

export interface SalesOrder extends SalesOrderBase {
  createdBy: { id: string; name: string } | null;
  lines: SalesOrderLine[];
  waitingLines: number;
  shipments: Shipment[];
  partiallyShipped: boolean;
  /** De onde veio (Fase 6e): a chave de API que a criou e o número da encomenda nessa origem (ex.: a loja online). */
  externalRefs: Array<{ source: string; externalId: string }>;
}

/** Compras a fornecedor (Fase 6c). Os custos e totais só vêm a quem tem a área «Catálogo de produtos». */
export type PurchaseOrderStatus = "DRAFT" | "SENT" | "RECEIVED" | "CLOSED" | "CANCELLED";

export interface PurchaseOrderLine {
  id: string;
  position: number;
  productId: string;
  sku: string;
  description: string;
  supplierSku: string | null;
  quantity: number;
  receivedQuantity: number;
  remainingQuantity: number;
  unitCost?: number;
  lineTotal?: number;
  product: { id: string; tracksStock: boolean; active: boolean };
}

interface PurchaseOrderBase {
  id: string;
  number: number;
  code: string;
  status: PurchaseOrderStatus;
  supplierId: string;
  supplierReference: string | null;
  /** Dia (AAAA-MM-DD). */
  expectedAt: string | null;
  notes: string | null;
  total?: number;
  sentAt: string | null;
  receivedAt: string | null;
  closedAt: string | null;
  cancelledAt: string | null;
  closeReason: string | null;
  /** Enviada com alguma receção. */
  partiallyReceived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseOrderSummary extends PurchaseOrderBase {
  supplier: { id: string; name: string };
  lineCount: number;
}

export interface PurchaseReceipt {
  id: string;
  quantity: number;
  note: string | null;
  createdAt: string;
  product: { id: string; sku: string; name: string };
  user: { id: string; name: string };
}

export interface PurchaseOrder extends PurchaseOrderBase {
  supplier: { id: string; name: string; taxId: string | null };
  createdBy: { id: string; name: string } | null;
  lines: PurchaseOrderLine[];
  /** Entradas de stock das receções. */
  receipts: PurchaseReceipt[];
}

/** O que comprar para as encomendas à espera, por produto. */
export interface PurchaseSuggestion {
  product: { id: string; sku: string; name: string };
  waiting: number;
  /** Reservado acima do stock. */
  overReserved: number;
  onOrder: number;
  need: number;
  /** O preferido, senão o único; `null` = sem fornecedor ou vários sem preferido. */
  supplier: { id: string; name: string } | null;
  supplierCount: number;
  unitCost?: number | null;
  orders: Array<{ id: string; code: string }>;
}

export interface GeneratePurchasesResult {
  purchases: Array<{ id: string; code: string; supplier: { id: string; name: string }; created: boolean }>;
  skipped: Array<{ product: { id: string; sku: string; name: string }; reason: string }>;
}


/**
 * Propostas internas (Fase 8a). Documento interno: o CRM não emite a proposta, guarda a versão da equipa (linhas únicas
 * e mensais, custos e margem) e a referência do documento emitido noutro programa. Os custos e as margens só vêm a quem
 * tem a área «Propostas» ou «Catálogo de produtos» (`seesCosts`).
 */
export type ProposalStatus = "DRAFT" | "READY" | "SENT" | "ACCEPTED" | "REJECTED";
export type ProposalLineBilling = "ONE_OFF" | "MONTHLY";

/** Custo e margem (sem IVA); `marginPct` é null quando o valor é zero. Só com `seesCosts`. */
export interface ProposalCosts {
  cost?: number;
  margin?: number;
  marginPct?: number | null;
}

export interface ProposalLine {
  id: string;
  position: number;
  productId: string | null;
  sku: string | null;
  description: string;
  billing: ProposalLineBilling;
  quantity: number;
  unitPrice: number;
  discountPct: number;
  vatRate: number;
  /** Sem IVA, já com o desconto. */
  lineTotal: number;
  vatAmount: number;
  note: string | null;
  /** Só com `seesCosts`. */
  unitCost?: number;
  lineCost?: number;
  margin?: number;
  marginPct?: number | null;
}

export interface ProposalAmounts extends ProposalCosts {
  subtotal: number;
  vatTotal: number;
  total: number;
}

interface ProposalBase {
  id: string;
  number: number;
  code: string;
  title: string;
  status: ProposalStatus;
  companyId: string | null;
  company: { id: string; name: string; taxId: string | null } | null;
  contactId: string | null;
  contact: { id: string; name: string; email: string | null } | null;
  dealId: string | null;
  deal: { id: string; title: string } | null;
  assigneeId: string | null;
  assignee: { id: string; name: string } | null;
  /** AAAA-MM-DD. */
  validUntil: string | null;
  termMonths: number | null;
  externalReference: string | null;
  notes: string | null;
  /** Pagamentos únicos e mensalidades, separados. */
  oneOff: ProposalAmounts;
  monthly: ProposalAmounts;
  /** Com a duração: únicos + mensais × meses (sem IVA). */
  contract: ({ termMonths: number; subtotal: number } & ProposalCosts) | null;
  seesCosts: boolean;
  preparedAt: string | null;
  sentAt: string | null;
  acceptedAt: string | null;
  rejectedAt: string | null;
  rejectReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProposalSummary extends ProposalBase {
  lineCount: number;
}

export interface Proposal extends ProposalBase {
  createdBy: { id: string; name: string } | null;
  lines: ProposalLine[];
}

// Fase 9d — tarefas recorrentes (docs/plano-fase-9-extras.md).
export type RecurrenceFrequency = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
/** Quando nasce a tarefa seguinte: quando a anterior fecha, ou no calendário (com antecedência). */
export type RecurrenceMode = "AFTER_CLOSE" | "ON_SCHEDULE";
/** Parada = alguém a parou; terminada = chegou à data final ou ao n.º de vezes. */
export type RecurrenceStatus = "ACTIVE" | "STOPPED" | "FINISHED";

/** O que se escolhe ao configurar (`PUT /tasks/:id/recurrence`). `endDate` = AAAA-MM-DD. */
export interface TaskRecurrenceInput {
  frequency: RecurrenceFrequency;
  interval: number;
  mode: RecurrenceMode;
  leadDays?: number;
  endDate?: string | null;
  maxOccurrences?: number | null;
}

/** A série, como vem dentro de uma tarefa (`endDate` como instante ISO, meia-noite UTC). */
export interface TaskRecurrenceRef {
  id: string;
  frequency: RecurrenceFrequency;
  interval: number;
  mode: RecurrenceMode;
  leadDays: number;
  endDate: string | null;
  maxOccurrences: number | null;
  status: RecurrenceStatus;
  /** Quantas tarefas a série criou (o n.º da última). */
  occurrences: number;
  nextDueAt: string | null;
}

/** A série, nas respostas da API da repetição (`endDate` = AAAA-MM-DD). */
export interface TaskRecurrence extends TaskRecurrenceRef {
  /** «Repete-se todos os meses, no calendário (7 dias antes), até 31/12/2027». */
  summary: string;
  createdAt: string;
}

/** Linha da lista das séries (`GET /task-recurrences`). */
export interface TaskRecurrenceRow extends TaskRecurrence {
  latestTask: { id: string; title: string; dueDate: string | null; status: TaskStatus; occurrence: number | null; assignee: { id: string; name: string } } | null;
}

// Checklists (Fase 9e, docs/plano-fase-9-extras.md).

/** Modelo da checklist de um tipo (`GET/PUT /work-item-types/:id/checklist`). */
export interface ChecklistTemplate {
  typeId: string;
  /** Portão: as tarefas do tipo só se concluem com todos os itens marcados. */
  required: boolean;
  items: Array<{ id: string; label: string }>;
}

export interface TaskChecklistItem {
  id: string;
  label: string;
  sortOrder: number;
  /** Veio do modelo do tipo (com o portão não se apaga). */
  fromTemplate: boolean;
  checkedAt: string | null;
  checkedBy: { id: string; name: string } | null;
}

/** Checklist de uma tarefa (`/tasks/:id/checklist`). */
export interface TaskChecklist {
  taskId: string;
  /** O tipo da tarefa tem checklist obrigatória. */
  required: boolean;
  items: TaskChecklistItem[];
}

// ---- Entrada por email (Fase 9f) ----

export type EmailIntakeTarget = "SERVICE_CASE" | "LEAD" | "TASK" | "SERVICE_REQUEST";
export type EmailIntakeStatus = "PROCESSING" | "CREATED" | "REPLY" | "FAILED";

/** Regra: as condições preenchidas têm de servir todas; a primeira regra ativa que serve ganha. */
export interface EmailIntakeRule {
  id: string;
  name: string;
  active: boolean;
  position: number;
  accountId: string | null;
  account: { id: string; email: string } | null;
  recipient: string | null;
  subjectContains: string | null;
  knownSendersOnly: boolean;
  target: EmailIntakeTarget;
  taskTypeId: string | null;
  taskType: { id: string; name: string } | null;
  assigneeId: string;
  assignee: { id: string; name: string; active: boolean };
}

export interface EmailIntakeRuleInput {
  name: string;
  active?: boolean;
  accountId?: string | null;
  recipient?: string | null;
  subjectContains?: string | null;
  knownSendersOnly?: boolean;
  target: EmailIntakeTarget;
  taskTypeId?: string | null;
  assigneeId: string;
}

/** Uma mensagem recebida tratada: o que criou, a ficha a que se juntou, ou porque falhou. */
export interface EmailIntakeLogEntry {
  id: string;
  status: EmailIntakeStatus;
  error: string | null;
  createdAt: string;
  message: { id: string; subject: string | null; fromAddress: string; fromName: string | null; sentAt: string };
  rule: { id: string; name: string; target: EmailIntakeTarget } | null;
  workItem: { id: string; title: string; typeId: string } | null;
  lead: { id: string; name: string } | null;
  actor: { id: string; name: string };
}

/** Um email de uma ficha: o que a criou (ORIGIN) ou uma resposta que se juntou (REPLY). */
export interface EmailIntakeMessage {
  intakeId: string;
  kind: "ORIGIN" | "REPLY";
  id: string;
  fromAddress: string;
  fromName: string | null;
  toAddresses: string[];
  subject: string | null;
  textBody: string | null;
  sentAt: string;
  /** Conteúdo apagado (Fase 10c2). */
  redactedAt: string | null;
  attachments: Array<{ id: string; filename: string; mimeType: string; size: number }>;
}

// ---------------------------------------------------------------------------------------------- cobranças (9g)

export type ReceivableStatus = "OPEN" | "SETTLED";
export type CollectionEntryKind = "CONTACT" | "PROMISE";
export type CollectionChannel = "TELEFONE" | "EMAIL" | "WHATSAPP" | "PRESENCIAL" | "CARTA";
export type PromiseState = "PENDING" | "KEPT" | "BROKEN";

/** Documento em dívida (Fase 9g): os dados vêm do programa de faturação; o cliente, o responsável e as observações são do CRM. */
export interface Receivable {
  id: string;
  provider: string;
  externalId: string;
  documentNumber: string;
  /** AAAA-MM-DD. */
  issueDate: string | null;
  dueDate: string;
  total: number;
  openAmount: number;
  customerName: string | null;
  customerTaxId: string | null;
  reference: string | null;
  company: { id: string; name: string } | null;
  contact: { id: string; name: string } | null;
  order: { id: string; number: number } | null;
  status: ReceivableStatus;
  settledAt: string | null;
  assignee: { id: string; name: string } | null;
  notes: string | null;
  overdue: boolean;
  daysOverdue: number;
  /** A promessa mais recente. */
  promise: { promisedDate: string; promisedAmount: number; openAmountAtEntry: number; state: PromiseState } | null;
  lastContactAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface CollectionEntry {
  id: string;
  kind: CollectionEntryKind;
  channel: CollectionChannel | null;
  summary: string | null;
  promisedDate: string | null;
  promisedAmount: number | null;
  openAmountAtEntry: number;
  state: PromiseState | null;
  user: { id: string; name: string } | null;
  createdAt: string;
}

export interface ReceivableDetail extends Receivable {
  entries: CollectionEntry[];
}

export interface ReceivableSummary {
  openAmount: number;
  openCount: number;
  overdueAmount: number;
  overdueCount: number;
  notDueAmount: number;
  brokenPromises: number;
}

export interface ReceivableSync {
  id: string;
  provider: string;
  status: "RUNNING" | "OK" | "FAILED";
  trigger: string;
  requestedBy: { id: string; name: string } | null;
  startedAt: string;
  finishedAt: string | null;
  programAsOf: string | null;
  source: string | null;
  error: string | null;
  documents: number;
  created: number;
  settled: number;
  reopened: number;
  ignored: number;
}

// ---------------------------------------------------------------------------------------------- aprovações (9h)

export type ApprovalEntity = "PROPOSAL" | "ORDER";
export type ApprovalStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";

/** Uma condição da regra que o registo cumpre (a margem sem números para quem não vê custos). */
export interface ApprovalReason {
  kind: "amount" | "margin" | "field";
  text: string;
}

export interface ApprovalPolicy {
  entityType: ApprovalEntity;
  amountAbove: number | null;
  /** Só nas propostas. */
  marginBelow: number | null;
  flagField: { id: string; label: string } | null;
  selfApproval: boolean;
}

export interface ApprovalRequest {
  id: string;
  entityType: ApprovalEntity;
  entity: {
    id: string;
    code: string;
    title: string | null;
    status: string;
    company: { id: string; name: string } | null;
    contact: { id: string; name: string } | null;
  } | null;
  status: ApprovalStatus;
  reasons: ApprovalReason[];
  amount: number;
  /** Só para quem vê custos. */
  marginPct?: number | null;
  requestNote: string | null;
  requestedBy: { id: string; name: string } | null;
  requestedAt: string;
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  decisionNote: string | null;
  /** O registo ainda é o que foi pedido (nos pendentes e aprovados; null nos outros). */
  current: boolean | null;
  canDecide: boolean;
  canCancel: boolean;
}

/** O estado da aprovação de uma proposta ou encomenda, para a ficha. */
export interface ApprovalCheck {
  enabled: boolean;
  needed: boolean;
  reasons: ApprovalReason[];
  amount: number;
  marginPct?: number | null;
  approved: boolean;
  latest: ApprovalRequest | null;
  canRequest: boolean;
}

// ── Listas de preços (Fase 9i) ──────────────────────────────────────────────────────────────────────────────────

export interface PriceList {
  id: string;
  name: string;
  active: boolean;
  notes: string | null;
  itemCount: number;
  companyCount: number;
  createdAt: string;
  updatedAt: string;
}

/** Regra de uma lista: um produto (preço fixo OU desconto) ou uma categoria (desconto). */
export interface PriceListItem {
  id: string;
  priceListId: string;
  kind: "product" | "category";
  product: { id: string; sku: string; name: string; salePrice: number | null; active: boolean; categoryId: string | null } | null;
  category: { id: string; name: string; active: boolean } | null;
  fixedPrice: number | null;
  discountPct: number | null;
  createdAt: string;
  updatedAt: string;
}

export type PriceSourceKind = "product_price" | "product_discount" | "category_discount";

/** O preço de um produto para um cliente: o da lista dele ou o de venda (`source` null). `unitPrice` null = sob consulta. */
export interface PriceQuote {
  unitPrice: number | null;
  discountPct: number;
  source: { priceListId: string; priceListName: string; kind: PriceSourceKind } | null;
  /** «preço da lista «Revendedores»»… */
  text: string | null;
}

export interface PriceListCompany {
  id: string;
  name: string;
  taxId: string | null;
  city: string | null;
}

// ── Devoluções de clientes (Fase 9j1) ───────────────────────────────────────────────────────────────────────────

export type CustomerReturnStatus = "REQUESTED" | "RECEIVED" | "CANCELLED";

/** O pedido da nota de crédito da devolução (na fila da faturação). */
export interface CustomerReturnCredit {
  id: string;
  status: "PENDING" | "SENDING" | "WAITING" | "UNKNOWN" | "ISSUED" | "FAILED";
  documentNumber: string | null;
  lastError: string | null;
  issuedAt: string | null;
}

export interface CustomerReturnOrder {
  id: string;
  code: string;
  status: string;
  customer: string | null;
  company: { id: string; name: string } | null;
  contact: { id: string; name: string } | null;
}

export interface CustomerReturnSummary {
  id: string;
  code: string;
  status: CustomerReturnStatus;
  reason: string;
  order: CustomerReturnOrder;
  lineCount: number;
  quantity: number;
  requestedAt: string;
  receivedAt: string | null;
  cancelledAt: string | null;
  credit: CustomerReturnCredit | null;
  createdAt: string;
}

export interface CustomerReturnLine {
  id: string;
  orderLineId: string;
  productId: string | null;
  sku: string | null;
  description: string;
  quantity: number;
  /** Volta ao stock: decide-se na receção (null até lá). */
  restock: boolean | null;
  /** O que já seguiu para o fornecedor (Fase 9j2) e em que devoluções. */
  supplierQuantity: number;
  supplierReturns: Array<{ id: string; code: string; status: SupplierReturnStatus; quantity: number; outcome: SupplierReturnOutcome | null }>;
  unitPrice: number;
  discountPct: number;
  vatRate: number;
}

export interface CustomerReturn {
  id: string;
  code: string;
  status: CustomerReturnStatus;
  reason: string;
  notes: string | null;
  order: CustomerReturnOrder & { companyId: string | null; contactId: string | null; invoice: { status: string; documentNumber: string | null } | null };
  lines: CustomerReturnLine[];
  requestedAt: string;
  receivedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  credit: CustomerReturnCredit | null;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------------------------------------------
// Devoluções ao fornecedor (Fase 9j2, docs/plano-fase-9-extras.md)

export type SupplierReturnStatus = "OPEN" | "SENT" | "CLOSED" | "CANCELLED";
export type SupplierReturnKind = "RETURN" | "REPAIR";
/** Trocado, reparado e recusado e devolvido voltam ao stock. */
export type SupplierReturnOutcome = "CREDITED" | "REPLACED" | "REPAIRED" | "REJECTED" | "WRITTEN_OFF";

export interface SupplierReturnSummary {
  id: string;
  code: string;
  kind: SupplierReturnKind;
  status: SupplierReturnStatus;
  reason: string;
  rmaNumber: string | null;
  supplier: { id: string; name: string };
  lineCount: number;
  quantity: number;
  sentAt: string | null;
  closedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
}

export interface SupplierReturnLine {
  id: string;
  productId: string;
  sku: string;
  description: string;
  quantity: number;
  /** De onde vem: o stock (null) ou uma devolução de cliente. */
  customerReturn: { id: string; code: string; lineId: string } | null;
  /** O disponível (stock − reservado), nas linhas do stock de uma devolução aberta. */
  available: number | null;
  outcome: SupplierReturnOutcome | null;
}

export interface SupplierReturn {
  id: string;
  code: string;
  kind: SupplierReturnKind;
  status: SupplierReturnStatus;
  reason: string;
  rmaNumber: string | null;
  notes: string | null;
  supplierDocument: string | null;
  supplier: { id: string; name: string };
  lines: SupplierReturnLine[];
  sentAt: string | null;
  closedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------------------------- notificações (10a)

export type NotificationType = "TASK_ASSIGNED" | "TASK_REMINDER" | "APPROVAL_REQUESTED" | "APPROVAL_DECIDED" | "AUTOMATION" | "LEAVE_REQUESTED" | "LEAVE_DECIDED" | "TIMECLOCK_CORRECTION_REQUESTED" | "TIMECLOCK_CORRECTION_DECIDED" | "TIMECLOCK_MISSING_OUT" | "SERVICE_REQUEST_REPLY" | "SERVICE_REQUEST_QUEUED";

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  body: string | null;
  /** Caminho na aplicação. */
  link: string | null;
  entityType: string | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationPreference {
  type: NotificationType;
  label: string;
  description: string;
  inApp: boolean;
  email: boolean;
}

/** O que cada papel vê numa área (Fase 10b1): os seus registos, os da equipa, ou todos. */
export type ReadScope = "OWN" | "TEAM" | "ALL";
export type ReadArea = "leads" | "deals" | "workItems";
/** Filtro «As minhas» / «Da minha equipa» nas tarefas, assistências e agenda (Fase 10b2). */
export type AssignedTo = "ME" | "TEAM";

// ---------------------------------------------------------------------------------------------------------------------
// Férias e ausências (Fase 10d1)

export type LeaveUnit = "WORKING_DAYS" | "CALENDAR_DAYS";
export type LeaveStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
/** Fecho do ano (Fase 10d3): CARRY_OUT sai do ano fechado, CARRY_IN entra no seguinte, EXPIRE caduca. */
export type LeaveLedgerKind = "GRANT" | "ADJUST" | "USE" | "RETURN" | "CARRY_OUT" | "CARRY_IN" | "EXPIRE";
export type LeaveScope = "mine" | "team" | "all";

export interface LeaveType {
  id: string;
  name: string;
  color: string;
  unit: LeaveUnit;
  requiresApproval: boolean;
  deductsBalance: boolean;
  /** Reservado (doença): quem vê pela equipa vê só que a pessoa está ausente. */
  sensitive: boolean;
  active: boolean;
  sortOrder: number;
}

export interface LeavePerson {
  id: string;
  name: string;
}

export interface LeaveRequest {
  id: string;
  user: LeavePerson;
  /** `null`: tipo reservado, visto por quem não é a pessoa nem a gestão. */
  type: Pick<LeaveType, "id" | "name" | "color" | "unit" | "sensitive" | "deductsBalance"> | null;
  /** AAAA-MM-DD. */
  startDate: string;
  endDate: string;
  /** Começa à tarde (só a tarde do primeiro dia). */
  startHalf: boolean;
  /** Acaba de manhã (só a manhã do último dia). */
  endHalf: boolean;
  days: number;
  status: LeaveStatus;
  note: string | null;
  decisionNote: string | null;
  createdBy: LeavePerson | null;
  decidedBy: LeavePerson | null;
  decidedAt: string | null;
  cancelledBy: LeavePerson | null;
  cancelledAt: string | null;
  createdAt: string;
  canDecide: boolean;
  canCancel: boolean;
}

export interface LeavePreview {
  days: number;
  year: number;
  deductsBalance: boolean;
  requiresApproval: boolean;
  balance: number;
  pending: number;
  /** Já sem os transportados que caducam antes do pedido. */
  available: number;
  /** Os dias transportados que caducam antes do pedido (Fase 10d3). */
  expiring: { days: number; on: string } | null;
  allowNegative: boolean;
}

export interface LeaveBalanceRow {
  user: LeavePerson & { active: boolean };
  /** `null`: ainda sem o direito do ano. */
  granted: number | null;
  /** Data de admissão (Fase 10d3). */
  hiredOn: string | null;
  /** O que o diálogo «Atribuir os dias» propõe: o primeiro ano pela admissão, senão os dias da política. */
  proposedGrant: number;
  adjusted: number;
  used: number;
  /** Transportados do ano anterior, passados para o seguinte e caducados (Fase 10d3). */
  carriedIn: number;
  carriedOut: number;
  expired: number;
  /** Transportados ainda por gozar que vão caducar. */
  expiring: { days: number; on: string } | null;
  pending: number;
  balance: number;
  available: number;
}

/** Fecho do ano (Fase 10d3). */
export interface LeaveYearClosePreview {
  year: number;
  canClose: boolean;
  carryOverMaxDays: number | null;
  /** Até quando se gozam os transportados (AAAA-MM-DD); `null` = não caducam. */
  carryOverUntil: string | null;
  rows: Array<{ user: LeavePerson & { active: boolean }; balance: number; pending: number; carry: number; lapse: number }>;
}

export interface LeaveYearCloseResult {
  year: number;
  closed: number;
  carried: number;
  expired: number;
  skipped: Array<{ id: string; name: string; pending: number }>;
}

export interface LeaveBalances {
  year: number;
  annualDays: number;
  rows: LeaveBalanceRow[];
}

export interface LeaveLedgerEntry {
  id: string;
  kind: LeaveLedgerKind;
  days: number;
  note: string | null;
  /** Só nos transportes (CARRY_IN): até quando se gozam. */
  expiresOn: string | null;
  createdBy: LeavePerson | null;
  createdAt: string;
  request: { id: string; startDate: string; endDate: string } | null;
}

export interface Holiday {
  id: string;
  date: string;
  name: string;
  kind: "NATIONAL" | "COMPANY";
}

export interface LeavePolicy {
  annualDays: number;
  allowNegative: boolean;
  /** Máximo de pessoas da mesma equipa ausentes no mesmo dia útil, verificado ao aprovar (Fase 10d2); `null` = sem limite. */
  maxAbsentPerTeam: number | null;
  /** Fecho do ano (Fase 10d3): máximo transportado (`null` = todos; 0 = nenhum) e o prazo no ano seguinte (MM-DD; `null` = não caducam). */
  carryOverMaxDays: number | null;
  carryOverUntil: string | null;
  /** Primeiro ano: dias por mês completo desde a admissão, até ao máximo. */
  firstYearDaysPerMonth: number;
  firstYearMaxDays: number;
}

/** Calendário da equipa (Fase 10d2). */
export interface LeaveCalendar {
  from: string;
  to: string;
  people: Array<{ id: string; name: string; managerId: string | null }>;
  holidays: Array<{ date: string; name: string }>;
  absences: Array<{
    id: string;
    userId: string;
    /** `null`: um tipo reservado que quem lê não vê (aparece como «Ausência»). */
    type: { name: string; color: string } | null;
    startDate: string;
    endDate: string;
    startHalf: boolean;
    endHalf: boolean;
    days: number;
    status: "PENDING" | "APPROVED";
  }>;
  limit: number | null;
  /** Dias úteis em que uma equipa (o mesmo responsável direto) passa o limite. */
  crowded: Array<{ day: string; managerId: string; userIds: string[] }>;
}

/** Colegas da mesma equipa ausentes no período de um pedido (Fase 10d2). */
export interface LeaveOverlaps {
  limit: number | null;
  items: LeaveRequest[];
}

/** Um período aprovado de ausência, sem o tipo (o aviso ao marcar trabalho, Fase 10d2). */
export interface AbsencePeriod {
  startDate: string;
  endDate: string;
  startHalf: boolean;
  endHalf: boolean;
}

// ------------------------------------------------------------------------------------------------- ponto (Fase 10e1)

/** Os registos do ponto. `MISSING_OUT`: saída por registar (marca de um turno esquecido, não é uma hora de saída). */
export type ClockKind = "IN" | "BREAK_START" | "BREAK_END" | "OUT" | "MISSING_OUT";
export type ClockPunchKind = Exclude<ClockKind, "MISSING_OUT">;
export type ClockState = "OFF" | "WORKING" | "BREAK";
export type ClockSource = "WEB" | "CORRECTION" | "SYSTEM" | "KIOSK";
export type ClockCorrectionStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
export type ClockScope = "mine" | "team" | "all";

export interface ClockPolicy {
  /** Um turno aberto há mais horas é um esquecimento. */
  maxShiftHours: number;
  /** Até quantos dias para trás a própria pessoa pede correções; `null` = sem limite. */
  correctionMaxDays: number | null;
}

export interface ClockStatus {
  state: ClockState;
  /** O último registo do turno aberto. */
  since: string | null;
  shiftStart: string | null;
  /** O turno aberto passou do máximo (só se pode entrar: marca a saída por registar). */
  forgotten: boolean;
  today: { day: string; workedMinutes: number; breakMinutes: number };
  allowed: ClockPunchKind[];
  /** Há quem possa decidir as minhas correções. */
  hasDeciders: boolean;
  policy: ClockPolicy;
}

export interface ClockEntry {
  id: string;
  kind: ClockKind;
  at: string;
  source: ClockSource;
  createdBy: { id: string; name: string } | null;
  /** O quiosque onde foi registado (só na origem `KIOSK`, Fase 10e3). */
  kiosk: { id: string; name: string } | null;
  /** Substituído por uma correção aprovada (já não conta). */
  replacedByCorrectionId: string | null;
  pendingCorrectionId: string | null;
}

export interface ClockDay {
  day: string;
  firstIn: string | null;
  lastOut: string | null;
  workedMinutes: number;
  breakMinutes: number;
  shifts: number;
  open: boolean;
  missingOut: boolean;
  pendingCorrections: number;
  entries: ClockEntry[];
  /** Fase 10e2: o horário do dia, o previsto, o saldo (null sem saldo) e as ocorrências. */
  schedule: ClockScheduleRef | null;
  expectedMinutes: number | null;
  balanceMinutes: number | null;
  occurrences: ClockOccurrence[];
}

/** Horários do ponto (Fase 10e2). */
export type ClockScheduleKind = "FIXED" | "FLEXIBLE" | "EXEMPT";

export interface ClockScheduleRef {
  id: string;
  name: string;
  kind: ClockScheduleKind;
}

export type ClockOccurrence =
  | { kind: "HOLIDAY"; label: string }
  | { kind: "LEAVE"; label: string; half: boolean }
  | { kind: "NO_RECORD" }
  | { kind: "MISSING_OUT" }
  | { kind: "LATE"; minutes: number }
  | { kind: "EARLY_LEAVE"; minutes: number };

export interface ClockScheduleDay {
  weekday: number;
  start: string | null;
  end: string | null;
  breakMinutes: number;
  expectedMinutes: number;
}

export interface ClockSchedule extends ClockScheduleRef {
  toleranceMinutes: number;
  active: boolean;
  /** Já atribuído: o tipo e os dias não mudam. */
  inUse: boolean;
  days: ClockScheduleDay[];
}

export interface ClockSchedulePerson {
  user: { id: string; name: string };
  schedule: ClockScheduleRef | null;
  next: { startsOn: string; schedule: ClockScheduleRef } | null;
}

export interface ClockScheduleAssignment {
  id: string;
  startsOn: string;
  schedule: ClockScheduleRef;
  createdBy: { id: string; name: string };
  createdAt: string;
}

export interface ClockSummaryRow {
  user: { id: string; name: string; active: boolean };
  schedule: ClockScheduleRef | null;
  expectedMinutes: number;
  workedMinutes: number;
  balanceMinutes: number;
  noRecordDays: number;
  missingOutDays: number;
  pendingCorrections: number;
}

export interface ClockDays {
  user: { id: string; name: string };
  from: string;
  to: string;
  days: ClockDay[];
  totalWorkedMinutes: number;
  /** Fase 10e2. */
  totalExpectedMinutes: number;
  totalBalanceMinutes: number;
  noRecordDays: number;
  missingOutDays: number;
  schedule: ClockScheduleRef | null;
  pendingCorrections: number;
  /** Quem lê é a própria pessoa (pede correções). */
  canRequest: boolean;
  /** Quem lê decide as correções desta pessoa (corrige diretamente). */
  canCorrect: boolean;
}

export interface ClockCorrection {
  id: string;
  user: { id: string; name: string };
  /** Acrescentar, mudar (ou indicar a saída) ou tirar. */
  form: "ADD" | "CHANGE" | "REMOVE";
  replacesEntry: { id: string; kind: ClockKind; at: string } | null;
  newKind: ClockPunchKind | null;
  newAt: string | null;
  /** O dia (Lisboa) da hora nova, ou do registo substituído. */
  day: string;
  reason: string;
  status: ClockCorrectionStatus;
  requestedBy: { id: string; name: string };
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  decisionNote: string | null;
  cancelledAt: string | null;
  createdAt: string;
  canDecide: boolean;
  canCancel: boolean;
}

export interface ClockPerson {
  id: string;
  name: string;
  active: boolean;
}

// ------------------------------------------------------------------------------------------------- quiosque do ponto (Fase 10e3)

export type ClockPinState = "OK" | "LOCKED" | "BLOCKED";

/** O estado de um PIN (nunca o PIN nem o resumo). */
export interface ClockPinInfo {
  setAt: string;
  failedAttempts: number;
  state: ClockPinState;
  /** Até quando está bloqueado (só no bloqueio temporário). */
  lockedUntil: string | null;
}

export interface MyClockPin {
  pin: ClockPinInfo | null;
  /** Os quiosques ativos onde estou. */
  kiosks: Array<{ id: string; name: string }>;
}

export interface ClockKiosk {
  id: string;
  name: string;
  active: boolean;
  lastSeenAt: string | null;
  tokenIssuedAt: string;
  createdAt: string;
  members: Array<{ id: string; name: string; active: boolean }>;
}

/** Ao criar ou ao pedir um código novo: o código só vem aqui. */
export interface ClockKioskWithToken {
  kiosk: ClockKiosk;
  token: string;
}

export interface ClockPinRow {
  user: { id: string; name: string };
  pin: ClockPinInfo | null;
}

/** No ecrã do quiosque. */
export interface KioskInfo {
  id: string;
  name: string;
  now: string;
}

export interface KioskPersonStatus {
  person: { id: string; name: string };
  state: ClockState;
  since: string | null;
  forgotten: boolean;
  shiftStart: string | null;
  workedTodayMinutes: number;
  allowed: ClockPunchKind[];
}

export interface KioskPunchResult {
  kind: ClockPunchKind;
  label: string;
  at: string;
  status: KioskPersonStatus;
}

// ---------------------------------------------------------------------------------------------- chat (10f1)

export type ChatChannelKind = "PUBLIC" | "PRIVATE" | "DIRECT";
export type ChatMemberRole = "MANAGER" | "MEMBER";

export interface ChatPerson {
  id: string;
  name: string;
  active: boolean;
}

/** O que quem pede pode fazer na conversa. */
export interface ChatCan {
  read: boolean;
  post: boolean;
  join: boolean;
  leave: boolean;
  manage: boolean;
}

export interface ChatConversation {
  id: string;
  kind: ChatChannelKind;
  /** Os canais têm nome; as diretas não (o nome são as outras pessoas, em `people`). */
  name: string | null;
  description: string | null;
  archivedAt: string | null;
  createdAt: string;
  lastMessageAt: string;
  memberCount: number;
  /** Só nas diretas: as outras pessoas. */
  people: ChatPerson[] | null;
  /** O meu papel (`null` se não estou: um canal público). */
  role: ChatMemberRole | null;
  lastReadSeq: number;
  unread: number;
  lastMessage: { author: ChatPerson; preview: string | null; at: string; deleted: boolean; attachments: number } | null;
  /** O registo do CRM ligado (Fase 10f2); sem acesso ao negócio, só o tipo (`id` e `name` a `null`). */
  link: ChatLink | null;
  can: ChatCan;
}

export interface ChatLink {
  type: "COMPANY" | "DEAL";
  id: string | null;
  name: string | null;
}

/** Um ficheiro do chat (Fase 10f2). `image`: tem miniatura (PNG, JPEG, GIF, WebP). */
export interface ChatAttachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  image: boolean;
}

export interface ChatPublicChannel {
  id: string;
  name: string;
  description: string | null;
  memberCount: number;
  joined: boolean;
}

export interface ChatMessage {
  id: string;
  seq: number;
  channelId: string;
  author: ChatPerson;
  /** Vazio numa apagada. */
  body: string;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  deletedByModeration: boolean;
  /** Só nas minhas (acertar a mensagem mostrada ao enviar). */
  clientMessageId: string | null;
  /** Fase 10f2 (vazios numa apagada). */
  attachments: ChatAttachment[];
  mentions: ChatPerson[];
  can: { edit: boolean; delete: boolean };
}

export interface ChatMessagesPage {
  items: ChatMessage[];
  hasOlder: boolean;
  hasNewer: boolean;
  /** A minha última lida, antes de abrir (a linha «Novas mensagens»). */
  lastReadSeq: number;
}

export interface ChatMemberRow {
  user: ChatPerson;
  role: ChatMemberRole;
  joinedAt: string;
}

// --- Mapas (Fase 10g1, docs/plano-fase-10-modulos-adicionais.md) ---

export type MapLocationStatus = "PENDING" | "FOUND" | "NOT_FOUND" | "FAILED";
export type MapAccuracy = "EXACT" | "STREET" | "POSTCODE" | "LOCALITY" | "REGION";
export type MapLocationSource = "GEOCODER" | "MANUAL";
export type MapGeocoder = "NONE" | "NOMINATIM_PUBLIC" | "NOMINATIM_OWN";
export type MapPendingProblem = "PENDING" | "NOT_FOUND" | "FAILED" | "IMPRECISE";

export interface MapConfig {
  /** Com {z}, {x} e {y}; null se o das definições não servir. */
  tileUrl: string | null;
  tileProblem: string | null;
  /** Junta-se a «© OpenStreetMap» (texto, nunca HTML). */
  tileAttribution: string | null;
  geocoder: MapGeocoder;
  geocoderReady: boolean;
  geocoderProblem: string | null;
  /** O módulo das assistências está ligado (o filtro «Com assistências em aberto»). */
  serviceCases: boolean;
  /** As distâncias da rota do dia (Fase 10g2). */
  router: MapRouter;
  /** O OSRM escolhido não serve (as distâncias ficam em linha reta). */
  routerProblem: string | null;
  /** Há sede nas definições (a partida por omissão da rota). */
  hasRouteBase: boolean;
}

export type MapRouter = "NONE" | "OSRM_PUBLIC" | "OSRM_OWN";
export type MapRouteOrder = "TIME" | "SHORTEST";
export type MapRouteStart = "BASE" | "FIRST" | "HERE";

export interface MapLocationView {
  status: MapLocationStatus;
  latitude: number | null;
  longitude: number | null;
  accuracy: MapAccuracy | null;
  source: MapLocationSource | null;
  provider: string | null;
  setBy: { id: string; name: string } | null;
  locatedAt: string | null;
  attempts: number;
  nextAttemptAt: string | null;
}

export interface CompanyMapLocation {
  companyId: string;
  name: string;
  hasAddress: boolean;
  location: MapLocationView | null;
}

export interface MapPoint {
  companyId: string;
  name: string;
  status: CompanyStatus;
  address: string | null;
  postalCode: string | null;
  city: string | null;
  latitude: number;
  longitude: number;
  accuracy: MapAccuracy | null;
  source: MapLocationSource | null;
}

export interface MapCluster {
  latitude: number;
  longitude: number;
  count: number;
}

export interface MapCompaniesResponse {
  clusters: MapCluster[];
  points: MapPoint[];
  total: number;
  /** Havia mais quadrículas do que as devolvidas: aproximar. */
  truncated: boolean;
}

export interface MapPendingItem {
  id: string;
  companyId: string;
  name: string;
  address: string | null;
  postalCode: string | null;
  city: string | null;
  country: string | null;
  status: MapLocationStatus;
  accuracy: MapAccuracy | null;
  latitude: number | null;
  longitude: number | null;
  attempts: number;
  updatedAt: string;
}

/** Rota do dia (Fase 10g2): uma tarefa numa paragem. */
export interface MapRouteItem {
  id: string;
  title: string;
  typeId: string;
  typeName: string;
  status: TaskStatus;
  /** O início marcado, senão o prazo. */
  at: string;
  end: string | null;
  /** Tem hora marcada (senão é o prazo). */
  scheduled: boolean;
}

export interface MapRouteCompany {
  id: string;
  name: string;
  address: string | null;
  postalCode: string | null;
  city: string | null;
}

/** Um troço: metros e segundos (sem duração em linha reta). */
export interface MapRouteLeg {
  meters: number;
  seconds: number | null;
}

export interface MapRouteStop {
  latitude: number;
  longitude: number;
  company: MapRouteCompany;
  accuracy: MapAccuracy | null;
  source: MapLocationSource | null;
  items: MapRouteItem[];
  /** O troço até esta paragem (nenhum na primeira, quando é a partida). */
  leg: MapRouteLeg | null;
}

export interface MapRouteResponse {
  user: { id: string; name: string };
  date: string;
  order: MapRouteOrder;
  start: MapRouteStart;
  roundTrip: boolean;
  /** OSRM_PUBLIC, OSRM_OWN ou STRAIGHT (em linha reta). */
  provider: "OSRM_PUBLIC" | "OSRM_OWN" | "STRAIGHT";
  origin: { latitude: number; longitude: number } | null;
  stops: MapRouteStop[];
  /** O regresso ao ponto de partida. */
  back: MapRouteLeg | null;
  totals: MapRouteLeg;
  /** O caminho pelas estradas, em [latitude, longitude]; vazio em linha reta. */
  geometry: Array<[number, number]>;
  /** As ligações do Google Maps (partidas em troços de 9 paragens intermédias). */
  links: string[];
  /** «Ausente neste dia (Férias)», só para quem vê as ausências da pessoa. */
  absence: string | null;
  warnings: string[];
  noCompany: MapRouteItem[];
  noPosition: Array<{ company: MapRouteCompany; items: MapRouteItem[] }>;
}

// ---- Atendimento (Fase 10h1) ----

/** Por onde o pedido entrou (Fase 10h2: WhatsApp, telefone, formulário do site e balcão). */
export type ServiceChannel = "EMAIL" | "WHATSAPP" | "PHONE" | "FORM" | "COUNTER";
/** Por onde se responde: email ou WhatsApp (sem nenhum, só notas). */
export type ServiceReplyChannel = "EMAIL" | "WHATSAPP";
/** O envio de uma resposta por WhatsApp (o n8n confirma). */
export type ServiceDelivery = "PENDING" | "SENT" | "FAILED";
export type ServiceMessageKind = "INBOUND" | "OUTBOUND" | "NOTE";
/** De quem se está à espera: de nós (US) ou do cliente (CUSTOMER). */
export type ServiceAwaiting = "US" | "CUSTOMER";
/**
 * Os separadores da caixa: em aberto (todos, à espera de nós, à espera do cliente, por atribuir, em atraso), resolvidos
 * e fechados.
 */
export type ServiceRequestView = "OPEN" | "WAITING_US" | "WAITING_CUSTOMER" | "QUEUED" | "OVERDUE" | "DONE" | "CANCELLED";

/** «Atribuição dos pedidos novos» (Fase 10h3). */
export type ServiceAssignmentMode = "RECEIVER" | "ROUND_ROBIN" | "QUEUE";

/** Uma etiqueta dos pedidos (Fase 10h3). */
export interface ServiceTag {
  id: string;
  name: string;
  /** Uma das cores das configurações (slate, red, … rose). */
  color: string;
  active: boolean;
}

export interface ServiceTagDetail extends ServiceTag {
  /** Em quantos pedidos está. */
  requests: number;
}

/** Alguém da equipa do atendimento (Fase 10h3). */
export interface ServiceAgent {
  id: string;
  name: string;
  email: string;
  active: boolean;
  /** Quando a rotativa lhe deu o último pedido. */
  lastAssignedAt: string | null;
  addedAt: string;
}

export interface ServiceRequestCounts {
  /** Os meus em aberto à espera de nós (sem os por atribuir). */
  waitingUs: number;
  /** Os por atribuir em aberto. */
  queued: number;
}

/** Um pedido de atendimento: um item de trabalho do tipo «Pedido de atendimento» com a conversa à parte. */
export interface ServiceRequest {
  /** O id do item de trabalho (estado, responsável e prioridade mudam-se pela API das tarefas). */
  id: string;
  number: number;
  /** AT-0001 */
  code: string;
  channel: ServiceChannel;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignee: { id: string; name: string };
  contact: { id: string; name: string; email: string | null; phone: string | null } | null;
  company: { id: string; name: string } | null;
  /** Quem escreveu (nulo depois de anonimizado). */
  customerName: string | null;
  /** O endereço do cliente no canal de resposta: o email, ou o número de WhatsApp. */
  customerAddress: string | null;
  /** O telefone do cliente, quando se sabe. */
  customerPhone: string | null;
  /** Por onde sai uma resposta; null = só notas (uma chamada perdida, um pedido ao balcão sem email). */
  replyChannel: ServiceReplyChannel | null;
  /** A caixa por onde o pedido entrou e por onde saem as respostas. */
  account: { id: string; email: string } | null;
  awaiting: ServiceAwaiting;
  firstResponseAt: string | null;
  lastMessageAt: string;
  createdAt: string;
  serviceCase: { id: string; code: string } | null;
  /** A lead e a encomenda em que se converteu (Fase 10h4); apagá-las desliga. */
  lead: { id: string; name: string } | null;
  order: { id: string; code: string } | null;
  /** Por atribuir desde (Fase 10h3); null = atribuído. */
  queuedAt: string | null;
  tags: ServiceTag[];
  /** Os prazos (Fase 10h3, as políticas de SLA): null com o módulo «SLA» desligado; sem política, `policy` vazio. */
  sla: ServiceCaseSla | null;
}

export interface ServiceRequestMessage {
  id: string;
  kind: ServiceMessageKind;
  channel: ServiceChannel;
  createdAt: string;
  /** Quem respondeu ou anotou (nulo nas mensagens do cliente). */
  author: { id: string; name: string } | null;
  /** O texto: as notas internas e as mensagens sem email (WhatsApp, formulário, chamadas, à mão). */
  body: string | null;
  /** O texto foi apagado (anonimização ou prazo de conservação). */
  redacted: boolean;
  /** O envio das nossas por WhatsApp; null nas outras. */
  delivery: { status: ServiceDelivery; error: string | null } | null;
  /** O email (recebido ou enviado); sem texto depois de anonimizado ou de passado o prazo de conservação. */
  email: {
    id: string;
    fromAddress: string;
    fromName: string | null;
    toAddresses: string[];
    subject: string | null;
    textBody: string | null;
    sentAt: string;
    redacted: boolean;
    attachments: Array<{ id: string; filename: string; mimeType: string; size: number }>;
  } | null;
}

export interface ServiceRequestReplyResult {
  message: ServiceRequestMessage;
  /** A resposta saiu mas o estado não mudou (uma regra ou uma checklist). */
  warning: string | null;
}

export interface ServiceRequestConvertResult {
  request: ServiceRequest;
  serviceCase: { id: string; code: string };
  warning: string | null;
}

/** Converter em lead e em encomenda (Fase 10h4). */
export interface ServiceRequestLeadResult {
  request: ServiceRequest;
  lead: { id: string; name: string };
  warning: string | null;
}

export interface ServiceRequestOrderResult {
  request: ServiceRequest;
  order: { id: string; code: string };
  warning: string | null;
}

/** Uma linha dos indicadores do atendimento, por canal ou por pessoa. */
export interface ServiceRequestIndicatorRow {
  received: number;
  resolved: number;
  /** Em aberto agora (não depende do período). */
  open: number;
  firstResponseMedianHours: number | null;
}

/**
 * Indicadores do atendimento (Fase 10h4) num período [from, to): os pedidos que quem lê vê na caixa. «open», os prazos
 * em risco e falhados são de agora; o resto, do período.
 */
export interface ServiceRequestIndicators {
  period: { from: string; to: string };
  received: number;
  resolved: number;
  closed: number;
  open: { total: number; waitingUs: number; waitingCustomer: number; queued: number };
  firstResponse: { averageHours: number | null; medianHours: number | null; count: number };
  resolution: { averageHours: number | null; medianHours: number | null };
  /** null com o módulo «SLA» desligado. */
  sla: { response: ServiceSlaMeasure; resolution: ServiceSlaMeasure; openAtRisk: number; openBreached: number } | null;
  conversions: { serviceCase: number; lead: number; order: number };
  byChannel: Array<ServiceRequestIndicatorRow & { channel: ServiceChannel }>;
  /** Pelo responsável atual. */
  byPerson: Array<ServiceRequestIndicatorRow & { user: { id: string; name: string } | null }>;
}
