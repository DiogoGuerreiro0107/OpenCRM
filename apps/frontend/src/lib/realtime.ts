import { io } from "socket.io-client";
import type { QueryClient } from "@tanstack/react-query";
import { api, getAccessToken } from "./api";

/**
 * Que consultas refazer quando o servidor avisa que mudou algo num "recurso". O evento não traz dados — só
 * "mudou alguma coisa em deals" — e o browser refaz o pedido HTTP normal (sujeito às permissões do utilizador).
 *
 * ESCOLHA DELIBERADA: não se invalidam as fichas de empresa e de contacto. Os formulários delas copiam os dados da
 * consulta para estado local, e uma atualização a meio da escrita apagava o que a pessoa estava a editar. Dos
 * diálogos (lead, negócio, tarefa) não há esse risco: trabalham sobre uma cópia que não vem da consulta.
 */
const KEYS_BY_RESOURCE: Record<string, string[]> = {
  deals: ["deals", "pipelines", "dashboard-summary", "automation-runs"],
  pipelines: ["pipelines", "deals", "dashboard-summary"],
  // Fechar uma tarefa para os cronómetros que corram nela (Fase 4b).
  // O estado, o responsável e a prioridade de um pedido de atendimento (Fase 10h1) mudam-se pela API das tarefas.
  tasks: ["tasks", "dashboard-summary", "work-item-types", "agenda", "automation-runs", "service-cases", "time-entries", "maps-route", "service-requests"],
  // Registo de tempo (Fase 4b): cronómetro, registos, totais; acertar e apagar escrevem na timeline.
  "time-entries": ["time-entries", "timeline", "automation-runs", "tasks"],
  // Assistências (Fase 4a): cada uma é uma tarefa; a ficha só recarrega o formulário quando muda de assistência.
  // As peças do catálogo gastam stock (Fase 5c).
  // Ligar a um equipamento (Fase 9a) muda a ficha dele.
  "service-cases": ["service-cases", "tasks", "agenda", "dashboard-summary", "automation-runs", "timeline", "products", "stock", "orders", "purchase-suggestions", "equipment", "maps-route"],
  // Um administrador mudou os tipos de tarefa: formulários, filtros e listas atualizam-se.
  "work-item-types": ["work-item-types", "tasks", "custom-fields", "agenda", "automation-rules"],
  // Passos de um fluxo (tipos de tarefa ou funis) mudaram: tipos, tarefas, quadros e funis atualizam-se.
  workflows: ["workflows", "work-item-types", "tasks", "pipelines", "deals"],
  // O Administrador mudou o menu: o menu de todas as sessões atualiza-se.
  "menu-settings": ["menu-settings"],
  // Regras de automação; o catálogo («automation-rules», "catalog") muda também com os tipos de tarefa e os campos.
  "automation-rules": ["automation-rules"],
  // A anonimização de uma lead (Fase 10c2) limpa também os emails da entrada por email.
  leads: ["leads", "dashboard-summary", "agenda", "automation-runs", "email-intake"],
  // Fornecedor marcado ou não: os seletores de fornecedores e os produtos (Fase 5a).
  // A morada muda a posição no mapa (Fase 10g1); a fila e as correções avisam «maps». A rota do dia (10g2) segue as
  // tarefas, as posições e as ausências.
  companies: ["dashboard-summary", "products", "maps", "maps-route"],
  maps: ["maps", "maps-route"],
  // A anonimização de um contacto (Fase 10c2) leva as leads e limpa os emails e as chamadas.
  contacts: ["dashboard-summary", "leads", "email-messages", "email-intake", "call-records", "duplicates"],
  timeline: ["timeline"],
  email: ["email-messages"],
  "custom-fields": ["custom-fields", "custom-field-values", "automation-rules"],
  // Funções do utilizador nas fórmulas (Fase F3a): o catálogo do editor e a página das funções.
  "formula-functions": ["formula-functions"],
  // As notificações de quem está ligado (Fase 10a): o aviso só chega à sala dele.
  notifications: ["notifications"],
  zadarma: ["call-records"],
  // O responsável direto muda a equipa de alguém e, com ela, o que vê (Fases 10b1 e 10b2) e se tem equipa.
  // A saída de um colaborador (Fase 10c1) passa o trabalho em curso de muitos tipos para outra pessoa.
  users: [
    "users", "permissions", "time-entries", "leads", "deals", "dashboard-summary", "agenda", "duplicates", "tasks", "service-cases", "task-recurrences",
    "orders", "proposals", "contracts", "receivables", "email-intake", "api-keys", "webhooks", "service-requests",
  ],
  // Um administrador ligou/desligou um módulo: menu, rotas e dashboard de todas as sessões atualizam-se.
  modules: ["modules", "dashboard-summary", "agenda"],
  "api-keys": ["api-keys"],
  // Tarefas agendadas (E1.2): a página e o aviso de pausa dos Administradores.
  jobs: ["jobs"],
  // Prazos de conservação (Fase 10c2).
  privacy: ["retention"],
  // Extensões instaladas (E1.4): aprovar, ligar, desligar, procurar, disjuntor. As funções delas entram e saem do catálogo
  // das fórmulas (F3b).
  extensions: ["modules", "formula-functions"],
  webhooks: ["webhooks"],
  // Um administrador mudou permissões: os botões de todas as sessões ajustam-se sem recarregar.
  // Os âmbitos de leitura (Fase 10b1) mudam o que as listas mostram.
  permissions: ["permissions", "products", "leads", "deals", "dashboard-summary", "agenda", "duplicates", "tasks", "service-cases", "task-recurrences", "time-entries", "service-requests"],
  // Catálogo de produtos (Fase 5a).
  // Os fornecedores dos produtos mudam as sugestões de compra (Fase 6c).
  products: ["products", "stock", "purchase-suggestions"],
  // Stock (Fase 5b): movimentos novos mudam o stock dos produtos e os alertas; e reservam para as encomendas (6b),
  // que podem pedir a tarefa «Preparar encomenda» (6c).
  stock: ["stock", "products", "orders", "timeline", "tasks", "agenda", "purchase-suggestions"],
  "product-categories": ["product-categories", "products"],
  // Encomendas (Fase 6a); reservam e gastam stock (6b).
  orders: ["orders", "timeline", "products", "stock", "tasks", "agenda", "purchase-suggestions", "approvals"],
  // Compras a fornecedor (Fase 6c): as receções dão entrada no stock e servem as encomendas à espera.
  // Transportadoras (Fase 6d): o seletor das expedições e a página de Configurações.
  carriers: ["carriers", "orders"],
  // Propostas internas (Fase 8a): escrevem na timeline delas e na do negócio ligado.
  proposals: ["proposals", "timeline", "approvals"],
  // Aprovações (Fase 9h): pedidos e decisões (o cartão das fichas, a página) e a timeline do registo.
  approvals: ["approvals", "timeline"],
  // Listas de preços (Fase 9i): as listas, as regras e a lista de cada cliente (com a nota na timeline da empresa).
  "price-lists": ["price-lists", "timeline"],
  // Devoluções de clientes (Fase 9j1): o devolvido nas linhas da encomenda, a entrada no stock (que serve encomendas à
  // espera) e a nota de crédito na fila da faturação.
  returns: ["returns", "orders", "timeline", "products", "stock", "tasks", "billing"],
  // Devoluções ao fornecedor (Fase 9j2): o envio e o fecho mexem no stock (e servem encomendas à espera) e nas
  // devoluções de clientes de onde vêm as linhas.
  "supplier-returns": ["supplier-returns", "returns", "orders", "timeline", "products", "stock", "tasks"],
  // Férias e ausências (Fase 10d1): pedidos, decisões, saldos, tipos, feriados e política (tudo debaixo de «leave»); as
  // ausências aprovadas aparecem na agenda (Fase 10d2).
  leave: ["leave", "agenda", "maps-route"],
  // Ponto (Fase 10e1): os registos, os dias e as correções (tudo debaixo de «timeclock»).
  timeclock: ["timeclock"],
  // Equipamentos dos clientes (Fase 9a); a ficha mostra os contratos e as leituras (9b).
  equipment: ["equipment", "timeline", "contracts"],
  // Contratos e contadores (Fase 9b): os períodos dependem das leituras e dos equipamentos do contrato.
  contracts: ["contracts", "contract-periods", "timeline", "equipment"],
  "meter-readings": ["meter-readings", "contracts", "contract-periods"],
  // Cobranças (Fase 9g): a atualização e os registos (contactos e promessas vão para a timeline).
  receivables: ["receivables", "timeline"],
  // Faturação (Fase 7a): os pedidos de fatura mudam de estado (também pela tarefa agendada) e escrevem na timeline.
  billing: ["billing", "timeline"],
  // Comparação do stock com o programa de faturação (Fase 7c): começou ou acabou uma.
  "stock-reconciliation": ["stock-reconciliation"],
  "purchase-orders": ["purchase-orders", "purchase-suggestions", "timeline", "products", "stock", "orders", "tasks", "agenda"],
  // Chat (Fase 10f1): o servidor só avisa os membros de cada conversa (sem conteúdo); pedem-se as conversas e as mensagens.
  chat: ["chat"],
  // Atendimento (Fase 10h1): um pedido novo, uma mensagem (recebida, enviada, nota) ou a conversão numa assistência.
  "service-requests": ["service-requests", "tasks", "agenda", "dashboard-summary", "service-cases", "timeline", "email-intake"],
};

/** Junta rajadas de eventos (ex.: uma automação + o pedido que a causou) num só refrescamento. */
const DEBOUNCE_MS = 300;
/** Espera antes de voltar a tentar depois de o servidor recusar a ligação (token expirado). */
const RETRY_AFTER_REJECTION_MS = 5000;

/** Liga ao canal de tempo real e mantém as consultas atualizadas. Devolve a função que o desliga. */
export function startRealtime(queryClient: QueryClient): () => void {
  let stopped = false;
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  const pendingKeys = new Set<string>();

  // `auth` como função é reavaliada em cada (re)ligação: usa sempre o token de acesso ATUAL (expira em 15 min).
  const socket = io(api.defaults.baseURL ?? "", {
    auth: (callback) => callback({ token: getAccessToken() }),
    reconnectionDelayMax: 10_000,
  });

  function flush() {
    flushTimer = undefined;
    for (const key of pendingKeys) queryClient.invalidateQueries({ queryKey: [key] });
    pendingKeys.clear();
  }

  socket.on("crm:event", (event: { resource?: string }) => {
    for (const key of KEYS_BY_RESOURCE[event.resource ?? ""] ?? []) pendingKeys.add(key);
    if (pendingKeys.size > 0 && !flushTimer) flushTimer = setTimeout(flush, DEBOUNCE_MS);
  });

  socket.on("connect_error", async () => {
    // Quando o servidor RECUSA a ligação (ex.: token expirado) o socket.io não volta a tentar sozinho.
    if (socket.active || stopped) return;
    try {
      // Qualquer pedido autenticado faz o axios renovar o token se estiver expirado.
      await api.get("/auth/me");
    } catch {
      // sem sessão válida: o AuthContext tratará do logout; não insistimos.
      return;
    }
    if (!stopped) retryTimer = setTimeout(() => socket.connect(), RETRY_AFTER_REJECTION_MS);
  });

  return () => {
    stopped = true;
    clearTimeout(flushTimer);
    clearTimeout(retryTimer);
    socket.close();
  };
}
