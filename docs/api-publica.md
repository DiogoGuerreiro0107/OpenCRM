# API pública do OpenCRM (`/api/v1`)

API para sistemas externos (loja online, formulários do site, n8n, programas de faturação) falarem com o CRM. É **separada** da API que a interface usa: outras credenciais, outras rotas, outras garantias. Desenho e decisões: [plano-e0-api-publica.md](plano-e0-api-publica.md) (pacote E0c).

> **Estado:** primeira versão, com três recursos (`companies`, `contacts`, `leads`) e webhooks de saída. Cada módulo novo acrescenta as suas rotas aqui.
>
> **Especificação OpenAPI 3.1:** `GET /api/v1/openapi.json` (com qualquer chave) ou o botão «Descarregar especificação OpenAPI» em Configurações > Chaves de API. Importa-se diretamente no Postman ou Insomnia e serve para gerar clientes. Testes automáticos garantem que a especificação corresponde ao que a API faz (rotas, âmbitos e a forma de todas as respostas).

## Autenticação

Cada integração tem a sua **chave de API**, criada por um Administrador em **Configurações > Chaves de API**.

```bash
curl -H "Authorization: Bearer ocrm_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" \
     http://IP-DO-CRM:3000/api/v1/ping
```

- A chave tem o formato `ocrm_` + 43 caracteres e **só se vê uma vez**, ao criar. O CRM guarda apenas um hash; se a perderes, revoga-a e cria outra.
- **Âmbitos:** cada chave só pode fazer o que lhe deram (`companies:read`, `contacts:read`, `leads:write`, `products:read`, `orders:read`, `orders:write`, `service-requests:write`, `whatsapp:relay`). Sem o âmbito → `403`.
- **Duas portas separadas:** a `/api/v1` aceita **só** chaves de API (nunca o login de uma pessoa), e a API da interface aceita **só** login (nunca chaves).
- Chave em falta, inválida, **revogada ou expirada** dão o **mesmo** `401` (não se revela qual).
- **Limite:** por omissão 120 pedidos por minuto por chave (configurável). Acima disso, `429` com `Retry-After` (segundos).
- ⚠️ **HTTPS:** se o CRM for usado por `http://`, a chave viaja sem cifra e quem estiver na rede pode lê-la. Usa estas chaves apenas em redes de confiança até haver HTTPS.

## Convenções

- JSON em UTF-8. Campos e parâmetros em **snake_case**. Datas em ISO 8601 (UTC). Identificadores são texto (UUID).
- Respostas de sucesso: `{ "data": ... }`; listas: `{ "data": [...], "next_cursor": "..." | null }`.
- **Erros** (sempre neste formato, com `code` estável):

```json
{ "error": { "code": "invalid_request", "message": "Pedido inválido", "details": ["email deve ser um email"] } }
```

| `code` | HTTP | Quando |
|---|---|---|
| `invalid_request` | 400 | corpo/parâmetros inválidos, `Idempotency-Key` em falta ou inválido |
| `unauthorized` | 401 | chave em falta, inválida, revogada ou expirada |
| `insufficient_scope` | 403 | a chave não tem o âmbito necessário |
| `not_found` | 404 | recurso inexistente (ou módulo desligado) |
| `conflict` | 409 | pedido igual ainda em curso com o mesmo `Idempotency-Key`, ou `external_id` já usado por esta chave |
| `idempotency_key_reuse` | 422 | mesmo `Idempotency-Key` com um pedido diferente |
| `rate_limited` | 429 | limite de pedidos da chave excedido |
| `internal_error` | 5xx | erro do servidor (sem detalhes) |
| `unprocessable` | 422 | pedido bem formado que não se pode cumprir (ex.: referência de produto desconhecida numa encomenda); `details` diz o quê |

### Paginação e sincronização

As listas ordenam-se por **data de alteração crescente** (desempate por `id`), para sincronizar sem repetir nem saltar:

- `limit` (1–100, por omissão 50);
- `cursor`: o `next_cursor` da página anterior (opaco; `null` = acabou);
- `updated_since` (ISO 8601): só o que mudou desde essa data.

Sincronização incremental típica: guarda a data do início da última sincronização completa e pede `?updated_since=<essa data>`, percorrendo as páginas com `cursor`.

### Idempotência (`Idempotency-Key`)

Todo o `POST` aceita o cabeçalho `Idempotency-Key` (8 a 128 caracteres visíveis, sem espaços; usa um UUID), e **é obrigatório** em `POST /leads` e `POST /orders`:

- repetir o **mesmo pedido** (mesmo corpo) devolve a **mesma resposta**, com o cabeçalho `Idempotent-Replayed: true`, e **não cria nada de novo** — é seguro repetir depois de um *timeout*;
- o mesmo `Idempotency-Key` com um corpo diferente dá `422`;
- um pedido igual ainda em curso dá `409` (tenta daqui a pouco);
- só as respostas **bem-sucedidas** ficam guardadas: se o pedido falhou, corrige-o e repete com a mesma chave;
- os registos duram **24 horas**; o escopo é a chave de API (duas integrações podem usar o mesmo texto).

## Rotas

### `GET /api/v1/ping`
Qualquer chave válida. Confirma que a chave funciona e mostra os âmbitos.

```json
{ "data": { "api_version": "v1", "server_time": "2026-11-11T17:00:00.000Z",
            "api_key": { "id": "…", "name": "Formulário do site", "scopes": ["leads:write"] } } }
```

### `GET /api/v1/companies` · `GET /api/v1/companies/{id}` — âmbito `companies:read`
Campos: `id`, `name`, `legal_name`, `tax_id`, `website`, `phone`, `email`, `address`, `postal_code`, `city`, `country`, `status` (`ATIVO`, `POTENCIAL`, `INATIVO`, `PERDIDO`), `source`, `created_at`, `updated_at`.

### `GET /api/v1/contacts` · `GET /api/v1/contacts/{id}` — âmbito `contacts:read`
Campos: `id`, `name`, `email`, `phone`, `mobile_phone`, `job_title`, `department`, `preferred_channel`, `is_decision_maker`, `marketing_consent`, `company_id`, `created_at`, `updated_at`.

### `POST /api/v1/leads` — âmbito `leads:write`
Exige `Idempotency-Key`. Só existe se o módulo de **Leads** estiver ligado (senão `404`).

```bash
curl -X POST http://IP-DO-CRM:3000/api/v1/leads \
  -H "Authorization: Bearer ocrm_…" \
  -H "Idempotency-Key: 6f1c2f0e-3a8e-4f43-9c0b-1d2a7a9c8e11" \
  -H "Content-Type: application/json" \
  -d '{ "name": "Maria Silva", "email": "maria@exemplo.pt", "phone": "912345678", "company_name": "Exemplo Lda", "interest": "IMPRESSAO", "notes": "Pediu orçamento" }'
```

Corpo: `name` (obrigatório), `kind` (`COMPANY` ou `PERSON`; sem valor, conforme o modo do módulo de leads — com `company_name` fica `COMPANY`), `company_name`, `tax_id` (NIF), `phone`, `email`, `source` (por omissão «API: <nome da chave>»), `interest`, `notes`, `external_id`. Se o módulo estiver configurado só para um tipo, o outro é recusado com `400`. Outros campos são ignorados: uma integração **não escolhe** o estado nem o responsável (o lead entra como `NOVO`). Resposta `201` com o lead (`id`, `kind`, `tax_id`, `name`, `company_name`, `phone`, `email`, `source`, `interest`, `status`, `notes`, `created_at`, `updated_at`).

Efeitos (iguais a criar um lead na interface): fica criada a tarefa «Contactar lead», atribuída a **quem criou a chave**; é disparado o webhook `lead.created` para o n8n (se configurado); a lista de leads atualiza-se nos browsers abertos.

### `GET /api/v1/products` · `GET /api/v1/products/{id}` — âmbito `products:read`
Só com o módulo de **Produtos** ligado (senão `404`). Filtro opcional `sku` (referência exata, sem distinguir maiúsculas), além da paginação.

Campos: `id`, `sku`, `name`, `description`, `barcode`, `unit`, `sale_price` (**sem IVA**; `null` = sem preço), `vat_rate`, `active`, `tracks_stock`, `category` (`{ id, name }` ou `null`), `stock_on_hand`, `reserved` (para encomendas confirmadas), `available` (= `stock_on_hand − reserved`; pode ser negativo), `created_at`, `updated_at`. Os três campos de stock vêm a `null` sem o módulo de **Stock** ou num produto que não controla stock. **Nunca** inclui custos nem fornecedores.

O stock muda sem mudar a data de alteração do produto: a sincronização por `updated_since` serve para o **catálogo**; para o stock atual lê o produto (ou a lista completa).

### `POST /api/v1/orders` — âmbito `orders:write`
Exige `Idempotency-Key`. Só com o módulo de **Encomendas** ligado (senão `404`). Faz o mesmo que criar a encomenda na interface.

```bash
curl -X POST http://IP-DO-CRM:3000/api/v1/orders \
  -H "Authorization: Bearer ocrm_…" \
  -H "Idempotency-Key: 0b7f6a52-2a4b-4d0e-8f7e-5c1d9a3b2e10" \
  -H "Content-Type: application/json" \
  -d '{
        "external_id": "1001",
        "confirm": true,
        "customer": { "tax_id": "PT 509 999 990", "company_name": "Nova Loja Lda", "name": "João Lopes", "email": "joao@novaloja.pt", "phone": "912345678" },
        "lines": [
          { "sku": "TN-2420", "quantity": 2 },
          { "sku": "PAP-A4", "quantity": 10, "unit_price": 3.99 },
          { "description": "Portes", "quantity": 1, "unit_price": 5, "vat_rate": 23 }
        ],
        "delivery_address": "Rua das Flores, 1, 1000-001 Lisboa",
        "notes": "Entregar de manhã"
      }'
```

- **Cliente** (`customer`, pelo menos um de `tax_id`, `email`, `company_name`, `name`):
  - **empresa** — a que tiver o mesmo NIF («PT 509 999 990» = «509999990»); sem NIF mas com `company_name`, a do contacto encontrado pelo email (se tiver); senão, com `company_name`, é **criada** (com o NIF);
  - **contacto** — o que tiver o mesmo email (sem distinguir maiúsculas); senão, com `name` ou `email`, é **criado** (na empresa da encomenda);
  - um contacto encontrado que é de **outra empresa** não entra na encomenda (fica só a empresa; a timeline diz porquê); um contacto sem empresa passa a ter a da encomenda;
  - o que for criado fica com «criada pela API (chave «…»)» na timeline. Sem cliente encontrado nem dados para o criar → `422` (`details.field: "customer"`).
- **Linhas** (`lines`, 1 a 200): por `sku` (produto **ativo** do catálogo) ou **livres** (`description`, `unit_price` e `vat_rate` obrigatórios — ex.: portes). `quantity` > 0 (até duas casas decimais). Nas linhas de produto, `unit_price` (**sem IVA**) é opcional: sem ele, o preço do catálogo; com ele, o da loja (promoções). `discount_pct` e `vat_rate` opcionais (por omissão 0 e o IVA do produto). Os totais são calculados pelo CRM.
- **Outros:** `customer_reference` (por omissão o `external_id`), `delivery_address`, `notes` (internas; não voltam na API).
- **`confirm`** (por omissão `false`): com `true` a encomenda nasce **confirmada** e **reserva stock** — o que falta fica «a aguardar stock» e entra nas sugestões de compra; com `false` fica em **rascunho** para a equipa rever. Uma encomenda já paga na loja vem normalmente com `true`.
- **Tudo ou nada:** se uma linha não se puder cumprir, **nada** fica criado (nem empresa, nem contacto, nem encomenda) e o `external_id` fica livre. Resposta `422`:

```json
{ "error": { "code": "unprocessable", "message": "Linha 2: não há nenhum produto com a referência «NAO-EXISTE»",
             "details": { "line_index": 1, "sku": "NAO-EXISTE", "reason": "unknown_sku" } } }
```

  `reason`: `unknown_sku`, `inactive_product` ou `missing_price` (produto sem preço no catálogo e sem `unit_price`). `line_index` começa em 0.
- **`external_id`** (até 100 caracteres): o número da encomenda na loja; repetido pela mesma chave → `409` com `details.existing_id` (como nos leads, abaixo).
- Fica **criada por quem criou a chave** (uma chave não é uma pessoa), sem responsável. Na ficha aparece «Veio pela API: <nome da chave> n.º <external_id>».
- Efeitos (iguais à interface): timeline, webhooks `order.created` (com `status: "DRAFT"`) e, com `confirm`, `order.status_changed` (`DRAFT` → `CONFIRMED`); a tarefa «Preparar encomenda» segue as regras de sempre; as listas atualizam-se nos browsers abertos.

Resposta `201` com a encomenda (os campos de `GET /orders/{id}`).

### `GET /api/v1/orders` · `GET /api/v1/orders/{id}` — âmbito `orders:read`
Só com o módulo de **Encomendas** ligado. Todas as encomendas (também as feitas na interface). Filtro opcional `external_id` (o que **esta** chave deu), além da paginação. Um envio parcial ou a correção de uma expedição também contam como alteração (`updated_since`).

Campos: `id`, `code` («EN-0001», sem valor fiscal), `status` (`DRAFT`, `CONFIRMED`, `SHIPPED`, `DELIVERED`, `CANCELLED`), `partially_shipped`, `customer` (`company_id`, `contact_id`), `customer_reference`, `delivery_address`, `subtotal`, `vat_total`, `total`, `external_id` (o desta chave, ou `null`), `lines` (`id`, `product_id`, `sku`, `description`, `quantity`, `unit_price`, `discount_pct`, `vat_rate`, `line_total`, `shipped_quantity`), `shipments` (`id`, `shipped_at`, `carrier`, `tracking_code`, `tracking_url`, `packages`, `weight_kg`, `lines` com `order_line_id`, `sku`, `description`, `quantity`), `confirmed_at`, `shipped_at`, `delivered_at`, `cancelled_at`, `cancel_reason`, `created_at`, `updated_at`. **Sem** o custo das expedições, as notas internas, quem criou ou o responsável.

Para a loja saber quando a encomenda sai, o melhor são os **webhooks** `order.shipped` e `order.status_changed` (abaixo); a leitura serve para conferir ou recuperar.

### `POST /api/v1/service-requests` — âmbito `service-requests:write`
O formulário do site abre um **pedido de atendimento** (Fase 10h2). Exige `Idempotency-Key`. Só existe se o módulo do **Atendimento** estiver ligado (senão `404`).

```bash
curl -X POST http://IP-DO-CRM:3000/api/v1/service-requests \
  -H "Authorization: Bearer ocrm_…" \
  -H "Idempotency-Key: 2d9e5a7c-1b3f-4c8e-9a6d-0f1e2d3c4b5a" \
  -H "Content-Type: application/json" \
  -d '{ "name": "Maria Silva", "email": "maria@exemplo.pt", "phone": "912345678", "subject": "A impressora não imprime", "message": "Desde ontem que a impressora do escritório dá erro." }'
```

Corpo: `name` e `message` (obrigatórios), `email` e/ou `phone` (pelo menos um), `subject` (o título; sem ele, «Pedido de <nome>»). Resposta `201` com `id`, `code` («AT-0001»), `channel` (`FORM`), `status` e `created_at`.

Efeitos: o pedido fica para **quem criou a chave** (avisado), com a mensagem como a primeira da conversa; o contacto e a empresa vêm do email (ou do telefone). Responde-se a partir do CRM por email, se o cliente o deu.

### WhatsApp (o n8n com o WAHA) — âmbito `whatsapp:relay`
O CRM **não fala com o WAHA**: o n8n passa as mensagens nos dois sentidos. Dá ao n8n uma chave só com `whatsapp:relay` (a chave do formulário não entra nas conversas). Só com o módulo do **Atendimento** ligado.

**A entrar — `POST /api/v1/whatsapp/messages`**, por cada mensagem que chega (o `Idempotency-Key` é opcional: o `external_id` já evita duplicados):

```json
{ "external_id": "false_351912345678@c.us_3EB0A1B2C3", "from": "351912345678@c.us", "name": "Maria Silva", "text": "Bom dia, a impressora não imprime" }
```

- O número limpa-se (`351912345678@c.us` → `+351912345678`).
- Junta-se ao pedido de WhatsApp mais recente do número, se estiver em aberto, ou resolvido há menos de 7 dias (e então reabre); senão abre um pedido novo para quem criou a chave, com o contacto e a empresa do telefone.
- Resposta `201`: `message_id`, `request_id`, `request_code`, `created_request` (abriu um pedido) e `duplicate` (o mesmo `external_id` já tinha entrado: nada mudou).
- Só texto: uma fotografia ou um áudio podem chegar como «[imagem]» ou «[áudio]». Não mandes as mensagens que a própria empresa enviou (`fromMe`).

**A sair:** quem responde no CRM põe a resposta na fila («a enviar») e o CRM dispara o webhook `service_request.whatsapp_reply` (só os ids). O n8n:
1. lê a resposta em `GET /api/v1/whatsapp/outbox/{id}`: `to` (o número), `text`, `request_code`, `status`;
2. envia-a pelo WAHA;
3. confirma em `POST /api/v1/whatsapp/outbox/{id}/result`, com `{ "status": "sent", "external_id": "<id do WhatsApp>" }` ou `{ "status": "failed", "error": "<razão>" }`.

Um resultado repetido não muda nada; `sent` depois de `failed` conta (o envio atrasado); nada volta atrás de `sent`. Quem respondeu vê na conversa «A enviar», «Enviada» ou «Não saiu: …», com «Tentar outra vez» (volta à fila e dispara o webhook outra vez).

`GET /api/v1/whatsapp/outbox` lista as que estão por enviar, as mais antigas primeiro (paginada, como as outras listas): para ir buscá-las de tempos a tempos em vez do webhook, ou para apanhar alguma que se tenha perdido. Uma resposta cujo texto se apagou (anonimização do contacto, prazo de conservação) sai da fila como «não saiu».

## Webhooks (o CRM avisa o teu sistema)

Em vez de perguntares à API «há novidades?», o CRM chama um endereço teu quando algo acontece. Um Administrador cria a subscrição em **Configurações > Webhooks** (nome, URL de destino, eventos) e recebe um **segredo de assinatura** (`whsec_…`), mostrado **uma única vez**.

### O que recebes
Um `POST` com `Content-Type: application/json` e este envelope:

```json
{
  "id": "0b1f7c2e-5a0e-4f7e-9a53-2f1c8d0a7e11",
  "type": "lead.created",
  "version": 1,
  "occurred_at": "2026-11-12T10:00:00.000Z",
  "data": { "lead_id": "…", "name": "Maria Silva", "company_name": "Exemplo Lda", "email": "maria@exemplo.pt", "phone": "912345678", "source": "API: Formulário do site" }
}
```

Cabeçalhos: `X-OpenCRM-Event` (o tipo), `X-OpenCRM-Delivery` (id desta entrega), `X-OpenCRM-Signature` e `User-Agent: OpenCRM-Webhooks/1`.

| Evento | Quando | `data` |
|---|---|---|
| `lead.created` | lead criado (interface ou API) | `lead_id`, `name`, `company_name`, `email`, `phone`, `source` |
| `deal.created` | negócio criado | `deal_id`, `title`, `value`, `pipeline_id`, `stage_id`, `stage_name` |
| `deal.stage_changed` | negócio mudou de fase | `deal_id`, `title`, `pipeline_id`, `from_stage_id`, `from_stage_name`, `to_stage_id`, `to_stage_name`, `to_stage_type` |
| `deal.proposal_sent` | negócio entrou em «Proposta enviada» | `deal_id`, `title`, `pipeline_id`, `stage_id` |
| `order.created` | encomenda criada | `order_id`, `code`, `status`, `company_id`, `contact_id`, `customer_reference`, `total` |
| `order.status_changed` | encomenda confirmada, enviada (por inteiro ou dada por enviada sem o resto), entregue ou cancelada | os de `order.created` + `from`, `to` e, quando há, `reason` |
| `order.shipped` | expedição registada (também os envios parciais) | os de `order.created` + `partial` e `shipment` (`id`, `shipped_at`, `carrier`, `tracking_code`, `tracking_url`, `packages`, `weight_kg`, `lines` com `order_line_id`, `product_id`, `sku`, `description`, `quantity`); sem o custo |
| `order.shipment_updated` | expedição corrigida (ex.: o código de seguimento chegou depois) | os de `order.created` + `shipment` (como em `order.shipped`) |
| `order.invoiced` | fatura da encomenda emitida no programa de faturação (o CRM pede-a; não a emite) | `order_id`, `code`, `company_id`, `contact_id`, `total`, `provider`, `document_number`, `external_id` |
| `return.received` | devolução de cliente recebida (Fase 9j1) | `return_id`, `code` («DV-0001»), `order_id`, `order_code`, `company_id`, `contact_id`, `lines` (`sku`, `description`, `quantity`, `restock`: se voltou ao stock) |
| `return.credited` | nota de crédito da devolução emitida no programa de faturação (Fase 9j1) | `return_id`, `code`, `order_id`, `order_code`, `company_id`, `contact_id`, `total` (com IVA, positivo), `provider`, `document_number`, `external_id`, `invoice_number` (a fatura que corrige) |
| `supplier_return.sent` | devolução ao fornecedor enviada (Fase 9j2) | `supplier_return_id`, `code` («DF-0001»), `kind` (`RETURN` ou `REPAIR`), `status`, `supplier_id`, `supplier_name`, `rma_number`, `supplier_document`, `lines` (`sku`, `description`, `quantity`, `from_stock`, `customer_return_code`, `outcome`) |
| `supplier_return.closed` | devolução ao fornecedor fechada: o que o fornecedor fez a cada linha (Fase 9j2) | os de `supplier_return.sent`; `outcome` por linha: `CREDITED`, `REPLACED`, `REPAIRED`, `REJECTED` ou `WRITTEN_OFF` |
| `company.merged` | empresas duplicadas juntadas numa só (Fase 9k2) | `company_id` (a que fica), `merged_ids` (as que desapareceram) |
| `contact.merged` | contactos duplicados juntados num só | `contact_id`, `merged_ids` |
| `lead.merged` | leads duplicadas juntadas numa só | `lead_id`, `merged_ids` |
| `proposal.created` | proposta interna criada (o CRM não emite a proposta: é a versão da equipa) | `proposal_id`, `number` («PI-0001»), `title`, `status`, `company_id`, `contact_id`, `deal_id`, `assignee_id`, `external_reference`, `valid_until`, `term_months`, `one_off_subtotal`, `monthly_subtotal` (sem IVA); **sem** custos nem margens |
| `proposal.status_changed` | proposta preparada, reaberta, enviada, aceite ou rejeitada | os de `proposal.created` + `from`, `to` e, na rejeição, `reason` |
| `service_request.whatsapp_reply` | resposta por WhatsApp de um pedido de atendimento à espera de envio (Fase 10h2) | `message_id`, `request_id`, `code` («AT-0001»); o número e o texto leem-se em `GET /api/v1/whatsapp/outbox/{id}` |
| `automation.deal_moved` | uma automação moveu um negócio | `deal_id`, `rule_id`, `rule_name`, `to_stage_id`, `to_pipeline_id` |
| `automation.triggered` (ou o nome que deres na regra) | uma automação disparou um webhook | `entity_type` (`DEAL`, `WORK_ITEM`, `LEAD`, `PROPOSAL`), `entity_id`, `rule_id`, `rule_name` e, nos negócios, `deal_id` |
| `webhook.test` | botão «Enviar teste» | `message`, `subscription_name` |

Uma subscrição escolhe uma lista de eventos ou **todos** (`*`), o que inclui os que vierem a existir. Se uma regra de automação usar um nome de evento próprio fora do formato `recurso.acao` (minúsculas, com ponto), só as subscrições com `*` o recebem.

### Confirmar que o aviso vem do CRM (assinatura)
`X-OpenCRM-Signature: t=<unix>,v1=<hex>`, em que `v1` é o HMAC-SHA256, com o teu segredo, do texto `"<t>.<corpo exatamente como chegou>"`. Verifica **sempre** e recusa carimbos com mais de 5 minutos (evita que um pedido capturado seja repetido mais tarde):

```js
const crypto = require("crypto");

function vemDoCrm(segredo, corpoEmTexto, cabecalho) {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(cabecalho ?? "");
  if (!m || Math.abs(Date.now() / 1000 - Number(m[1])) > 300) return false;
  const esperado = crypto.createHmac("sha256", segredo).update(`${m[1]}.${corpoEmTexto}`).digest();
  const recebido = Buffer.from(m[2], "hex");
  return recebido.length === esperado.length && crypto.timingSafeEqual(recebido, esperado);
}
```

Usa o corpo **em bruto** (antes de o converteres de JSON): reserializar muda os bytes e a assinatura deixa de bater.

### Entrega, repetição e duplicados
- Responde **`2xx` em menos de 10 segundos**. Faz o trabalho pesado depois de responderes. Qualquer outra resposta (incluindo redirecionamentos, que **não são seguidos**) conta como falha.
- Em caso de falha o CRM volta a tentar ao fim de cerca de **1 min, 5 min, 30 min, 2 h e 6 h** (6 tentativas no total); depois a entrega fica **falhada** e um Administrador pode **reenviá-la** na página.
- A garantia é **pelo menos uma vez**: podes receber o mesmo evento mais de uma vez (repetições, reenvios). **Deduplica pelo `id` do envelope**, que é igual em todas as repetições. A ordem entre eventos não é garantida: usa `occurred_at`.
- Um destino com **20 falhas seguidas** é desativado automaticamente (fica dito na página e na auditoria); reativa-se à mão depois de corrigido.
- Se o backend do CRM for abaixo no instante exato entre gravar a alteração e registar o evento, esse evento perde-se. É raro, mas para dados críticos complementa os webhooks com uma sincronização periódica por `updated_since`.

### Ids que desaparecem (duplicados juntados)
Quando se juntam registos duplicados (Fase 9k2), os ids em `merged_ids` deixam de existir: um `GET` por eles dá
`404`. Tudo o que apontava para eles passa para o id que fica. Quem guarda ids do CRM deve ouvir `*.merged` e
trocá-los.

As ligações por `external_id` também passam para o registo que fica. Se o registo que fica já tinha uma ligação da
mesma chave, a do que desapareceu apaga-se: esse `external_id` deixa de ser reconhecido.

### Variável antiga `N8N_WEBHOOK_URL`
Continua a funcionar como antes (um só URL, **sem assinatura nem repetição**, formato `{ event, payload, triggeredAt }`). É um modo **legado**: o recomendado é criar um webhook para o n8n na página e retirar a variável.

#### Não duplicar: `external_id`

Se o teu sistema tem um id próprio para o objeto (número do pedido da loja, id da submissão do formulário), envia-o em `external_id`. Se a **mesma chave** voltar a enviar o mesmo `external_id` — mesmo dias depois, fora das 24 h da idempotência —, nada é criado e a resposta é:

```json
{ "error": { "code": "conflict", "message": "Já existe um lead com este external_id", "details": { "existing_id": "…" } } }
```

Cada chave tem o seu próprio espaço de ids (duas lojas podem ter ambas um pedido «1001»). A resposta do lead inclui `external_id` (`null` se não foi enviado). Se o lead for apagado no CRM, o `external_id` fica livre. As **encomendas** (`POST /orders`) funcionam da mesma maneira («Já existe uma encomenda com este external_id»); se o rascunho for apagado no CRM, o `external_id` fica livre.

**Idempotência ou `external_id`?** Os dois: o `Idempotency-Key` protege as repetições de um mesmo pedido (*timeouts*, 24 h); o `external_id` protege contra o mesmo objeto enviado de novo em pedidos diferentes, sem limite de tempo.

## Política de versões

- Esta é a **v1**. **Dentro da v1 só se acrescenta**: rotas novas, campos novos nas respostas, parâmetros opcionais novos. Quem consome deve **ignorar campos que não conhece**.
- Valores novos em campos de enumeração (ex.: um novo `status`) também contam como acrescento: trata valores desconhecidos com cuidado.
- **Remover** ou **mudar o sentido** de algo exige uma **v2** (`/api/v2`), mantendo a v1 durante um período de descontinuação anunciado, com os cabeçalhos `Deprecation` e `Sunset` nas respostas da v1.
- Os **códigos de erro** (`error.code`) fazem parte do contrato; as **mensagens** são para pessoas e podem mudar.
- Um teste automático garante que toda a rota da `/api/v1` exige chave de API e declara os âmbitos, e que nenhuma delas aceita o login de uma pessoa.

## Boas práticas para quem integra

- Uma chave **por integração** e com o **mínimo de âmbitos**; dá-lhe um nome que diga de onde vem.
- Guarda a chave num sítio seguro (variável de ambiente, gestor de segredos); nunca em código ou em repositórios.
- Em erros `5xx`, `429` e *timeouts*, repete com **recuo exponencial** e o **mesmo** `Idempotency-Key`; em `4xx` (exceto `409`/`429`) corrige o pedido, não repitas às cegas.
- Respeita `Retry-After` no `429`.
