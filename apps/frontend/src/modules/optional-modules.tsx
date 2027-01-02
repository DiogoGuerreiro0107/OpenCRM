import { lazy } from "react";
import { BadgeCheck, Headphones, Map as MapIcon, BadgePercent, Clock, FileSignature, MessagesSquare, PackageX, Undo2, FileText, Gauge, HandCoins, Timer, Inbox, KanbanSquare, Mail, Package, PackageCheck, Phone, Printer, Receipt, Repeat, Scale, ShoppingCart, Tags, TreePalm, Truck, UserPlus, Wrench, Zap } from "lucide-react";
import { ADMIN_ONLY } from "@/lib/permissions";
import type { FrontendModule, RecordPanelProps } from "./types";
import { ChatUnreadBadge } from "@/pages/chat/ChatUnreadBadge";
import { ChatRealtime } from "@/pages/chat/ChatRealtime";
import { ServiceRequestsBadge } from "@/pages/service-requests/ServiceRequestsBadge";

/**
 * Contribuições dos módulos opcionais atuais (Fase 2c). Cada módulo novo (assistências, encomendas, férias...)
 * acrescenta aqui o seu, ou um ficheiro próprio que o registo junta, sem mexer no menu, nas rotas nem nas fichas.
 */

export const leadsModule: FrontendModule = {
  id: "leads",
  nav: [{ id: "leads:leads", label: "Leads", icon: UserPlus, to: "/leads", section: "main", order: 10 }],
  routes: [{ path: "/leads", page: lazy(() => import("@/pages/leads/LeadsListPage").then((m) => ({ default: m.LeadsListPage }))) }],
  agendaSources: [
    { id: "LEAD_NEXT_ACTION", label: "Próxima ação das leads", open: lazy(() => import("@/pages/agenda/openers").then((m) => ({ default: m.LeadOpener }))) },
  ],
};

export const dealsModule: FrontendModule = {
  id: "deals",
  nav: [{ id: "deals:pipelines", label: "Funis", icon: KanbanSquare, to: "/funis", section: "main", order: 20 }],
  routes: [{ path: "/funis", page: lazy(() => import("@/pages/deals/DealsBoardPage").then((m) => ({ default: m.DealsBoardPage }))) }],
};

export const emailModule: FrontendModule = {
  id: "email",
  nav: [
    { id: "email:inbox", label: "Email", icon: Mail, to: "/email", section: "main", order: 40 },
    { id: "email:templates", label: "Templates de Email", icon: FileText, to: "/configuracoes/templates-email", section: "settings", order: 20, writeArea: "emailTemplates" },
  ],
  routes: [
    { path: "/email", page: lazy(() => import("@/pages/email/EmailInboxPage").then((m) => ({ default: m.EmailInboxPage }))) },
    { path: "/configuracoes/templates-email", writeArea: "emailTemplates", page: lazy(() => import("@/pages/settings/EmailTemplatesSettingsPage").then((m) => ({ default: m.EmailTemplatesSettingsPage }))) },
  ],
  recordPanels: [
    {
      id: "email:messages",
      title: "Email",
      entities: ["company", "contact"],
      order: 10,
      component: lazy(() =>
        import("@/components/email/EmailSection").then((m) => ({
          default: ({ companyId, contactId, email }: RecordPanelProps) => (
            <m.EmailSection companyId={companyId} contactId={contactId} defaultTo={contactId ? (email ?? undefined) : undefined} />
          ),
        })),
      ),
    },
  ],
};

export const zadarmaModule: FrontendModule = {
  id: "zadarma",
  // As credenciais são definições da extensão (Fase E1.3), na página genérica.
  nav: [{ id: "zadarma:settings", label: "Zadarma", icon: Phone, to: "/configuracoes/extensoes/zadarma", section: "settings", order: 50, roles: ADMIN_ONLY }],
  routes: [],
  recordPanels: [
    {
      id: "zadarma:calls",
      title: "Chamadas",
      entities: ["company", "contact"],
      order: 20,
      component: lazy(() =>
        import("@/components/CallHistorySection").then((m) => ({
          default: ({ companyId, contactId }: RecordPanelProps) => <m.CallHistorySection companyId={companyId} contactId={contactId} />,
        })),
      ),
    },
  ],
};

export const automationsModule: FrontendModule = {
  id: "automations",
  nav: [{ id: "automations:settings", label: "Automações", icon: Zap, to: "/configuracoes/automacoes", section: "settings", order: 30, roles: ADMIN_ONLY }],
  routes: [
    { path: "/configuracoes/automacoes", roles: ADMIN_ONLY, page: lazy(() => import("@/pages/settings/AutomationsSettingsPage").then((m) => ({ default: m.AutomationsSettingsPage }))) },
    { path: "/configuracoes/automacoes/historico", roles: ADMIN_ONLY, page: lazy(() => import("@/pages/settings/AutomationRunsPage").then((m) => ({ default: m.AutomationRunsPage }))) },
  ],
};

export const servicesModule: FrontendModule = {
  id: "assistencias",
  nav: [{ id: "assistencias:list", label: "Assistências", icon: Wrench, to: "/assistencias", section: "main", order: 35 }],
  routes: [
    { path: "/assistencias", page: lazy(() => import("@/pages/service-cases/ServiceCasesListPage").then((m) => ({ default: m.ServiceCasesListPage }))) },
    { path: "/assistencias/indicadores", page: lazy(() => import("@/pages/service-cases/ServiceIndicatorsPage").then((m) => ({ default: m.ServiceIndicatorsPage }))) },
    { path: "/assistencias/:id", page: lazy(() => import("@/pages/service-cases/ServiceCaseDetailPage").then((m) => ({ default: m.ServiceCaseDetailPage }))) },
  ],
  recordPanels: [
    {
      id: "assistencias:cases",
      title: "Assistências",
      entities: ["company", "contact"],
      order: 15,
      component: lazy(() => import("@/pages/service-cases/ServiceCasesPanel").then((m) => ({ default: m.ServiceCasesPanel }))),
    },
  ],
};

/** Equipamentos dos clientes (Fase 9a): menu, lista, ficha e o cartão nas fichas de empresa e contacto. */
export const equipmentModule: FrontendModule = {
  id: "equipamentos",
  nav: [{ id: "equipamentos:list", label: "Equipamentos", icon: Printer, to: "/equipamentos", section: "main", order: 36 }],
  routes: [
    { path: "/equipamentos", page: lazy(() => import("@/pages/equipment/EquipmentListPage").then((m) => ({ default: m.EquipmentListPage }))) },
    { path: "/equipamentos/:id", page: lazy(() => import("@/pages/equipment/EquipmentDetailPage").then((m) => ({ default: m.EquipmentDetailPage }))) },
  ],
  recordPanels: [
    {
      id: "equipamentos:equipment",
      title: "Equipamentos",
      entities: ["company", "contact"],
      order: 16,
      component: lazy(() => import("@/pages/equipment/EquipmentPanel").then((m) => ({ default: m.EquipmentPanel }))),
    },
  ],
};

/** Contratos e contadores (Fase 9b): menu, lista (com «Por faturar»), ficha e o cartão nas fichas de empresa e contacto. */
export const contractsModule: FrontendModule = {
  id: "contratos",
  nav: [{ id: "contratos:list", label: "Contratos", icon: Gauge, to: "/contratos", section: "main", order: 36.5 }],
  routes: [
    { path: "/contratos", page: lazy(() => import("@/pages/contracts/ContractsListPage").then((m) => ({ default: m.ContractsListPage }))) },
    { path: "/contratos/:id", page: lazy(() => import("@/pages/contracts/ContractDetailPage").then((m) => ({ default: m.ContractDetailPage }))) },
  ],
  recordPanels: [
    {
      id: "contratos:contracts",
      title: "Contratos",
      entities: ["company", "contact"],
      order: 17,
      component: lazy(() => import("@/pages/contracts/ContractsPanel").then((m) => ({ default: m.ContractsPanel }))),
    },
  ],
};

/** Cobranças (Fase 9g): menu, lista, ficha do documento em dívida e o cartão nas fichas de empresa e contacto. */
export const collectionsModule: FrontendModule = {
  id: "cobrancas",
  nav: [{ id: "cobrancas:list", label: "Cobranças", icon: HandCoins, to: "/cobrancas", section: "main", order: 39.7 }],
  routes: [
    { path: "/cobrancas", page: lazy(() => import("@/pages/receivables/ReceivablesListPage").then((m) => ({ default: m.ReceivablesListPage }))) },
    { path: "/cobrancas/:id", page: lazy(() => import("@/pages/receivables/ReceivableDetailPage").then((m) => ({ default: m.ReceivableDetailPage }))) },
  ],
  recordPanels: [
    {
      id: "cobrancas:receivables",
      title: "Cobranças",
      entities: ["company", "contact"],
      order: 18,
      component: lazy(() => import("@/pages/receivables/ReceivablesPanel").then((m) => ({ default: m.ReceivablesPanel }))),
    },
  ],
};

/** Aprovações das propostas e encomendas (Fase 9h): a página dos pedidos, as regras e o cartão nas duas fichas. */
export const approvalsModule: FrontendModule = {
  id: "aprovacoes",
  nav: [
    { id: "aprovacoes:list", label: "Aprovações", icon: BadgeCheck, to: "/aprovacoes", section: "main", order: 38.7 },
    { id: "aprovacoes:policies", label: "Aprovações", icon: BadgeCheck, to: "/configuracoes/aprovacoes", section: "settings", order: 26.5, writeArea: "approvals" },
  ],
  routes: [
    { path: "/aprovacoes", page: lazy(() => import("@/pages/approvals/ApprovalsPage").then((m) => ({ default: m.ApprovalsPage }))) },
    { path: "/configuracoes/aprovacoes", writeArea: "approvals", page: lazy(() => import("@/pages/settings/ApprovalsSettingsPage").then((m) => ({ default: m.ApprovalsSettingsPage }))) },
  ],
  recordPanels: [
    {
      id: "aprovacoes:check",
      title: "Aprovação",
      entities: ["proposal", "order"],
      order: 1,
      component: lazy(() => import("@/pages/approvals/ApprovalPanel").then((m) => ({ default: m.ApprovalPanel }))),
    },
  ],
};

/**
 * Férias e ausências (Fase 10d1): a página de todos (pedir, decidir, saldos) e a configuração da gestão das férias
 * (política, tipos, feriados).
 */
export const leaveModule: FrontendModule = {
  id: "ferias",
  nav: [
    { id: "ferias:list", label: "Férias", icon: TreePalm, to: "/ferias", section: "main", order: 32 },
    { id: "ferias:settings", label: "Férias e ausências", icon: TreePalm, to: "/configuracoes/ferias", section: "settings", order: 42, writeArea: "leave" },
  ],
  routes: [
    { path: "/ferias", page: lazy(() => import("@/pages/leave/LeavePage").then((m) => ({ default: m.LeavePage }))) },
    { path: "/configuracoes/ferias", writeArea: "leave", page: lazy(() => import("@/pages/settings/LeaveSettingsPage").then((m) => ({ default: m.LeaveSettingsPage }))) },
  ],
  // As ausências aprovadas na agenda (Fase 10d2).
  agendaSources: [{ id: "LEAVE", label: "Ausências", open: lazy(() => import("@/pages/agenda/openers").then((m) => ({ default: m.LeaveOpener }))) }],
};

/**
 * Ponto (Fase 10e1): a página de todos (registar, os meus dias, as correções, a equipa) e a política, da área restrita
 * «Ponto: gestão» (o Administrador não a tem por omissão).
 */
export const timeclockModule: FrontendModule = {
  id: "ponto",
  nav: [
    { id: "ponto:page", label: "Ponto", icon: Clock, to: "/ponto", section: "main", order: 33 },
    { id: "ponto:settings", label: "Ponto", icon: Clock, to: "/configuracoes/ponto", section: "settings", order: 43, writeArea: "timeclock" },
  ],
  routes: [
    { path: "/ponto", page: lazy(() => import("@/pages/timeclock/TimeClockPage").then((m) => ({ default: m.TimeClockPage }))) },
    { path: "/configuracoes/ponto", writeArea: "timeclock", page: lazy(() => import("@/pages/settings/TimeClockSettingsPage").then((m) => ({ default: m.TimeClockSettingsPage }))) },
  ],
};

/** A mesma página para a lista e para a conversa aberta: mudar de conversa não a volta a montar. */
const ChatPage = lazy(() => import("@/pages/chat/ChatPage").then((m) => ({ default: m.ChatPage })));

/**
 * O chat (Fase 10f1): a página das conversas, com as não lidas no menu; o cartão «Conversas» nas fichas (10f2); a
 * presença e «a escrever…» pelo /rt (10f3).
 */
export const chatModule: FrontendModule = {
  id: "chat",
  nav: [{ id: "chat:page", label: "Chat", icon: MessagesSquare, to: "/chat", section: "main", order: 34, badge: ChatUnreadBadge }],
  routes: [
    { path: "/chat", page: ChatPage },
    { path: "/chat/:id", page: ChatPage },
  ],
  // Fase 10f3: a ligação ao /rt (presença e «a escrever…») em qualquer página.
  background: [{ id: "chat:rt", component: ChatRealtime }],
  // Fase 10f2: os canais ligados à empresa ou ao negócio.
  recordPanels: [
    {
      id: "chat:linked",
      title: "Conversas",
      entities: ["company", "deal"],
      order: 40,
      component: lazy(() => import("@/pages/chat/ChatLinkedPanel").then((m) => ({ default: m.ChatLinkedPanel }))),
    },
  ],
};

/**
 * Listas de preços (Fase 9i): em Configurações (ver é para todos; escrever, da área «Listas de preços») e o cartão na
 * ficha da empresa com a lista do cliente.
 */
export const priceListsModule: FrontendModule = {
  id: "listas-precos",
  nav: [{ id: "listas-precos:lists", label: "Listas de preços", icon: BadgePercent, to: "/configuracoes/listas-precos", section: "settings", order: 25.5 }],
  routes: [
    { path: "/configuracoes/listas-precos", page: lazy(() => import("@/pages/price-lists/PriceListsPage").then((m) => ({ default: m.PriceListsPage }))) },
    { path: "/configuracoes/listas-precos/:id", page: lazy(() => import("@/pages/price-lists/PriceListDetailPage").then((m) => ({ default: m.PriceListDetailPage }))) },
  ],
  recordPanels: [
    {
      id: "listas-precos:company",
      title: "Lista de preços",
      entities: ["company"],
      order: 19,
      component: lazy(() => import("@/pages/price-lists/PriceListPanel").then((m) => ({ default: m.PriceListPanel }))),
    },
  ],
};

/**
 * Devoluções de clientes (Fase 9j1): a lista no menu e a ficha; criam-se no cartão «Devoluções» da encomenda (que a
 * ficha da encomenda mostra com o módulo ligado).
 */
export const returnsModule: FrontendModule = {
  id: "devolucoes",
  nav: [{ id: "devolucoes:list", label: "Devoluções", icon: Undo2, to: "/devolucoes", section: "main", order: 39.2 }],
  routes: [
    { path: "/devolucoes", page: lazy(() => import("@/pages/returns/ReturnsListPage").then((m) => ({ default: m.ReturnsListPage }))) },
    { path: "/devolucoes/:id", page: lazy(() => import("@/pages/returns/ReturnDetailPage").then((m) => ({ default: m.ReturnDetailPage }))) },
  ],
};

/**
 * Devoluções ao fornecedor (Fase 9j2): a lista no menu, a ficha e o cartão nas fichas das empresas fornecedoras. As
 * linhas que não voltaram ao stock numa devolução de cliente seguem a partir da ficha dessa devolução.
 */
export const supplierReturnsModule: FrontendModule = {
  id: "devolucoes-fornecedor",
  nav: [{ id: "devolucoes-fornecedor:list", label: "Devoluções a fornecedores", icon: PackageX, to: "/devolucoes-fornecedor", section: "main", order: 39.6 }],
  routes: [
    { path: "/devolucoes-fornecedor", page: lazy(() => import("@/pages/supplier-returns/SupplierReturnsListPage").then((m) => ({ default: m.SupplierReturnsListPage }))) },
    { path: "/devolucoes-fornecedor/:id", page: lazy(() => import("@/pages/supplier-returns/SupplierReturnDetailPage").then((m) => ({ default: m.SupplierReturnDetailPage }))) },
  ],
  recordPanels: [
    {
      id: "devolucoes-fornecedor:panel",
      title: "Devoluções ao fornecedor",
      entities: ["company"],
      order: 32,
      when: (props) => !!props.isSupplier,
      component: lazy(() => import("@/pages/supplier-returns/SupplierReturnsPanel").then((m) => ({ default: m.SupplierReturnsPanel }))),
    },
  ],
};

/**
 * SLA (Fase 9c; 10h3 também nos pedidos de atendimento): as políticas em Configurações; o resto aparece nas páginas das
 * assistências e do atendimento.
 */
export const slaModule: FrontendModule = {
  id: "sla",
  nav: [{ id: "sla:policies", label: "SLA (prazos)", icon: Timer, to: "/configuracoes/sla", section: "settings", order: 27, roles: ADMIN_ONLY }],
  routes: [{ path: "/configuracoes/sla", roles: ADMIN_ONLY, page: lazy(() => import("@/pages/settings/SlaSettingsPage").then((m) => ({ default: m.SlaSettingsPage }))) }],
};

/** Checklists (Fase 9e): sem página própria — o modelo no diálogo do tipo, a checklist na tarefa e na assistência. */
export const checklistsModule: FrontendModule = { id: "checklists" };

/** Entrada por email (Fase 9f): regras e registo nas configurações; os emails aparecem na ficha (tarefa, assistência, lead). */
export const emailIntakeModule: FrontendModule = {
  id: "entrada-email",
  nav: [{ id: "entrada-email:rules", label: "Entrada por email", icon: Inbox, to: "/configuracoes/entrada-email", section: "settings", order: 21, roles: ADMIN_ONLY }],
  routes: [{ path: "/configuracoes/entrada-email", roles: ADMIN_ONLY, page: lazy(() => import("@/pages/settings/EmailIntakeSettingsPage").then((m) => ({ default: m.EmailIntakeSettingsPage }))) }],
};

export const recurrencesModule: FrontendModule = {
  id: "recorrentes",
  nav: [{ id: "recorrentes:list", label: "Tarefas recorrentes", icon: Repeat, to: "/tarefas/recorrentes", section: "main", order: 30.5 }],
  routes: [{ path: "/tarefas/recorrentes", page: lazy(() => import("@/pages/tasks/TaskRecurrencesPage").then((m) => ({ default: m.TaskRecurrencesPage }))) }],
};

export const productsModule: FrontendModule = {
  id: "produtos",
  nav: [
    { id: "produtos:list", label: "Produtos", icon: Package, to: "/produtos", section: "main", order: 38 },
    { id: "produtos:categories", label: "Categorias de produtos", icon: Tags, to: "/configuracoes/categorias-produtos", section: "settings", order: 25, writeArea: "catalog" },
  ],
  routes: [
    { path: "/produtos", page: lazy(() => import("@/pages/products/ProductsListPage").then((m) => ({ default: m.ProductsListPage }))) },
    { path: "/produtos/:id", page: lazy(() => import("@/pages/products/ProductDetailPage").then((m) => ({ default: m.ProductDetailPage }))) },
    { path: "/configuracoes/categorias-produtos", writeArea: "catalog", page: lazy(() => import("@/pages/products/ProductCategoriesSettingsPage").then((m) => ({ default: m.ProductCategoriesSettingsPage }))) },
  ],
  recordPanels: [
    {
      id: "produtos:supplied",
      title: "Produtos fornecidos",
      entities: ["company"],
      order: 30,
      when: (props) => !!props.isSupplier,
      component: lazy(() => import("@/pages/products/SupplierProductsPanel").then((m) => ({ default: m.SupplierProductsPanel }))),
    },
  ],
};

/** Encomendas de cliente (Fase 6a): menu, lista, ficha e o cartão nas fichas de empresa e contacto. */
export const ordersModule: FrontendModule = {
  id: "encomendas",
  nav: [
    { id: "encomendas:list", label: "Encomendas", icon: ShoppingCart, to: "/encomendas", section: "main", order: 39 },
    // Transportadoras (Fase 6d), para as expedições.
    { id: "encomendas:carriers", label: "Transportadoras", icon: PackageCheck, to: "/configuracoes/transportadoras", section: "settings", order: 26, writeArea: "orders" },
  ],
  routes: [
    { path: "/encomendas", page: lazy(() => import("@/pages/orders/OrdersListPage").then((m) => ({ default: m.OrdersListPage }))) },
    { path: "/encomendas/:id", page: lazy(() => import("@/pages/orders/OrderDetailPage").then((m) => ({ default: m.OrderDetailPage }))) },
    { path: "/configuracoes/transportadoras", writeArea: "orders", page: lazy(() => import("@/pages/orders/CarriersSettingsPage").then((m) => ({ default: m.CarriersSettingsPage }))) },
  ],
  recordPanels: [
    {
      id: "encomendas:orders",
      title: "Encomendas",
      entities: ["company", "contact"],
      order: 25,
      component: lazy(() => import("@/pages/orders/OrdersPanel").then((m) => ({ default: m.OrdersPanel }))),
    },
  ],
};

/**
 * Propostas internas (Fase 8a): menu, lista, ficha e o cartão nas fichas de empresa e contacto e no negócio.
 * Documento interno: o CRM não emite a proposta (D2, docs/plano-fase-8-propostas.md).
 */
export const proposalsModule: FrontendModule = {
  id: "propostas",
  nav: [{ id: "propostas:list", label: "Propostas", icon: FileSignature, to: "/propostas", section: "main", order: 38.5 }],
  routes: [
    { path: "/propostas", page: lazy(() => import("@/pages/proposals/ProposalsListPage").then((m) => ({ default: m.ProposalsListPage }))) },
    { path: "/propostas/:id", page: lazy(() => import("@/pages/proposals/ProposalDetailPage").then((m) => ({ default: m.ProposalDetailPage }))) },
  ],
  recordPanels: [
    {
      id: "propostas:proposals",
      title: "Propostas",
      entities: ["company", "contact", "deal"],
      order: 24,
      component: lazy(() => import("@/pages/proposals/ProposalsPanel").then((m) => ({ default: m.ProposalsPanel }))),
    },
  ],
};

/** Compras a fornecedor (Fase 6c): menu, lista, sugestões, ficha e o cartão nas fichas das empresas fornecedoras. */
export const purchasesModule: FrontendModule = {
  id: "compras",
  nav: [{ id: "compras:list", label: "Compras", icon: Truck, to: "/compras", section: "main", order: 39.5 }],
  routes: [
    { path: "/compras", page: lazy(() => import("@/pages/purchases/PurchasesListPage").then((m) => ({ default: m.PurchasesListPage }))) },
    { path: "/compras/sugestoes", page: lazy(() => import("@/pages/purchases/PurchaseSuggestionsPage").then((m) => ({ default: m.PurchaseSuggestionsPage }))) },
    { path: "/compras/:id", page: lazy(() => import("@/pages/purchases/PurchaseDetailPage").then((m) => ({ default: m.PurchaseDetailPage }))) },
  ],
  recordPanels: [
    {
      id: "compras:purchases",
      title: "Compras",
      entities: ["company"],
      order: 31,
      when: (props) => !!props.isSupplier,
      component: lazy(() => import("@/pages/purchases/PurchasesPanel").then((m) => ({ default: m.PurchasesPanel }))),
    },
  ],
};

/**
 * Faturação (Fase 7a): pedidos de fatura ao programa de faturação, e a comparação do stock com o dele (Fase 7c). As
 * páginas servem a quem tem a área «Faturação».
 */
export const billingModule: FrontendModule = {
  id: "faturacao",
  nav: [
    { id: "faturacao:settings", label: "Faturação", icon: Receipt, to: "/configuracoes/faturacao", section: "settings", order: 47, writeArea: "billing" },
    { id: "faturacao:stock", label: "Comparação do stock", icon: Scale, to: "/configuracoes/comparacao-stock", section: "settings", order: 47.5, writeArea: "billing" },
  ],
  routes: [
    {
      path: "/configuracoes/faturacao",
      writeArea: "billing",
      page: lazy(() => import("@/pages/settings/BillingSettingsPage").then((m) => ({ default: m.BillingSettingsPage }))),
    },
    {
      path: "/configuracoes/comparacao-stock",
      writeArea: "billing",
      page: lazy(() => import("@/pages/settings/StockReconciliationPage").then((m) => ({ default: m.StockReconciliationPage }))),
    },
  ],
};

/**
 * Mapas e rotas (Fase 10g1): a página do mapa e o cartão «Mapa» na ficha da empresa. Ver é para todos; corrigir a
 * posição é da área «Empresas» (o backend impõe).
 */
export const mapsModule: FrontendModule = {
  id: "mapas",
  nav: [{ id: "mapas:map", label: "Mapa", icon: MapIcon, to: "/mapa", section: "main", order: 34.5 }],
  routes: [
    { path: "/mapa", page: lazy(() => import("@/pages/maps/MapsPage").then((m) => ({ default: m.MapsPage }))) },
    { path: "/mapa/rota", page: lazy(() => import("@/pages/maps/RoutePage").then((m) => ({ default: m.RoutePage }))) },
  ],
  recordPanels: [
    {
      id: "mapas:company",
      title: "Mapa",
      entities: ["company"],
      order: 8,
      component: lazy(() => import("@/pages/maps/CompanyMapPanel").then((m) => ({ default: m.CompanyMapPanel }))),
    },
  ],
};

/** A mesma página para a caixa e para o pedido aberto: mudar de pedido não a volta a montar. */
const ServiceRequestsPage = lazy(() => import("@/pages/service-requests/ServiceRequestsPage").then((m) => ({ default: m.ServiceRequestsPage })));

/**
 * Atendimento (Fases 10h1 a 10h3): a caixa dos pedidos dos clientes, com os meus à espera de resposta e os por atribuir
 * no menu; a equipa e as etiquetas em Configurações.
 */
export const serviceRequestsModule: FrontendModule = {
  id: "atendimento",
  nav: [
    { id: "atendimento:page", label: "Atendimento", icon: Headphones, to: "/atendimento", section: "main", order: 33.5, badge: ServiceRequestsBadge },
    { id: "atendimento:settings", label: "Atendimento", icon: Headphones, to: "/configuracoes/atendimento", section: "settings", order: 27.5, roles: ADMIN_ONLY },
  ],
  routes: [
    { path: "/atendimento", page: ServiceRequestsPage },
    { path: "/atendimento/indicadores", page: lazy(() => import("@/pages/service-requests/ServiceRequestIndicatorsPage").then((m) => ({ default: m.ServiceRequestIndicatorsPage }))) },
    { path: "/atendimento/:id", page: ServiceRequestsPage },
    { path: "/configuracoes/atendimento", roles: ADMIN_ONLY, page: lazy(() => import("@/pages/settings/ServiceRequestsSettingsPage").then((m) => ({ default: m.ServiceRequestsSettingsPage }))) },
  ],
};
