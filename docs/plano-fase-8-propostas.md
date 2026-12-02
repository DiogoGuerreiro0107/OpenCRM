# Fase 8 — Propostas internas (plano, 2026-12-02)

Nona fase da [reorganização modular](plano-reorganizacao-modular.md) (§3.9, decisão D2 revista). Depende dos itens de
trabalho (Fase 2), dos produtos com custo por fornecedor (Fase 5) e reaproveita o desenho das encomendas (Fase 6a).

**Objetivo:** a equipa prepara no CRM a **versão interna** de uma proposta — linhas, preços, custos, **margem** e
estado — ligada ao cliente e à oportunidade, e sabe o que foi proposto, por quanto e com que margem. O CRM **não
emite** a proposta: o documento que o cliente recebe continua a sair do `globaltoner-orcamentos` (ou do programa de
faturação), e o CRM guarda só a **referência** desse documento.

## Decisões já tomadas (não se revisitam aqui)
- **D2 (revista, 2026-11-11):** o CRM não emite orçamentos nem faturas. A proposta interna é **só para uso da equipa**,
  marcada «documento interno — sem valor comercial ou fiscal», **sem PDF** nem numeração para o cliente. O CRM não
  substitui o `globaltoner-orcamentos`.
- **Catálogo (resposta do utilizador, 2026-12-02):** na 8a as propostas usam os produtos do CRM e linhas livres; a
  **importação** do catálogo do `globaltoner-orcamentos` para os produtos do CRM é um pacote à parte (8b). O
  `globaltoner-orcamentos` fica como está.
- **Valores (resposta do utilizador, 2026-12-02):** cada linha é de **pagamento único** ou **mensal** (renting,
  contratos); totais e margem separados para cada um. O custo por página fica como nota da linha.

## O que o `globaltoner-orcamentos` faz (análise, 2026-12-02)
Aplicação React + `json-server` à parte (sem git), na rede local. Lida só para esta análise.
- **Catálogo próprio** num ficheiro JSON (`data/db.json`):
  - **49 impressoras**: PVP, renting mensal (só o equipamento, pack 500 B/N, pack 1000 B/N, pack 1000 B/N + 200
    cor), custo por página B/N e cor (com garantia e com manutenção), manutenção, garantia e características
    (velocidade, memória, rede, duplex, imagens);
  - **cerca de 5000 consumíveis**: código, tipo (toner, tambor, tinteiro…), descrição, rendimento, PVP e modelos
    compatíveis.
  - **Não tem custos de compra** (só PVP) — a margem não se calcula lá.
- **Gera dois tipos de proposta** em HTML para imprimir (PDF pelo browser):
  - **impressoras:** por equipamento, modalidade renting, aquisição ou ambas, o pack de renting, contrato de garantia,
    manutenção à parte e observações; com o volume de páginas, um estudo de custos e uma tabela comparativa;
  - **consumíveis:** artigos escolhidos (filtro por tipo e modelo compatível), quantidades, subtotal, IVA 23% e total.
- **Não guarda as propostas**: o cliente é texto livre, não há número, estado nem histórico.

**Consequência para o desenho:** nada se duplica na 8a. O que o CRM acrescenta é o que falta lá: **guardar** o que foi
proposto a quem, o **custo e a margem** (o CRM tem o custo por fornecedor), o **estado** e a ligação à oportunidade.
A sobreposição é o catálogo, que a 8b resolve importando-o.

## Pacotes (cada um com PR próprio)

| Pacote | Entrega | Risco |
|---|---|---|
| **8a — Propostas internas** | Módulo `propostas`; proposta com cliente, oportunidade (opcional), validade e referência externa; linhas do catálogo ou livres, **únicas ou mensais**, com preço, desconto, IVA e **custo**; totais e **margem** separados (únicos, mensais e total do contrato); estados rascunho → preparada → enviada → aceite/rejeitada; lista, ficha, cartões na empresa, contacto e oportunidade, timeline, campos personalizados | Médio |
| **8b — Importação do catálogo** | Importar o catálogo do `globaltoner-orcamentos` (o ficheiro dele) para os produtos do CRM, pela referência: cria os que faltam e atualiza o preço dos que existem, com pré-visualização e relatório; nunca apaga | Médio |
| **8c — Acompanhamento** | Itens de trabalho ligados à proposta (ex.: «Acompanhar proposta» ao marcar como enviada); gatilhos de automação e eventos de webhook do estado da proposta; validade a expirar | Médio |

Os pacotes 8b e 8c detalham-se quando chegar a vez de cada um (como nas fases anteriores).

Fora desta fase: PDF ou envio da proposta ao cliente (D2), numeração para o cliente, aprovações acima de um valor
(§4 do plano geral), passar uma proposta aceite a encomenda, preços por cliente, mudar o `globaltoner-orcamentos` para
ler o catálogo do CRM.

## Decisões assumidas (a rever)
- **Modelo próprio (`Proposal`), não um subtipo de item de trabalho.** Como nas encomendas (6a): a proposta tem linhas,
  totais e estados fixos, que são código; o trabalho das pessoas (preparar, ligar ao cliente) continua nos itens de
  trabalho, ligados à proposta no 8c. Desvio ao §3.4/§3.9, que a punham como `WorkItem`.
- **Estados fixos em código:** rascunho → preparada → enviada → aceite ou rejeitada (com motivo). «Preparada» pode
  voltar a rascunho (é interna; ainda não saiu). Enviada, aceite e rejeitada não voltam atrás.
- **Cliente = empresa e/ou contacto** (pelo menos um, CHECK), como nas encomendas. A **oportunidade** é opcional e tem
  de ser do mesmo cliente (empresa ou contacto da oportunidade). Aceitar a proposta **não mexe** na oportunidade
  (nem no valor nem no passo): mostra-se na ficha dela, e quem a gere decide.
- **Duração do contrato na proposta, não na linha:** as linhas mensais partilham a duração (meses) da proposta, como
  num contrato de renting. Total do contrato = únicos + mensais × meses (só com duração definida).
- **Custo por linha**, com 4 casas (como nas compras): o custo do fornecedor preferido do produto (senão o único), ou
  0; editável. Nas linhas livres, o custo escreve-se à mão.
- **Margem = valor sem IVA (já com desconto) − custo**, por linha e nos totais, em euros e em percentagem do valor.
- **Quem vê custos e margens:** quem tem a área de escrita «Propostas» ou «Catálogo de produtos». Os outros veem a
  proposta sem custos nem margens (a regra dos custos das compras, 6c).
- **Quem escreve:** área de escrita nova «Propostas», por omissão Administrador e Comercial. Ver é para todos.
- **Validade:** data «válida até», por omissão +30 dias (o que o `globaltoner-orcamentos` escreve nas propostas).
  Só informativa na 8a (o 8c trata da expiração).
- **Referência externa:** texto livre (o número do documento no `globaltoner-orcamentos` ou no programa de
  faturação), editável até a proposta estar fechada. Obrigatória para marcar como enviada? **Não** — nem sempre há
  número (ex.: proposta enviada por email a partir do `globaltoner-orcamentos`, que não numera).
- **Numeração interna** «PI-0001» (sequência própria), sem valor comercial ou fiscal, para a equipa se entender.

---

## Pacote 8a — Propostas internas
Detalhado com o plano da fase (2026-12-02).

### Modelo
- Módulo opcional **`propostas`**, sem dependências obrigatórias. As linhas do catálogo só com o módulo `produtos`
  ligado; sem ele, só linhas livres.
- **`Proposal`**:
  - número (`PI-0001`, sequência própria), título, estado, cliente (`companyId` e/ou `contactId`, pelo menos um —
    CHECK), oportunidade (`dealId`, opcional, `SetNull`), responsável (opcional), válida até, duração do contrato em
    meses (opcional, 1–120), referência externa, observações;
  - totais guardados, recalculados pelo servidor sempre que as linhas mudam: únicos (sem IVA, IVA, total, custo),
    mensais (sem IVA, IVA, total, custo);
  - datas de cada estado (preparada, enviada, aceite, rejeitada), motivo da rejeição, quem criou;
  - texto de pesquisa (número, título, referência externa, nomes do cliente) por trigger, como nas outras listas.
- **`ProposalLine`**: posição, produto (opcional, `Restrict`), referência e descrição (copiadas do produto,
  editáveis), **periodicidade** (`ONE_OFF` | `MONTHLY`), quantidade (> 0), preço unitário sem IVA (≥ 0), desconto %
  (0–100), taxa de IVA (0–100), **custo unitário** (≥ 0, 4 casas), total da linha sem IVA e custo da linha, nota (o
  custo por página, condições). CHECKs para os limites. No máximo 200 linhas por proposta.
- `WorkItem.proposalId` **não** entra na 8a (é do 8c).

### Regras
- **Estados:**

  | De | Para | Quando |
  |---|---|---|
  | rascunho | preparada | tem cliente e pelo menos uma linha |
  | preparada | rascunho | — («reabrir») |
  | preparada | enviada | — (a referência externa é opcional) |
  | enviada | aceite | — |
  | enviada | rejeitada | com motivo |

  Cada mudança fica na timeline da proposta (e na da oportunidade, se houver); aceitar, rejeitar e apagar também na
  auditoria.
- **As linhas só se alteram em rascunho.** O cabeçalho (título, responsável, validade, duração, referência externa,
  observações) altera-se até a proposta estar aceite ou rejeitada; o cliente e a oportunidade só em rascunho.
- **Produto:** só ativos, com o módulo `produtos` ligado; a linha copia a referência, o nome, o preço de venda, o IVA e
  o custo do fornecedor preferido (senão o único; senão 0).
- **Contas:** cada linha arredondada a cêntimos com decimais exatos (como nas encomendas); o custo da linha =
  quantidade × custo unitário, arredondado a cêntimos; totais = somas por periodicidade. Margem e percentagem
  calculam-se na resposta (não se guardam).
- **Custos e margens** só na resposta para quem tem a área «Propostas» ou «Catálogo de produtos»; quem não a tem não
  os vê. Escrever (custos incluídos) exige a área «Propostas», que já os mostra: não há quem escreva sem os ver.
- **Apagar:** só rascunhos. Um produto usado em linhas de proposta não se apaga (409). Empresas e contactos com
  propostas não se apagam (409), como com encomendas. Apagar a oportunidade deixa a proposta sem ela.
- Campos personalizados no tipo de registo **Proposta**; timeline própria (tipo de registo novo).
- Tempo real: recurso `proposals`.

### API
- `GET /proposals` (paginada, mais recentes primeiro; pesquisa; filtros por estado, empresa, contacto, oportunidade e
  responsável), `POST /proposals` (cria o rascunho), `GET/PATCH/DELETE /proposals/:id`.
- `POST /proposals/:id/lines`, `PATCH/DELETE /proposals/:id/lines/:lineId` (só em rascunho).
- `POST /proposals/:id/prepare`, `/reopen`, `/send`, `/accept`, `/reject` (com `reason`).

### Interface
- **Menu «Propostas»** com a lista: número, título, cliente, estado, total único, total mensal, data; pesquisa, filtro
  por estado e cliente, paginação.
- **Proposta nova:** diálogo com o cliente (empresa e/ou contacto) e, opcionalmente, a oportunidade (seletor com
  pesquisa, só as do cliente); abre a ficha do rascunho. Também a partir da ficha da oportunidade («Nova proposta»,
  já com o cliente e a oportunidade).
- **Ficha:**
  - faixa «Documento interno — sem valor comercial ou fiscal. A proposta ao cliente é emitida no
    globaltoner-orcamentos ou no programa de faturação»;
  - cabeçalho: cliente, oportunidade, responsável, válida até, duração do contrato, referência externa, observações;
  - linhas agrupadas em **pagamento único** e **mensal**: produto do catálogo (seletor com pesquisa) ou texto livre,
    quantidade, preço, desconto, IVA, custo, nota; total e margem por linha (com permissão);
  - totais: únicos e mensais (sem IVA, IVA, total, custo e margem) e, com duração, o total do contrato;
  - botões do estado seguinte («Marcar como preparada», «Reabrir», «Marcar como enviada», «Aceite», «Rejeitada» com
    motivo);
  - campos personalizados e timeline.
- **Cartão «Propostas»** na ficha da empresa, do contacto e da oportunidade (as últimas, com ligação à lista
  filtrada).

### Migração
- Tabelas novas (`Proposal`, `ProposalLine`), enums novos, a sequência do número e os CHECKs; o trigger do texto de
  pesquisa; valores novos nos enums da timeline e dos campos personalizados. Nada do que existe muda de forma.

### Validação prevista
- **Unitários:** as contas (arredondamentos, desconto, custo com 4 casas, totais por periodicidade, total do contrato).
- **e2e:**
  - criar; linhas do catálogo (custo do fornecedor preferido, do único, sem fornecedor) e livres; únicas e mensais;
    totais e margem; limites e validações (CHECKs);
  - estados e transições inválidas; reabrir; linhas só em rascunho; rejeitar com motivo; apagar só rascunhos;
  - cliente obrigatório; oportunidade de outro cliente recusada; apagar a oportunidade; produto, empresa e contacto
    com propostas não se apagam;
  - custos escondidos sem a área; escrita de custo recusada sem ela; área nova e Leitura apenas;
  - módulo desligado; sem o módulo `produtos`, só linhas livres;
  - pesquisa, filtros e paginação; timeline (proposta e oportunidade), auditoria e campos personalizados.
- Prova por mutação.
- Migração ensaiada numa cópia da base de desenvolvimento, com reversão e sem desvio de esquema.
- **Browser** (base de testes): proposta nova a partir da oportunidade; linhas do catálogo e livre, únicas e mensais,
  com desconto; totais, margem e total do contrato; preparar, reabrir, enviar com a referência, aceitar; rejeitar
  outra com motivo; cartões na empresa e na oportunidade; Técnico só a ver, sem custos.

### Execução do 8a (2026-12-02)
**Implementado como planeado**, com estas diferenças e pormenores:
- **Escrita de custos:** não há uma recusa própria (403) para o custo — escrever na proposta exige a área
  «Propostas», que já mostra os custos (a verificação extra nunca podia disparar e saiu).
- **Negócio:** a proposta fica ligada a um negócio quando nasce do cartão «Propostas» do negócio (com o cliente dele);
  na ficha da proposta só se **desliga** (em rascunho). Não há seletor de negócios na proposta nova: a API dos negócios
  lista por fase do funil, sem pesquisa global — um seletor com pesquisa fica para quando houver essa pesquisa.
- **Cartão «Propostas»** na ficha da empresa e do contacto e na janela do negócio (fora do formulário dele, que não
  pode ter formulários dentro); as últimas 5 com «ver mais», em vez de uma ligação à lista filtrada.
- **Lista:** número (e a referência externa), título, cliente, estado, valor sem IVA (único e «/mês»), margem (só a
  quem vê custos; do contrato, quando há duração), válida até, responsável. Aviso «Validade passada» enquanto não há
  resposta do cliente.
- **Ficha:** linhas em dois grupos (pagamento único e mensalidades), cada um com os seus totais, custo e margem; o
  total do contrato (únicos + mensalidades × meses, sem IVA) com a margem; margem negativa a vermelho. Uma linha nova
  com produto deixa o custo vazio («do fornecedor») e o servidor preenche-o.
- **Enums:** só o da timeline ganhou `PROPOSAL` (o tipo de registo dos campos personalizados é texto).
- **Apagar um rascunho** apaga os valores dos campos personalizados dele; a nota no negócio fica (a proposta existiu).
- **Janelas altas (todas):** a janela do negócio já era mais alta do que o ecrã e ficava cortada (nem o título se
  via); com o cartão «Propostas» por baixo, ficava inalcançável. O `Dialog` comum passa a deslizar com o fundo — sem
  barra própria no conteúdo, para não cortar as listas dos seletores.
- **Aviso de só consulta:** `ReadOnlyFieldset` aceita o motivo; numa proposta aceite ou rejeitada diz «A proposta foi
  aceite: já não se altera» em vez de «O teu papel só pode consultar» (as encomendas fechadas têm o mesmo texto
  enganador e ficam como estavam).

**Validação:**
- 8 unitários novos (`proposal-math.spec.ts`) e 8 e2e novos (`proposals.e2e-spec.ts`). Bateria completa: 617 e2e
  e 407 unitários.
- **Prova por mutação:** 58 mutações, todas apanhadas (7 escapavam à primeira; os testes foram reforçados: pesquisa pelo número, responsável desativado, limite de linhas, custo do único fornecedor e de dois sem preferido, custo do pedido, recálculo ao alterar)
- **Migração:** ensaio numa cópia da base de desenvolvimento — aplicada sem desvio do schema; dados existentes iguais
  (só a sequência nova e a linha em `_prisma_migrations`); reverter (incluindo recriar o enum da timeline sem
  `PROPOSAL`, que o Postgres não retira) devolveu exatamente o schema e os dados de antes; voltar a aplicar deu o mesmo
  schema. Aplicada na base de desenvolvimento depois de uma cópia de segurança.
- **Browser:** proposta nova a partir do negócio (cliente dele, bloqueado); linha do catálogo com o custo do fornecedor e linha livre mensal com desconto, custo e nota; totais, margem e total do contrato a 48 meses certos; preparar, reabrir, preparar, enviar com a referência, aceitar (cabeçalho bloqueado, timeline completa); notas e cartão no negócio; outra proposta criada na lista, com margem negativa a vermelho, rejeitada com motivo; lista com a margem do contrato e pesquisa «pi2»; como Técnico, sem custos nem margens, sem botões, e o cartão na empresa sem «Nova proposta»; consola sem erros.
