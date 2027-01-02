/**
 * Âmbitos das chaves de API: o que uma chave pode fazer. Registo único em código; cada módulo novo junta os seus.
 * A chave é criada com um subconjunto destes (um âmbito desconhecido é recusado).
 */
export const API_SCOPES = {
  "companies:read": "Ler empresas",
  "contacts:read": "Ler contactos",
  "leads:write": "Criar leads (p. ex. a partir de um formulário do site)",
  "products:read": "Ler produtos: preço, IVA e stock disponível (sem custos nem fornecedores)",
  "orders:read": "Ler encomendas: estado, linhas e expedições",
  "orders:write": "Criar encomendas (p. ex. a partir de uma loja online)",
  "service-requests:write": "Criar pedidos de atendimento (p. ex. a partir do formulário do site)",
  "whatsapp:relay":
    "Passar as mensagens de WhatsApp dos pedidos de atendimento (o n8n com o WAHA): entregar as que chegam, ler e confirmar as respostas a enviar",
} as const;

export type ApiScope = keyof typeof API_SCOPES;

export const ALL_SCOPES = Object.keys(API_SCOPES) as ApiScope[];

export const isApiScope = (value: string): value is ApiScope => value in API_SCOPES;
