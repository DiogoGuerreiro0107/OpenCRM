import { Role } from "@prisma/client";

/**
 * Permissões de ESCRITA (POST/PATCH/PUT/DELETE) por papel. A leitura é aberta a qualquer utilizador autenticado
 * (CRM interno), exceto onde um controller usar @Roles() explicitamente.
 *
 * Desde a Fase 0d (docs/plano-fase-0-fundacoes.md):
 *  - a ADMINISTRAÇÃO é fixa: `ADMIN_ONLY` (nunca configurável, para ninguém se dar acesso à gestão de utilizadores);
 *  - as restantes áreas são CONFIGURÁVEIS pelo Administrador; o que está aqui é a PREDEFINIÇÃO (sem configuração
 *    na base de dados, vale isto — igual ao que existia antes). Usar `@WriteArea("...")` nas rotas e o
 *    `PermissionsService` nos serviços, nunca as listas daqui diretamente.
 *  - invariantes: o Administrador está sempre em todas as áreas, salvo nas RESTRITAS; `LEITURA_APENAS` nunca escreve.
 *  - áreas restritas (Fase 10e1, privacidade acima do papel): dados pessoais dos colaboradores que o Administrador não
 *    vê só por ser Administrador. Não as tem por omissão; pode dar-se a área (fica na auditoria das permissões).
 */
const ADMIN: Role = "ADMINISTRADOR";
const COMERCIAL: Role = "COMERCIAL";
const TECNICO: Role = "TECNICO";
const BACKOFFICE: Role = "BACKOFFICE";
const FINANCEIRO: Role = "FINANCEIRO";

/** Configuração sensível (utilizadores, módulos, permissões, chaves, webhooks, auditoria...): só o Administrador. */
export const ADMIN_ONLY: Role[] = [ADMIN];

export interface WriteAreaDefinition {
  label: string;
  description: string;
  defaultRoles: Role[];
  /** Restrita: o Administrador não entra por regra (Fase 10e1). */
  restricted?: boolean;
}

export const WRITE_AREAS = {
  companies: {
    label: "Empresas",
    description: "Criar, alterar e eliminar empresas e preencher os seus campos personalizados.",
    defaultRoles: [ADMIN, COMERCIAL, BACKOFFICE, FINANCEIRO],
  },
  contacts: {
    label: "Contactos",
    description: "Criar, alterar e eliminar contactos e preencher os seus campos personalizados.",
    defaultRoles: [ADMIN, COMERCIAL, BACKOFFICE],
  },
  leads: {
    label: "Leads",
    description: "Criar, alterar, converter e eliminar leads e preencher os seus campos personalizados.",
    defaultRoles: [ADMIN, COMERCIAL, BACKOFFICE],
  },
  deals: {
    label: "Negócios",
    description: "Criar, mover e eliminar negócios e preencher os seus campos personalizados.",
    defaultRoles: [ADMIN, COMERCIAL, BACKOFFICE],
  },
  dailyWork: {
    label: "Trabalho do dia-a-dia",
    description: "Tarefas e notas na timeline.",
    defaultRoles: [ADMIN, COMERCIAL, TECNICO, BACKOFFICE, FINANCEIRO],
  },
  sendEmail: {
    label: "Enviar email",
    description: "Enviar emails a partir do CRM.",
    defaultRoles: [ADMIN, COMERCIAL, BACKOFFICE],
  },
  makeCall: {
    label: "Ligar (telefonia)",
    description: "Iniciar chamadas pela Zadarma.",
    defaultRoles: [ADMIN, COMERCIAL, TECNICO, BACKOFFICE],
  },
  emailTemplates: {
    label: "Modelos de email",
    description: "Criar, alterar e eliminar modelos de email.",
    defaultRoles: [ADMIN, BACKOFFICE],
  },
  catalog: {
    label: "Catálogo de produtos",
    description: "Criar e alterar produtos, preços, categorias e fornecedores dos produtos. Só quem tem esta área vê os preços de custo e as margens.",
    defaultRoles: [ADMIN, BACKOFFICE, FINANCEIRO],
  },
  stock: {
    label: "Movimentos de stock",
    description: "Lançar entradas, saídas, devoluções, stock inicial e acertos de contagem. Ver o stock é para todos.",
    defaultRoles: [ADMIN, BACKOFFICE],
  },
  orders: {
    label: "Encomendas",
    description: "Criar e alterar encomendas de clientes e as suas linhas, confirmar, marcar como enviadas ou entregues e cancelar. Ver as encomendas é para todos.",
    defaultRoles: [ADMIN, COMERCIAL, BACKOFFICE],
  },
  purchases: {
    label: "Compras a fornecedor",
    description: "Criar e alterar compras a fornecedores e as suas linhas, marcar como enviadas, registar receções (dão entrada no stock), fechar e cancelar. Ver as compras é para todos; os custos só com a área «Catálogo de produtos».",
    defaultRoles: [ADMIN, BACKOFFICE],
  },
  billing: {
    label: "Faturação",
    description: "Pedir a fatura de uma encomenda ao programa de faturação e repetir os pedidos em quarentena (Fase 7). Ver o estado dos pedidos é para todos.",
    defaultRoles: [ADMIN, BACKOFFICE, FINANCEIRO],
  },
  proposals: {
    label: "Propostas",
    description: "Criar e alterar propostas internas e as suas linhas, marcar como preparadas, enviadas, aceites ou rejeitadas. Ver as propostas é para todos; os custos e as margens só com esta área ou a «Catálogo de produtos».",
    defaultRoles: [ADMIN, COMERCIAL],
  },
  equipment: {
    label: "Equipamentos",
    description: "Criar, alterar, retirar e apagar as fichas dos equipamentos dos clientes (Fase 9a) e criá-las a partir de uma assistência. Ver os equipamentos é para todos.",
    defaultRoles: [ADMIN, COMERCIAL, TECNICO, BACKOFFICE],
  },
  contracts: {
    label: "Contratos",
    description: "Criar e alterar os contratos de impressão gerida e os seus equipamentos, fechar e reabrir períodos e marcá-los como faturados (Fase 9b). As leituras dos contadores usam a área «Equipamentos». Ver os contratos é para todos.",
    defaultRoles: [ADMIN, COMERCIAL, BACKOFFICE, FINANCEIRO],
  },
  collections: {
    label: "Cobranças",
    description: "Atribuir o responsável e ligar ao cliente os documentos em dívida, registar contactos e promessas de pagamento e atualizar as dívidas a partir do programa de faturação (Fase 9g). Ver as cobranças é para todos.",
    defaultRoles: [ADMIN, BACKOFFICE, FINANCEIRO],
  },
  approvals: {
    label: "Aprovações",
    description: "Aprovar ou recusar os pedidos de aprovação das propostas e encomendas e configurar as regras que os pedem (Fase 9h). Pedir a aprovação é de quem escreve nas propostas ou nas encomendas; ver os pedidos é para todos.",
    defaultRoles: [ADMIN],
  },
  returns: {
    label: "Devoluções de clientes",
    description: "Criar devoluções de clientes, alterar o motivo e as observações, receber (o que volta ao stock dá entrada) e cancelar (Fase 9j1). Pedir a nota de crédito é da área «Faturação». Ver as devoluções é para todos.",
    defaultRoles: [ADMIN, BACKOFFICE],
  },
  priceLists: {
    label: "Listas de preços",
    description: "Criar e alterar as listas de preços (preços fixos e descontos por produto ou categoria) e escolher a lista de cada cliente (Fase 9i). Ver as listas é para todos.",
    defaultRoles: [ADMIN, BACKOFFICE, FINANCEIRO],
  },
  leave: {
    label: "Férias: gestão",
    description: "Configurar as férias e ausências (tipos, feriados, dias por ano), atribuir e acertar os saldos, registar ausências em nome de outra pessoa, cancelar qualquer pedido e ver as ausências de todos (Fase 10d1). Pedir as próprias ausências é de todos; aprovar é de quem está acima na hierarquia.",
    defaultRoles: [ADMIN, BACKOFFICE],
  },
  timeclock: {
    label: "Ponto: gestão",
    description: "Ver os registos do ponto de todos, decidir as correções de qualquer pessoa, corrigir em nome de outra pessoa e configurar o ponto (Fase 10e1). Registar o próprio ponto e pedir correções é de todos; ver e decidir os da equipa é de quem está acima na hierarquia. Área restrita: o Administrador não a tem por omissão.",
    defaultRoles: [BACKOFFICE],
    restricted: true,
  },
  chat: {
    label: "Chat: moderação",
    description: "Nos canais públicos do chat: apagar qualquer mensagem, mudar o nome e a descrição e arquivar (Fase 10f1). Conversar, criar canais e mensagens diretas é de todos; os canais privados e as mensagens diretas só os membros os veem, nem quem modera.",
    defaultRoles: [ADMIN],
  },
} satisfies Record<string, WriteAreaDefinition>;

export type WriteArea = keyof typeof WRITE_AREAS;

export const WRITE_AREA_KEYS = Object.keys(WRITE_AREAS) as WriteArea[];

export const isWriteArea = (value: unknown): value is WriteArea =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(WRITE_AREAS, value);
