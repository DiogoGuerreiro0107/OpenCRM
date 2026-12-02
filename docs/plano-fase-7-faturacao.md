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

## Pacote 7b — Adaptador por ficheiros

Para programas de faturação sem API (ou com uma que não se quer abrir ao CRM): o CRM **deixa o pedido num ficheiro**
numa pasta partilhada e o programa (ou alguém, à mão) **deixa a confirmação noutro ficheiro**. Formato genérico (JSON
ou CSV) até se saber qual é o programa: um formato próprio de um programa (p. ex. o de importação do Wintouch) é só
mais uma variante da escrita, com as mesmas regras.

### Pastas (só dentro da permitida)
- **A pasta da faturação** é a variável de ambiente `BILLING_FILES_DIR` (definida por quem instala, não pela
  interface); sem ela, o adaptador por ficheiros diz que não está configurado. No Docker: `./faturacao` montada em
  `/app/faturacao` (pode ser uma partilha de rede onde o programa também chega).
- **Nas definições** (Administrador): a subpasta de **saída** (por omissão `saida`) e a de **entrada** (por omissão
  `entrada`), sempre **relativas** à pasta da faturação: sem caminhos absolutos, sem `..`, sem começar por `.`,
  diferentes e sem uma dentro da outra. Depois de criadas, o caminho real (`realpath`, que resolve atalhos) tem de
  continuar dentro da pasta da faturação.
- Organização:

| Pasta | Quem escreve | Para quê |
|---|---|---|
| `<saida>/` | CRM | os pedidos, um ficheiro por pedido (`EN-0001_crm-<id>.json` ou `.csv`) |
| `<entrada>/` | programa | as confirmações (`.json` ou `.csv`, qualquer nome) |
| `<entrada>/processados/` | CRM | as confirmações já lidas |
| `<entrada>/com-erro/` | CRM | as que não se perceberam (com um `.motivo.txt` ao lado) |
| `.opencrm/enviados/` | CRM | cópia de cada pedido exportado (o registo de que foi enviado) |
| `.opencrm/resultados/` | CRM | o resultado de cada pedido, tirado das confirmações (`crm-<id>.json`) |

O registo do adaptador vive **em ficheiros, um por pedido** (e não no estado do módulo na base de dados): nada cresce
sem fim num só valor, duas escritas ao mesmo tempo nunca se pisam, e quem olha para a pasta vê o que se passou.

### Saída
- **JSON:** o pedido canónico tal como está na fila (`formatVersion: 1`, `createdAt`, e os campos do
  `BillingDocumentRequest`).
- **CSV:** uma linha por linha da encomenda, com os dados do documento repetidos; separador `;`, ponto decimal, UTF-8
  com BOM, fim de linha CRLF (abre bem no Excel e nos programas Windows). Colunas: `key;reference;customerReference;
  customerName;customerTaxId;customerEmail;customerAddress;customerPostalCode;customerCity;customerCountry;lineNumber;
  sku;description;quantity;unitPrice;discountPct;vatRate;lineTotal;subtotal;vatTotal;total;notes`.
- **Escrita atómica:** o ficheiro escreve-se com um nome escondido (`.<nome>.tmp`), regista-se a cópia em
  `.opencrm/enviados/` e só então se renomeia para o nome final — o programa nunca vê meio ficheiro, e em qualquer
  ponto em que o backend pare se sabe o que aconteceu (sem cópia: não foi; com cópia e o temporário: falta renomear;
  com cópia sem temporário: foi).
- **Idempotente:** se já há resultado, devolve-o; se já foi enviado, «aceite» (não volta a escrever — o programa pode
  já o ter levado da pasta).

### Entrada (confirmações)
- **JSON:** um objeto ou uma lista: `{ "key": "crm-…", "number": "FT A/123", "externalId": "…", "issuedAt": "…" }`
  para emitido (`externalId` e `issuedAt` opcionais), ou `{ "key": "crm-…", "error": "motivo" }` para recusado.
- **CSV:** cabeçalho `key;number;externalId;issuedAt;error` (aceita `,` em vez de `;`), uma linha por pedido.
- **Quando se lê:** ao confirmar um pedido (`checkDocument`), o adaptador lê todas as confirmações novas: guarda o
  resultado de cada chave em `.opencrm/resultados/` e move o ficheiro para `processados/`. Ignora ficheiros
  escondidos, `.tmp` e os alterados há menos de 5 segundos (ainda a ser escritos). Um ficheiro que não se percebe vai
  para `com-erro/` com o motivo; um registo mau não estraga os outros do mesmo ficheiro.
- **Emitido ganha sempre:** uma recusa nunca apaga um «emitido» já registado.
- **Recusado:** novo resultado `REJECTED` no contrato (`checkDocument`); o núcleo trata-o como uma recusa no envio
  (conta a tentativa, recua, quarentena à 5.ª). Ao repetir, o adaptador apaga o resultado e a cópia antigos e exporta
  de novo com **a mesma chave** — o programa nunca deve emitir duas vezes a mesma chave (fica escrito no contrato do
  formato).

### Ligação e erros
- **Testar ligação:** a variável definida, as pastas válidas e dentro da permitida, criadas se faltarem, e com
  escrita (o teste escreve e apaga um ficheiro em `.opencrm/`, nunca na saída, que o programa lê); diz quantas
  confirmações estão por ler e quantas em `com-erro/`.
- **Pasta mal configurada ao enviar:** como nada foi escrito, conta como recusa (repete com recuo e acaba em
  quarentena, com o motivo à vista), nunca como resultado incerto.
- Os detalhes do formato ficam em `docs/faturacao-ficheiros.md`, para quem configurar o programa.

### Definições do módulo `faturacao`
O programa passa a ter a opção «Ficheiros (pasta partilhada)»; novos campos `filesFormat` (JSON / CSV),
`filesExportFolder` e `filesImportFolder` (só no programa por ficheiros).

### Fora do 7b
- Registar à mão o número de um pedido à espera (se a confirmação nunca chegar, cria-se o ficheiro de confirmação à
  mão, como documentado).
- Formatos de programas concretos (entram quando se souber o programa).

### Validação prevista
- Unitários: validação das pastas (absolutas, `..`, escondidas, iguais, uma dentro da outra, atalho para fora),
  escrita JSON e CSV (escape de `;`, aspas e quebras de linha; BOM; CRLF), leitura das confirmações (JSON objeto e
  lista, CSV com `;` e `,`, registos maus, ficheiros recentes/escondidos ignorados, emitido ganha à recusa),
  idempotência e retoma depois de paragem em cada ponto da escrita.
- e2e com uma pasta temporária: pedir → ficheiro na saída → «à espera do número» → confirmação na entrada → emitida
  (número, ligação externa, timeline, webhook) e o ficheiro em `processados/`; recusa por ficheiro → repete e volta a
  exportar com a mesma chave; ficheiro estragado → `com-erro/`; pasta mal configurada → recusa com o motivo; testar
  ligação.
- Prova por mutação; sem migração; browser na base de testes com uma pasta temporária.

### Execução do 7b (2026-11-30)
**Implementado como planeado**, com estes pormenores:
- **Código:** `apps/backend/src/billing/providers/files.ts` (pastas, escrita JSON/CSV, leitura das confirmações, o
  adaptador); o núcleo (`billing.service.ts`) regista o programa «ficheiros» (lê `BILLING_FILES_DIR` a cada chamada)
  e trata o `REJECTED` de `checkDocument` como uma recusa no envio (a mesma função para os dois casos).
- **O registo do envio** guarda o nome do ficheiro e a hora (não uma cópia do conteúdo), num ficheiro por chave e
  independente do formato: mudar de JSON para CSV a meio nunca faz sair o mesmo pedido duas vezes.
- **As pastas validam-se também ao gravar as definições:** as regras que o formato genérico das definições não
  exprime ficam em `modules/module-settings-rules.ts` (hoje só a da faturação), verificadas sobre os valores como
  ficam depois da alteração.
- **Reforço:** o nome guardado no registo do envio é reduzido ao nome do ficheiro, para um registo mexido à mão nunca
  levar a escrita para fora da pasta de saída.
- **Docker:** `BILLING_FILES_DIR=/app/faturacao`, montada de `BILLING_FILES_HOST_DIR` (por omissão `./faturacao`,
  fora do Git). Guia do formato em [faturacao-ficheiros.md](faturacao-ficheiros.md).
- **Interface:** sem alterações — o formulário das definições é gerado (aparecem o formato e as duas pastas), e
  «Testar ligação» mostra o estado das pastas.

**Validação:**
- 19 unitários novos (`files.spec.ts`) e 5 e2e novos (`billing-files.e2e-spec.ts`, com uma pasta temporária).
  Bateria completa: 602 e2e e 387 unitários.
- **Prova por mutação:** 28 mutações, todas apanhadas (uma refeita porque a primeira versão só falhava por não compilar).
- **Sem migração** (nada muda na base de dados).
- **Browser:** base de testes, Administrador, programa por ficheiros em CSV numa pasta temporária: «Testar ligação» mostrou as
  pastas prontas; gravar a pasta de saída `../fora` foi recusado com o motivo; EN-0001 → «Pedir fatura» → «À espera
  do número» e o CSV na saída (BOM, `;`, duas linhas); com o ficheiro levado e uma confirmação CSV na entrada, a
  tarefa de minuto a minuto pôs a encomenda em «Emitida — FT A/2026/101» sem recarregar, com a nota na atividade e
  a confirmação em `processados/`.

## Pacote 7c — Reconciliação do stock

A faturação manda no stock (D3): o CRM **lê** o stock do programa, **compara** com o seu e **guarda um relatório das
diferenças**. Nunca corrige — quem acerta é uma pessoa, com um acerto de contagem no produto (Fase 5b), depois de
perceber a diferença (uma encomenda enviada no CRM e ainda não faturada no programa, por exemplo, é uma diferença
legítima e passageira).

### Contrato (`billing/billing-provider.ts`)
Um método **opcional** no `BillingProvider` (um programa que não dê o stock simplesmente não o tem):
```ts
interface BillingStockItem { sku: string; quantity: number; description?: string | null }
interface BillingStockSnapshot {
  items: BillingStockItem[];
  asOf: string | null;   // a hora a que o stock se refere, se o programa a disser
  source: string;        // de onde veio, para o relatório («ficheiro stock-0612.csv»)
}
readStock?(): Promise<BillingStockSnapshot>;
```

### A comparação (núcleo, `billing/stock-compare.ts` e `billing/stock-reconciliation.service.ts`)
- **Pela referência:** a do programa, sem espaços nas pontas e em maiúsculas, contra a do produto (já em maiúsculas).
  A mesma referência repetida no programa (p. ex. um armazém por linha) **soma-se**.
- **Com o stock atual do CRM** (`stockOnHand`, físico; não o disponível), lido depois de o programa responder.
- **Duas casas decimais**, como no CRM.
- **O que fica no relatório** (só as diferenças; o que bate certo conta-se mas não se guarda linha a linha):

| Tipo | Quando |
|---|---|
| Diferente | o produto controla stock e as quantidades não batem certo |
| Só no CRM | o produto controla stock, tem stock ≠ 0 e o programa não o tem |
| Só no programa | a referência não existe no catálogo e o programa tem stock ≠ 0 |
| Não controla stock no CRM | o produto existe mas não controla stock (serviço, revenda direta) e o programa tem stock ≠ 0 |

  A diferença é sempre **programa − CRM** (positiva: o programa tem mais).
- **Nunca compara meio stock:** se o programa falhar, demorar mais de 60 s, devolver uma lista vazia ou um registo
  inválido (referência vazia ou com mais de 100 caracteres, quantidade que não é número), o relatório fica
  **falhado**, com o motivo, e sem linhas — um stock incompleto mostrava diferenças falsas em tudo o que faltasse.
- **Uma comparação de cada vez**, garantida pela base de dados (um valor único só preenchido na que está a correr);
  uma que ficou «a correr» há mais de 15 minutos (o backend parou a meio) passa a falhada antes de começar outra.
- **Ficam os 60 relatórios mais recentes** (dois meses de comparações diárias); os mais antigos apagam-se ao gravar
  um novo.

### Tarefa agendada `billing.stock-compare`
Todos os dias às 6:00 (dona `faturacao`). Sem o módulo Stock ligado, ou com um programa que não dá o stock, não faz
nada (passagem sem trabalho). Uma comparação falhada conta como falha da tarefa (o registo e o disjuntor das tarefas
mostram-na). Desliga-se na página das tarefas agendadas, como as outras.

### Os dois adaptadores
- **Simulado:** devolve o stock do próprio CRM, e com a nova definição «Stock na simulação» = «com diferenças» (por
  omissão) muda-o de forma fixa — tira o 1.º produto (por referência), soma 1 a cada 4.º e junta uma referência que o
  CRM não tem (`SIM-SO-NO-PROGRAMA`, 3 unidades) —, para se ver o relatório sem programa nenhum.
- **Ficheiros:** o programa deixa o stock numa **terceira subpasta**, `filesStockFolder` (por omissão `stock`; as
  mesmas regras das outras duas: relativa, dentro da pasta da faturação, diferente e fora das outras). O CRM lê o
  ficheiro `.csv` ou `.json` **mais recente** (ignora os escondidos, `.tmp` e os alterados há menos de 5 s) e **não o
  move nem apaga** — a pasta é do programa, que normalmente o substitui. A hora do stock é o `asOf` do ficheiro (JSON)
  ou a hora a que o ficheiro foi alterado.
  - **CSV:** cabeçalho com `sku` e `quantity` (e `description`, opcional; outras colunas ignoram-se); `;` ou `,`;
    com `;`, a quantidade aceita vírgula decimal (`12,5`), como o Excel português a escreve.
  - **JSON:** uma lista `[{ "sku": "…", "quantity": 12 }]` ou `{ "asOf": "…", "items": [ … ] }`.
  - Até 20 MB e 100 000 linhas. Formato documentado em `docs/faturacao-ficheiros.md`.
  - «Testar ligação» passa a dizer também qual é o último ficheiro do stock (ou que não há nenhum).

### API (módulo `faturacao`)
- `GET /billing/stock/reconciliations` — os relatórios, mais recentes primeiro (paginado).
- `GET /billing/stock/reconciliations/:id` — o resumo (quando, quem pediu ou se foi a tarefa, de onde veio o stock e
  a hora dele, quantos produtos comparados, quantas diferenças de cada tipo, o erro se falhou).
- `GET /billing/stock/reconciliations/:id/lines` — as diferenças, paginadas, com pesquisa (referência ou nome) e filtro
  pelo tipo.
- `POST /billing/stock/reconciliations` — «Comparar agora» (área «Faturação», na auditoria); responde com o relatório
  já feito (a leitura de um ficheiro ou do simulado é rápida; um programa por API tem o limite de 60 s).
- Ver é para todos os que veem a faturação; comparar usa a área «Faturação».

### Interface
**Configurações → Comparação do stock** (área «Faturação», ao lado da Faturação, e uma ligação na página da
Faturação):
- explicação curta (o programa manda; o CRM nunca corrige; para acertar, um acerto de contagem no produto);
- «Comparar agora»;
- o relatório escolhido (por omissão o mais recente): quando e como foi feito, de onde veio o stock e a hora dele,
  os totais por tipo e, se falhou, o motivo;
- as diferenças: pesquisa, filtro pelo tipo, tabela (referência com ligação ao produto, nome, no CRM, no programa,
  diferença, tipo), paginada;
- o histórico dos relatórios (paginado), para abrir um anterior;
- atualiza-se sozinha quando acaba uma comparação (tempo real).

### Migração
Duas tabelas novas (`StockReconciliation`, `StockReconciliationLine`) e dois enums; `CHECK` para a regra «a correr ⇔
trinco preenchido». Nada existente muda.

### Fora do 7c
- Acertar o stock a partir do relatório (um botão por linha que faz o acerto de contagem): fica para depois de se ver
  como a equipa usa o relatório. Hoje acerta-se no produto, como sempre.
- Mostrar a última diferença na ficha do produto; avisar por webhook ou notificação quando há diferenças.
- Stock por armazém (o CRM tem um só stock por produto; o do programa soma-se).

### Validação prevista
- Unitários: a comparação (cada tipo, somas de referências repetidas, maiúsculas e espaços, arredondamento, zeros que
  não contam, produtos inativos), a leitura do ficheiro do stock (CSV com `;` e `,`, vírgula decimal, JSON lista e
  objeto, registos maus, o mais recente, ignorados os escondidos e recentes) e as pastas com a terceira subpasta; o
  simulado com e sem diferenças.
- e2e: comparar agora com o simulado (tipos e totais, linhas paginadas, pesquisa e filtro), permissões e módulo
  desligado, módulo Stock desligado, uma de cada vez (duas ao mesmo tempo: a segunda recusada), uma «a correr»
  antiga passa a falhada, falha do programa e lista vazia (relatório falhado sem linhas, tarefa falhada), retenção,
  o adaptador por ficheiros com uma pasta temporária, a tarefa agendada.
- Prova por mutação; ensaio da migração numa cópia da base de desenvolvimento; browser na base de testes.

### Execução do 7c (2026-12-01)
**Implementado como planeado**, com estes pormenores:
- **Código:** `billing/stock-compare.ts` (a comparação, pura), `billing/stock-reconciliation.service.ts` e
  `.controller.ts` (relatórios, «comparar agora», a tarefa `billing.stock-compare`); o contrato ganhou `readStock?()`;
  o simulado e o por ficheiros implementam-no (`parseStockFile` no por ficheiros).
- **Arredondamento:** as quantidades passam a cêntimos de unidade como o Postgres arredonda (metade para longe do zero),
  sem o erro de vírgula flutuante de `1.005 × 100`.
- **O trinco** é a coluna `runningLock` (única, só `'running'` e só na que corre) com `CHECK`s na migração: a base de
  dados recusa duas a correr, um trinco numa acabada e uma acabada sem hora de fim. Uma coluna única em vez de um índice
  parcial, que o schema do Prisma não descreve (como o `preferredFor` dos fornecedores dos produtos).
- **A gravação do relatório** só acontece se a comparação ainda estiver «a correr» (se entretanto tivesse sido dada
  como interrompida, não se grava nada).
- **Mensagem de «Testar ligação»** do programa por ficheiros: acrescenta a pasta do stock e o último ficheiro.
- **Interface:** Configurações → Comparação do stock (área «Faturação»), com ligação na página da Faturação; tempo real
  (`stock-reconciliation`); o rótulo da auditoria `billing.stock_compared`.

**Validação:**
- 12 unitários novos (`stock-compare.spec.ts` e mais em `files.spec.ts`) e 7 e2e novos
  (`stock-reconciliation.e2e-spec.ts`). Bateria completa: 609 e2e e 399 unitários.
- **Prova por mutação:** 35 mutações, todas apanhadas. Quatro (S1, S4, F3, M2) foram refeitas porque a primeira versão só falhava por não
  compilar; refeitas, também são apanhadas por testes a falhar.
- **Migração:** ensaio numa cópia da base de desenvolvimento — aplicada sem desvio do schema; dados existentes iguais
  (só a linha nova em `_prisma_migrations`); reverter devolveu exatamente o schema e os dados de antes; voltar a aplicar
  deu o mesmo schema. Aplicada na base de desenvolvimento depois de uma cópia de segurança.
- **Browser:** base de testes, Administrador. Programa simulado: «Comparar agora» → 4 diferenças, como a simulação manda (o
  1.º produto só no CRM, +1 no 2.º e no 6.º, a referência que só o programa tem); a pesquisa «toner» com o tipo
  «Diferente» deixa só a TON-YL. Programa por ficheiros (CSV com vírgula decimal): 5 diferenças, uma de cada tipo,
  e a TON-MG (zero, fora do ficheiro) não conta. Um ficheiro mais recente com uma quantidade inválida → «Falhou»,
  com a linha no motivo e sem linhas guardadas. A tarefa agendada corrida pela API apareceu no histórico sem
  recarregar («tarefa agendada»). «Testar ligação» mostra o último ficheiro do stock. Na consola, só os 401/403 da
  página de entrada.
