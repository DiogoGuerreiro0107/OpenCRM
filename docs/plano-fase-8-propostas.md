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
- **Catálogo (resposta do utilizador, 2026-12-02):** na 8a as propostas usam os produtos do CRM e linhas livres. O
  `globaltoner-orcamentos` fica como está.
- **Importar e exportar o catálogo (resposta do utilizador, 2026-12-03):** **não** se importa o catálogo do
  `globaltoner-orcamentos`; em vez disso, o CRM ganha uma importação e exportação **fácil e completa** do seu
  catálogo, **em Excel** (um `.xlsx` com produtos e fornecedores), no pacote 8b.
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
A sobreposição é o catálogo: a 8b não o importa, mas dá ao CRM uma importação e exportação em Excel que serve para
carregar este ou qualquer outro catálogo.

## Pacotes (cada um com PR próprio)

| Pacote | Entrega | Risco |
|---|---|---|
| **8a — Propostas internas** | Módulo `propostas`; proposta com cliente, oportunidade (opcional), validade e referência externa; linhas do catálogo ou livres, **únicas ou mensais**, com preço, desconto, IVA e **custo**; totais e **margem** separados (únicos, mensais e total do contrato); estados rascunho → preparada → enviada → aceite/rejeitada; lista, ficha, cartões na empresa, contacto e oportunidade, timeline, campos personalizados | Médio |
| **8b — Importar e exportar o catálogo** | Exportar o catálogo inteiro para Excel (produtos, categorias, fornecedores com custos, campos personalizados) e importar o mesmo ficheiro, alterado à mão ou feito de raiz a partir do modelo: cria os produtos que faltam e atualiza os que existem pela referência, com pré-visualização e relatório; tudo ou nada; nunca apaga produtos | Médio |
| **8c — Acompanhamento** | Itens de trabalho ligados à proposta (ex.: «Acompanhar proposta» ao marcar como enviada); gatilhos de automação e eventos de webhook do estado da proposta; validade a expirar | Médio |

O pacote 8c detalha-se quando chegar a vez dele (como nas fases anteriores).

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

## Pacote 8b — Importar e exportar o catálogo (plano, 2026-12-03)
**Objetivo:** levar o catálogo inteiro para o Excel e trazê-lo de volta, sem perder nada. Exportar e importar o mesmo
ficheiro sem mexer em nada **não muda nada** (é a prova de que é completo). Serve para carregar um catálogo pela
primeira vez (a partir do modelo), atualizar preços e custos em massa, ou passar o catálogo para outra instalação.

### O ficheiro (`catalogo-AAAA-MM-DD.xlsx`)
- **Folha «Produtos»**, uma linha por produto, com uma coluna por campo:
  - Referência (obrigatória, é a chave), Código de barras, Nome, Descrição, Unidade, Preço sem IVA (vazio = sob
    consulta), IVA %, Categoria (pelo nome), Ativo (Sim/Não), Controla stock (Sim/Não), Stock mínimo;
  - uma coluna por **campo personalizado** dos produtos (o cabeçalho é o nome do campo);
  - Stock atual e Reservado, marcadas «(só leitura)»: saem para consulta e a importação ignora-as.
- **Folha «Fornecedores»**, uma linha por produto e fornecedor: Referência do produto, Fornecedor (nome), NIF do
  fornecedor, Referência no fornecedor, Custo sem IVA, Preferido (Sim/Não). Só sai a quem vê custos (área «Catálogo de
  produtos», como na ficha do produto).
- **Folha «Instruções»**: o que é cada coluna, os valores aceites (unidades, Sim/Não, opções das listas dos campos
  personalizados) e as regras abaixo. Não é lida na importação.
- **Modelo:** «Descarregar modelo» dá o mesmo ficheiro sem produtos (só cabeçalhos e instruções).
- **Valores:** números como números do Excel (também se aceita texto com vírgula decimal, «12,50»), datas como datas,
  Sim/Não (também S/N, Verdadeiro/Falso, 1/0). As células saem sempre como valores, nunca como fórmulas.

### Regras da importação
- **Pela referência** (sem distinguir maiúsculas e espaços à volta): a que existe **atualiza**, a que não existe
  **cria**. **Nunca apaga produtos** (para tirar um do catálogo, põe-se «Ativo: Não»).
- **Colunas que faltam não mexem em nada**; **célula vazia numa coluna que existe apaga o valor** (como na exportação).
  Assim, um ficheiro só com «Referência» e «Preço sem IVA» atualiza só os preços.
- **Cabeçalhos** pelo nome (a ordem das colunas não conta); uma coluna desconhecida é um erro (evita um nome mal
  escrito que seria ignorado em silêncio). Linhas totalmente vazias saltam-se.
- **Categorias** pelo nome (sem distinguir maiúsculas e acentos, como hoje); a que não existe é **criada** (a
  pré-visualização diz quais).
- **Fornecedores:** se a folha existe, para cada produto que lá aparece, as linhas acrescentam ou atualizam a ligação
  ao fornecedor (pelo NIF; sem NIF, pelo nome exato). **Não cria empresas**: um fornecedor que não existe, ou um nome
  que dá mais de uma empresa, é um erro da linha. Uma empresa que ainda não está marcada como fornecedor passa a estar.
  Um produto com mais de um «Preferido: Sim» é um erro. As ligações que não estão no ficheiro **ficam** (nunca apaga).
- **Campos personalizados:** as mesmas validações da ficha (tipo, opções, obrigatórios num produto novo).
- **Pré-visualização primeiro:** o servidor lê o ficheiro e responde sem gravar: quantos produtos cria, atualiza e
  ficam iguais, categorias novas, fornecedores ligados, e **todos os erros com a folha, a linha e a coluna**. Só se
  importa um ficheiro sem erros.
- **Tudo ou nada:** a importação corre numa transação; um erro (ou um conflito, p. ex. a referência criada entretanto
  por outra pessoa) não grava nada. No fim, o relatório (o mesmo da pré-visualização, agora aplicado).
- **Auditoria:** uma entrada «catálogo importado» com o nome do ficheiro e as contagens; a exportação também fica na
  auditoria (leva custos).
- **Permissões:** exportar é para quem vê o catálogo (os custos só a quem os vê); importar exige a área «Catálogo de
  produtos».
- **Limites:** ficheiro até 10 MB; até 20 000 produtos e 50 000 linhas de fornecedores. O ficheiro é lido no servidor
  com proteção contra ficheiros comprimidos enganadores (tamanho descomprimido limitado).

### API
- `GET /products/export` e `GET /products/export/template` → o `.xlsx`.
- `POST /products/import?dryRun=true|false` com o ficheiro no corpo (`Content-Type` do `.xlsx`, até 10 MB) → o
  relatório (`{ created, updated, unchanged, newCategories, supplierLinks, errors: [{ sheet, row, column, message }] }`).
  Com `dryRun=false` e erros, responde 400 com o mesmo relatório e não grava nada.
- **Biblioteca:** uma biblioteca de Excel mantida e sem alertas no `pnpm audit`, só no backend (escolhida na
  implementação; a leitura e a escrita ficam num ficheiro à parte, testado por unitários).

### Interface
- Na lista de **Produtos**: «Exportar» (todos) e, para quem escreve no catálogo, «Importar».
- **Importar** abre uma janela: escolher o ficheiro (ou «Descarregar modelo») → pré-visualização com as contagens e a
  tabela dos erros (paginada, com a folha, a linha e a coluna) → «Importar N produtos» só quando não há erros →
  relatório final. A lista atualiza-se (tempo real).

### Fora do 8b
- **Stock:** as quantidades em stock não se importam (o stock é a soma dos movimentos; um acerto inicial faz-se pelos
  movimentos de stock). Saem na exportação só para consulta.
- Apagar produtos ou ligações a fornecedores pela importação; criar empresas fornecedoras; CSV; importar diretamente o
  ficheiro do `globaltoner-orcamentos` (pode converter-se para o modelo à mão).

### Validação prevista
- **Unitários:** leitura e escrita do Excel (tipos de célula, vírgula decimal, Sim/Não, cabeçalhos, linhas vazias,
  limites).
- **E2E:**
  - exportar → importar sem mudanças dá «0 criados, 0 atualizados»;
  - criar e atualizar pela referência;
  - colunas em falta não mexem; célula vazia apaga;
  - categorias novas; fornecedores pelo NIF e pelo nome, desconhecido e ambíguo, dois preferidos;
  - campos personalizados válidos e inválidos;
  - tudo ou nada; pré-visualização não grava;
  - permissões (custos só a quem os vê; importar só com a área); limites.
- **Prova por mutação** nas regras.
- **Browser:** exportar, abrir o ficheiro, alterar, importar com erros e sem erros.

### Execução do 8b (2026-12-03)
**Implementado como planeado**, com estas diferenças e pormenores:
- **Sem biblioteca de Excel:** a única que cobria leitura e escrita (`exceljs`) trazia 127 pacotes e alertas altos no
  `pnpm audit` (que a CI recusa). O `.xlsx` é escrito e lido por um ficheiro próprio (`products/catalog/xlsx.ts`) sobre
  o `fflate` (descompressão, sem dependências). Escreve texto em linha, números, datas, cabeçalho fixo e filtro; lê
  texto partilhado, texto rico, números, Sim/Não e erros de fórmula. Só descomprime as partes precisas, cada uma até
  ao tamanho que declara e com o total limitado (64 MB por parte, 160 MB no total). O `fflate` fica fixo na 0.8.3,
  a que corrige o ciclo infinito do `unzipSync` com um ZIP malformado (GHSA-px8p-9vwx-vf98); o do NestJS também.
- **Categorias:** sem distinguir maiúsculas, **como a página das categorias** (não ignora acentos: «Papelaria» e
  «Papelária» são duas). Mudar isto mudava a regra das categorias, não só a importação.
- **Preferido:** o «Sim» do ficheiro; sem «Sim», fica o atual (a não ser que o ficheiro diga «Não» a esse); num
  produto ainda sem fornecedores, o primeiro que não diga «Não».
- **Campos personalizados obrigatórios:** a célula vazia é erro num produto novo ou se o campo tinha valor; num
  produto que já existe sem esse valor, fica como está (não se obriga a preencher o catálogo antigo de uma vez).
- **Erros pela ordem do ficheiro** (folha dos produtos, depois a dos fornecedores; linha e coluna), até 500 na
  resposta, com o total. Um produto novo cuja linha tem erros não dá, nas linhas dos fornecedores dele, o erro
  enganador «não existe nem está na folha».
- **Tamanho:** o ficheiro vai no corpo do pedido (sem `multipart`); passado o limite, o resto é escoado e a resposta
  é 413 (cortar a ligação a meio aparecia no browser como erro de rede).
- **Alterações na pré-visualização:** até 300 produtos com o que muda em cada um (campos e fornecedores), com o
  total; «Ver mais» de 20 em 20.

**Validação:**
- 12 unitários novos (`xlsx.spec.ts`, `catalog-format.spec.ts`) e 7 e2e novos (`catalog.e2e-spec.ts`). Bateria
  completa: 624 e2e e 419 unitários. O ficheiro exportado foi aberto e regravado com o `openpyxl` (como um
  programa de folhas de cálculo) e voltou a importar sem mudanças.
- **Prova por mutação:** 38 mutações, todas apanhadas (1 escapava à primeira: gravar quando o pedido não diz `dryRun`; o teste foi reforçado — sem o parâmetro, só pré-visualiza).
- **Sem migração** (o schema não muda); sem desvio entre o schema e as migrações.
- **Browser:** exportar como Administrador; ficheiro com erros (tabela pela ordem do ficheiro, «Importar» desligado);
  ficheiro bom (preço alterado, produto novo com campo personalizado e fornecedor pelo NIF) → pré-visualização com o
  que muda, importar, lista atualizada; como Técnico, só «Exportar» (sem a folha dos fornecedores); consola sem erros.

## Pacote 8c — Acompanhamento das propostas (plano, 2026-12-03)
**Objetivo:** uma proposta enviada não fica esquecida. Quem a enviou recebe a tarefa de a acompanhar, a validade a
terminar avisa (por uma regra), e o n8n e as automações sabem quando uma proposta nasce e muda de estado.

### O que já existe (e se reaproveita)
- **Motor de automações** (Fase 3): regras por tipo de registo (negócios, tarefas, leads), gatilhos «criado», «campo
  alterado», «fechado» e um agendado de hora a hora («parado há X dias»), ações «criar tarefa» (modelo com variáveis e
  prazo em dias úteis), «atribuir» e «webhook»; regras do sistema editáveis (ex.: a tarefa de primeiro contacto da lead).
- **Tarefas ligadas a registos:** empresa, contacto, negócio, lead e encomenda (`salesOrderId`, Fase 6c); fechar a
  tarefa escreve na timeline de cada registo ligado. A ficha da encomenda tem o cartão «Tarefas».
- **Webhooks de saída** (E0d) com o catálogo de eventos; a regra antiga «oportunidade na fase *proposta enviada* →
  webhook» do `CLAUDE.md` (Fase 5) continua a existir para os negócios (`deal.proposal_sent`).

### Tarefas ligadas à proposta
- `WorkItem.proposalId` (opcional; apagar a proposta — só rascunhos — desliga as tarefas, não as apaga).
- **Cartão «Tarefas» na ficha da proposta** (as últimas, com «ver mais» na lista de tarefas filtrada), com «Nova tarefa»
  para quem escreve em propostas: abre a janela da tarefa já ligada à proposta e ao cliente dela.
- A janela da tarefa mostra «Proposta: PI-0001» com ligação; a lista de tarefas filtra por proposta (`proposalId`).
- Fechar uma tarefa ligada escreve na timeline da proposta (como nos outros registos).
- A API das tarefas aceita `proposalId` (a proposta tem de existir e o módulo «Propostas» estar ligado).

### Automações das propostas
- **Propostas como tipo de registo** nas automações (módulo «Propostas», sem fluxo):
  - campos das condições: estado, responsável, valor único sem IVA, valor mensal sem IVA, duração do contrato (sem
    custos nem margens: as condições aparecem no editor e no histórico);
  - variáveis dos modelos: `{numero}` (PI-0001), `{titulo}`, `{empresa}`, `{contacto}`, `{referencia}`;
  - responsável: o da proposta (senão quem a criou); «atribuir» muda o responsável da proposta;
  - a tarefa criada por uma regra fica ligada à proposta, ao cliente e ao negócio dela.
- **Gatilhos:** «criada»; «campo alterado» (estado e responsável); «fechada» (aceite ou rejeitada); e o agendado novo
  **«Validade a terminar»** (faltam X dias ou menos, 0–90; só propostas enviadas; uma vez por proposta e por data de
  validade — se a validade mudar, volta a poder disparar).
- **Regra do sistema «Acompanhar proposta enviada»** (ligada por omissão, editável e desativável, como a da lead):
  estado passa a «enviada» → tarefa «Acompanhar proposta {numero}: {titulo}» para o responsável, prazo +2 dias úteis
  (o seguimento que o `CLAUDE.md` pedia ao n8n, Fase 5).
- **Uma vez por ocasião nos gatilhos agendados** (corrige também o «parado há X dias»): hoje o agendado corre a regra
  de hora a hora para cada registo que cumpre o gatilho; com uma ação que não tira o registo dessa situação (webhook,
  criar tarefa, atribuir), repete-se a cada hora. Cada gatilho agendado passa a dizer a **ocasião** (parado: a entrada
  no passo; validade: a data de validade) e o histórico guarda-a; uma regra corre **uma vez por registo e ocasião**
  (com sucesso ou com falha — uma falha não se repete de hora a hora; fica no histórico). As condições por cumprir não
  contam: voltam a ver-se na hora seguinte.

### Webhooks
- `proposal.created` e `proposal.status_changed` (de, para, motivo da rejeição) no catálogo de eventos, com o número,
  o título, o cliente, o negócio, a referência externa, a validade e os valores **sem IVA e sem custos** (o webhook não
  tem papéis: os custos não saem).

### Lista das propostas
- Filtro **«Validade»**: passada / a terminar (próximos 7 dias), só nas propostas enviadas (as que esperam resposta).

### Decisões assumidas (a rever)
- **A tarefa de acompanhamento é uma regra do sistema ligada**, não código: quem não a quiser desliga-a nas
  automações. O prazo (+2 dias úteis) e o tipo (tarefa) mudam-se na regra.
- **A expiração não muda o estado:** uma proposta com a validade passada continua «enviada» (o cliente pode aceitar
  depois; o comercial decide). O aviso «Validade passada» da lista e da ficha e a regra «Validade a terminar» chegam.
- **Sem regra do sistema para a validade:** fica ao critério de cada instalação (criar a regra com a ação que quiser).
- **Falhas dos agendados não se repetem** na mesma ocasião (evita encher o histórico de hora a hora); o administrador
  vê a falha no histórico.

### Migração
- `WorkItem.proposalId` (FK `SET NULL`, índice) e `AutomationRun.occasion` (texto opcional, índice
  `ruleId, entityId, occasion`). Só acrescenta; ensaio numa cópia da base de desenvolvimento, com reversão.

### Fora do 8c
- Lembretes por email da validade; mudar o estado da proposta por automação; ligar a proposta aceite à encomenda.

### Validação prevista
- **Unitários:** registo das automações (o tipo de registo novo passa as verificações estruturais), variáveis.
- **E2E:**
  - tarefa ligada à proposta (API, filtro, timeline ao fechar, desligada ao apagar o rascunho, proposta inexistente
    ou módulo desligado);
  - regra do sistema: enviar cria a tarefa de acompanhamento (responsável, prazo, ligações); desligada não cria;
  - gatilhos criada / campo alterado / fechada nas propostas; ação atribuir; condições;
  - «Validade a terminar»: dispara uma vez; não volta na hora seguinte; volta com outra validade; só enviadas;
  - «parado há X dias» com webhook: uma vez por entrada no passo;
  - webhooks `proposal.created` / `proposal.status_changed` sem custos;
  - filtro da validade na lista.
- **Prova por mutação** nas regras; **ensaio da migração**; **browser:** enviar uma proposta → tarefa no cartão e na
  lista de tarefas; nova tarefa a partir da proposta; regra «Validade a terminar» no editor; filtro da lista.

### Execução do 8c (2026-12-03)
**Implementado como planeado**, com estas diferenças e pormenores:
- **Cartão «Tarefas» da proposta:** paginado no próprio cartão («Carregar mais», 10 de cada vez) em vez de remeter
  para a lista de tarefas (que não tem filtro por proposta na interface; a API tem `proposalId`). «Nova tarefa»
  aparece a quem pode criar tarefas (área «Trabalho diário»), não pela área das propostas: é essa que decide quem
  cria tarefas em todo o lado. A tarefa nova vem ligada à proposta e com a empresa e o contacto dela.
- **Ligar e desligar ao editar:** a API aceita `proposalId` também ao editar (`null` desliga). A proposta só se
  verifica quando muda (mexer noutra coisa de uma tarefa ligada não falha com o módulo desligado).
- **Responsável da tarefa de acompanhamento:** o da proposta, senão quem a criou — nunca quem a enviou (se o
  Administrador enviar a proposta de um comercial, a tarefa é do comercial).
- **Histórico das automações:** mostra «PI-0001 título» nas propostas; o tipo «Proposta» e o gatilho «validade a
  terminar» aparecem nos filtros e nas linhas.
- **«Validade a terminar»:** «hoje» no fuso da empresa (Lisboa); 0 dias = só no último dia. Uma regra com uma
  condição por cumprir volta a ver a proposta na hora seguinte (não fica marcada).
- **Frase das regras:** «Quando uma proposta…» e «tem a validade a terminar (3 dias ou menos)» na lista das
  automações (sem isto aparecia «um PROPOSAL»).
- **Correção do «parado há X dias»:** com uma ação que não muda o passo (criar tarefa, webhook, atribuir), a regra
  corria de hora a hora para o mesmo registo; agora corre uma vez por entrada no passo.

**Validação:**
- 14 e2e novos (`proposal-follow-up.e2e-spec.ts`); dois testes do catálogo das automações atualizados (o tipo
  «Proposta»). Bateria completa: 638 e2e e 419 unitários (os testes estruturais do registo das
  automações percorrem todos os tipos de registo e gatilhos, por isso cobrem a proposta sem testes novos).
- **Prova por mutação:** 45 mutações, todas apanhadas (antes de as correr, o teste «sem responsável» passou a enviar a proposta com outra pessoa: com a mesma, tirar o recurso a quem a criou passava despercebido).
- **Migração:** ensaiada numa cópia da base de desenvolvimento (aplica; sem desvio entre o schema e as migrações;
  reverte para um estado igual ao original; volta a aplicar). Aplicada à base de desenvolvimento depois de uma cópia
  de segurança.
- **Browser** (base de testes): filtro «Validade» da lista (passada / a terminar); enviar um rascunho → tarefa
  «Acompanhar proposta PI-0004…» no cartão (prazo +2 dias úteis, com o cliente e «Proposta: PI-0004» na janela) e na
  lista de tarefas; «Nova tarefa» já ligada; como Administrador, regra «Validade a terminar» criada no editor, tarefa
  agendada corrida duas vezes (1 registo, depois 0) e o histórico com «Proposta · PI-0002…»; consola sem erros novos.
- **Nota:** o detalhe «Condição não cumprida» do histórico mostra o valor em bruto das listas («igual a SENT»), como
  já acontecia nos outros tipos de registo; fica para quando se rever o histórico.
