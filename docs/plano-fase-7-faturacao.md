# Fase 7 — Faturação (plano, 2026-11-28)

Oitava fase da [reorganização modular](plano-reorganizacao-modular.md) (§3.7, decisão D3) e o «E3» do
[desenho de extensões e API](plano-extensoes-e-api.md) (§7). Depende das encomendas (Fase 6) e da base de extensões
(E1: manifesto, definições com segredos, tarefas agendadas com disjuntor).

**Objetivo:** o CRM **pede** os documentos ao programa de faturação — nunca os emite — e sabe o que lhes aconteceu, sem
perder pedidos com o programa em baixo e sem criar duas faturas para a mesma encomenda. Mais tarde, compara o stock
com o do programa (que manda, D3) e mostra as diferenças.

## Decisões já tomadas (não se revisitam aqui)
- **E7:** o CRM não emite faturas nem orçamentos; o programa de faturação (certificado) é que emite. O CRM guarda a
  **referência** do documento emitido (número, id externo).
- **E5:** um só programa de faturação por instalação.
- **D3:** a faturação manda no stock; o CRM compara e mostra as diferenças, **nunca corrige em silêncio**.
- **O programa concreto não interessa ao núcleo:** o núcleo define o contrato `BillingProvider`; cada programa é um
  adaptador. Este plano traz **dois adaptadores de referência** (regra de dois): um **simulado** (testes, demonstração
  e o comportamento de referência) e um **por ficheiros** (muitos programas só importam ficheiros, sem API). Quando se
  souber o programa (ex.: o Wintouch), o adaptador dele é um pacote pequeno que cumpre o mesmo contrato.

## O que existe hoje
- Encomendas com cliente (empresa com NIF e morada, ou contacto), linhas com referência, preço, desconto e IVA, e
  totais indicativos; estados até «entregue» (Fase 6).
- Ligações a ids externos (`ExternalLink`), webhooks, tarefas agendadas com registo e disjuntor (E1.2), definições
  com segredos cifrados (E1.3), extensões instaladas (E1.4).
- Nada liga o CRM a um programa de faturação.

## Pacotes (cada um com PR próprio)

| Pacote | Entrega | Risco |
|---|---|---|
| **7a — Pedidos de fatura e fila de saída** | Módulo `faturacao`; contrato `BillingProvider` e modelo canónico do pedido; **fila de saída** (um pedido por encomenda, idempotente, repetições com recuo, quarentena, resultado incerto confirmado antes de repetir); adaptador **simulado**; «Pedir fatura» na encomenda e o estado; Configurações → Faturação (fila, testar ligação, tentar de novo) | Alto |
| **7b — Adaptador por ficheiros** | O pedido sai como ficheiro (JSON e CSV) numa pasta de exportação; a confirmação (número do documento) entra por um ficheiro numa pasta de importação; pastas configuradas, só dentro das permitidas | Médio |
| **7c — Reconciliação do stock** | O adaptador lê o stock do programa; uma tarefa agendada compara com o do CRM e guarda um **relatório de diferenças** (nunca corrige); página com o relatório e «comparar agora» | Médio |

Fora desta fase: notas de crédito e anulações (entram quando houver o primeiro programa real), orçamentos pedidos ao
programa (Fase 8 / propostas internas), adaptadores de extensões instaladas a implementar o contrato (o registo de
fornecedores fica pronto para isso, mas só quando houver uma), pedido automático ao enviar a encomenda.

## Decisões assumidas (a rever)
- **Pedido à mão** («Pedir fatura» na encomenda confirmada, enviada ou entregue), não automático. Automático (p. ex.
  ao enviar) é uma regra fácil de acrescentar depois, quando se souber como a equipa trabalha.
- **Um pedido de fatura por encomenda.** Repetir reaproveita o mesmo pedido (e a mesma chave de idempotência); não há
  forma de pedir uma segunda fatura para a mesma encomenda.
- **Módulo opcional `faturacao`**, desligado por omissão (depende de `encomendas`), com a área de escrita nova
  «Faturação» (por omissão: Administrador, Backoffice, Financeiro).
- **O pedido leva uma fotografia da encomenda** (cliente com NIF e morada, linhas, totais) tirada no momento em que é
  pedido; mudanças posteriores à encomenda não mudam o que foi pedido.
- **Sem NIF não se pede fatura com cliente identificado:** o pedido vai com o NIF que houver, e o adaptador decide
  (p. ex. «consumidor final»). O CRM avisa, não bloqueia.

## Pacote 7a — Pedidos de fatura e fila de saída

### Contrato (`billing/billing-provider.ts`)
```ts
interface BillingProvider {
  id: string;                     // "simulado", "ficheiros"…
  label: string;
  testConnection(): Promise<{ ok: boolean; message: string }>;
  /** Envia o pedido. Idempotente pela chave: repetir com a mesma chave nunca cria dois documentos. */
  sendDocument(doc: BillingDocumentRequest): Promise<BillingResult>;
  /** O que aconteceu a um pedido (para resultados incertos e confirmações assíncronas). */
  checkDocument(idempotencyKey: string): Promise<BillingResult | { status: "NOT_FOUND" }>;
}
type BillingResult =
  | { status: "ISSUED"; externalId: string; number: string; issuedAt?: string }
  | { status: "ACCEPTED" };      // recebido; o número chega depois (ex.: ficheiros)
```
Um erro **definitivo** (o programa recusou: dados inválidos) é `BillingRejectedError`; qualquer outro erro conta como
**resultado incerto** (pode ter chegado ao programa).

### Pedido canónico (`BillingDocumentRequest`)
`kind: "INVOICE"`, `idempotencyKey` (`crm-<id do pedido>`), `reference` (o código da encomenda, «EN-0001»),
`customerReference`, `customer` (nome, NIF, email, morada, código postal, localidade, país — da empresa, ou do
contacto se não houver empresa), `lines` (referência, descrição, quantidade, preço sem IVA, desconto, taxa de IVA) e
`totals` (sem IVA, IVA, total), como estão na encomenda no momento do pedido.

### Fila de saída (`BillingRequest`)
Um pedido por encomenda: estado, fornecedor, chave de idempotência (única), a fotografia do pedido, tentativas,
próxima tentativa, último erro, id externo e número do documento, quem pediu e quando.

| Estado | Significa | Passa a |
|---|---|---|
| `PENDING` | por enviar (ou a repetir depois de um erro definitivo) | `SENDING` |
| `SENDING` | a ser enviado agora (reservado pela tarefa) | `ISSUED`, `WAITING`, `PENDING`, `UNKNOWN`, `FAILED` |
| `WAITING` | o programa recebeu; falta o número | `ISSUED` (ao confirmar) |
| `UNKNOWN` | resultado incerto (sem resposta) | `ISSUED` ou `PENDING` (se o programa disser que não o tem) — **nunca se reenvia às cegas** |
| `ISSUED` | emitido: número e id externo guardados | — |
| `FAILED` | quarentena: recusado 5 vezes; à espera de alguém | `PENDING` com «Tentar de novo» |

- **Tarefa agendada nova** `billing.deliver` (de minuto a minuto, dona `faturacao`): envia os `PENDING` cuja hora
  chegou, confirma os `UNKNOWN` e os `WAITING` com `checkDocument`. Recuo depois de um erro definitivo: 1, 5, 30 min,
  2 h; à 5.ª recusa, quarentena. Limite de tempo por chamada ao programa: 30 s (passado isso, resultado incerto).
- **Emitido:** número e id externo no pedido, uma `ExternalLink` da encomenda (`billing:<fornecedor>`), nota na
  timeline («Fatura FT SIM/1 emitida no programa de faturação») e o webhook novo `order.invoiced`.
- **Uma só tarefa envia** (reserva com `SENDING` dentro de uma transação): dois pedidos ao mesmo tempo nunca enviam o
  mesmo pedido duas vezes.

### Adaptador simulado (`billing/providers/simulated.ts`)
Emite «FT SIM/<n>» de forma idempotente (guarda o que emitiu no estado da extensão). Nas definições da faturação,
«comportamento da simulação»: emite / recusa (erro definitivo) / não responde (resultado incerto, mas emite) / aceita
e confirma depois (assíncrono). Serve aos testes, à demonstração e como referência para quem escrever um adaptador.

### Definições do módulo `faturacao`
`provider` (lista: Simulado, e mais tarde Ficheiros) e `simulation` (o comportamento acima, só no simulado).

### Interface
- **Encomenda:** cartão «Faturação» — «Pedir fatura» (com a área «Faturação», módulo ligado, encomenda confirmada,
  enviada ou entregue e com linhas), o estado do pedido, o número quando emitido, o erro e «Tentar de novo» em
  quarentena, e o aviso se o cliente não tiver NIF.
- **Configurações → Faturação:** o fornecedor e a simulação (formulário gerado), «Testar ligação», a fila (filtro por
  estado, com a encomenda, tentativas, último erro, número) e «Tentar de novo».

### Migração
Uma tabela nova (`BillingRequest`) com os estados; nada existente muda.

### Validação prevista
- Unitários: o pedido canónico a partir de uma encomenda (empresa / só contacto / sem NIF), o recuo, as transições.
- e2e: pedir (permissões, estados da encomenda, módulo desligado, um só pedido por encomenda), emitir com o simulado
  (número, ligação externa, timeline, webhook), recusar até à quarentena e «tentar de novo», resultado incerto
  confirmado sem reenviar, aceite e confirmado depois, concorrência (duas passagens da tarefa ao mesmo tempo enviam
  uma vez), a fotografia não muda com a encomenda.
- Prova por mutação; ensaio da migração; browser na base de testes.

### Execução do 7a (2026-11-28)
**Implementado como planeado**, com estes pormenores:
- **Código** em `apps/backend/src/billing/`: `billing-provider.ts` (contrato e erros), `billing-document.ts` (pedido
  canónico, recuo, prazos), `providers/simulated.ts`, `billing.service.ts` (pedir, repetir, fila, confirmações) e
  `billing.controller.ts` (`GET /billing/requests`, `GET /billing/requests/:id`, `GET /billing/orders/:orderId`,
  `POST /billing/requests`, `POST /billing/requests/:id/retry`, `POST /billing/test`; ver para todos, escrever com a
  área «Faturação»; pedir e repetir na auditoria).
- **Fila:** a reserva é uma transação com `FOR UPDATE SKIP LOCKED` (entre processos) e, dentro do processo, as
  passagens pedidas ao mesmo tempo juntam-se numa só (com mais uma no fim, se chegou trabalho entretanto) — um teste
  com seis passagens simultâneas esgotou a espera do Prisma por uma ligação. Cada pedido novo dispara logo uma
  passagem em segundo plano; a tarefa de minuto a minuto apanha o resto.
- **O pedido canónico** usa o nome fiscal da empresa (ou o comercial), a morada e o NIF; sem empresa, o contacto. As
  notas internas da encomenda **não** vão para o programa; a morada de entrega vai nas notas do pedido.
- **Emitido:** além do número e do id externo, uma `ExternalLink` (`billing:<programa>`), a nota na timeline (de quem
  pediu) e o webhook `order.invoiced` (documentado em [api-publica.md](api-publica.md)).
- **Interface:** cartão «Faturação» na ficha da encomenda (só com o módulo ligado) e Configurações → Faturação (o
  formulário das definições só para o Administrador; «Testar ligação» e a fila para quem tem a área). O menu mostra
  «Faturação» a quem tem a área.
- **Testes que já existiam** e passaram a contar com a faturação: módulos ativos por omissão (todos menos a
  faturação), dependências, áreas de escrita e as permissões por omissão de cada papel.

**Validação:**
- Unitários novos (`billing.spec.ts`: pedido canónico, recuo, programa simulado) e 8 e2e novos
  (`billing.e2e-spec.ts`). Bateria completa: 597 e2e e 368 unitários.
- **Prova por mutação:** 26 mutações, 24 apanhadas e 2 equivalentes (sem o `SKIP LOCKED` o `FOR UPDATE` também
  impede o envio duplo, só mais devagar; a idempotência do simulado repete-se dentro da emissão). Escapou na primeira
  corrida a data de emissão, que passou a ser verificada.
- **Migração** (uma tabela e um enum) ensaiada numa cópia da base de desenvolvimento, com uma encomenda criada na
  cópia: os CHECK (tentativas, emitido com número, id e data), o único por encomenda, a chave estrangeira e o enum
  recusam o que devem; sem desvio; reversão com impressões digitais iguais (a04a1723… e f2948693…). Base de
  desenvolvimento migrada depois de uma cópia de segurança.
- **Browser** (base de testes, Administrador): EN-0001 (Gráfica, com NIF) → «Pedir fatura» → «Emitida — Fatura FT
  SIM/1» e a nota na atividade, sem recarregar; com a simulação em «Recusa», EN-0003 (Acme, sem NIF) mostrou o aviso
  de cliente sem NIF, «Recusado 1 vez; volta a tentar às …» e o motivo; a fila em Configurações → Faturação mostrou
  os dois; nenhum pedido falhado.
