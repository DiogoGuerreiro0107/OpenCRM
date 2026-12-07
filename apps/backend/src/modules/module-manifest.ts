import type { SettingField } from "../extensions/settings";

/**
 * Módulos OPCIONAIS do CRM. O "núcleo" (utilizadores, empresas, contactos, timeline, tarefas, campos
 * personalizados, dashboard, definições) está sempre ativo e não aparece aqui.
 *
 * Este ficheiro é a fonte de verdade de QUE módulos existem; a base de dados (`ModuleSetting`) só guarda SE estão
 * ativos. Módulo sem linha na base = `defaultEnabled`. Ver docs/plano-fase-0-fundacoes.md.
 */
export type ModuleId = "leads" | "deals" | "email" | "zadarma" | "automations" | "assistencias" | "produtos" | "stock" | "encomendas" | "compras" | "faturacao" | "propostas" | "equipamentos" | "contratos";

export interface ModuleManifest {
  id: ModuleId;
  label: string;
  description: string;
  /** Módulos que têm de estar ativos para este funcionar. */
  dependsOn: ModuleId[];
  /** Estado quando não há nenhuma definição guardada. Tudo ativo, para não mudar o comportamento de quem já usa. */
  defaultEnabled: boolean;
  /**
   * O que o módulo declara precisar, como qualquer extensão (Fase E1.1; vocabulário em extensions/permissions.ts).
   * Declaração para o Administrador ler, não uma barreira: o código do módulo corre no backend.
   */
  permissions: string[];
  /** Definições da extensão (Fase E1.3; formato em extensions/settings.ts). */
  settings?: SettingField[];
}

export const MODULE_MANIFESTS: ModuleManifest[] = [
  {
    id: "leads",
    label: "Leads",
    description: "Contactos de potenciais clientes e a sua conversão em empresa, contacto e negócio.",
    dependsOn: [],
    defaultEnabled: true,
    permissions: ["data:leads:write", "data:companies:write", "data:contacts:write", "webhooks:emit"],
    settings: [
      {
        key: "mode",
        label: "Tipo de leads",
        description: "Só muda o que se pode criar; as leads que já existem ficam como estão.",
        type: "select",
        required: true,
        options: [
          { value: "BOTH", label: "Empresas e pessoas" },
          { value: "COMPANY", label: "Só empresas" },
          { value: "PERSON", label: "Só pessoas" },
        ],
        default: "BOTH",
      },
    ],
  },
  {
    id: "deals",
    label: "Funis e negócios",
    description: "Funis de vendas (Kanban), fases e negócios. Sem este módulo a conversão de leads não cria negócios.",
    dependsOn: [],
    defaultEnabled: true,
    permissions: ["data:deals:write", "webhooks:emit"],
  },
  {
    id: "email",
    label: "Email",
    description: "Caixa de email integrada (IMAP/SMTP), associação a contactos e modelos de email.",
    dependsOn: [],
    defaultEnabled: true,
    permissions: ["data:sendEmail:write", "data:emailTemplates:write", "net:egress:configured", "secrets:own"],
  },
  {
    id: "zadarma",
    label: "Telefonia (Zadarma)",
    description: "Chamadas com um clique e histórico de chamadas e gravações.",
    dependsOn: [],
    defaultEnabled: true,
    permissions: ["data:makeCall:write", "net:egress:api.zadarma.com", "secrets:own", "jobs:schedule"],
    settings: [
      { key: "apiKey", label: "API key", description: "Em my.zadarma.com → Definições → API.", type: "text", required: true, maxLength: 200 },
      { key: "apiSecret", label: "API secret", type: "secret", required: true, maxLength: 200 },
      {
        key: "callerExtension",
        label: "Extensão que liga",
        description: "A extensão ou o número que toca primeiro nas chamadas com um clique (ex.: 100).",
        type: "text",
        maxLength: 50,
      },
      { key: "active", label: "Conta ativa", description: "Desligada, não liga nem sincroniza as chamadas.", type: "boolean", default: true },
    ],
  },
  {
    id: "automations",
    label: "Automações",
    description:
      "Regras «quando… então…» sobre negócios, tarefas e leads: mover, criar tarefas, atribuir, webhooks. Inclui a tarefa de primeiro contacto das leads novas: desligar o módulo desliga-a também.",
    dependsOn: [],
    defaultEnabled: true,
    permissions: ["data:deals:write", "data:dailyWork:write", "net:egress:configured", "webhooks:emit", "jobs:schedule"],
  },
  {
    id: "assistencias",
    label: "Assistências",
    description:
      "Pedidos de reparação e suporte técnico: equipamento, problema, diagnóstico e resolução, sobre as tarefas do tipo «Assistência» (passos, agenda e automações).",
    dependsOn: [],
    defaultEnabled: true,
    permissions: ["data:dailyWork:write"],
  },
  {
    id: "produtos",
    label: "Produtos",
    description: "Catálogo de produtos: referência, preço, IVA, categorias e fornecedores (com a referência e o preço de custo de cada um).",
    dependsOn: [],
    defaultEnabled: true,
    permissions: ["data:catalog:write"],
  },
  {
    id: "stock",
    label: "Stock",
    description: "Stock dos produtos como registo de movimentos (entradas, saídas, devoluções, acertos de contagem), com alertas de stock mínimo e negativo.",
    dependsOn: ["produtos"],
    defaultEnabled: true,
    permissions: ["data:stock:write"],
  },
  {
    id: "encomendas",
    label: "Encomendas",
    description: "Encomendas de clientes: linhas de produtos, totais indicativos e estados (rascunho, confirmada, enviada, entregue, cancelada).",
    dependsOn: ["produtos"],
    defaultEnabled: true,
    permissions: ["data:orders:write", "data:companies:write", "data:contacts:write", "webhooks:emit"],
  },
  {
    id: "propostas",
    label: "Propostas internas",
    description:
      "Versão interna das propostas aos clientes: linhas de pagamento único e mensais (renting, contratos), custos e margem, estado (rascunho, preparada, enviada, aceite, rejeitada) e a referência do documento emitido noutro programa. Documento interno, sem valor comercial ou fiscal.",
    dependsOn: [],
    defaultEnabled: true,
    permissions: ["data:proposals:write", "webhooks:emit"],
  },
  {
    id: "equipamentos",
    label: "Equipamentos",
    description:
      "Ficha dos equipamentos dos clientes (marca, modelo, n.º de série, compra e garantia) com o histórico das assistências. Com «Assistências» também ligado, cada assistência liga-se ao equipamento e a garantia vem da data.",
    dependsOn: [],
    defaultEnabled: true,
    permissions: ["data:equipment:write"],
  },
  {
    id: "contratos",
    label: "Contratos e contadores",
    description:
      "Contratos de impressão gerida: equipamentos cobertos, renda e páginas incluídas por período, preço das páginas a mais. As leituras dos contadores dão as páginas de cada período; fecha-se o período (o excedente a faturar) e marca-se como faturado. A leitura em falta é um gatilho das automações.",
    dependsOn: ["equipamentos"],
    defaultEnabled: true,
    permissions: ["data:contracts:write", "data:equipment:write"],
  },
  {
    id: "compras",
    label: "Compras a fornecedor",
    description:
      "Compras aos fornecedores: linhas de produtos com o custo do catálogo, receção (também em parte) que dá entrada no stock e serve as encomendas à espera, e sugestões do que comprar para as encomendas.",
    dependsOn: ["produtos", "stock"],
    defaultEnabled: true,
    permissions: ["data:purchases:write"],
  },
  {
    id: "faturacao",
    label: "Faturação",
    description:
      "Pedir a fatura das encomendas ao programa de faturação (o CRM nunca emite documentos): fila de saída que não perde pedidos nem cria duas faturas, quarentena dos recusados e o número do documento emitido. Compara também o stock do CRM com o do programa, sem nunca corrigir.",
    dependsOn: ["encomendas"],
    // Nada acontece até alguém escolher o programa e pedir faturas: desligado por omissão.
    defaultEnabled: false,
    permissions: ["data:billing:write", "data:orders:write", "webhooks:emit", "jobs:schedule"],
    settings: [
      {
        key: "provider",
        label: "Programa de faturação",
        description: "Para onde vão os pedidos. O simulado não fala com nenhum programa: serve para experimentar.",
        type: "select",
        required: true,
        options: [
          { value: "simulado", label: "Simulado (para experimentar)" },
          { value: "ficheiros", label: "Ficheiros (pasta partilhada)" },
        ],
        default: "simulado",
      },
      {
        key: "simulation",
        label: "Comportamento da simulação",
        description: "Só no programa simulado: o que acontece aos pedidos.",
        type: "select",
        options: [
          { value: "issue", label: "Emite a fatura" },
          { value: "reject", label: "Recusa (erro definitivo)" },
          { value: "no-response", label: "Não responde (mas emite)" },
          { value: "async", label: "Aceita e confirma depois" },
        ],
        default: "issue",
      },
      {
        key: "simulationStock",
        label: "Stock na simulação",
        description: "Só no programa simulado: o stock que o programa «tem», para a comparação do stock.",
        type: "select",
        options: [
          { value: "differences", label: "O do CRM com algumas diferenças (para ver o relatório)" },
          { value: "same", label: "Igual ao do CRM" },
        ],
        default: "differences",
      },
      {
        key: "filesFormat",
        label: "Formato dos ficheiros",
        description: "Só no programa por ficheiros: como saem os pedidos.",
        type: "select",
        options: [
          { value: "json", label: "JSON (um documento por ficheiro)" },
          { value: "csv", label: "CSV (uma linha por artigo, separado por «;»)" },
        ],
        default: "json",
      },
      {
        key: "filesExportFolder",
        label: "Pasta de saída",
        description: "Só no programa por ficheiros: subpasta da pasta da faturação do servidor onde o CRM deixa os pedidos.",
        type: "text",
        default: "saida",
        maxLength: 200,
      },
      {
        key: "filesImportFolder",
        label: "Pasta de entrada",
        description: "Só no programa por ficheiros: subpasta onde o programa deixa as confirmações (número ou motivo da recusa).",
        type: "text",
        default: "entrada",
        maxLength: 200,
      },
      {
        key: "filesStockFolder",
        label: "Pasta do stock",
        description: "Só no programa por ficheiros: subpasta onde o programa deixa o stock (o CRM lê o ficheiro mais recente, sem o mover).",
        type: "text",
        default: "stock",
        maxLength: 200,
      },
    ],
  },
];

export const MODULE_IDS = MODULE_MANIFESTS.map((m) => m.id);

export const isModuleId = (value: string): value is ModuleId => (MODULE_IDS as string[]).includes(value);

export const manifestOf = (id: ModuleId) => MODULE_MANIFESTS.find((m) => m.id === id)!;
