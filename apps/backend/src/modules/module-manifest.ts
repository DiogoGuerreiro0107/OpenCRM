import type { SettingField } from "../extensions/settings";

/**
 * Módulos OPCIONAIS do CRM. O "núcleo" (utilizadores, empresas, contactos, timeline, tarefas, campos
 * personalizados, dashboard, definições) está sempre ativo e não aparece aqui.
 *
 * Este ficheiro é a fonte de verdade de QUE módulos existem; a base de dados (`ModuleSetting`) só guarda SE estão
 * ativos. Módulo sem linha na base = `defaultEnabled`. Ver docs/plano-fase-0-fundacoes.md.
 */
export type ModuleId = "leads" | "deals" | "email" | "zadarma" | "automations" | "assistencias" | "produtos" | "stock" | "encomendas" | "compras" | "faturacao" | "propostas" | "equipamentos" | "contratos" | "sla" | "recorrentes" | "checklists" | "entrada-email" | "cobrancas" | "aprovacoes" | "listas-precos" | "devolucoes" | "devolucoes-fornecedor" | "ferias" | "ponto" | "chat" | "mapas" | "atendimento";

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
    id: "sla",
    label: "SLA (prazos)",
    description:
      "Prazos de resposta e de resolução das assistências e dos pedidos de atendimento por prioridade (políticas de SLA, também por contrato): estado «a cumprir / em risco / falhado» na ficha e na lista, gatilhos das automações para avisar e escalar, e o cumprimento nos indicadores. Sem nenhuma política criada, nada muda.",
    dependsOn: ["assistencias"],
    defaultEnabled: true,
    permissions: ["data:dailyWork:write", "jobs:schedule"],
    settings: [
      {
        key: "workDays",
        label: "Dias de trabalho",
        description: "Os dias que contam nas políticas com «só o horário de trabalho». Vale para as assistências novas e para as que mudarem de prioridade.",
        type: "select",
        required: true,
        options: [
          { value: "mon-fri", label: "Segunda a sexta" },
          { value: "mon-sat", label: "Segunda a sábado" },
          { value: "all", label: "Todos os dias" },
        ],
        default: "mon-fri",
      },
      {
        key: "workStart",
        label: "Início do dia de trabalho",
        description: "Hora (fuso da empresa) a partir da qual o tempo conta.",
        type: "select",
        required: true,
        options: [
          { value: "06:00", label: "06:00" },
          { value: "06:30", label: "06:30" },
          { value: "07:00", label: "07:00" },
          { value: "07:30", label: "07:30" },
          { value: "08:00", label: "08:00" },
          { value: "08:30", label: "08:30" },
          { value: "09:00", label: "09:00" },
          { value: "09:30", label: "09:30" },
          { value: "10:00", label: "10:00" },
          { value: "10:30", label: "10:30" },
          { value: "11:00", label: "11:00" },
          { value: "11:30", label: "11:30" },
          { value: "12:00", label: "12:00" },
        ],
        default: "09:00",
      },
      {
        key: "workEnd",
        label: "Fim do dia de trabalho",
        description: "Hora (fuso da empresa) a partir da qual o tempo deixa de contar.",
        type: "select",
        required: true,
        options: [
          { value: "13:00", label: "13:00" },
          { value: "13:30", label: "13:30" },
          { value: "14:00", label: "14:00" },
          { value: "14:30", label: "14:30" },
          { value: "15:00", label: "15:00" },
          { value: "15:30", label: "15:30" },
          { value: "16:00", label: "16:00" },
          { value: "16:30", label: "16:30" },
          { value: "17:00", label: "17:00" },
          { value: "17:30", label: "17:30" },
          { value: "18:00", label: "18:00" },
          { value: "18:30", label: "18:30" },
          { value: "19:00", label: "19:00" },
          { value: "19:30", label: "19:30" },
          { value: "20:00", label: "20:00" },
          { value: "20:30", label: "20:30" },
          { value: "21:00", label: "21:00" },
          { value: "21:30", label: "21:30" },
          { value: "22:00", label: "22:00" },
          { value: "22:30", label: "22:30" },
          { value: "23:00", label: "23:00" },
        ],
        default: "18:00",
      },
      {
        key: "riskPercent",
        label: "Em risco a partir de",
        description: "Parte do prazo já gasta a partir da qual a assistência fica «em risco» (e o gatilho «SLA em risco» dispara).",
        type: "select",
        required: true,
        options: [
          { value: "50", label: "50 % do prazo" },
          { value: "60", label: "60 % do prazo" },
          { value: "70", label: "70 % do prazo" },
          { value: "75", label: "75 % do prazo" },
          { value: "80", label: "80 % do prazo" },
          { value: "90", label: "90 % do prazo" },
        ],
        default: "75",
      },
    ],
  },
  {
    id: "recorrentes",
    label: "Tarefas recorrentes",
    description:
      "Tarefas que se repetem (diárias, semanais, mensais ou anuais, a cada N): a seguinte nasce quando a anterior fecha ou no calendário, com antecedência, copiando a anterior. Para visitas de manutenção, renovações e rotinas. Sem nenhuma série, nada muda.",
    dependsOn: [],
    defaultEnabled: true,
    permissions: ["data:dailyWork:write", "jobs:schedule"],
  },
  {
    id: "checklists",
    label: "Checklists",
    description:
      "Lista de verificação por tipo de tarefa, copiada para cada tarefa nova desse tipo; os itens marcam-se com quem e quando. Opcionalmente, o tipo não deixa concluir as tarefas sem a checklist completa. Sem nenhum modelo, nada muda.",
    dependsOn: [],
    defaultEnabled: true,
    permissions: ["data:dailyWork:write"],
  },
  {
    id: "entrada-email",
    label: "Entrada por email",
    description:
      "Regras que transformam um email recebido numa assistência, numa lead ou numa tarefa, ligada ao contacto do remetente, com o email e os anexos na ficha; as respostas juntam-se à mesma ficha. Sem nenhuma regra, nada muda.",
    dependsOn: ["email"],
    defaultEnabled: true,
    permissions: ["data:dailyWork:write", "data:leads:write"],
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
        key: "simulationReceivables",
        label: "Dívidas na simulação",
        description: "Só no programa simulado: os documentos em aberto que o programa «tem», para as cobranças.",
        type: "select",
        options: [
          { value: "debts", label: "Com dívidas (atrasos, pagamentos em parte e um documento antigo)" },
          { value: "paid", label: "Tudo pago" },
        ],
        default: "debts",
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
        key: "filesCreditNotes",
        label: "O programa lê notas de crédito",
        description:
          "Só no programa por ficheiros: liga quando o programa já distingue o tipo do documento (kind = CREDIT_NOTE, com a fatura em relatedDocument). Desligado, as notas de crédito das devoluções não saem: um programa preparado só para faturas emitiria uma fatura.",
        type: "boolean",
        default: false,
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
      {
        key: "filesReceivablesFolder",
        label: "Pasta das dívidas",
        description: "Só no programa por ficheiros: subpasta onde o programa deixa os documentos em aberto, para as cobranças (o CRM lê o ficheiro mais recente, sem o mover).",
        type: "text",
        default: "dividas",
        maxLength: 200,
      },
    ],
  },
  {
    id: "cobrancas",
    label: "Cobranças",
    description:
      "Documentos em dívida vindos do programa de faturação (que regista os recebimentos), com o vencimento e os dias de atraso; responsável, registo dos contactos e das promessas de pagamento; tarefas de cobrança automáticas quando uma fatura passa do prazo ou uma promessa falha.",
    dependsOn: ["faturacao"],
    // Depende da faturação, desligada por omissão.
    defaultEnabled: false,
    permissions: ["data:collections:write", "data:dailyWork:write", "jobs:schedule"],
  },
  {
    id: "aprovacoes",
    label: "Aprovações",
    description:
      "Aprovação das propostas e encomendas que passam um valor, ficam abaixo de uma margem ou têm um campo sim/não (que pode ser calculado por fórmula) a sim: a proposta pede a aprovação ao ser preparada e só se envia (a encomenda só se confirma) com ela; se mudar depois, pede-se outra vez.",
    // Funciona com as propostas e/ou as encomendas; cada tipo só pede aprovação com o seu módulo ligado.
    dependsOn: [],
    // Muda o fluxo das propostas e encomendas: liga-se quando se quiser.
    defaultEnabled: false,
    permissions: ["data:approvals:write", "data:proposals:write", "data:orders:write", "webhooks:emit"],
  },
  {
    id: "listas-precos",
    label: "Listas de preços",
    description:
      "Preços por cliente ou grupo de clientes: preço fixo ou desconto por produto e desconto por categoria. Ao escolher o produto numa linha de uma proposta ou encomenda, o preço e o desconto vêm da lista do cliente (e ficam gravados na linha).",
    dependsOn: ["produtos"],
    // Muda os preços das linhas novas: liga-se quando houver listas.
    defaultEnabled: false,
    permissions: ["data:priceLists:write"],
  },
  {
    id: "devolucoes",
    label: "Devoluções de clientes",
    description:
      "Devoluções sobre o que foi enviado a um cliente: as linhas e as quantidades, o motivo, a receção (o que volta ao stock e o que não volta) e, com a faturação ligada e a fatura emitida, o pedido da nota de crédito ao programa de faturação.",
    dependsOn: ["encomendas"],
    // Mexe no stock e pede notas de crédito: liga-se quando for preciso.
    defaultEnabled: false,
    permissions: ["data:returns:write", "data:stock:write", "data:billing:write", "webhooks:emit"],
  },
  {
    id: "devolucoes-fornecedor",
    label: "Devoluções ao fornecedor",
    description:
      "Devoluções e reparações no fornecedor (RMA): o que segue, do stock ou das devoluções de clientes que não voltaram ao stock, o envio (tira do stock) e o que o fornecedor fez a cada linha (o que volta dá entrada no stock).",
    dependsOn: ["compras"],
    // Mexe no stock: liga-se quando for preciso.
    defaultEnabled: false,
    permissions: ["data:purchases:write", "data:stock:write", "webhooks:emit"],
  },
  {
    id: "ferias",
    label: "Férias e ausências",
    description:
      "Pedidos de férias e outras ausências (com meio-dia), aprovados por quem está acima na hierarquia, com o saldo de cada pessoa como livro de movimentos (direito do ano, acertos, gozos), os tipos de ausência e os feriados da empresa.",
    dependsOn: [],
    // Precisa de ser configurado (feriados, dias por ano) e guarda dados pessoais dos colaboradores.
    defaultEnabled: false,
    permissions: ["data:leave:write", "jobs:schedule"],
  },
  {
    id: "ponto",
    label: "Marcação de ponto",
    description:
      "Entradas, saídas e pausas de cada pessoa com a hora do servidor (sem biometria nem localização), as saídas esquecidas marcadas sem inventar horas e as correções pedidas e aprovadas pela hierarquia. Os registos nunca se apagam.",
    dependsOn: [],
    // Guarda dados pessoais dos colaboradores (e tem regras legais a validar): liga-se quando for preciso.
    defaultEnabled: false,
    permissions: ["data:timeclock:write", "jobs:schedule"],
  },
  {
    id: "chat",
    label: "Chat",
    description:
      "Conversa interna entre colaboradores: canais públicos e privados e mensagens diretas, com as não lidas e a atualização ao vivo, anexos, menções e canais ligados às empresas e aos negócios. Ninguém lê uma conversa de que não é membro, nem o Administrador; a moderação só chega aos canais públicos.",
    dependsOn: [],
    // Guarda as conversas dos colaboradores: liga-se quando for preciso.
    defaultEnabled: false,
    // Fase 10f2: a limpeza dos anexos por enviar.
    permissions: ["data:chat:write", "jobs:schedule"],
  },
  {
    id: "mapas",
    label: "Mapas e rotas",
    description:
      "As empresas no mapa pela morada, com a precisão de cada posição e a correção à mão, a lista das que estão por localizar e o cartão «Mapa» na ficha. A rota do dia: as visitas de uma pessoa por ordem, com a distância, a duração e a ligação para o Google Maps. A localização automática usa um Nominatim e as rotas um OSRM (os públicos só para testes; em produção, os próprios).",
    dependsOn: [],
    // Pode enviar as moradas dos clientes a um serviço de fora: liga-se quando se escolher o fornecedor.
    defaultEnabled: false,
    permissions: ["net:egress:configured", "jobs:schedule"],
    settings: [
      {
        key: "geocoder",
        label: "Localização das moradas",
        description:
          "Só à mão: nenhuma morada sai da rede. Nominatim público: as moradas vão para a OSM Foundation, ao ritmo de 4 por minuto (só para testes). Nominatim próprio: o servidor auto-alojado.",
        type: "select",
        required: true,
        options: [
          { value: "NONE", label: "Só à mão" },
          { value: "NOMINATIM_PUBLIC", label: "Nominatim público (só para testes)" },
          { value: "NOMINATIM_OWN", label: "Nominatim próprio (auto-alojado)" },
        ],
        default: "NONE",
      },
      {
        key: "nominatimUrl",
        label: "Endereço do Nominatim próprio",
        description: "Por exemplo http://nominatim:8080. Só se usa com o Nominatim próprio.",
        type: "text",
        maxLength: 300,
      },
      {
        key: "defaultCountry",
        label: "País por omissão",
        description: "Para as empresas sem país na morada.",
        type: "text",
        maxLength: 80,
        default: "Portugal",
      },
      {
        key: "tileUrl",
        label: "Endereço dos mosaicos",
        description: "Com {z}, {x} e {y}. Os da OSM servem para pouco uso; em produção, mosaicos próprios.",
        type: "text",
        maxLength: 300,
        default: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      },
      {
        key: "tileAttribution",
        label: "Atribuição dos mosaicos",
        description: "Junta-se a «© OpenStreetMap», que aparece sempre no mapa.",
        type: "text",
        maxLength: 200,
      },
      {
        key: "router",
        label: "Distâncias da rota do dia",
        description:
          "Em linha reta: nada sai da rede e não há duração. OSRM público: as coordenadas das paragens (nunca as moradas) vão para o servidor de demonstração do OSRM, 1 pedido por segundo (só para testes). OSRM próprio: o servidor auto-alojado.",
        type: "select",
        required: true,
        options: [
          { value: "NONE", label: "Em linha reta" },
          { value: "OSRM_PUBLIC", label: "OSRM público (só para testes)" },
          { value: "OSRM_OWN", label: "OSRM próprio (auto-alojado)" },
        ],
        default: "NONE",
      },
      {
        key: "osrmUrl",
        label: "Endereço do OSRM próprio",
        description: "Por exemplo http://osrm:5000. Só se usa com o OSRM próprio.",
        type: "text",
        maxLength: 300,
      },
      {
        key: "routeBase",
        label: "Sede (partida da rota)",
        description: "Latitude e longitude, por exemplo 38.7223, -9.1393. Vazia: a rota começa na primeira visita.",
        type: "text",
        maxLength: 60,
      },
    ],
  },
  {
    id: "atendimento",
    label: "Atendimento",
    description:
      "A caixa dos pedidos dos clientes, com a conversa: os emails que uma regra da entrada por email manda para o atendimento, as mensagens de WhatsApp (pelo n8n com o WAHA, pela API pública), o formulário do site, as chamadas perdidas e os pedidos registados à mão (telefone, balcão). As respostas do cliente juntam-se sozinhas; responde-se por email ou WhatsApp a partir do CRM, com notas internas, modelos e a conversão em assistência.",
    dependsOn: ["entrada-email"],
    // Envia emails aos clientes em nome da empresa: liga-se quando se quiser usar.
    defaultEnabled: false,
    permissions: ["data:dailyWork:write", "net:egress:configured", "webhooks:emit"],
    settings: [
      {
        key: "missedCalls",
        label: "Chamadas perdidas criam pedidos",
        description: "Cada chamada recebida e não atendida (da Zadarma) abre um pedido, ou junta-se ao pedido em aberto do mesmo número.",
        type: "boolean",
        default: false,
      },
      {
        key: "missedCallsAssignee",
        label: "Responsável dos pedidos das chamadas perdidas",
        description: "Quem fica com os pedidos novos das chamadas perdidas.",
        type: "user",
      },
      {
        key: "assignment",
        label: "Atribuição dos pedidos novos",
        description:
          "Para os pedidos que entram sozinhos (email, WhatsApp, formulário, chamadas perdidas). A equipa do atendimento escolhe-se em Configurações › Atendimento.",
        type: "select",
        required: true,
        options: [
          { value: "RECEIVER", label: "A quem os recebe (a regra, a chave da API ou as chamadas perdidas)" },
          { value: "ROUND_ROBIN", label: "Rotativa pela equipa (salta quem está ausente hoje)" },
          { value: "QUEUE", label: "Ficam por atribuir (a equipa é avisada e pega neles)" },
        ],
        default: "RECEIVER",
      },
    ],
  },
];

export const MODULE_IDS = MODULE_MANIFESTS.map((m) => m.id);

export const isModuleId = (value: string): value is ModuleId => (MODULE_IDS as string[]).includes(value);

export const manifestOf = (id: ModuleId) => MODULE_MANIFESTS.find((m) => m.id === id)!;
