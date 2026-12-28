# Fase 9 — Extras

**Estado:** concluída a 2026-12-27 (9a, 9b e 9c feitos a 2026-12-07; 9d, 9e e 9f a 2026-12-09; 9g e 9h a 2026-12-26; 9i, 9j1, 9j2, 9k1 e 9k2 a 2026-12-27). Os extras vêm do §4 do [plano da reorganização modular](plano-reorganizacao-modular.md).

## Decisão do utilizador (2026-12-07)
Fazem-se **todos** os extras propostos: equipamentos e garantias, contratos e contadores, SLA das assistências,
tarefas recorrentes, checklists, entrada por email, cobranças, aprovações, listas de preços, devoluções, importar CSV e
duplicados. Um pacote (e um PR) de cada vez; cada pacote detalha-se quando chegar a vez dele, como nas fases anteriores.

## Pacotes (ordem proposta)

| Pacote | Entrega | Depende de | Risco |
|---|---|---|---|
| **9a — Equipamentos e garantias** | Ficha do equipamento do cliente (marca, modelo, n.º de série, compra, garantia); assistências ligadas ao equipamento, com a garantia calculada; histórico por equipamento | assistências (opcional) | Médio |
| **9b — Contratos e contadores** | Contrato de impressão gerida por cliente e equipamento (mínimo de páginas, preço por excedente, período); leituras de contadores; resumo do mês (excedente a faturar); leitura em falta como gatilho | 9a | Alto |
| **9c — SLA das assistências** | Prazos de resposta e de resolução por tipo/prioridade; estado «a cumprir / em risco / falhado»; gatilho de automação para escalonar; tempos nos indicadores | 9a (opcional) | Médio |
| **9d — Tarefas recorrentes** | Repetir uma tarefa (diária, semanal, mensal, anual) — visitas de manutenção, renovações; a seguinte nasce quando a anterior fecha ou na data | — | Médio |
| **9e — Checklists** | Lista de verificação por tipo de tarefa (copiada para cada tarefa nova); itens marcados com quem e quando; portão opcional «não fecha sem a checklist completa» | — | Baixo |
| **9f — Entrada por email** | Regras por caixa/endereço: um email recebido cria uma assistência, uma lead ou uma tarefa, ligada ao contacto do remetente, com os anexos | — | Médio |
| **9g — Cobranças** | Faturas em dívida (vindas da faturação, Fase 7) com vencimento; tarefas de cobrança automáticas por atraso; registo de contactos e promessas de pagamento | 7 | Médio |
| **9h — Aprovações** | Propostas (e encomendas) acima de um valor ou abaixo de uma margem pedem aprovação antes de seguir; quem aprova, com motivo | 8a | Baixo |
| **9i — Listas de preços** | Preços por cliente ou grupo de clientes (preço fixo ou desconto por categoria), usados nas propostas e encomendas | 5, 8a | Médio |
| **9j1 — Devoluções de clientes** | Devolução de cliente (linhas da encomenda, entrada no stock, pedido de nota de crédito à faturação) | 6, 7 | Alto |
| **9j2 — Devoluções ao fornecedor** | Devolução ao fornecedor (RMA, «fora para reparação»), com a saída do stock e o que o fornecedor fez | 6c, 9j1 | Médio |
| **9k1 — Importar CSV** | Importar empresas, contactos e leads de CSV (ex.: exportação do Bitrix24) com pré-visualização e tudo ou nada | — | Médio |
| **9k2 — Duplicados** | Encontrar e juntar empresas, contactos e leads duplicados | 9k1 (opcional) | Alto |

A ordem põe primeiro o que outros pacotes usam (equipamentos → contratos e SLA) e deixa para o fim os de maior risco
nos dados (devoluções, importação e junção). Pode mudar-se a qualquer altura.

**Pausa antes do 9g (pedido do utilizador, 2026-12-11):** faz-se primeiro a
[Fase F — campos configuráveis, fórmulas e funções](plano-fase-f-campos-formulas.md) (F1 → F2 → F3). A partir daí,
cada pacote (9g–9k) declara os seus campos no dicionário e passa as gravações pelas regras dos campos.

---

## Pacote 9a — Equipamentos e garantias (plano, 2026-12-07)
**Objetivo:** o equipamento do cliente passa a ter ficha própria. Uma assistência liga-se ao equipamento (em vez de
reescrever marca, modelo e série de cada vez), a garantia vem da data, e cada equipamento mostra o seu histórico.

### O que já existe
- **Assistências** (Fase 4): marca, modelo, n.º de série e «em garantia» (Sim / Não / Não se sabe) escritos em cada
  assistência; «em garantia» e «marca» já são condições das automações.
- **Catálogo de produtos** (Fase 5): o equipamento pode ser de um produto vendido.

### Modelo
- **`Equipment`** — número interno **EQ-0001**; dono: **empresa e/ou contacto** (pelo menos um, por CHECK); produto do
  catálogo (opcional); **marca, modelo, n.º de série**; nome (opcional, ex.: «Multifunções da receção»); local;
  **data de compra** e **garantia até** (dias); notas; **ativo** (um equipamento retirado deixa de aparecer nos
  seletores mas guarda o histórico); quem criou; texto de pesquisa sem acentos (número, nome, marca, modelo, série).
- **N.º de série único** quando preenchido (sem distinguir maiúsculas nem espaços nas pontas): evita fichas repetidas.
- **`ServiceCase.equipmentId`** (opcional). O equipamento não se apaga com assistências (retira-se).
- Campos personalizados (`EQUIPMENT`) e timeline (`EQUIPMENT`).

### Regras
- **Garantia** calculada pela data, no fuso da empresa: «em garantia» (garantia até ≥ hoje), «fora de garantia»
  (passou) ou «sem data».
- **Assistência com equipamento:**
  - ao ligar (ao criar ou ao mudar), copia a marca, o modelo e a série do equipamento para a assistência (o registo do
    que entrou fica na assistência) e, se o pedido não disser a garantia, calcula-a (Sim / Não; sem data, «Não se
    sabe»);
  - sem cliente no pedido, a assistência fica com o cliente do equipamento; com cliente, o equipamento tem de ser dele
    (empresa igual; sem empresa no equipamento, contacto igual);
  - equipamento retirado não se liga a assistências novas.
- **Criar a ficha a partir da assistência:** numa assistência sem equipamento, «Criar ficha do equipamento» usa a
  marca, o modelo, a série e o cliente dela e liga-a. Se já houver equipamento com essa série do mesmo cliente, liga a
  esse; de outro cliente, recusa (409).
- **Apagar:** só sem assistências; senão, retira-se. Empresas, contactos e produtos com equipamentos não se apagam.
- Timeline do equipamento: criado, retirado/reativado, garantia alterada, assistência ligada.

### Permissões e módulo
- **Módulo «Equipamentos»** (ligado por omissão, sem dependências); com «Assistências» também ligado, as assistências
  ligam-se a equipamentos.
- **Área de escrita «Equipamentos»** (Administrador, Comercial, Técnico, Backoffice por omissão). Ver é para todos.

### API
- `GET /equipment` (paginada; pesquisa por número, nome, marca, modelo, série e cliente; filtros empresa, contacto,
  garantia `valid|expired|none`, ativos/retirados); `GET /equipment/:id`; `POST`, `PATCH`, `DELETE /equipment/:id`.
- `POST /service-cases` e `PATCH /service-cases/:id` aceitam `equipmentId` (`null` desliga);
  `GET /service-cases?equipmentId=`; `POST /service-cases/:id/equipment` (criar ficha a partir da assistência).

### Interface
- Menu **«Equipamentos»**: lista com pesquisa e filtros (cliente, garantia, retirados), «Novo equipamento».
- **Ficha:** dados (editáveis), estado da garantia, **assistências** do equipamento (paginadas, «Nova assistência» já
  com o equipamento), campos personalizados, atividade.
- **Cartão «Equipamentos»** nas fichas da empresa e do contacto.
- **Assistências:** seletor de equipamento com pesquisa (os do cliente escolhido) na nova assistência e na ficha;
  «Criar ficha do equipamento» quando não há.

### Fora do 9a
- Contratos e contadores (9b); avisos de garantia a terminar (fica para as automações, com o SLA no 9c); localização
  em mapa; equipamentos em stock (é stock, não equipamento do cliente).

### Migração
- Tabela `Equipment` (CHECKs: cliente, datas coerentes), índice único da série normalizada, texto de pesquisa por
  trigger; `ServiceCase.equipmentId` (FK `RESTRICT`); valores `EQUIPMENT` na timeline. Só acrescenta; ensaio numa
  cópia da base de desenvolvimento, com reversão. As assistências existentes ficam sem equipamento (não se adivinha).

### Validação prevista
- **E2E:** CRUD e validações (cliente, série repetida com maiúsculas/espaços, datas); pesquisa sem acentos e filtros
  (garantia pela data de hoje); assistência ligada (cópia dos dados, garantia calculada, cliente herdado ou validado,
  retirado recusado, desligar); criar ficha a partir da assistência (nova, reaproveitada, de outro cliente); apagar com
  e sem assistências; empresa com equipamento não se apaga; módulo desligado; permissões (Leitura apenas; área).
- **Prova por mutação**, **ensaio da migração**, **browser** (lista, ficha, cartão na empresa, assistência com
  equipamento e garantia, criar ficha a partir da assistência).

### Execução do 9a (2026-12-07)
**Implementado como planeado**, com estas diferenças e pormenores:
- **Série única em todo o CRM** (não por cliente): a mesma série noutro cliente é recusada (409, com o número do
  equipamento que a tem). Dois pedidos ao mesmo tempo com a mesma série: um fica, o outro recebe 409 (nunca 500).
- **Ligar a uma assistência existente** (escolher ou mudar o equipamento na ficha): a marca, o modelo e a série do
  equipamento vão por cima **só quando o equipamento os tem**; a garantia só se calcula **se o equipamento tiver
  data** (sem data, a da assistência fica — não passa a «Por confirmar»). Na criação, sem data fica «Por confirmar».
  Ligar outra vez o mesmo equipamento não copia nem escreve notas. **Desligar** deixa os dados copiados.
- **Assistência sem cliente ligada a um equipamento** (também ao editar): fica com o cliente do equipamento, pela
  edição da tarefa (timeline e automações como sempre).
- **Mudar o dono do equipamento** é permitido (equipamento vendido ou mudado de empresa); as assistências antigas
  ficam ligadas. A ligação só se valida ao ligar.
- **«Criar ficha do equipamento»** (`POST /service-cases/:id/equipment`, resposta 200 com a assistência): pede a área
  «Equipamentos» (além do módulo «Assistências»); com a série de um equipamento **retirado** do mesmo cliente, 409
  «reativa-o primeiro» (não se liga a um retirado nem se cria outro). A ficha nova fica sem datas; a garantia da
  assistência não muda.
- **Timeline do equipamento:** além do previsto (criado, retirado/reativado, garantia, assistência ligada), também
  «assistência desligada», a mudança de dono e a da série. Na timeline da assistência: «Equipamento EQ-0001 ligado /
  desligado».
- **Apagar** fica na auditoria (`equipment.deleted`). Uma assistência ligada entretanto também dá 409 (a chave
  estrangeira `RESTRICT` é a segunda guarda).
- **Seletor do equipamento:** os ativos da empresa escolhida; só com contacto, os desse contacto; sem cliente, todos.
  O cartão na ficha do contacto mostra os equipamentos dele (não os da empresa dele).
- **Módulo desligado:** a API dos equipamentos e os campos personalizados deles dão 404; ligar uma assistência a um
  equipamento dá 400; desligar continua possível. As assistências continuam a funcionar.

**Validação:**
- 8 e2e novos (`equipment.e2e-spec.ts`) e 6 unitários (`equipment-rules.spec.ts`); listas das áreas e dos módulos
  atualizadas. Bateria completa: 646 e2e e 425 unitários.
- **Prova por mutação:** 68 mutações, todas apanhadas por testes que falham (seis só falhavam por não compilarem e foram reescritas para compilar; a corrida da série precisou de um teste que a simula, porque os pedidos simultâneos não a provocavam).
- **Migração:** ensaiada numa cópia da base de desenvolvimento (aplica; trigger da série e do texto de pesquisa, série
  repetida e equipamento sem dono recusados; sem desvio entre o schema e as migrações; reverte para um estado igual ao
  original; volta a aplicar). Aplicada à base de desenvolvimento depois de uma cópia de segurança.
- **Browser** (base de testes, como Técnico): lista com pesquisa sem acentos e filtro da garantia; ficha com a garantia,
  as assistências e a atividade; mudar a data da garantia (passa a «Fora de garantia», nota na atividade); «Nova
  assistência» a partir da ficha (equipamento escolhido, marca/modelo/série do equipamento, garantia «Não» pela data);
  «Criar ficha do equipamento» numa assistência do Ricoh (EQ-0004 criado e ligado); «Mudar» com o seletor (só os
  equipamentos da empresa) e as notas «desligado»/«ligado»; cartão «Equipamentos» na empresa; consola sem erros.

---

## Pacote 9b — Contratos e contadores (plano, 2026-12-07)
**Objetivo:** os contratos de impressão gerida ficam no CRM: que equipamentos cobrem, o que inclui cada período (renda,
páginas incluídas) e quanto custa cada página a mais. As leituras dos contadores registam-se no equipamento; o CRM
calcula as páginas e o excedente de cada período, fecha-o (fotografia que já não muda) e marca-o como faturado. Uma
leitura em falta é um gatilho das automações.

### O que já existe
- **Equipamentos** (9a): dono (empresa e/ou contacto), série, ficha e timeline.
- **Automações** (Fase 3, 8c): gatilhos agendados com ocasião (uma vez por registo e ocasião), ações «criar tarefa»,
  «atribuir» e «webhook», regras do sistema editáveis.
- **Faturação** (Fase 7): pedidos de fatura **por encomenda** (um por encomenda).

### Modelo
- **`Contract`** — número **CT-0001**; cliente: **empresa e/ou contacto** (CHECK, como o equipamento); título
  (ex.: «Impressão gerida — sede»); responsável (opcional); **início** e **fim** (opcional) em dias (CHECK fim ≥
  início); **periodicidade** (mensal, trimestral, semestral, anual); **renda por período** (€, opcional, 0 por
  omissão); **páginas incluídas por período** a preto e a cores; **preço por página a mais** a preto e a cores (€, até
  5 casas decimais); notas; quem criou; texto de pesquisa (número, título). Estado calculado pela data: **por começar**,
  **ativo**, **terminado**.
- **`ContractEquipment`** — os equipamentos do contrato. As páginas incluídas são **do contrato todo** (somam-se as
  páginas de todos os equipamentos), não de cada equipamento; quem quiser por equipamento faz um contrato por
  equipamento.
- **`MeterReading`** — leitura do contador de um equipamento: **dia**, contador **preto** e contador **cores**
  (opcional: as monocromáticas não têm), notas, quem registou. Uma por equipamento e dia (único). Os contadores nunca
  descem: uma leitura não pode ser menor que a anterior nem maior que a seguinte (por data).
- **`ContractPeriod`** (só os **fechados**) — fotografia do período: início e fim, as condições do contrato nesse
  momento (renda, incluídas, preços), páginas, excedentes, valor do excedente e total; quem fechou e quando; **faturado**
  (quem, quando, n.º do documento). **`ContractPeriodLine`** — por equipamento: leitura inicial e final (as próprias
  leituras, que deixam de se poder alterar ou apagar, e os valores) e as páginas.
- Campos personalizados (`CONTRACT`) e timeline (`CONTRACT`).

### Regras
- **Períodos** contados a partir do início do contrato (início a 1 = meses do calendário): o período *k* começa no
  início + *k* × periodicidade (dia 31 → último dia dos meses mais curtos) e acaba na véspera do seguinte; o último
  acaba no fim do contrato (sem proporcionalidade das páginas incluídas nem da renda).
- **Páginas de um equipamento num período:** leitura final = a última leitura **dentro** do período; leitura inicial =
  a final do **período anterior, se estiver fechado** (as páginas nunca se perdem nem se contam duas vezes), senão a
  última leitura antes do período; sem nenhuma antes (equipamento novo), a primeira dentro do período. Sem leitura no
  período → **leitura em falta**. As cores só contam quando as duas leituras têm contador de cores.
- **Contas:** excedente = páginas − incluídas (nunca negativo), a preto e a cores separadamente; valor = excedente ×
  preço, arredondado a cêntimos (metade para cima); total = renda + valores. Sem IVA (é o programa de faturação que o
  põe).
- **Fechar um período:** só depois de acabar (fuso da empresa), sem leituras em falta, sempre para a frente (não se
  fecha um período anterior ao último fechado; os mais antigos podem ficar por fechar, para contratos que já vinham de
  trás). Fecha-se uma vez (único por contrato e início).
- **Reabrir:** só o último fechado e só se não estiver faturado. **Faturado:** marca-se com o n.º do documento
  (opcional); pode desmarcar-se (volta a fechado).
- **Leituras usadas num período fechado** não se alteram nem se apagam (só as notas).
- **Equipamento num contrato:** tem de ser do cliente do contrato e estar ativo; **não pode estar em dois contratos com
  datas que se sobreponham** (verificado ao juntar e ao mudar as datas, com o equipamento trancado).
- **Mudar o contrato:** o cliente só muda sem equipamentos; o início e a periodicidade não mudam depois de um período
  fechado; o fim não fica antes do fim do último fechado. As condições (renda, incluídas, preços) contam para os
  períodos por fechar.
- **Apagar:** um contrato só sem períodos fechados; um equipamento com leituras ou em contratos, não (409).
  Empresas e contactos com contratos não se apagam.
- Timeline do contrato: criado, equipamento junto/tirado, período fechado/reaberto/faturado. Do equipamento: junto ao
  contrato / tirado.

### Automações
- **Contratos nas automações** (com o módulo ligado): gatilhos «criado» e o agendado **«leitura em falta»** (X dias,
  0–60, depois do fim do período): o período que acabou mais recentemente, por fechar, com algum equipamento sem
  leitura; uma vez por contrato e período; só períodos acabados há pouco (até 31 dias depois do prazo, para uma regra
  nova não disparar para contratos antigos). Ações «criar tarefa» (ligada ao cliente), «atribuir», «webhook».
- **Regra do sistema «Pedir leituras em falta»** (editável, desativável): 2 dias depois do fim do período, tarefa
  para o responsável do contrato (senão quem o criou), para o dia seguinte.

### Permissões e módulo
- **Módulo «Contratos»** (depende de «Equipamentos»; ligado por omissão).
- **Área de escrita «Contratos»** (Administrador, Comercial, Backoffice, Financeiro): contratos, equipamentos do
  contrato, fechar/reabrir/faturar. **As leituras** pedem a área **«Equipamentos»** (quem as tira são os técnicos).
  Ver é para todos.

### API
- `GET /contracts` (paginada; pesquisa por número, título e cliente; filtros empresa, contacto, equipamento, estado
  `future|active|ended`); `GET /contracts/:id`; `POST`, `PATCH`, `DELETE /contracts/:id`.
- `POST /contracts/:id/equipment` `{ equipmentId }`; `DELETE /contracts/:id/equipment/:equipmentId`.
- `GET /contracts/:id/periods` (paginada, mais recentes primeiro: os fechados como foram fechados, os outros
  calculados agora); `POST /contracts/:id/periods/close` `{ start }`; `POST .../periods/:periodId/reopen`,
  `.../invoice` `{ documentNumber? }`, `.../uninvoice`.
- `GET /contract-periods?status=CLOSED|INVOICED` (fechados de todos os contratos, por faturar primeiro).
- `GET /equipment/:id/readings` (paginada); `POST /equipment/:id/readings`; `PATCH`, `DELETE /meter-readings/:id`.

### Interface
- Menu **«Contratos»**: lista com pesquisa e filtros (cliente, estado); separador **«Por faturar»** (períodos fechados
  ainda não faturados, com os valores); «Novo contrato».
- **Ficha do contrato:** dados (editáveis), equipamentos (juntar com o seletor dos equipamentos do cliente, tirar),
  **períodos** (paginados: páginas, excedentes, valor, estado «em curso / por fechar / leituras em falta / fechado /
  faturado», com o detalhe por equipamento e as ações), campos personalizados, atividade.
- **Ficha do equipamento:** cartão **«Leituras»** (registar, lista paginada, corrigir/apagar as que não estão
  fechadas) e o contrato do equipamento.
- **Cartão «Contratos»** nas fichas da empresa e do contacto.

### Fora do 9b
- **Pedir a fatura do período** pela fila da faturação (Fase 7): os pedidos são por encomenda; generalizá-los é um
  pacote próprio. Por agora marca-se como faturado à mão, com o n.º do documento.
- Leituras por email ou importadas (9f / 9k), contador substituído (reposto a zero), páginas incluídas proporcionais,
  escalões de preço, renovação automática, páginas por equipamento.

### Migração
- Tabelas novas (`Contract`, `ContractEquipment`, `MeterReading`, `ContractPeriod`, `ContractPeriodLine`), CHECKs
  (cliente, datas, valores não negativos), texto de pesquisa por trigger, valores `CONTRACT` na timeline. Só
  acrescenta; ensaio numa cópia da base de desenvolvimento, com reversão.

### Validação prevista
- **Unitários:** períodos (início a 1 e a 31, trimestral, fim a meio), páginas (anterior fechado, sem anterior,
  em falta, cores), contas (arredondamento, sem excedente).
- **E2E:** CRUD e validações; equipamentos (de outro cliente, retirado, dois contratos sobrepostos, também ao mudar as
  datas); leituras (descer recusado, uma por dia, fechadas presas); períodos (calculados, fechar antes do fim, com
  falta, para trás, duas vezes ao mesmo tempo, reabrir, faturar); lista «por faturar»; gatilho «leitura em falta» uma
  vez por período; módulo desligado; permissões (Técnico regista leituras mas não fecha).
- **Prova por mutação**, **ensaio da migração**, **browser** (contrato com dois equipamentos, leituras, período
  fechado e faturado, gatilho).

### Execução do 9b (2026-12-07)
**Implementado como planeado**, com estas diferenças e pormenores:
- **API das leituras:** `GET /meter-readings?equipmentId=` (paginada, mais recentes primeiro), `POST /meter-readings`
  `{ equipmentId, readingDate, mono, color? }`, `PATCH` e `DELETE /meter-readings/:id` (em vez de
  `/equipment/:id/readings`): um só controlador, com o módulo «Contratos» e a área «Equipamentos». Cada leitura diz se
  está **presa** (usada num período fechado).
- **Ordem das leituras:** as cores comparam-se com a anterior e a seguinte **que tenham cores** (uma leitura só a
  preto não conta para as cores). Ao corrigir, a própria leitura não conta. Todas as escritas trancam o equipamento.
- **Gatilho «leitura em falta»:** dias **de 1 a 60** (não 0: no próprio dia do fim ainda se está a tirar as
  leituras). A ocasião é `leituras:<fim do período>`. Contratos sem equipamentos não disparam.
- **Contrato só do contacto:** aceita os equipamentos do contacto e os da empresa do contacto (a mesma regra do dono
  das assistências, 9a).
- **Contrato sem equipamentos** fecha só com a renda (períodos sem linhas).
- **Concorrência:** fechar o mesmo período duas vezes ao mesmo tempo dá um fecho e um 409; o mesmo equipamento em dois
  contratos sobrepostos ao mesmo tempo dá um 200 e um 409. Ordem dos trincos: contrato, depois equipamentos (por id).
- **Timeline do contrato:** além do previsto, as mudanças de cliente, de datas, de condições («contam para os períodos
  por fechar») e de responsável, e «desmarcado como faturado». Auditoria: apagar, fechar, reabrir, faturar, desmarcar.
- **Lista dos períodos:** paginada pelo índice do período (cursor = índice). A página dos contratos tem, além de
  «Por faturar», o separador **«Faturados»** (os mais recentes primeiro, com o n.º do documento).
- **Módulos:** desligar «Equipamentos» com «Contratos» ligado dá 400 (a dependência). Com «Contratos» desligado, a API
  dos contratos, dos períodos e das leituras e os campos personalizados deles dão 404; os equipamentos continuam.
- **Ficha do equipamento:** o cartão «Leituras» mostra também os contratos do equipamento (com ligação).

**Validação:**
- 7 e2e novos (`contracts.e2e-spec.ts`) e 7 unitários (`contract-rules.spec.ts`); listas das áreas, dos módulos e do
  catálogo das automações atualizadas. Bateria completa: 653 e2e e 432 unitários.
- **Prova por mutação:** 105 de 107 mutações apanhadas por falhas reais dos testes (as 2 restantes são equivalentes: a segunda guarda contra dois fechos ao mesmo tempo, inalcançável com o trinco do contrato, e o filtro «sem equipamentos» do gatilho, que só poupa trabalho).
- **Migração:** ensaiada numa cópia da base de desenvolvimento (aplica; CHECKs do cliente, das datas, dos valores e do
  faturado, leitura repetida no dia, leitura usada e contrato com períodos não se apagam, texto de pesquisa por
  trigger; sem desvio entre o schema e as migrações; reverte para um estado igual ao original — só a sequência dos
  equipamentos avançou, pelo INSERT de teste da verificação, que o ROLLBACK não desfaz; volta a aplicar). Aplicada à
  base de desenvolvimento depois de uma cópia de segurança.

---

## Pacote 9c — SLA das assistências (plano, 2026-12-07)
**Objetivo:** cada assistência nova fica com um **prazo de resposta** e um **prazo de resolução**, que dependem da
prioridade e da política de SLA que se aplica (a do contrato do equipamento, senão a geral). O CRM mostra, em cada
assistência e na lista, se o prazo está **a cumprir**, **em risco** ou **falhado** (e, depois de fechada, **cumprido**
ou **falhado**). Avisa pelas automações quando um prazo entra em risco ou falha, e os indicadores das assistências
passam a dizer quantas cumpriram.

### O que já existe
- **Assistências** (Fase 4): item de trabalho do tipo «Assistência» com passos («Recebida» é o passo por fazer; os
  outros são em curso, resolvida ou sem reparação). O estado da tarefa vem da categoria do passo; `closedAt` é
  mantido por trigger. Prioridade: baixa, normal, alta, urgente.
- **Equipamentos** (9a) ligados às assistências; **contratos** (9b) que cobrem equipamentos, com datas.
- **Automações** (Fase 3, 8c, 9b): gatilhos agendados com ocasião (uma vez por registo e ocasião), de hora a hora;
  ações «criar tarefa», «atribuir», «webhook»; regras do sistema editáveis.
- **Indicadores das assistências** (Fase 4c): criadas, resolvidas, tempo até resolver, tempo por técnico, peças.
- **Definições das extensões** (E1.3): campos de escolha e de sim/não, com a página genérica nas Configurações.

### Modelo
- **`SlaPolicy`** — nome (único, sem distinguir maiúsculas), **conta só o horário de trabalho** (sim por omissão;
  não = 24 horas por dia, 7 dias por semana), **geral** (no máximo uma, índice único parcial), **ativa**, quem criou.
- **`SlaTarget`** — por política e prioridade: **minutos até responder** e **minutos até resolver** (cada um opcional;
  sem nenhum dos dois, a prioridade não tem SLA). CHECK: de 1 minuto a 60 dias; responder ≤ resolver quando há os dois.
  Na interface escrevem-se horas e minutos.
- **`Contract.slaPolicyId`** (opcional): a política dos equipamentos do contrato.
- **`ServiceCase`**: a política aplicada (`slaPolicyId`), **prazo de resposta** e **de resolução** e os momentos em
  que entram **em risco** (`responseDueAt`, `responseRiskAt`, `resolutionDueAt`, `resolutionRiskAt`), e **quando
  respondeu** (`respondedAt`, mantido por trigger).

### Regras
- **Que política:** decide-se **ao criar a assistência**: com equipamento num contrato **ativo nesse dia** que tenha
  política (e ela esteja ativa) → a do contrato; senão a **geral**, se houver e estiver ativa; senão a assistência fica
  **sem SLA**. Mudar depois o contrato, o equipamento ou a política geral **não muda** as assistências já criadas.
- **Prazos:** contam a partir da criação da assistência. Com «horário de trabalho», só conta o tempo dentro do horário
  (fuso da empresa): dias e horas nas definições do módulo — por omissão **segunda a sexta, 9h às 18h**. Os feriados
  ficam para depois (como nos dias úteis das automações).
- **Em risco:** a partir de uma percentagem do prazo (definição do módulo, **75 %** por omissão), contada da mesma
  maneira (no horário, quando a política o pede).
- **Mudar a prioridade** de uma assistência em aberto recalcula os prazos **com a mesma política** (desde a criação,
  com os objetivos que a política tem agora). Uma assistência sem SLA continua sem SLA. Fechada, não se recalcula.
- **Resposta:** a assistência respondeu quando **sai pela primeira vez do estado «por fazer»** (passo «Recebida» ou
  outro da categoria por fazer). Voltar a «Recebida» não apaga a resposta. Criada já num passo em curso = respondeu ao
  criar. Mantido por trigger na base (como o `closedAt`), por qualquer caminho que mude o passo.
- **Resolução:** a assistência resolveu quando fecha (resolvida **ou** sem reparação: as duas são uma resposta final ao
  cliente). Reabrir volta a contar para o mesmo prazo.
- **Estado de cada prazo:** sem prazo → **sem SLA**; em aberto → **a cumprir**, **em risco** (passou o momento de
  risco) ou **falhado** (passou o prazo); depois da resposta (ou do fecho) → **cumprido** (até ao prazo, inclusive) ou
  **falhado**.
- O relógio **não para** em «À espera de peças» (fica para depois: ver «Fora do 9c»).

### Automações
- **Gatilhos novos nas tarefas** (só assistências com SLA, com o módulo ligado): **«SLA em risco»** e **«SLA
  falhado»**, cada um com o prazo (**resposta** ou **resolução**). Uma vez por assistência, prazo e data do prazo (mudar
  a prioridade volta a armar a regra). O «falhado» só dispara até 7 dias depois do prazo (uma regra nova não acorda
  assistências antigas).
- **Mais vezes do que de hora a hora:** um prazo de 4 horas não pode esperar uma hora pelo aviso. Os gatilhos do SLA
  correm numa tarefa agendada própria, **de 5 em 5 minutos** («Automações do SLA»); a de hora a hora deixa-os.
- **Regra do sistema «Avisar SLA falhado»** (editável, desativável, ligada por omissão): resolução falhada → tarefa
  **urgente** para o responsável da assistência, para já. Sem nenhuma política criada não dispara nunca.

### Indicadores
- Na página dos indicadores das assistências (mesmo período e mesmo filtro por pessoa): **resposta** — respondidas no
  período dentro e fora do prazo, e a percentagem; **resolução** — fechadas no período dentro e fora do prazo, e a
  percentagem; e, agora, as em aberto **em risco** e **falhadas**. Só contam as assistências com SLA.

### Permissões e módulo
- **Módulo «SLA das assistências»** (depende de «Assistências»; ligado por omissão: sem nenhuma política, nada muda).
  Definições: dias de trabalho, hora de início e de fim, percentagem do «em risco».
- **As políticas são configuração: só o Administrador** (como as automações). A política de um contrato muda-se com a
  área «Contratos». Ver o SLA de uma assistência é para todos.
- Com o módulo desligado: a API das políticas dá 404, as assistências novas não ganham SLA, o SLA não aparece nas
  fichas, na lista nem nos indicadores, e os gatilhos não disparam.

### API
- `GET /sla/policies` (paginada, pesquisa pelo nome, filtro ativa); `GET /sla/policies/:id`; `POST`, `PATCH`,
  `DELETE /sla/policies/:id` (apagar só se nenhuma assistência nem contrato a usar; senão desativa-se). O corpo leva os
  objetivos por prioridade: `targets: [{ priority, responseMinutes, resolutionMinutes }]`.
- `GET /service-cases` e `GET /service-cases/:id` com o bloco **`sla`** (política, e para a resposta e a resolução: o
  prazo, o momento de risco, quando aconteceu e o estado); filtro **`sla=AT_RISK|BREACHED`** na lista (em aberto, algum
  dos prazos em risco / falhado).
- `GET /service-cases/indicators` com o bloco `sla`.
- Contratos: `slaPolicyId` no criar e no alterar, e a política na ficha.

### Interface
- **Configurações › SLA:** lista das políticas (paginada, com pesquisa), diálogo com o nome, «conta só o horário de
  trabalho», «geral», «ativa» e uma linha por prioridade (horas e minutos para responder e para resolver); ligação para
  as definições do módulo (o horário).
- **Ficha da assistência:** cartão **«SLA»**: a política, e para a resposta e a resolução o prazo, quanto falta (ou
  há quanto passou) e o estado com cor; quando aconteceu.
- **Lista das assistências:** coluna **SLA** (o pior dos dois estados em aberto) e filtro «SLA em risco / falhado».
- **Indicadores:** cartão «SLA».
- **Contrato:** seletor da política (com pesquisa) no formulário e a política na ficha.
- **Editor das automações:** os dois gatilhos novos, com a escolha do prazo.

### Fora do 9c
- **Parar o relógio** em passos de espera («À espera de peças», à espera do cliente): pede o histórico dos passos com
  tempos; fica para depois, se fizer falta.
- Feriados; horário por política; política por cliente sem contrato; recalcular as assistências já criadas quando a
  política, o contrato ou o horário mudam; SLA de outras tarefas; SLA no painel principal.

### Migração
- Tabelas novas (`SlaPolicy`, `SlaTarget`), colunas novas em `Contract` e `ServiceCase` (todas opcionais), CHECKs
  (minutos, responder ≤ resolver, prazos de risco ≤ prazos), índice único parcial da política geral, trigger do
  `respondedAt` (em `WorkItem` e na criação da `ServiceCase`). As assistências que já existem ficam sem SLA e sem
  `respondedAt`. Só acrescenta; ensaio numa cópia da base de desenvolvimento, com reversão.

### Validação prevista
- **Unitários:** tempo de trabalho (dentro e fora do horário, a começar à noite e ao fim de semana, a acabar
  exatamente no fim do dia, vários dias, mudança da hora em março e outubro, 24 horas), momento de risco, estado de
  cada prazo (fronteiras: no próprio prazo = cumprido).
- **E2E:** CRUD das políticas e validações (geral única, minutos, responder ≤ resolver, apagar em uso); que política
  (contrato ativo, contrato terminado, política inativa, geral, nenhuma; criada por `/service-cases` e por `/tasks`);
  prazos; resposta pelo trigger (mover o passo, criar já em curso, voltar a «Recebida»); mudar a prioridade (recalcula;
  fechada não); estados e filtro da lista; gatilhos (uma vez por prazo, rearmados pela prioridade, janela de 7 dias,
  só com SLA); indicadores; módulo desligado; permissões.
- **Prova por mutação**, **ensaio da migração**, **browser** (política com horário, assistência em risco e falhada,
  cartão, lista, indicadores, contrato, editor das automações).

### Execução do 9c (2026-12-07)
**Implementado como planeado**, com estas diferenças e pormenores:
- **Política geral única:** em vez de um índice único parcial (que o Prisma veria como desvio), `isDefault` é
  verdadeiro na geral e vazio nas outras, com índice único e um CHECK. Marcar uma geral tira a marca à anterior na mesma
  transação, com um trinco consultivo (duas «geral» ao mesmo tempo ficam uma só). Não há «quem criou» na política: a
  auditoria (`sla_policy.created/updated/deleted`) regista-o.
- **Nome único** sem acentos nem maiúsculas: chave mantida por trigger (`lower(unaccent(btrim(name)))`), também usada
  na pesquisa. Nome até 100 caracteres.
- **Quando se decide e recalcula:** um gancho nas escritas das tarefas (`TasksService.registerWriteHook`) corre depois
  de criar ou alterar uma tarefa, venha de `/service-cases`, de `/tasks`, de uma automação ou de uma mudança de tipo
  (passar a «Assistência» decide a política nesse momento). Recalcula quando a prioridade **mudou ou veio no pedido**:
  com dois pedidos ao mesmo tempo, o que lê a tarefa antes de gravar pode não ver a mudança; lida a linha trancada, o
  último a recalcular usa a prioridade que ficou.
- **Resposta:** o trigger marca `respondedAt` quando o estado deixa de ser «por fazer» (qualquer outro, também fechar
  ou cancelar), em UTC como as outras colunas; nunca a reescreve.
- **Contratos:** só se escolhe uma política ativa e com o módulo ligado (400); fica trancada (`FOR SHARE`) até ao fim da
  transação. Desligado o módulo, o formulário não mostra nem envia a política (a do contrato fica como está). A
  timeline do contrato regista a mudança («vale para as assistências novas»).
- **Gatilhos:** os dois gatilhos só aparecem, se escolhem e disparam com o módulo «SLA» ligado. A tarefa agendada
  «Automações do SLA» (de 5 em 5 minutos, pausa ao fim de 6 falhas, não regista as corridas sem nada) corre só os
  gatilhos «frequentes»; a de hora a hora deixou de os correr. A ocasião é `sla:<prazo>:<data do prazo>`.
- **Lista:** o filtro «SLA em risco / falhado» mostra só as em aberto (os botões «Fechadas» e «Todas» ficam
  desativados com ele). «Em risco» = algum prazo em risco e nenhum falhado.
- **Ficha:** o cartão diz também quanto falta ou há quanto passou (tempo de relógio, não de trabalho).
- **Módulos:** desligar «Assistências» com o «SLA» ligado dá 400 (a dependência). O SLA não tem área própria: as
  políticas são do Administrador e o resto segue a área das tarefas.

**Validação:**
- 10 e2e novos (`sla.e2e-spec.ts`) e 11 unitários (`sla-rules.spec.ts`); listas dos módulos, das definições das
  extensões e os testes que desligam as assistências atualizados. Bateria completa: 664 e2e e 443 unitários.
- **Prova por mutação:** 82 de 83 mutações apanhadas por falhas reais dos testes; a que escapa (T5, o filtro do passo da regra na pesquisa dos prazos) é equivalente, porque o motor volta a verificar o passo antes de correr a regra. As 12 que escaparam na primeira passagem levaram a testes novos (o pior estado, as definições do horário, a prioridade pedida sem mudar, a geral desativada, decidir duas vezes, o filtro «em risco» com resposta dada, o máximo da resolução, as fechadas nos gatilhos, a tarefa agendada e o cumprido no próprio prazo).
- **Migração:** ensaiada numa cópia da base de desenvolvimento (aplica; CHECKs do nome, da geral, dos minutos, de
  responder ≤ resolver e dos prazos; chave do nome por trigger; resposta pelo trigger — não com outra coluna, sim ao
  passar a «em curso», em UTC, não reescreve, criada já em curso; política em uso não se apaga e os objetivos vão com
  ela; sem desvio entre o schema e as migrações; reverte para um estado igual ao original — só a sequência das
  assistências avançou, pelo INSERT de teste da verificação, que o ROLLBACK não desfaz; volta a aplicar). Aplicada à
  base de desenvolvimento depois de uma cópia de segurança.
- **Browser** (base de testes): política nova e edição (aviso «a resposta não pode demorar mais do que a resolução»),
  coluna e filtro da lista, cartão da ficha (falhado → mudar o passo e a prioridade → resposta cumprida e prazos
  recalculados), seletor da política no contrato (com pesquisa; só as ativas) e a nota na timeline, cartão nos
  indicadores e o prazo do SLA no editor das automações.

---

## Pacote 9d — Tarefas recorrentes (plano, 2026-12-09)
**Objetivo:** uma tarefa pode **repetir-se** (diária, semanal, mensal ou anual, a cada N): visitas de manutenção,
renovações, rotinas. A seguinte nasce **quando a anterior fecha** ou **no calendário** (com antecedência), copiando a
anterior. Pára-se quando se quiser, ou acaba numa data ou ao fim de N vezes.

### O que já existe
- **Tarefas** (`WorkItem`, Fases 2–3): tipo (com ou sem passos), prioridade, prazo (data e hora), horário marcado,
  lembretes, responsável, ligações (contacto, empresa, negócio…). `closedAt` mantido por trigger. Ganchos de escrita
  (`TasksService.registerWriteHook`, 9c) que correm venha a escrita de onde vier.
- **Tarefas agendadas** do núcleo e das extensões (E1.2), com página própria; **módulos** com definições (E1.3).
- Contas de datas no fuso da empresa (`dayIn`, `zonedTime`) e de meses com o dia limitado ao fim do mês (9b).

### Modelo
- **`TaskRecurrence`** (a série): **frequência** (`DAILY`, `WEEKLY`, `MONTHLY`, `YEARLY`), **a cada N** (1 a 99),
  **modo** (`AFTER_CLOSE` = quando a anterior fecha; `ON_SCHEDULE` = no calendário), **antecedência** em dias (0 a 365,
  só no calendário), **fim** opcional (até uma data, ou **N vezes** de 1 a 999 — no máximo um dos dois), **estado**
  (`ACTIVE`, `STOPPED` = parada por alguém, `FINISHED` = chegou ao fim), **quantas criou**, e para o calendário a
  **âncora** (o prazo de onde se conta), o **passo** seguinte e o **próximo prazo** (`nextDueAt`). Quem criou.
- **`WorkItem.recurrenceId`** e **`WorkItem.occurrence`** (n.º na série): os dois ou nenhum (CHECK); únicos juntos — é
  isto que garante que cada ocorrência nasce **uma só vez**, mesmo com duas escritas ao mesmo tempo.

### Regras
- **Começar:** numa tarefa **em aberto**, **com prazo**, que **não seja uma assistência** (os dados próprios da
  assistência — equipamento, SLA, peças — não se copiam). A tarefa passa a ser a n.º 1 da série.
- **A seguinte copia a última** que existe na série (a de número mais alto): título, descrição, tipo, prioridade,
  responsável, contacto, empresa, negócio, e o horário marcado e os lembretes **deslocados** como o prazo. Nasce no
  início do fluxo (estado/passo por omissão do tipo). Não copia: resultado, proposta, lead, encomenda, campos
  personalizados, tempos. Editar a última tarefa muda portanto as seguintes.
- **Prazos** contados em hora de parede no fuso da empresa (a hora do prazo mantém-se, também na mudança da hora). Mês
  e ano guardam o dia: de 31 de janeiro, mensal → 28/29 de fevereiro → 31 de março (conta-se sempre da âncora, sem
  arrastar); 29 de fevereiro, anual → 28 de fevereiro nos outros anos. Semanal = o mesmo dia da semana.
- **Quando a anterior fecha** (concluída **ou** cancelada — para acabar, pára-se a série): se a tarefa fechada é a
  última da série, nasce a seguinte com prazo = **dia do fecho + N** (dias, semanas, meses, anos), à hora do prazo da
  que fechou. Reabrir e fechar outra vez não cria outra; fechar uma tarefa mais antiga da série também não.
- **No calendário:** as ocorrências seguem a âncora (prazo da n.º 1, ou da última quando se muda a repetição). Cada uma
  nasce quando faltam **antecedência** dias ou menos para o prazo (0 = no próprio dia), mesmo que a anterior esteja em
  aberto. Uma tarefa agendada de **hora a hora** cria as que entraram na janela; as datas que já passaram sem serem
  criadas (servidor parado, módulo desligado) **saltam-se** — não se criam tarefas atrasadas. No máximo 50 por série
  e passagem.
- **Fim:** antes de criar, se passaria do **N.º máximo** ou o prazo passaria da **data final**, a série fica
  **terminada**. Sem nenhuma tarefa na série (todas apagadas), também.
- **Mudar a repetição** (numa tarefa da série): a âncora passa a ser o prazo da última tarefa e os valores novos valem
  dali para a frente. **Parar:** a série fica parada (as tarefas existentes ficam). Voltar a configurar numa tarefa de
  uma série parada ou terminada reativa-a (com a âncora na última).
- **Timeline** da tarefa: «Repete-se: …» ao configurar, «Deixou de se repetir» ao parar, e na tarefa nova «Criada pela
  repetição (n.º X)». As tarefas novas passam pelo caminho normal (ganchos, automações «criada»).
- Quem «cria» as tarefas novas, para as automações: quem configurou a série.

### Permissões e módulo
- **Módulo «Tarefas recorrentes»** (sem dependências; ligado por omissão: sem nenhuma série, nada muda). Tarefa
  agendada própria «Tarefas recorrentes» (de hora a hora).
- Configurar e parar: quem pode escrever tarefas (área «Trabalho diário»); ver: todos.
- Com o módulo desligado: a API da repetição dá 404, as séries não criam tarefas (nem ao fechar, nem no calendário) e
  a interface esconde a repetição. Ao voltar a ligar, as do calendário seguem a partir de hoje (as datas perdidas
  saltam-se).

### API
- `PUT /tasks/:id/recurrence` `{ frequency, interval, mode, leadDays?, endDate?, maxOccurrences? }` — começa a série
  com esta tarefa, ou muda (e reativa) a série a que ela pertence; no calendário, cria logo as que já estão na janela.
- `DELETE /tasks/:id/recurrence` — pára a série da tarefa.
- `GET /task-recurrences` (paginada; pesquisa pelo título das tarefas; filtro do estado): a série, a última tarefa e o
  próximo prazo.
- As tarefas trazem `occurrence` e o bloco `recurrence` (configuração, estado, criadas, próximo prazo).

### Interface
- **Diálogo da tarefa:** bloco **«Repetir»** (não repete / diária / semanal / mensal / anual, «a cada N», quando nasce
  a seguinte, antecedência, fim) e um resumo em texto («Repete-se todos os meses, no calendário; próxima a 9/1/2027»).
  Parar a repetição. Nas assistências o bloco não aparece.
- **Lista das tarefas:** ícone de repetição junto ao título (com o resumo).
- **Tarefas › Recorrentes:** lista das séries (paginada, com pesquisa e filtro do estado), com o resumo, a última
  tarefa, o próximo prazo, quantas criou, e «Parar».

### Fora do 9d
- Vários dias da semana (ex.: segundas e quintas), «a primeira segunda-feira do mês», dias úteis, feriados.
- Copiar campos personalizados, checklists (9e) ou dados de assistência; repetir assistências (visitas de manutenção
  como tarefas do tipo «Visita»); criar tarefas atrasadas das datas perdidas.

### Migração
- Tabela nova `TaskRecurrence`, enums novos, colunas novas opcionais em `WorkItem` (`recurrenceId`, `occurrence`),
  índice único e CHECKs. Só acrescenta; ensaio numa cópia da base de desenvolvimento, com reversão.

### Validação prevista
- **Unitários:** prazos de cada frequência (fim do mês, 29 de fevereiro, a cada N, mudança da hora), o prazo depois do
  fecho, as datas saltadas, o fim (data e N vezes), o resumo.
- **E2E:** começar (validações: sem prazo, fechada, assistência, N, fim), ao fechar (cópia, deslocados, cancelar
  também, reabrir não duplica, uma mais antiga não cria, ao mesmo tempo só uma), no calendário (janela da
  antecedência, datas saltadas, a anterior em aberto, tarefa agendada), fim (data, N vezes), mudar, parar e reativar,
  lista das séries, módulo desligado, permissões.
- **Prova por mutação**, **ensaio da migração**, **browser** (configurar no diálogo, fechar e ver a seguinte, lista das
  séries, parar).

### Execução do 9d (2026-12-09)
**Implementado como planeado**, com estas diferenças e pormenores:
- **Reserva dos números:** cada passagem tranca a série (`FOR UPDATE`), conta os números que vai criar e só depois cria
  as tarefas (fora da transação, pelo `TasksService.create` normal). Se uma falha, a série volta ao último n.º criado e
  fica **parada**, com a razão na timeline da última tarefa. O índice único (série, n.º) é a última defesa.
- **Fechar:** o gancho das escritas corre quando o estado mudou e a tarefa ficou fechada; a hora do fecho é a
  `closedAt` (trigger). Um erro ao criar a seguinte só vai para o registo: a tarefa fecha na mesma.
- **Fim depois do fecho:** a data final compara-se com o prazo da seguinte (o dia do fecho + N); com N vezes, conta o
  n.º da seguinte.
- **Calendário:** `nextDueAt` guarda o próximo prazo; a tarefa agendada só olha para as séries com o prazo a menos de
  «antecedência + 1» dias (um dia de folga para os limites do dia no fuso) e decide ao certo em `planSchedule`. Ao
  configurar no calendário criam-se logo as que já estão na janela. Sem nenhuma tarefa na série, termina.
- **Mudar a repetição:** a âncora passa a ser o prazo da última tarefa (que tem de ter prazo); validações do fim contra
  esse prazo e contra o número de tarefas já criadas.
- **Tarefa agendada «Tarefas recorrentes»** (de hora a hora, pausa ao fim de 3 falhas, não regista as corridas sem
  nada); diz quantas tarefas criou; com o módulo desligado não corre (409).
- **Interface:** bloco «Repetir» no diálogo da tarefa (escondido nas assistências e com o módulo desligado), com o
  aviso dos erros antes de gravar (data final antes do prazo, sem prazo, os dois fins); o ícone de repetição aparece
  em todas as tarefas de uma série ativa; página **Tarefas recorrentes** (paginada, pesquisa pelo título, filtro do
  estado, abrir a última tarefa, «Parar»).

**Validação:**
- 7 e2e novos (`recurrences.e2e-spec.ts`) e 10 unitários (`recurrence-rules.spec.ts`); listas dos módulos atualizadas.
  Bateria completa: 671 e2e e 453 unitários.
- **Prova por mutação:** 62 de 64 mutações apanhadas por falhas reais dos testes. As duas que escapam são equivalentes: a tarefa agendada com o módulo desligado (o `JobsService` já não a corre) e o estado da série verificado de novo sob o trinco no calendário (a pesquisa só traz séries ativas; protege só de uma paragem pelo meio). As cinco que escaparam na primeira passagem levaram a testes novos (mudar para o calendário conta da última, fechar no calendário não cria, a hora do prazo da última, a janela da tarefa agendada com antecedência, a data final com hora).
- **Migração:** ensaiada numa cópia da base de desenvolvimento (aplica; CHECKs do «a cada», da antecedência, do n.º de
  vezes, dos dois fins, das criadas e do passo; série e n.º juntos na tarefa e únicos; uma série com tarefas não se
  apaga; sem desvio entre o schema e as migrações; reverte para um estado igual ao original). Aplicada à base de
  desenvolvimento depois de uma cópia de segurança.
- **Browser** (base de testes): lista das séries (ativas e paradas), bloco «Repetir» no diálogo, concluir a última e
  ver nascer a seguinte (prazo contado do dia do fecho), configurar no calendário com data final (aviso da data antes
  do prazo e Guardar desativado), ícone e resumo na lista das tarefas, «Parar» na página das séries.

---

## Pacote 9e — Checklists (plano, 2026-12-09)
**Objetivo:** cada **tipo de tarefa** pode ter uma **checklist modelo** (ex.: «Visita»: verificar contadores, limpar,
testar impressão; «Assistência»: diagnóstico, peças, teste final). Cada tarefa nova desse tipo recebe uma **cópia**;
os itens marcam-se com **quem** e **quando**. Opcionalmente, o tipo tem um **portão**: a tarefa **não se conclui** sem a
checklist completa.

### O que já existe
- **Tipos de tarefa** (Fase 2a) com passos (2b), configurados pelo Administrador em Configurações › Tipos de tarefa
  (o diálogo do tipo já tem a secção dos passos). As assistências são tarefas do tipo «Assistência», com página própria.
- **Ganchos de escrita** das tarefas (`TasksService.registerWriteHook`, 9c), que correm venha a escrita de onde vier
  (diálogo, quadro, automações, repetição, encomendas, assistências).
- Fechar uma tarefa passa sempre por `TasksService.update` (estado ou passo de uma categoria fechada).

### Modelo
- **`ChecklistTemplate`** (um por tipo, chave = o tipo; apaga-se com o tipo): **obrigatória** (o portão) e os itens
  **`ChecklistTemplateItem`** (texto de 1 a 200 caracteres, ordem). No máximo 50 itens.
- **`TaskChecklistItem`** (os itens de uma tarefa; apagam-se com ela): texto, ordem, **veio do modelo** (sim/não),
  **marcado em** e **marcado por** (os dois ou nenhum — CHECK). No máximo 100 por tarefa.

### Regras
- **Cópia:** ao criar uma tarefa (por qualquer caminho, também as da repetição do 9d e as das automações), os itens do
  modelo do tipo copiam-se para ela, por marcar. Mudar o modelo **não** mexe nas tarefas que já existem.
- **Mudar o tipo** de uma tarefa em aberto: saem os itens do modelo antigo **por marcar**, entram os do modelo novo; os
  marcados e os acrescentados à mão ficam. Numa tarefa fechada, a checklist não muda.
- **Na tarefa:** marcar e desmarcar (guarda quem e quando), acrescentar itens, mudar o texto, apagar. Só com a tarefa
  **em aberto** (fechada, a checklist fica como registo; reabre-se para mexer).
- **Portão** (tipo com checklist obrigatória): a tarefa só fica **concluída** com **todos** os itens marcados (os do
  modelo e os acrescentados). **Cancelar** não tem portão. Os itens que vieram do modelo não se apagam (marcam-se); os
  acrescentados sim. Criar uma tarefa já concluída de um tipo com portão e itens no modelo é recusado. O portão vê o
  estado final (concluir pelo estado, pelo passo do quadro ou mudando o tipo ao mesmo tempo).
- **Ao mesmo tempo:** concluir e mexer na checklist trancam a linha da tarefa (`FOR UPDATE`) e verificam sob o trinco:
  não há como concluir com um item a ser desmarcado no mesmo instante.
- Sem timeline por cada item (quem e quando ficam no item); a timeline já regista o fecho da tarefa.

### Permissões e módulo
- **Módulo «Checklists»** (sem dependências; ligado por omissão: sem nenhum modelo, nada muda).
- Modelos: só o Administrador (como os tipos). Checklist das tarefas: quem pode escrever tarefas (área «Trabalho
  diário»); ver: todos.
- Com o módulo desligado: a API dá 404, as tarefas novas não recebem checklist, o portão não se aplica e a interface
  esconde tudo. As checklists que existem ficam guardadas e voltam a aparecer ao ligar.

### API
- `GET /work-item-types/:id/checklist` → `{ typeId, required, items: [{ id, label }] }`.
- `PUT /work-item-types/:id/checklist` `{ required, items: [{ label }] }` — substitui o modelo (Administrador).
- `GET /tasks/:id/checklist` → `{ required, items: [{ id, label, fromTemplate, checkedAt, checkedBy }] }`.
- `POST /tasks/:id/checklist` `{ label }`; `PATCH /tasks/:id/checklist/:itemId` `{ checked?, label? }`;
  `DELETE /tasks/:id/checklist/:itemId`.
- As tarefas trazem o resumo `checklist: { total, done }` (para a lista).

### Interface
- **Configurações › Tipos de tarefa › diálogo do tipo:** secção **«Checklist»** (itens: acrescentar, mudar o texto,
  subir/descer, apagar; «Não deixa concluir sem a checklist completa»; Guardar).
- **Diálogo da tarefa** e **página da assistência:** secção **«Checklist»** com caixas de marcar, quem e quando, o
  progresso («3 de 5»), acrescentar e apagar. Com o portão e itens por marcar, um aviso junto ao estado.
- **Lista das tarefas:** o progresso («3/5») junto ao título.

### Fora do 9e
- Itens obrigatórios um a um, «não aplicável», respostas (texto, número, foto), secções na checklist.
- Gatilho de automação «checklist completa»; checklists nas leads, negócios ou encomendas.
- Copiar para a tarefa seguinte da repetição os itens acrescentados à mão (a seguinte recebe o modelo do tipo).
- O portão ao apagar um passo de um tipo (o Administrador move os itens para outro passo, sem portão).

### Migração
- Tabelas novas `ChecklistTemplate`, `ChecklistTemplateItem`, `TaskChecklistItem`, com CHECKs (texto, quem e quando).
  Só acrescenta; ensaio numa cópia da base de desenvolvimento, com reversão.

### Validação prevista
- **Unitários:** normalizar o modelo (textos, limites), mudar o tipo (o que sai e o que entra), o portão.
- **E2E:** modelo (só Administrador, validações, substituir), cópia ao criar (também pela repetição), mudar o tipo,
  marcar com quem e quando, acrescentar/mudar/apagar, tarefa fechada, portão (estado, passo, cancelar, criar concluída,
  mudar o tipo ao concluir), ao mesmo tempo, resumo na lista, módulo desligado, permissões.
- **Prova por mutação**, **ensaio da migração**, **browser** (modelo no tipo, checklist no diálogo e na assistência,
  portão, progresso na lista).

### Execução do 9e (2026-12-09)
**Implementado como planeado**, com estes pormenores:
- **Portão genérico das tarefas:** `TasksService.registerDoneGuard` — corre quando uma tarefa fica concluída (criada
  assim, ou a passar a concluída pelo estado ou pelo passo), dentro de uma transação com a linha da tarefa trancada, e
  a escrita grava-se nessa mesma transação. Guardar outra vez uma tarefa já concluída não passa pelo portão.
- **Ganchos das escritas** ganharam o estado anterior (`previousStatus`): a troca dos itens ao mudar o tipo faz-se
  quando a tarefa estava em aberto, também se se concluir na mesma escrita (como o portão contou).
- As respostas das tarefas trazem `checklist: { total, done }`, lido depois dos ganchos (a tarefa nova já vem com o
  modelo copiado).
- **Interface:** secção «Checklist» no diálogo do tipo (editar, ordenar, portão; grava de uma vez), no diálogo da tarefa
  e na página da assistência (cada mudança grava logo; Enter não submete o formulário à volta); aviso junto ao estado
  quando se escolhe «Concluída» com itens por marcar; a recusa do servidor desaparece ao mexer na checklist; progresso
  «3/5» na lista das tarefas.

**Validação:**
- 9 e2e novos (`checklists.e2e-spec.ts`) e 4 unitários (`checklist-rules.spec.ts`); listas dos módulos atualizadas.
  Bateria completa: 680 e2e e 457 unitários.
- **Prova por mutação:** 62 de 63 mutações apanhadas por falhas reais dos testes. A que escapa é equivalente: a
  verificação «já copiado» ao criar (o gancho corre uma só vez por tarefa criada). As duas que escaparam na primeira
  passagem levaram a testes novos (o total da mensagem do portão ao mudar o tipo; guardar uma tarefa já concluída com
  o portão ligado depois).
- **Migração:** ensaiada numa cópia da base de desenvolvimento (aplica; CHECKs dos textos e de quem e quando; o tipo e
  a tarefa levam o modelo e os itens; quem marcou não se apaga; sem desvio entre o schema e as migrações; reverte para
  um estado igual ao original). Aplicada à base de desenvolvimento depois de uma cópia de segurança.
- **Browser** (base de testes): modelo no diálogo do tipo (acrescentar com Enter, subir, guardar; as tarefas que já
  existiam não mudam), progresso na lista, portão (aviso, recusa do servidor, marcar com quem e quando, item à mão,
  concluir), tarefa concluída só para leitura, checklist na página da assistência (mudar o texto, apagar, marcar).

---

## Pacote 9f — Entrada por email (plano, 2026-12-09)
**Objetivo:** regras que transformam um email recebido numa **assistência**, numa **lead** ou numa **tarefa**, ligada ao
contacto (e à empresa) do remetente, com o email e os anexos à vista na ficha. As respostas ao mesmo email juntam-se à
ficha que já existe, em vez de criarem outra.

### O que já existe
- **Email (Fase 4):** o `email-worker` lê a caixa (IMAP), guarda os anexos no MinIO e entrega cada mensagem ao backend
  (`POST /email/ingest`, chave interna); a mensagem fica em `EmailMessage` (com os `Attachment`), ligada ao contacto cujo
  email coincide. A ingestão é idempotente pelo `Message-ID`.
- **Criação** pelos serviços de sempre (`ServiceCasesService.create`, `LeadsService.create`, `TasksService.create`):
  correm as automações do «criado» (ex.: tarefa de primeiro contacto da lead), as checklists (9e), o SLA (9c).
- Utilizadores não se apagam (desativam-se).

### Modelo
- **`EmailIntakeRule`:** nome (1–100), ativa, posição (a primeira que serve ganha), e as **condições** (todas as que
  estiverem preenchidas têm de servir; nenhuma = apanha tudo):
  - **caixa** (`EmailAccount`; apaga-se com ela), **endereço de destino** (está no «Para»), **o assunto contém** (sem
    distinguir maiúsculas nem acentos), **só remetentes conhecidos** (o remetente é um contacto);
  - e a **ação:** criar `SERVICE_CASE` | `LEAD` | `TASK`, o **tipo de tarefa** (só para tarefa; vazio = «Tarefa»;
    apagar o tipo esvazia-o) e o **responsável** (obrigatório; quem fica com o que se cria e em nome de quem se cria).
- **`EmailIntake`** (um por mensagem tratada; apaga-se com ela): a regra (fica vazia se a regra for apagada), o estado
  `PROCESSING` | `CREATED` | `REPLY` | `FAILED`, o que criou ou onde juntou (`workItemId` ou `leadId`, nunca os dois —
  CHECK; ficam vazios se a ficha for apagada), em nome de quem (`actorId`), o erro (falhou) e as datas.

### Regras
- **Quando:** só nas mensagens **recebidas** e **novas** (a ingestão que cria a mensagem); com o módulo ligado.
  A ingestão nunca falha por causa disto: um erro fica registado na entrada, e o email fica na caixa como sempre.
- **Ignoradas** (sem registo): remetente que é uma das caixas do próprio CRM; respostas automáticas (o worker marca
  `Auto-Submitted` diferente de `no`, `X-Autoreply`, `X-Autorespond` e `Precedence: bulk/junk/auto_reply`).
- **Resposta:** se o `In-Reply-To` ou as `References` apontam para uma mensagem que criou (ou já se juntou a) uma ficha
  que ainda existe, a mensagem **junta-se** a essa ficha (estado `REPLY`, nota na timeline «Nova mensagem de …»), venha
  ou não a servir uma regra. Não se cria outra ficha.
- **Escolha da regra:** a primeira regra ativa, pela posição, cujas condições servem todas.
- **O que se cria** (em nome do responsável da regra, com o contacto e a empresa do remetente, se for conhecido):
  - **assistência:** título = assunto; problema reportado = texto do email (ou o assunto, se vier sem texto), até 5000
    caracteres; responsável = o da regra;
  - **lead:** nome = nome do remetente (ou o endereço), email = remetente, origem «Email», notas = assunto e texto;
    no modo «só empresas», lead de empresa com o nome da empresa conhecida (ou o do remetente); responsável = o da regra;
  - **tarefa:** do tipo da regra, título = assunto (ou «Email de …»), descrição = texto do email; responsável = o da regra;
  - e uma nota na timeline da ficha: «Criada a partir do email de … («assunto»)».
  - Os textos cortam-se nos limites (título 200, texto 10 000) e um email sem assunto fica «(sem assunto)».
- **Falhas:** o módulo do destino desligado (assistências, leads), o responsável desativado, o tipo de tarefa desativado
  ou qualquer recusa ao criar → estado `FAILED` com o motivo. O Administrador pode **tentar outra vez** (com a regra
  registada; se a regra foi apagada, recusa-se).
- **Uma vez só:** o registo da entrada (único por mensagem) grava-se antes de criar a ficha; tentar outra vez passa de
  `FAILED` a `PROCESSING` com uma escrita condicional (dois pedidos ao mesmo tempo: só um cria).
- **Anexos:** não se copiam; a ficha mostra o email de origem (e as respostas) com os anexos, que se descarregam como
  na caixa de email.

### Permissões e módulo
- **Módulo «Entrada por email»** (depende de «Email»; ligado por omissão: sem regras, nada muda).
- Regras e registo das entradas: só o Administrador (com auditoria nas escritas). Os emails de uma ficha: quem vê a
  ficha.
- Com o módulo desligado: a API dá 404, os emails entram na caixa sem criar nada, e a interface esconde tudo.

### API
- `GET /email-intake/rules`; `POST /email-intake/rules`; `PATCH /email-intake/rules/:id`;
  `DELETE /email-intake/rules/:id`; `POST /email-intake/rules/:id/move` `{ direction: "up" | "down" }`.
- `GET /email-intake/log?status=&cursor=` (paginado, mais recentes primeiro); `POST /email-intake/log/:id/retry`.
- `GET /email-intake/messages?workItemId=|leadId=` → os emails da ficha (o de origem e as respostas), com os anexos.
- Ingestão: `POST /email/ingest` aceita também `inReplyTo`, `references` e `autoReply` (o worker passa a enviá-los).

### Interface
- **Configurações › Entrada por email** (Administrador): as regras (ordem com subir/descer, ativa, editar num diálogo:
  nome, caixa, endereço, assunto, só conhecidos, o que cria, tipo, responsável com pesquisa) e, por baixo, as **entradas
  tratadas** (paginadas, filtro pelo estado, ligação à ficha, motivo e «Tentar outra vez» nas que falharam).
- **Ficha** (página da assistência, diálogo da tarefa, diálogo da lead): secção **«Emails»** com o de origem e as
  respostas (de quem, quando, assunto, texto a abrir, anexos para descarregar).

### Fora do 9f
- Cc/Bcc nas condições (só o «Para»); condições pelo domínio ou pelo texto; criar à mão a partir de um email da caixa.
- Reabrir a ficha fechada quando chega uma resposta (só fica a nota); o código da ficha no assunto («ASS-0012») para
  juntar respostas sem `In-Reply-To`.
- Responder ao cliente a partir da ficha; copiar os anexos para a ficha; várias caixas por worker.

### Migração
- Tabelas novas `EmailIntakeRule` e `EmailIntake`, dois enums e CHECKs (textos, um só destino, tipo só nas tarefas).
  Só acrescenta; ensaio numa cópia da base de desenvolvimento, com reversão.

### Validação prevista
- **Unitários:** escolha da regra (condições, ordem, sem condições), respostas automáticas, montar os dados (cortes, sem
  assunto, modo das leads).
- **E2E:** regras (só Administrador, validações, ordem), criar cada destino com o contacto do remetente, ignoradas
  (própria caixa, resposta automática, sem regra, mensagem repetida), resposta junta-se, falha e tentar outra vez
  (também dois ao mesmo tempo), emails da ficha, módulo desligado (este e o do destino), permissões.
- **Prova por mutação**, **ensaio da migração**, **browser** (regras, registo, emails na ficha).

### Execução do 9f (2026-12-09)
**Implementado como planeado**, com estes pormenores:
- **Módulo** `entrada-email` (os ids dos módulos são minúsculas com hífen), depende de «Email»; nos testes dos módulos,
  desligar o email passa a pedir que se desligue este primeiro.
- **Gancho genérico da ingestão:** `EmailService.registerIngestHook` corre só para mensagens recebidas novas (uma
  repetida não volta a passar); um erro no gancho fica no log e não falha a ingestão.
- **Uma entrada por mensagem** (`messageId` único): dois workers com a mesma mensagem, só um trata. «Tentar outra vez»
  é uma escrita condicional («falhou» → «a tratar»); se a regra foi apagada entretanto, recusa (409).
- A nota na timeline da ficha diz de quem e de que assunto; as respostas juntas guardam a regra da entrada de origem.
- **Worker:** manda `inReplyTo`, `references` (as últimas 100) e `autoReply` (pelos cabeçalhos `Auto-Submitted`,
  `X-Autoreply`, `X-Autorespond` e `Precedence: bulk/junk/list/auto_reply`).
- **Interface:** Configurações › Entrada por email (regras com subir/descer e diálogo; registo paginado com filtro do
  estado, abre a ficha criada e tem «Tentar outra vez»); secção «Emails» na página da assistência e nos diálogos da
  tarefa e da lead, com o de origem, as respostas e os anexos.

**Validação:**
- 9 e2e novos (`email-intake.e2e-spec.ts`) e 7 unitários (`intake-rules.spec.ts`); listas dos módulos atualizadas.
  Bateria completa: 690 e2e e 464 unitários. Um teste de concorrência dos equipamentos (9a, não tocado) falhou duas
  vezes em cinco corridas com «Unable to start a transaction in the given time» (o pool do Prisma esgotado com seis
  pedidos ao mesmo tempo na máquina carregada); intermitente, anterior a este pacote.
- **Prova por mutação:** 69 de 69 mutações apanhadas por falhas reais dos testes. Na primeira passagem escaparam duas
  (os limites dos textos: os testes usavam as constantes) e quatro só falhavam a compilar; os testes passaram a ter os
  números e as mutações foram reescritas. Os testes das respostas ganharam: a regra guardada na resposta, a resposta
  a uma lead e a resposta a uma ficha apagada com regras ativas (é um email novo).
- **Migração:** ensaiada numa cópia da base de desenvolvimento (aplica; CHECKs dos textos, do destino único, do tipo
  só nas tarefas e do erro só nas falhadas; uma entrada por mensagem; o que se apaga com a caixa, a mensagem, a regra,
  o tipo e a ficha; o responsável não se apaga; sem desvio entre o schema e as migrações; reverte para um estado
  igual ao original). Aplicada à base de desenvolvimento depois de uma cópia de segurança.
- **Browser** (base de testes, emails entregues pela ingestão): regras e registo (criadas, resposta junta, falha com o
  motivo), «Tentar outra vez» cria a tarefa, emails na assistência (origem com o anexo e a resposta), na tarefa e na
  lead (com a nota na timeline), subir uma regra, editar uma regra (lead → tarefa do tipo «Proposta»).

---

## Pacote 9g — Cobranças (plano, 2026-12-26)
**Objetivo:** ver o que os clientes devem e cobrar com método. As faturas em dívida vêm do programa de faturação (que
regista os recebimentos e manda nos saldos, como no stock — D3); o CRM junta-lhes o cliente, o responsável, os
contactos feitos e as promessas de pagamento, e cria as tarefas de cobrança quando uma fatura passa do prazo.

### O que já existe
- **Faturação** (Fase 7): o CRM pede as faturas das encomendas e guarda o número e o id externo do documento emitido;
  o contrato `BillingProvider` com dois adaptadores (simulado e ficheiros) e uma leitura opcional (o stock, 7c).
- O tipo de tarefa **«Cobrança»** e o papel **Financeiro** (desde a Fase 0/3).
- Automações com gatilhos agendados (uma vez por registo e ocasião) e regras do sistema.

### De onde vêm as dívidas
- **Contrato:** um método opcional novo `readReceivables?()` no `BillingProvider`: a lista **completa** dos documentos
  em aberto (com saldo por receber), cada um com o id externo, o número, as datas de emissão e de vencimento, o total,
  o valor em dívida, o NIF e o nome do cliente e, se o programa o souber, a referência do CRM (o código da encomenda).
- **Atualização** (tarefa agendada `billing.receivables-sync`, todos os dias às 6:30, e «Atualizar agora»):
  - **Nunca meia lista:** se o programa falhar, demorar mais de 60 s ou devolver um registo inválido, não muda nada (a
    atualização fica falhada, com o motivo). Uma lista vazia é válida (ninguém deve nada).
  - Cada documento da lista é criado ou atualizado (pelo id externo e o programa); um que estava pago e volta a
    aparecer **reabre** (p. ex. um recebimento anulado).
  - Um documento em aberto que **deixou de vir** na lista ficou **pago**: saldo 0 e «pago em» com a hora da atualização.
  - Os documentos com saldo 0 ou negativo (notas de crédito, adiantamentos) **não entram** (contam como ignorados).
  - Só conta o programa configurado: os documentos de outro programa (se se mudar de programa) ficam como estavam.
  - **Uma atualização de cada vez** (valor único na base de dados, como na comparação do stock); uma «a correr» há mais
    de 15 minutos passa a falhada. Ficam as 60 mais recentes, com os totais (lidos, novos, pagos, reabertos, ignorados).
- **Cliente de cada documento** (ao criar, e enquanto não tiver cliente):
  1. o pedido de fatura do CRM com o mesmo id externo (o cliente da encomenda);
  2. senão, a encomenda com o código da referência («EN-0001»);
  3. senão, a **única** empresa com aquele NIF (sem espaços nem «PT»);
  4. senão fica **sem cliente no CRM** (mostra o nome e o NIF do programa) e pode ligar-se à mão.
- **Responsável da cobrança** ao criar: o responsável da empresa (ou do contacto); muda-se à mão.

### Adaptadores
- **Simulado:** os documentos são as faturas que ele próprio emitiu (com o total do pedido); nova definição
  «Dívidas na simulação»:
  - «Com dívidas» (por omissão): vencimento a 30 dias, exceto uma em cada duas a pronto pagamento (vence no dia da
    emissão); uma em cada três paga em parte (metade); e um documento antigo só no programa (vencido há 30 dias, de um
    cliente que o CRM não conhece), para se ver logo um atraso e um documento sem cliente;
  - «Tudo pago»: lista vazia (para ver os documentos passarem a pagos).
- **Ficheiros:** o programa deixa a lista numa **quarta subpasta**, `filesReceivablesFolder` (por omissão `dividas`;
  as mesmas regras das outras); lê-se o ficheiro `.csv` ou `.json` mais recente, sem o mover.
  - CSV: cabeçalho com `externalId`, `number`, `dueDate`, `openAmount` (obrigatórias) e `issueDate`, `total`,
    `customerTaxId`, `customerName`, `reference`; `;` ou `,`; com `;`, vírgula decimal. Datas `AAAA-MM-DD` ou
    `DD/MM/AAAA`.
  - JSON: lista ou `{ "asOf": "…", "items": [ … ] }` com os mesmos nomes.
  - Até 20 MB e 100 000 linhas; o mesmo id externo duas vezes é um erro. Documentado em `docs/faturacao-ficheiros.md`.

### Modelo
- **`Receivable`** (documento em dívida): programa e id externo (únicos juntos), número do documento, emissão,
  vencimento, total, **em dívida**, NIF e nome do cliente (do programa), empresa e/ou contacto (do CRM, opcionais),
  pedido de fatura (opcional), **estado** (em aberto / pago), pago em, **responsável**, **observações**, visto pela
  primeira e pela última vez, texto de pesquisa (número, nome e NIF, sem acentos).
- **`CollectionEntry`** (registo da cobrança): documento, **tipo** (contacto / promessa), canal (telefone, email,
  WhatsApp, presencial, carta), **resumo**, e na promessa: **data prometida**, **valor prometido** (por omissão o que
  está em dívida) e o valor em dívida nesse momento; quem e quando. Apaga-se (quem escreve na área), com auditoria.
- **Estado da promessa** (calculado): **cumprida** se o documento ficou pago ou o valor em dívida desceu pelo menos o
  prometido; **falhada** se a data passou sem isso; senão **pendente**. Conta a promessa mais recente do documento.
- **Atraso:** dias desde o vencimento, no fuso da empresa (vencida = em aberto e vencimento antes de hoje).
- **Campos configuráveis (Fase F):** o tipo de registo `RECEIVABLE` entra no dicionário (as observações) e aceita
  campos personalizados. O registo da cobrança fica fora: é um histórico, como as notas da timeline (e o motor dos
  campos assume o mesmo id em todos os modelos de um tipo de registo). As regras aplicam-se ao que se escreve no CRM; o que
  vem do programa entra como vem (a atualização não passa pelas regras: o programa manda nesses dados, e uma regra —
  p. ex. «observações obrigatórias» — não pode impedir a atualização de todos os documentos).
- **Timeline:** cada contacto ou promessa registado aparece também na timeline da empresa (ou do contacto).

### Automações
- Tipo de registo **«Cobranças»** (`RECEIVABLE`): condições pelo responsável, o valor em dívida e os dias de atraso;
  variáveis `{numero}`, `{cliente}`, `{em_divida}`, `{vencimento}`, `{dias_atraso}`; a tarefa criada liga-se ao cliente.
  Responsável: o da cobrança, senão o do cliente.
- Gatilho **«Fatura vencida»** (agendado): X dias depois do vencimento (0–365), uma vez por documento e vencimento;
  só nos 31 dias seguintes ao prazo (ligar a regra não cria tarefas para dívidas antigas de anos).
- Gatilho **«Promessa de pagamento falhada»** (agendado): X dias depois da data prometida (1–30; 1 = no dia seguinte), uma vez por promessa,
  só para a mais recente do documento e nos 31 dias seguintes.
- **Regras do sistema** (ativas, desligáveis): «Cobrar fatura vencida» (7 dias depois do vencimento, tarefa do tipo
  «Cobrança» para o responsável, para o dia seguinte) e «Promessa de pagamento falhada» (no dia seguinte à data, tarefa
  «Cobrança» de prioridade alta). Sem o módulo ligado não disparam.

### Módulo, permissões e API
- Módulo opcional **`cobrancas`** («Cobranças»), depende de `faturacao`, desligado por omissão. Área de escrita nova
  **«Cobranças»** (por omissão: Administrador, Backoffice, Financeiro). Ver é para todos.
- `GET /receivables?view=overdue|open|settled&q=&companyId=&contactId=&assigneeId=&promise=pending|broken` (paginado;
  em aberto pelo vencimento, pagos pelo «pago em» mais recente).
- `GET /receivables/summary?companyId=&contactId=` → em dívida, vencido, a vencer, n.º de documentos, promessas
  falhadas (o cabeçalho da página e o cartão nas fichas).
- `GET /receivables/:id` (com os registos) · `PATCH /receivables/:id` (responsável, observações, empresa/contacto).
- `POST /receivables/:id/entries` · `DELETE /receivables/:id/entries/:entryId` (auditoria).
- `GET /receivables/syncs` (paginado) · `POST /receivables/syncs` («Atualizar agora», auditoria).

### Interface
- **Cobranças** no menu: totais no topo (em dívida, vencido, a vencer, promessas falhadas); a última atualização (quando,
  de onde, falhada com o motivo) e «Atualizar agora»; separadores **Vencidas / Em aberto / Pagas**; pesquisa, «só as
  minhas» e o filtro das promessas; tabela (documento, cliente, vencimento com os dias de atraso, total, em dívida,
  promessa, responsável), paginada.
- **Página do documento:** dados do programa, cliente (ou «ligar a uma empresa» com pesquisa), responsável,
  observações, campos personalizados e o **registo da cobrança** (registar contacto ou promessa; lista com o estado das
  promessas).
- **Fichas da empresa e do contacto:** cartão «Cobranças» (em dívida, vencido, promessas falhadas, ligação à lista).

### Fora do 9g
- Registar recebimentos no CRM (é o programa que os regista); avisos ao cliente por email (o modelo de email e o envio
  ficam para quando a equipa disser como quer); promessas que cobrem vários documentos; juros e planos de pagamento;
  indicadores das cobranças no painel.

### Migração
Tabelas novas `Receivable`, `CollectionEntry` e `ReceivableSync`, enums e CHECKs (valores, promessa com data, trinco
só na que corre). Só acrescenta; ensaio numa cópia da base de desenvolvimento, com reversão.

### Validação prevista
- **Unitários:** leitura do ficheiro (CSV e JSON, datas nos dois formatos, vírgula decimal, erros, repetidos), a
  normalização e o cálculo da atualização (novos, pagos, reabertos, ignorados), o estado das promessas, o atraso, o
  simulado nos dois modos, as quatro pastas.
- **E2E:** atualizar com o simulado e com ficheiros (cliente por pedido, encomenda, NIF, sem cliente), pagos e
  reabertos, falha sem mudanças, uma de cada vez, listas/filtros/totais, ligar à mão, registos e promessas (estados),
  timeline, gatilhos e regras do sistema (tarefa «Cobrança» ligada ao cliente, uma vez), regras dos campos e campos
  personalizados, módulo desligado e permissões.
- **Prova por mutação**, **ensaio da migração**, **browser** e **imagens Docker**.

### Execução do 9g (2026-12-26)
- **Feito como planeado**, com três ajustes:
  - no dicionário só entram as observações: o registo da cobrança é um histórico, e o motor dos campos assume o mesmo
    id em todos os modelos de um tipo de registo;
  - «Promessa falhada» vai de 1 a 30 dias (1 = no dia seguinte), porque no próprio dia ainda se pode pagar;
  - na timeline, a descrição leva o número do documento à frente («Cobrança FT A/1 — promessa de pagamento de …»),
    porque a timeline mostra a descrição e não o título.
- **Unitários:** 570, dos quais 16 novos (`receivable-rules.spec.ts`).
- **E2E:** 729 na bateria completa. Os 6 novos são de `receivables.e2e-spec.ts`: simulado, ficheiros, falhas sem
  mudanças, ficha e registos, automações, regras dos campos. Três testes antigos foram acertados, sem mudarem o que
  verificam: a mensagem do «testar ligação» e as pastas criadas passaram a incluir a pasta das dívidas, e as
  observações, por serem texto longo, só aceitam a regra «frases».
- **Prova por mutação:** 30 de 31 mutações apanhadas.
  - Depois da primeira corrida, acrescentou-se ao teste o filtro e o total das promessas falhadas com uma promessa
    cumprida.
  - A que sobrevive é equivalente: o «em aberto» no gatilho da promessa falhada. Um documento pago tem saldo 0 e
    a promessa nunca passa do que estava em dívida, por isso a condição «cumprida» já o exclui.
- **Migração:**
  - aplicada pelo `migrate deploy` à base de testes;
  - sem drift entre essa base e o `schema.prisma` (`migrate diff --exit-code`);
  - os 7 CHECKs estão lá.
  - O ensaio numa cópia da base de desenvolvimento não se fez: o modo automático recusou a cópia. Fica para antes de
    atualizar o servidor. A base de desenvolvimento ainda não tem a migração do F3a; as duas aplicam-se juntas.
- **Browser** (financeiro):
  - a lista com os totais (687,50 € em dívida, 626,00 € vencidos, 1 promessa falhada) e o documento sem cliente;
  - a ficha: registar uma promessa de 30,50 €, que fica pendente;
  - o cartão na ficha da empresa e o evento na timeline;
  - «Atualizar agora» com o simulado: 1 documento novo e 4 pagos.
- **Imagens Docker:** constroem.

---

## Pacote 9h — Aprovações (plano, 2026-12-26)
**Objetivo:** uma proposta ou uma encomenda fora do normal (valor alto, margem baixa, ou outra condição que a equipa
defina) não segue sem alguém a aprovar. Quem aprova fica registado, com o motivo quando recusa.

### O que já existe
- **Propostas** (8a): rascunho → preparada → enviada → aceite / rejeitada. Têm custos e margens, que só veem quem
  escreve nas propostas ou no catálogo. Um rascunho reaberto volta a poder mudar as linhas.
- **Encomendas** (6a): rascunho → confirmada → … Não têm custos. Podem chegar confirmadas pela API pública (6e).
- **Campos personalizados calculados** (F2b) com fórmulas sobre os campos do registo.

### Regras (Configurações › Aprovações)
Há uma regra por tipo de registo, propostas e encomendas, e uma condição chega para pedir aprovação:
- **Valor acima de** X € (sem IVA):
  - nas propostas, a única mais a mensal × prazo (o valor do contrato); sem prazo, a única mais uma mensalidade;
  - nas encomendas, o subtotal.
- **Margem abaixo de** Y % (só propostas, calculada sobre esse valor). Uma proposta sem custos não dispara.
- **Campo «sim/não»:** um campo personalizado do tipo sim/não, escolhido na regra. Se estiver a «sim», pede
  aprovação. Pode ser **calculado por fórmula** (F2b), e é por aqui que a equipa põe qualquer outra condição
  (cliente, desconto, tipo de produto…) sem mexer no código.
- **Quem pediu pode aprovar o próprio pedido?** Por omissão, não.
- Sem nenhuma condição preenchida, nada pede aprovação.

### Pedido de aprovação
- **`ApprovalRequest`:**
  - a proposta **ou** a encomenda (CHECK: exatamente uma; apaga-se com ela);
  - o estado: pendente / aprovado / recusado / cancelado;
  - os motivos (as condições que dispararam), o valor e a margem nesse momento;
  - uma **impressão digital** do que foi aprovado (cliente, linhas, quantidades, preços, descontos, custos, prazo);
  - quem pediu e quando, com uma nota opcional («porquê este desconto»);
  - quem decidiu e quando, com o motivo (obrigatório ao recusar);
  - no máximo um pendente por registo, garantido pela base de dados.
- **A aprovação vale para o que foi aprovado.** Ao enviar ou confirmar, compara-se a impressão digital com o registo
  atual. Se mudou alguma coisa depois de aprovado, é preciso pedir outra vez. Assim não é preciso apanhar cada
  edição.
- **Propostas:**
  - ao **dar como preparada**, se precisar, o pedido cria-se sozinho;
  - **enviar** recusa-se sem uma aprovação válida («A proposta precisa de aprovação: …»);
  - **reabrir** cancela o pedido pendente.
- **Encomendas:**
  - em rascunho, «Pedir aprovação» quando precisa;
  - **confirmar** recusa-se sem uma aprovação válida;
  - uma encomenda da **API pública** que pede para ser confirmada e precisa de aprovação fica em rascunho, com o
    pedido criado. A resposta diz o estado, e a encomenda confirma-se depois de aprovada.
- **Aprovar ou recusar:**
  - só com o pedido pendente e o registo ainda igual ao pedido (se mudou, o pedido cancela-se e é preciso pedir de
    novo);
  - recusado, a proposta ou encomenda fica como está, e pode pedir-se outra vez com uma nota.
- **Quem pede:** quem escreve na área do registo (propostas ou encomendas). **Quem decide:** a área nova
  **«Aprovações»**, por omissão só o Administrador.
- **Margens à vista só de quem vê custos:** os motivos com a margem aparecem sem números a quem não vê custos.
- **Avisos:**
  - nota na timeline da proposta ou encomenda (e do negócio);
  - webhooks `approval.requested` e `approval.decided`, para o n8n avisar por email quem aprova;
  - atualização em tempo real.

### Campos configuráveis
- O pedido de aprovação é um histórico de decisões (como o registo das cobranças), sem campos que se editem: não
  entra no dicionário.
- A configurabilidade está no **campo sim/não calculado por fórmula** como condição da regra.

### Módulo, permissões e API
- Módulo opcional **`aprovacoes`** («Aprovações»), desligado por omissão. Aplica-se às propostas e às encomendas
  conforme esses módulos estejam ligados. Área de escrita nova **«Aprovações»** (Administrador).
- `GET /approvals/policies` · `PUT /approvals/policies/:entityType` (quem escreve na área «Aprovações»).
- `GET /approvals?status=&entityType=&mine=` (paginado; mais antigos primeiro nos pendentes).
- `GET /approvals/check/:entityType/:id`: precisa? motivos, pedido atual, válido ou desatualizado.
- `POST /approvals` {entityType, entityId, note}: pedir.
- `POST /approvals/:id/approve` {note?} · `POST /approvals/:id/reject` {note} · `POST /approvals/:id/cancel` (quem
  pediu). Todas com auditoria.

### Interface
- **Aprovações** no menu:
  - separadores Pendentes / Decididas e «os meus pedidos»;
  - cada linha com o registo (com ligação), o cliente, o valor, os motivos, quem pediu e quando, e a nota;
  - Aprovar e Recusar (com o motivo) para quem decide.
- **Fichas da proposta e da encomenda:** um cartão «Aprovação» com o que dispara, o estado do pedido (pendente /
  aprovado / recusado com o motivo / desatualizado), «Pedir aprovação» com nota e, para quem decide, Aprovar /
  Recusar. Os botões Enviar e Confirmar explicam porque não avançam.
- **Configurações › Aprovações:** as duas regras, com o seletor do campo sim/não (com pesquisa).

### Fora do 9h
- Níveis de aprovação (vários aprovadores em cadeia, limites por aprovador) e delegação.
- Aprovar por email (fica para o n8n, com o webhook e a API).
- Aprovações de outros registos (compras, devoluções), que se juntam quando esses pacotes precisarem.

### Migração
Tabelas novas `ApprovalPolicy` e `ApprovalRequest`, enums e CHECKs (exatamente um registo; estado coerente com as
datas e quem decidiu; recusado com motivo; trinco do pendente). Só acrescenta.

### Validação prevista
- **Unitários:**
  - a avaliação das regras (valor, margem, campo, sem condições, sem custos);
  - a impressão digital (o que muda e o que não muda);
  - o valor da proposta com e sem prazo.
- **E2E:**
  - proposta preparada → pedido automático → enviar recusado → aprovar → enviar;
  - mudou depois de aprovada → pedir outra vez;
  - recusar com motivo → pedir de novo;
  - reabrir cancela;
  - encomenda: confirmar recusado → pedir → aprovar → confirmar;
  - encomenda pela API pública;
  - quem pediu não aprova (e com a opção, aprova);
  - permissões e margens escondidas;
  - campo sim/não calculado;
  - módulo desligado (nada pede);
  - webhooks e auditoria.
- **Prova por mutação**, **ensaio da migração**, **browser** e **imagens Docker**.

### Execução do 9h (2026-12-26)
- **Feito como planeado**, com quatro ajustes:
  - pedir e cancelar ficam em `/approvals` (como no plano), com a rota aberta aos papéis que escrevem e a área do
    registo (propostas ou encomendas) verificada no serviço;
  - o cartão «Aprovação» só aparece antes de enviar ou confirmar (proposta em rascunho ou preparada, encomenda em
    rascunho): depois, a timeline guarda o histórico;
  - o seletor do campo sim/não é uma lista simples (só os campos sim/não do tipo: lista de configuração curta);
  - uma regra que deixa de pedir aprovação cancela, ao enviar ou confirmar, o pedido pendente que sobrar.
- **Unitários:** 577, dos quais 7 novos (`approval-rules.spec.ts`). Três testes estruturais acertados: a área nova
  nas predefinições, no frontend e o módulo desligado por omissão.
- **E2E:** 737 na bateria completa, 8 novos em `approvals.e2e-spec.ts`. O teste das predefinições por papel
  (`permissions.e2e-spec.ts`) ganhou a área «Aprovações».
- **Prova por mutação:** 39 mutações.
  - Na primeira corrida, sobreviveram seis. Quatro eram falhas dos testes, já corrigidas: a regra que deixa de pedir
    cancela o pendente, preparar com um pedido igual não faz outro, pedir sem a área e pedir sem precisar. A quinta
    era uma verificação do módulo repetida, que saiu do código; a do módulo de cada tipo passou a ter teste.
  - Fica uma equivalente: a área «Aprovações» verificada no serviço ao decidir, que o guarda da rota já garante.
- **Migração:** aplicada pelo `migrate deploy` à base de testes, sem drift (`migrate diff --exit-code`); os CHECKs
  são verificados no teste da base de dados. O ensaio numa cópia da base de desenvolvimento continua por fazer (como
  no 9g).
- **Browser:**
  - comercial: preparar pede sozinho, enviar explica porquê;
  - administrador: aprovar na página com nota, enviar, a timeline com o pedido (sem números da margem) e a decisão;
  - Configurações: os valores e gravar;
  - encomenda: pedir com nota (quem pediu não vê «Aprovar»), mudar uma linha e o aviso «mudou depois do pedido» em
    tempo real.
  - Um «aprovar» feito com as imagens Docker a construir esperou 15 s e respondeu «tenta de novo», embora tivesse
    gravado. Repetido sem a construção, demora menos de 0,1 s. É a espera de todas as transações com bloqueio
    (`lockedTransaction`), não deste pacote.
- **Imagens Docker:** constroem.

---

## Pacote 9i — Listas de preços (plano, 2026-12-27)
**Objetivo:** um cliente (ou um grupo de clientes) tem os seus preços: um preço fixo para alguns produtos ou um
desconto por categoria. As propostas e as encomendas usam-nos sozinhas ao escolher o produto.

### O que já existe
- **Catálogo** (5a): o produto tem o preço de venda sem IVA (vazio = sob consulta) e uma categoria (lista simples).
- **Linhas das propostas** (8a) **e das encomendas** (6a): escolher o produto preenche a descrição, a referência, o
  preço e o IVA, que se podem mudar. Cada linha tem desconto % (0–100). Os preços ficam gravados na linha: mudar o
  catálogo não muda as propostas nem as encomendas que já existem.
- **API pública** (6e): uma linha por referência sem `unit_price` usa o preço de venda do produto.

### Modelo
- **`PriceList`**: nome (único, sem distinguir maiúsculas), ativa, observações.
- **`PriceListItem`**, uma regra da lista:
  - **por produto:** um **preço fixo** sem IVA **ou** um **desconto %** sobre o preço de venda;
  - **por categoria:** um **desconto %** sobre o preço de venda dos produtos dessa categoria;
  - CHECKs: exatamente um produto ou uma categoria; a categoria só com desconto; o produto com o preço ou o desconto
    (um dos dois); preço ≥ 0; desconto acima de 0 e até 100. No máximo uma regra por produto e uma por categoria em cada
    lista. A regra apaga-se com o produto, a categoria ou a lista.
- **`Company.priceListId`**: a lista do cliente. **O grupo de clientes é a própria lista:** os clientes com a mesma
  lista formam o grupo («Revendedores», «Escolas», …). Apagar a lista deixa os clientes sem lista.

### Que preço se usa
Para um produto e um cliente (a empresa do registo; sem empresa, a do contacto):
1. a lista do cliente, se estiver ativa e o módulo ligado;
2. a regra do produto: o preço fixo (desconto 0) ou o preço de venda com o desconto;
3. senão, a regra da categoria do produto: o preço de venda com o desconto;
4. senão, o preço de venda, sem desconto.

O desconto vai para o **desconto da linha** (não se mistura no preço), para o cliente o ver. Um produto sob consulta
com só um desconto continua sob consulta: é preciso escrever o preço. O preço e o desconto ficam gravados na linha e
podem mudar-se à mão, como hoje.

### Onde se aplica
- **Propostas e encomendas:**
  - ao escolher o produto numa linha, o preço e o desconto vêm da lista, com a indicação «Preço da lista
    «Revendedores»» (produto ou categoria);
  - no servidor, uma linha com produto sem preço (ou sem desconto) usa os da lista;
  - as linhas que já existem não mudam quando a lista ou o cliente mudam.
- **API pública:** uma linha por referência sem `unit_price` usa o preço da lista do cliente e, sem
  `discount_pct`, o desconto da lista. Com `unit_price`, fica o preço que veio.

### Campos configuráveis
- As listas são configuração, como as categorias e as transportadoras: não são um tipo de registo com campos
  personalizados, e por isso não entram no dicionário.
- A lista do cliente é uma ligação (como o responsável): também fica fora do dicionário, pela regra do F1.
- O preço e o desconto que a lista dá passam a ser os da linha, e as linhas não estão no dicionário.

### Módulo, permissões e API
- **Módulo opcional `listas-precos`** («Listas de preços»):
  - depende do catálogo («Produtos»);
  - desligado por omissão;
  - desligado, as listas ficam guardadas mas não mudam nenhum preço.
- **Área de escrita nova «Listas de preços»** (Administrador, Backoffice, Financeiro, como o catálogo):
  - criar e alterar as listas e as regras;
  - escolher a lista de cada cliente;
  - quem faz propostas não dá a si mesmo uma lista com descontos, a menos que se lhe dê a área.
- **Ver** as listas é para todos.
- **API:**
  - listas: `GET /price-lists` (paginado, com pesquisa), `POST`, `GET/PATCH/DELETE /price-lists/:id`;
  - regras: `GET /price-lists/:id/items` (paginado, pesquisa pelo produto ou categoria), `POST`, `PATCH` e `DELETE`
    `/price-lists/:id/items/:itemId`;
  - clientes: `GET /price-lists/:id/companies` (paginado, com pesquisa);
  - lista de um cliente: `GET` e `PUT /price-lists/company/:companyId` {priceListId|null};
  - preço: `GET /price-lists/price?productId=&companyId=&contactId=`, que devolve o preço, o desconto e de onde
    vêm (lista e regra), ou o preço de venda;
  - tudo com auditoria e tempo real (`price-lists`).

### Interface
- **Configurações › Listas de preços:** as listas, com pesquisa, número de regras e de clientes, e ativa ou não.
  Na ficha da lista:
  - o nome, ativa e as observações;
  - as regras por produto e por categoria, com paginação e pesquisa (seletores com pesquisa);
  - os clientes com a lista.
- **Ficha da empresa:** um cartão «Lista de preços» com a lista do cliente e o seletor (com pesquisa) para quem
  tem a área.
- **Linhas das propostas e encomendas:** escolher o produto pede o preço ao servidor, com a indicação de onde vem.

### Fora do 9i
- Validade das listas (datas de campanha) e preços por quantidade (escalões).
- Importar e exportar as regras em Excel (como o catálogo, 8b).
- Voltar a calcular as linhas de uma proposta ou encomenda quando muda o cliente: o preço fica o que se escolheu.
- Uma lista por contacto sem empresa, e a lista do cliente na API pública.

### Migração
Tabelas novas `PriceList` e `PriceListItem` e a coluna `Company.priceListId` (`ON DELETE SET NULL`), com os CHECKs e
a unicidade do nome. Só acrescenta.

### Validação prevista
- **Unitários:** a escolha do preço (preço fixo, desconto do produto, desconto da categoria, o produto ganha à
  categoria, sem lista, lista inativa, produto sob consulta).
- **E2E:**
  - CRUD das listas e regras com as validações e os CHECKs;
  - a lista do cliente e as permissões (comercial não muda);
  - o preço pelo endpoint e nas linhas da proposta e da encomenda (sem preço no pedido);
  - o contacto sem empresa usa a empresa do contacto;
  - a API pública com e sem `unit_price`;
  - o módulo desligado ou a lista inativa dão o preço de venda;
  - apagar a lista deixa os clientes sem lista;
  - a auditoria.
- **Prova por mutação**, **ensaio da migração**, **browser** e **imagens Docker**.

### Execução do 9i (2026-12-27)
- **Backend:**
  - módulo `price-lists`: a regra do preço pura (`price-rules.ts`), o serviço e o controlador;
  - `linePrice` usado nas linhas das propostas e das encomendas e nas da API pública (`resolveLines` recebe quem dá o
    preço);
  - a nota da linha na timeline diz de onde veio o preço;
  - a lista do cliente fica em `GET`/`PUT /price-lists/company/:companyId` e não em `/companies`, para ficar no
    controlador do módulo (desligado, a rota dá 404).
- **Frontend:**
  - Configurações › Listas de preços (lista com pesquisa; ficha com as regras paginadas e os clientes);
  - cartão «Lista de preços» na ficha da empresa, com o seletor com pesquisa;
  - nas linhas, ao escolher o produto, o preço e o desconto vêm da lista, com a indicação;
  - se não se mudarem, a linha vai sem eles e o servidor aplica a lista (e escreve a nota).
- **Validação:**
  - unitários: 584 (7 novos);
  - e2e: bateria completa com 742 (5 novos em `price-lists.e2e-spec.ts`), mais o acerto do teste dos módulos (os
    produtos têm mais um dependente);
  - migração sem drift na base de testes; `vite build` e imagens Docker.
- **Prova por mutação:** 32 de 35 apanhadas. As duas que mostraram testes em falta ganharam testes: mudar uma regra
  sem tocar no preço fixo e os clientes da lista sem pesquisa. As três que sobram são equivalentes, porque os CHECKs
  da base de dados as tornam impossíveis:
  - um preço fixo nunca tem desconto;
  - uma regra de produto nunca tem categoria;
  - uma regra sem produto tem sempre categoria.
- **Browser:**
  - comercial: preço fixo e desconto da categoria nas linhas, com a indicação e a nota na timeline; a lista só em
    leitura;
  - backoffice: regra nova de categoria, regra mudada de desconto para preço fixo, os clientes da lista, a lista de um
    cliente escolhida no cartão da empresa (com a nota na timeline).
- **Por fazer:** o ensaio da migração numa cópia da base de desenvolvimento (como no 9g e no 9h).

---

## Pacote 9j1 — Devoluções de clientes (plano, 2026-12-27)
**Objetivo:** registar a devolução de um cliente sobre o que lhe foi enviado: que linhas e quantas, o motivo, a
receção (o que volta ao stock e o que não volta) e, quando já há fatura, pedir a **nota de crédito** ao programa de
faturação pela mesma fila das faturas.

**Divisão do 9j:** o pacote da tabela era grande e mexia em duas coisas diferentes. A devolução de cliente com a nota
de crédito fica neste pacote (9j1); a devolução ao fornecedor (RMA, «fora para reparação») passa a um pacote próprio
(9j2), que parte do que este deixa (o que não voltou ao stock).

### O que já existe
- **Stock** (5b): movimentos só de acrescentar; já há o tipo «Devolução» (`RETURN`, sempre positivo), hoje só manual.
- **Encomendas** (6a–6d): as linhas guardam o enviado (`shippedQuantity`); depois de enviar não se cancela nem se
  mexe nas linhas.
- **Faturação** (7a–7b): a fila de pedidos (`BillingRequest`), um por encomenda, só faturas (`kind: "INVOICE"`), com a
  chave que impede dois documentos, a quarentena e as confirmações. O contrato canónico já previa a nota de crédito
  («entra quando houver o primeiro programa real»).
- **Cobranças** (9g): os documentos com saldo 0 ou negativo (notas de crédito) já se ignoram.

### Modelo
- `CustomerReturn`: número («DV-0001»), a encomenda, o estado (**pedida → recebida**, ou **cancelada**), o motivo
  (obrigatório), observações, datas (pedida, recebida, cancelada) e o motivo do cancelamento, quem a criou.
- `CustomerReturnLine`: a linha da encomenda, a quantidade (> 0) e «volta ao stock» (decide-se na receção).
- `SalesOrderLine.returnedQuantity`: o que está devolvido (em devoluções não canceladas). CHECK: entre 0 e o enviado.
  Assim, a base de dados impede devolver mais do que saiu, mesmo com dois pedidos ao mesmo tempo.
- `BillingRequest` passa a ter o tipo (`INVOICE` ou `CREDIT_NOTE`) e `returnId`. A fatura continua ligada à encomenda
  (`orderId`, um por encomenda); a nota de crédito liga-se à devolução (`returnId`, uma por devolução) e chega à
  encomenda por ela. CHECK: uma fatura tem a encomenda e não a devolução; uma nota de crédito, o contrário.

### Regras
- **Criar:** de uma encomenda confirmada, enviada ou entregue, com alguma coisa enviada. Por linha, até ao que saiu
  menos o já devolvido. Pelo menos uma linha; cada linha uma vez.
- **Receber:** só uma devolução pedida. Por linha, «volta ao stock» (por omissão sim). As linhas que voltam, de produtos
  que controlam stock e com o módulo «Stock» ligado, lançam a entrada `RETURN` (origem: a devolução); o que entra serve
  as encomendas à espera de stock, como nas receções das compras. As que não voltam (avariado, aberto) ficam registadas
  como tal, para o 9j2.
- **Cancelar:** só uma devolução pedida, com motivo; liberta o devolvido nas linhas. Recebida, já não se cancela
  (corrige-se com movimentos de stock).
- **Nota de crédito** (área «Faturação», módulo «Faturação» ligado): só de uma devolução recebida, com a fatura da
  encomenda **emitida**, uma por devolução. O pedido leva:
  - o cliente tal como foi na fatura (da fotografia do pedido da fatura);
  - o documento de origem (número e id externo da fatura);
  - as linhas devolvidas (todas, voltem ou não ao stock) com o preço, o desconto e o IVA da linha da encomenda, e os
    totais calculados como nas encomendas;
  - a referência «DV-0001» e, nas notas, a encomenda e o motivo.

  Segue pela mesma fila (chave, repetições, quarentena, confirmação). Emitida, fica o número na devolução e na
  encomenda, com o webhook `return.credited`.
- **Programas:** o simulado emite «NC SIM/n». O por ficheiros só manda notas de crédito com a opção nova
  «O programa lê notas de crédito» ligada: um programa preparado só para faturas, que ignore o tipo, emitiria uma
  fatura em vez de uma nota de crédito. O CSV ganha, no fim, as colunas `kind` e `relatedDocument` (o JSON já tinha
  `kind`; ganha `relatedDocument`). Sem a opção, o pedido recusa-se com a indicação de pedir a nota no programa.
- A encomenda não muda de estado com as devoluções: a ficha mostra-as e as linhas mostram o devolvido.

### Campos configuráveis
- A devolução entra no dicionário dos campos (`CUSTOMER_RETURN`: motivo e observações) e nos campos personalizados, e
  as gravações passam pelas regras dos campos, como os outros registos.

### Módulo, permissões e API
- Módulo `devolucoes` («Devoluções de clientes»), depende das encomendas, desligado por omissão.
- Área nova «Devoluções de clientes» (`returns`): criar, alterar o motivo e as observações, receber (dá entrada no stock) e
  cancelar. Por omissão Administrador e Backoffice. Pedir a nota de crédito é da área «Faturação». Ver é para todos.
- `GET /returns` (pesquisa pelo código, pela encomenda, pelo cliente e pelo motivo; filtro de estado e de encomenda;
  paginado), `GET /returns/:id`, `POST /returns`, `PATCH /returns/:id`, `POST /returns/:id/receive`,
  `POST /returns/:id/cancel`. A nota de crédito fica com a faturação (módulo e área «Faturação»):
  `GET /billing/returns/:returnId` e `POST /billing/returns/:returnId/credit-note`. Auditoria em todas as escritas.
- Webhooks `return.received` e `return.credited`. Histórico próprio (`CUSTOMER_RETURN`) e uma nota na encomenda.
- A lista da faturação mostra o tipo de documento e, nas notas de crédito, a devolução.

### Interface
- Menu «Devoluções» (perto das encomendas): lista com pesquisa e filtro de estado.
- Na encomenda: cartão «Devoluções» com as da encomenda e «Nova devolução» (linhas, quantidades até ao que se pode
  devolver, motivo); as linhas mostram o devolvido.
- Ficha da devolução: encomenda e cliente, linhas, motivo e observações, «Receber» (com «volta ao stock» por linha),
  «Cancelar», «Pedir nota de crédito» e o estado do pedido, campos personalizados e histórico.
- Configurações › Faturação: a opção nova; a lista dos pedidos com o tipo.

### Fora do 9j1
- A devolução ao fornecedor (9j2).
- Devolver sem encomenda (artigos vendidos fora do CRM), trocas e reenvios automáticos.
- Notas de crédito sem devolução (descontos, acertos de preço) e anulação de faturas.
- Automações sobre as devoluções e a API pública das devoluções.

### Migração
Só acrescenta: tabelas novas, `returnedQuantity` (0), os tipos novos (`CustomerReturnStatus`,
`BillingDocumentKind`, `CUSTOMER_RETURN` nos históricos) e, no `BillingRequest`, o tipo (`INVOICE` nos que já
existem), `returnId` e `orderId` passa a poder ficar vazio (só nas notas de crédito, pelo CHECK).

### Validação prevista
- Unitários: o documento da nota de crédito (linhas, totais, cliente e origem) e os CSV/JSON novos.
- E2E:
  - criar (limites: o enviado, o já devolvido, linhas de outra encomenda, encomenda em rascunho ou sem envios);
  - receber (entradas no stock só nas que voltam e com o stock ligado; reservas servidas);
  - cancelar (liberta o devolvido); permissões; módulo desligado; campos e auditoria;
  - nota de crédito (sem fatura, fatura por emitir, devolução por receber, duas vezes, o pedido no simulado e nos
    ficheiros com e sem a opção, a confirmação e o webhook); as faturas continuam como antes.
- Bateria completa, prova por mutação, typecheck, `vite build`, browser e imagens Docker.

### Execução do 9j1 (2026-12-27)
- **Backend:**
  - módulo `returns` (serviço, controlador, DTOs) com `CustomerReturn` e `CustomerReturnLine`;
  - `SalesOrderLine.returnedQuantity`, mais os CHECKs da migração (o devolvido entre 0 e o enviado, as datas e o
    estado, o motivo não vazio);
  - a receção usa o `recordMovement`/`allocateWaiting` das compras.
- **Faturação:**
  - `BillingRequest.kind` (`INVOICE`/`CREDIT_NOTE`), com o `orderId` opcional, o `returnId` e um CHECK que não deixa
    misturar;
  - `buildCreditNoteDocument`; o simulado emite «NC SIM/n»;
  - o adaptador por ficheiros acrescenta `kind`/`relatedDocument` e só manda notas de crédito com a opção
    `filesCreditNotes`;
  - as cobranças e as dívidas simuladas só leem faturas.
- **Rotas:** a nota de crédito ficou em `/billing/returns/:returnId` (módulo e área «Faturação») em vez de
  `/returns/:id/credit-note`.
- **Frontend:**
  - lista «Devoluções» (pesquisa, estado) e ficha: linhas, receção por linha, cancelamento, motivo e observações,
    nota de crédito com «Tentar de novo», campos personalizados e timeline;
  - cartão «Devoluções» na encomenda, com o diálogo «Nova devolução»; o devolvido nas linhas;
  - na Configurações › Faturação, o tipo do documento e o filtro;
  - a aba «Devoluções» nos campos personalizados; auditoria e tempo real.
- **Validação:**
  - unitários: 588 (4 novos);
  - e2e: bateria completa com 748 (6 novos em `returns.e2e-spec.ts`; acertados os de permissões e regras dos campos);
  - migração sem drift na base de testes; typecheck, `vite build` e imagens Docker;
  - browser como Backoffice e Financeiro:
    - criar com o limite do que saiu; receber com uma linha fora do stock;
    - a nota de crédito no simulado (205,41 €); cancelar;
    - a lista da faturação; a ficha só para leitura.
  - O browser apanhou três acertos de interface: o «—» nas canceladas, o nome acessível das caixas «Volta ao stock» e
    a largura do filtro.
- **Prova por mutação:** 46 de 46 apanhadas, depois de um teste novo: as dívidas do simulado não contam a nota de
  crédito.
- **Por fazer:** o ensaio da migração numa cópia da base de desenvolvimento (o modo automático não o permitiu).

## Pacote 9j2 — Devoluções ao fornecedor (plano, 2026-12-27)
**Objetivo:** registar o que se manda de volta a um fornecedor, por defeito, troca ou reparação («fora para
reparação»):
- o quê e de onde vem: do stock, ou de uma devolução de cliente que não voltou ao stock;
- o número de autorização do fornecedor (RMA);
- o envio, que tira do stock o que estava em stock;
- o que o fornecedor fez a cada linha. O que volta (trocado, reparado ou recusado e devolvido) dá entrada no stock.

### O que já existe
- **Compras** (6c): o fornecedor é uma empresa; a área «Compras a fornecedor» (Administrador e Backoffice); a receção
  dá entrada no stock e serve as encomendas à espera (`allocateWaiting`).
- **Stock** (5b, 6b): os movimentos são só de acrescentar, com o sinal fixo por tipo (CHECK). O disponível é o stock
  menos o reservado para as encomendas confirmadas.
- **Devoluções de clientes** (9j1): as linhas recebidas com «não volta ao stock» ficaram registadas, à espera disto.

### Modelo
- `SupplierReturn`, com o número «DF-0001»:
  - o fornecedor e o tipo: **devolução** (crédito ou troca) ou **reparação**;
  - o estado: **aberta → enviada → fechada**, ou **cancelada**;
  - o motivo (obrigatório), o n.º RMA do fornecedor (opcional), as observações;
  - as datas (enviada, fechada, cancelada), o motivo do cancelamento e quem a criou;
  - ao fechar, o documento do fornecedor (opcional: nota de crédito, guia).
- `SupplierReturnLine`:
  - o produto do catálogo (com a referência e a descrição gravadas) e a quantidade (> 0);
  - a origem: o stock, ou uma linha de uma devolução de cliente (`customerReturnLineId`);
  - ao fechar, o resultado: **creditado**, **trocado**, **reparado**, **recusado e devolvido** ou **abatido**.
- `CustomerReturnLine.supplierQuantity`: o que já seguiu para o fornecedor, em devoluções não canceladas. CHECK: entre
  0 e a quantidade, e só nas linhas que não voltaram ao stock. A base de dados impede mandar duas vezes a mesma peça.
- **Tipo de movimento novo** `SUPPLIER_RETURN`: negativo no envio, positivo no que volta.

### Regras
- **Criar (aberta):**
  - o fornecedor tem de ser uma empresa;
  - pelo menos uma linha, sem repetir o produto do stock nem a linha da devolução de cliente;
  - as linhas de uma devolução de cliente têm de vir de uma devolução recebida, de uma linha que não voltou ao stock e
    que tem produto, e até ao que falta mandar. Precisam do módulo «Devoluções de clientes».
- **Alterar:**
  - o motivo, as observações, o tipo e o RMA, enquanto não estiver fechada nem cancelada;
  - as linhas não mudam: cancela-se e cria-se outra.
- **Enviar (aberta → enviada):**
  - as linhas do stock de produtos que controlam stock saem com `SUPPLIER_RETURN`;
  - só até ao disponível: o reservado para encomendas não sai. Mensagem: «Toner: só há 3 disponíveis (5 em stock, 2
    reservados)»;
  - as linhas que vêm de uma devolução de cliente não mexem no stock (não estavam lá).
- **Fechar (enviada → fechada):**
  - um resultado por linha, todas de uma vez;
  - «trocado», «reparado» e «recusado e devolvido» dão entrada (`SUPPLIER_RETURN`) nos produtos que controlam stock e
    servem as encomendas à espera; «creditado» e «abatido» não mexem no stock;
  - o documento do fornecedor e uma nota são opcionais.
- **Cancelar:** só numa aberta, com motivo; liberta o que estava marcado nas devoluções de clientes. Depois de enviada
  já não se cancela: fecha-se com «recusado e devolvido».
- Sem custos nem valores: o crédito do fornecedor fica na contabilidade. O CRM guarda só o número do documento.

### Campos configuráveis
- Entra no dicionário dos campos (`SUPPLIER_RETURN`: motivo, n.º RMA, observações, documento do fornecedor) e nos
  campos personalizados; as gravações passam pelas regras dos campos.

### Módulo, permissões e API
- Módulo `devolucoes-fornecedor` («Devoluções ao fornecedor»), depende das compras, desligado por omissão.
- Usa a área «Compras a fornecedor» (`purchases`), que já é de quem trata com os fornecedores e lança as entradas.
  Ver é para todos.
- **Rotas:**
  - `GET /supplier-returns` (pesquisa pelo código, RMA, fornecedor e motivo; filtros de estado, tipo e fornecedor;
    paginado) e `GET /supplier-returns/:id`;
  - `POST /supplier-returns`, `PATCH /supplier-returns/:id`;
  - `POST /supplier-returns/:id/send`, `/close` e `/cancel`.
- Auditoria nas escritas; webhooks `supplier_return.sent` e `supplier_return.closed`.
- Histórico próprio (`SUPPLIER_RETURN`); nas devoluções de clientes de origem, uma nota quando a peça segue para o
  fornecedor e outra com o resultado.
- A devolução de cliente mostra, por linha, o que já seguiu para o fornecedor.

### Interface
- Menu «Devoluções a fornecedores» (junto das compras): lista com pesquisa e filtros, e «Nova devolução» com:
  - o fornecedor (seletor com pesquisa), o tipo, o motivo e o RMA;
  - as linhas do stock (produto com pesquisa e quantidade, com o disponível à vista).
- **Na devolução de cliente recebida:** «Devolver ao fornecedor» com as linhas que não voltaram ao stock e falta
  mandar.
- **Ficha:**
  - o fornecedor, as linhas com a origem e o resultado, o motivo, o RMA e as observações;
  - «Enviar», «Fechar» (resultado por linha e documento do fornecedor) e «Cancelar»;
  - campos personalizados e histórico.
- Cartão «Devoluções ao fornecedor» na ficha das empresas fornecedoras.

### Fora do 9j2
- Ligar à compra de origem e valores ou custos do crédito.
- Fechos parciais (uma linha de cada vez) e mudar as linhas depois de criar.
- Reenviar ao cliente o que veio reparado: entra no stock e sai numa encomenda.
- Automações e API pública.

### Migração
Só acrescenta:
- as tabelas novas e os tipos (`SupplierReturnStatus`, `SupplierReturnKind`, `SupplierReturnOutcome`);
- `SUPPLIER_RETURN` nos movimentos (o CHECK do sinal aceita os dois lados) e nos históricos;
- `CustomerReturnLine.supplierQty` (0), com o CHECK.

### Validação prevista
- **E2E:**
  - criar: as origens, os limites da devolução de cliente e os repetidos;
  - enviar: as saídas, o disponível, as linhas da devolução de cliente sem stock;
  - fechar: as entradas por resultado e as encomendas servidas;
  - cancelar; permissões; módulo; campos; auditoria; webhooks; os CHECKs.
- Bateria completa, prova por mutação, typecheck, `vite build`, browser e imagens Docker.

### Execução do 9j2 (2026-12-27)
- **Backend:**
  - módulo `supplier-returns` (serviço, controlador, DTOs) com `SupplierReturn` e `SupplierReturnLine`;
  - `CustomerReturnLine.supplierQty` (na API `supplierQuantity`, como estava no plano), mais os CHECKs da migração: o
    que segue entre 0 e o devolvido, só das linhas que não voltaram ao stock; a quantidade positiva; o motivo não
    vazio; o estado com as datas e o motivo do cancelamento;
  - o CHECK do sinal dos movimentos reescrito pelo que é proibido, sem nomear o valor novo do enum;
  - o envio e o fecho usam o `lockProducts`/`recordMovement`/`allocateWaiting` das compras e das devoluções;
  - a devolução de cliente passa a mostrar, por linha, o que seguiu para o fornecedor (`supplierReturns`).
- **Frontend:**
  - menu «Devoluções a fornecedores»: lista (pesquisa, estado, tipo, fornecedor) e ficha (linhas com a origem, o
    disponível e o resultado; Enviar, Fechar com o resultado por linha e o documento do fornecedor, Cancelar; dados,
    campos personalizados e timeline);
  - diálogo «Nova devolução» com linhas do stock (com o disponível à vista) e, a partir da ficha de uma devolução de
    cliente, «Devolver ao fornecedor» com as linhas que não voltaram ao stock;
  - cartão «Devoluções ao fornecedor» nas empresas fornecedoras;
  - na ficha do produto, os movimentos ligam às devoluções (de clientes e ao fornecedor);
  - a aba nos campos personalizados; auditoria e tempo real.
- **Validação:**
  - unitários: 588; e2e: bateria completa com 752 (4 novos em `supplier-returns.e2e-spec.ts`; acertados os das regras
    dos campos);
  - migração sem drift na base de testes; typecheck, `vite build` e imagens Docker;
  - browser como Backoffice (da DV-0001 com o papel que não voltou ao stock mais 2 toners do stock com 3
    disponíveis; enviar; fechar com o papel creditado e o toner trocado; a devolução de cliente, o produto, a lista e
    o cartão no fornecedor) e como Comercial (só leitura);
  - o browser apanhou dois acertos de interface: a altura dos selects do resultado e o RMA a partir em duas linhas.
- **Prova por mutação:** 45 de 45 apanhadas, depois de uma correção: ao fechar, os produtos bloqueados passam a ser
  todos os da devolução (antes só os que voltavam), para a mutação «o que volta entra» deixar de sobreviver por o
  produto creditado não estar no mapa.
- **Por fazer:** o ensaio da migração numa cópia da base de desenvolvimento (o modo automático não o permitiu).

---

## Pacote 9k1 — Importar CSV (plano, 2026-12-27)
**Objetivo:** trazer para o CRM as empresas, os contactos e as leads de outro sistema (a exportação CSV do Bitrix24, uma
folha de cálculo guardada como CSV), sem criar repetidos e sem meio-ficheiro importado.

**Divisão do 9k:** a importação (9k1) e a junção de duplicados (9k2) separam-se. A junção mexe em todas as tabelas que
apontam para empresas e contactos e merece um pacote próprio. A importação já evita os repetidos mais óbvios.

### O que já existe
- A importação do catálogo em Excel (8b): pré-visualização com o mesmo relatório, tudo ou nada, erros por linha e
  coluna, leitura do pedido em bruto com limite de tamanho e os conversores de células (texto, número, sim/não, data,
  campos personalizados).
- As regras dos campos (Fase F), aplicadas a cada gravação pelo middleware do Prisma.
- A normalização do NIF e do telefone da conversão das leads.

### Ficheiro
- **CSV** com cabeçalho na primeira linha. O separador (`;`, `,`, tabulação) e a codificação (UTF-8, com ou sem BOM,
  ou Windows-1252, a do Excel em português) detetam-se sozinhos. Aspas à maneira do Excel (`""` dentro de aspas,
  quebras de linha dentro de aspas).
- **Limites:** 10 MB, 20 000 linhas e 200 colunas.

### Colunas → campos (mapeamento)
- Cada coluna do ficheiro liga-se a um campo do CRM ou fica de fora. O CRM sugere o mapeamento pelo nome da coluna
  (os nomes do CRM, sem acentos nem maiúsculas, e os nomes habituais da exportação do Bitrix24); quem importa muda o
  que quiser.
- **Empresas:** nome (obrigatório), nome fiscal, NIF, telefone, email, site, morada, código postal, localidade, país,
  estado, origem, responsável, observações, fornecedor e os campos personalizados.
- **Contactos:** nome (obrigatório), email, telefone, telemóvel, cargo, departamento, canal preferencial, decisor,
  consentimento de marketing, observações, empresa, responsável e os campos personalizados.
- **Leads:** nome (obrigatório), tipo (empresa ou pessoa), empresa, NIF, cargo, telefone, email, origem, interesse,
  estado, próxima ação, responsável, observações e os campos personalizados.
- **O nome pode vir de várias colunas** (ex.: «Nome» e «Apelido» do Bitrix24), juntas por esta ordem com um espaço; as
  observações também (uma linha por coluna). Os outros campos só de uma coluna.
- **Listas** (estado, origem, canal, interesse, tipo): o código ou o rótulo, sem acentos nem maiúsculas.
- **Sim/não:** sim, não, s, n, x, 1, 0, true, false. **Datas:** DD/MM/AAAA ou AAAA-MM-DD.
- **Responsável:** o email ou o nome de um utilizador ativo. **Empresa do contacto:** o NIF ou o nome de uma empresa.

### Regras
- **Já existe?**
  - empresa: o mesmo NIF; sem NIF, o mesmo nome (sem acentos nem maiúsculas), se só houver uma;
  - contacto: o mesmo email; sem email, o mesmo nome na mesma empresa;
  - lead: o mesmo email; sem email, o mesmo telefone.
- **O que fazer ao que já existe:** «saltar» (por omissão) ou «atualizar». Atualizar mexe só nas colunas mapeadas, e
  uma célula vazia não apaga.
- **No mesmo ficheiro,** a mesma chave duas vezes é um erro (na segunda linha).
- **Valores por omissão:**
  - o responsável escolhido nas opções vale para as linhas sem responsável;
  - as empresas novas sem origem ficam com a origem «Importação».
- **Empresa do contacto que não existe:** com a opção «criar as empresas que faltam» (ligada por omissão), cria-se
  com o nome, a origem «Importação» e o responsável por omissão; desligada, é um erro.
- **Leads:**
  - não se importam como «convertida» (só a conversão faz isso);
  - o tipo segue o modo do módulo: sem coluna, «empresa» se houver nome de empresa (como na API);
  - a importação não corre as automações nem manda os webhooks de «criada» (não nascem milhares de tarefas de
    primeiro contacto).
- **Tudo passa pelas mesmas regras da ficha:**
  - os formatos (email);
  - as regras e fórmulas dos campos (o middleware das regras corre em cada gravação);
  - as validações dos campos personalizados e os calculados;
  - os CHECKs da base de dados.

### Pré-visualização e tudo ou nada
- **A pré-visualização faz a importação a sério dentro de uma transação e desfaz tudo no fim.** Cada linha grava-se num
  ponto de restauro (`SAVEPOINT`); uma linha que falha volta ao ponto e fica como erro, com o número da linha e a
  coluna quando se sabe. Assim a pré-visualização e a importação dão exatamente o mesmo resultado (as regras dos
  campos, as fórmulas, os CHECKs).
- **Relatório:** criados, atualizados, sem alterações, saltados (já existiam), empresas criadas para os contactos, as
  primeiras 300 alterações (linha, nome, o que muda) e os primeiros 500 erros.
- **Importar** só um ficheiro sem erros, tudo numa transação. A timeline de cada registo diz «Importado de CSV
  (ficheiro)» ou «Atualizado pela importação de CSV: campos». A auditoria regista a importação (ficheiro e
  contagens).

### Permissões e API
- **Áreas:** a escrita da área do tipo (empresas, contactos ou leads). Criar empresas para os contactos pede também a
  escrita das empresas. As leads pedem o módulo das leads.
- **Rota:** `POST /imports/:tipo` (`companies`, `contacts`, `leads`). O corpo é o ficheiro em bruto. Na query:
  - `dryRun` (por omissão `true`);
  - `fileName`;
  - `config` (JSON com o mapeamento e as opções); sem `config`, usa o mapeamento sugerido.

  A resposta traz o ficheiro lido (colunas, exemplos, separador, codificação, linhas), os campos possíveis, o
  mapeamento usado e o relatório.

### Interface
- **Página «Importar»** (`/importar`), com «Importar CSV» nas listas de empresas, contactos e leads (só a quem escreve).
- **Passos:**
  1. Escolher o tipo e o ficheiro.
  2. Ligar as colunas aos campos (com exemplos de cada coluna) e as opções: o que fazer ao que existe, o responsável
     por omissão e, nos contactos, criar as empresas que faltam.
  3. Ver a pré-visualização: as contagens, os erros (linha, coluna, mensagem) e as alterações.

  Cada mudança volta a verificar. «Importar N registos» só sem erros; no fim, o relatório e as ligações às listas.

### Fora do 9k1
- Importar negócios, tarefas ou atividades; Excel (`.xlsx`) diretamente (guarda-se como CSV).
- Guardar mapeamentos para reutilizar.
- Importar em segundo plano (as 20 000 linhas fazem-se no pedido).
- Juntar duplicados (9k2).

### Migração
Nenhuma.

### Validação prevista
- **Unitários:** o leitor de CSV (separadores, aspas, quebras de linha, BOM, Windows-1252) e a sugestão do mapeamento.
- **E2E:**
  - empresas: criar, saltar, atualizar, o NIF repetido, os erros por linha, as regras dos campos e os personalizados,
    o tudo ou nada;
  - contactos: a empresa por NIF ou nome, criar as que faltam, o nome de várias colunas;
  - leads: o modo, «convertida» recusada, sem automações;
  - as permissões, a auditoria e os limites.
- Bateria completa, prova por mutação, typecheck, `vite build`, browser (um CSV do Bitrix24 de exemplo) e imagens
  Docker.

### Execução do 9k1 (2026-12-27)
- **Backend:**
  - pasta `imports/`:
    - `csv.ts`: o leitor de CSV;
    - `import-fields.ts`: os campos de cada tipo, com os nomes alternativos (PT, EN e Bitrix24), e a sugestão do
      mapeamento;
    - `imports.service.ts`;
    - dois controladores: empresas e contactos no núcleo; as leads pedem o módulo;
  - a gravação passa pelo mesmo caminho da ficha: as regras e fórmulas dos campos, os campos personalizados e o modo
    das leads;
  - as criações e as atualizações sem campos personalizados gravam-se em lotes de 500, cada um com um `SAVEPOINT`. Se
    um lote falha, repete-se linha a linha;
  - as atualizações iguais juntam-se num `updateMany`;
  - sem migração.
- **Velocidade (20 000 empresas, pré-visualização):**

  | Operação | Antes dos lotes | Com lotes |
  |---|---|---|
  | Criar | 137 s | ~6 s |
  | Atualizar, com as mesmas alterações | — | ~5 s |
  | Atualizar, todas diferentes | 148 s | ~45 s |
- **Frontend:**
  - página «Importar de CSV» (`/importar`): o tipo e o ficheiro; as colunas com exemplos e o campo de cada uma; as
    opções; a pré-visualização refeita a cada mudança; «Importar N ...» só sem erros; o relatório;
  - «Importar CSV» nas listas de empresas, contactos e leads (só para quem pode escrever);
  - os rótulos e os grupos da auditoria.
- **Validação:**
  - unitários: 600;
  - e2e: bateria completa com 767 (15 em `imports.e2e-spec.ts`);
  - sem drift; typecheck, `vite build` e imagens Docker;
  - browser como Backoffice:
    - contactos de um CSV com os cabeçalhos do Bitrix24: o mapeamento sugerido, os erros por linha, desligar colunas,
      importar, a empresa criada e a timeline;
    - empresas em Windows-1252 com vírgulas: atualizar, com o responsável por omissão;
  - como Leitura apenas: sem botão e sem acesso à página.
- **Acertos que o browser apanhou:**
  - o NIF «509 999 990» aparecia como alteração de «509999990». O NIF, o email e os telefones passam a comparar-se
    normalizados;
  - «1 novos» passa a «1 novo»;
  - a página volta ao topo depois de importar.
- **Prova por mutação:** 60 de 60 apanhadas, depois de:
  - tirar o código do BOM (o `TextDecoder` já o tira);
  - acrescentar testes para as observações de várias colunas, o ambíguo ao atualizar, o personalizado igual, um CHECK
    da base de dados (o lote desfaz-se até ao ponto), as leads convertidas, o rótulo de um personalizado e o tipo das
    leads pelo rótulo.

---

## Pacote 9k2 — Duplicados (plano, 2026-12-27)
**Objetivo:** encontrar as empresas, os contactos e as leads repetidos (de importações, da entrada por email, de
pessoas diferentes a criar o mesmo cliente) e juntá-los num só registo. Nada do que estava ligado ao registo que
desaparece se pode perder.

### O que já existe
- As chaves da importação (9k1) e da conversão das leads:
  - o NIF normalizado (`normalizeTaxId`);
  - o telefone normalizado (`normalizePhone`, mínimo de dígitos);
  - o email em minúsculas;
  - o nome sem acentos, maiúsculas nem espaços repetidos.
- A gravação pelo middleware das regras dos campos e o recálculo dos campos calculados.
- Apagar uma empresa só pede a área de escrita, e é recusado se a empresa tiver encomendas, propostas, equipamentos,
  contratos ou compras.

### O que aponta para cada registo
O modelo do Prisma tem 26 chaves estrangeiras para `Company`, `Contact` e `Lead`, e há 4 referências polimórficas:
- **Empresa:**
  - os contactos, os negócios, as tarefas, os emails, as chamadas e as leads (convertidas);
  - os produtos do fornecedor (`ProductSupplier`, único por produto);
  - as encomendas, as compras, as propostas, os equipamentos, os contratos, as cobranças e as devoluções ao
    fornecedor.
- **Contacto:** os negócios, as tarefas, os emails, as chamadas, as leads, as encomendas, as propostas, os
  equipamentos, os contratos e as cobranças.
- **Lead:** as tarefas e as entradas por email.
- **Polimórficas:**
  - a timeline;
  - os valores dos campos personalizados (único por campo e registo);
  - as ligações a sistemas externos (`ExternalLink`, única por fornecedor e registo);
  - as execuções das automações.
- A auditoria não se reescreve: a entrada da junção guarda os ids que desapareceram.
- **Um teste unitário compara esta lista com o modelo do Prisma.** Uma tabela nova que aponte para empresas,
  contactos ou leads parte o teste até ser acrescentada à junção. O mesmo para as colunas: cada uma é um campo a
  escolher, é calculada, ou fica de fora com o motivo.

### Encontrar
- **Empresas:**
  - o mesmo NIF;
  - o mesmo nome, sem acentos, maiúsculas, pontuação nem a forma jurídica («Lda», «S.A.», «Unipessoal»);
  - o mesmo email;
  - o mesmo telefone.
- **Contactos:**
  - o mesmo email;
  - o mesmo telefone ou telemóvel (um com o outro também);
  - o mesmo nome na mesma empresa.
- **Leads:**
  - o mesmo email;
  - o mesmo telefone;
  - o mesmo NIF.

  As convertidas ficam de fora: já são empresa, contacto e negócio.
- **Grupos:** os registos ligados por qualquer chave formam um grupo (A e B pelo NIF, B e C pelo email: A, B e C).
  Cada grupo diz porque é que os registos estão juntos.
- **Calcula-se a pedido,** em memória: lê só as colunas das chaves (dezenas de milhares de registos chegam
  depressa). A lista dos grupos tem pesquisa pelo nome e carrega por páginas.
- **«Não são duplicados»:** guarda os pares do grupo, que deixam de aparecer juntos. É a única tabela nova
  (`DuplicateDismissal`).

### Juntar
- **Escolha:** quem junta escolhe o registo que fica e os que desaparecem (até 10 de cada vez, do mesmo tipo). Para
  cada campo, escolhe de qual dos registos vem o valor.
- **Por omissão:**
  - fica o valor do registo que fica;
  - se esse valor estiver vazio, vem o primeiro preenchido dos outros;
  - as observações juntam-se todas.
- **Regras especiais:**
  - **«Fornecedor»** fica ligado se algum dos registos o for: as compras passam para o registo que fica;
  - **campos personalizados:** escolhem-se como os outros; os calculados recalculam-se.
- **Numa transação:**
  - bloqueia os registos;
  - grava os campos escolhidos no registo que fica (pelas regras dos campos);
  - muda as 26 chaves e as referências polimórficas para o registo que fica;
  - apaga os que desaparecem.
- **Repetidos depois da junção:**
  - o mesmo produto do mesmo fornecedor, a mesma ligação externa ou o mesmo campo personalizado: fica o do
    registo que fica (ou o escolhido);
  - os pares «não são duplicados» dos registos que desaparecem apagam-se.
- **Registo:**
  - **timeline do registo que fica:** os nomes dos que se juntaram; o que passou para lá (3 contactos, 2 negócios,
    ...); os valores diferentes que não ficaram (o email antigo, o outro telefone), para nada se perder de vista;
  - **auditoria:** `company.merged`, `contact.merged`, `lead.merged`, com os ids, os nomes e as contagens;
  - **webhooks:** `company.merged`, `contact.merged`, `lead.merged`, com o id que fica e os que desaparecem, para os
    sistemas ligados (n8n, a loja) trocarem os ids que guardam.
- **Leads:**
  - não se juntam leads convertidas;
  - o tipo e o modo do módulo continuam a valer.

### Permissões e API
- **Permissões:** a área de escrita de cada tipo, como apagar. As leads pedem o módulo.
- **Rotas:**

  | Rota | O que faz |
  |---|---|
  | `GET /duplicates/:tipo` | Os grupos, com `search` e `cursor`. |
  | `GET /duplicates/:tipo/compare?ids=` | Os registos lado a lado: os campos, os personalizados e quantos registos ligados tem cada um. |
  | `POST /duplicates/:tipo/merge` | `{ targetId, sourceIds, values: { campo: idDoRegisto } }` |
  | `POST /duplicates/:tipo/dismiss` | `{ ids }` |

  `:tipo` é `companies`, `contacts` ou `leads`.

### Interface
- **Página «Duplicados» (`/duplicados`):**
  - o tipo;
  - a lista dos grupos (nomes, motivos), com pesquisa;
  - em cada grupo, «Comparar e juntar» e «Não são duplicados».
- **Comparar e juntar:**
  - os registos em colunas;
  - um botão de escolha por campo, mostrado só onde os valores diferem;
  - a escolha do registo que fica;
  - o que passa para lá (contagens);
  - «Juntar» pede confirmação: não se desfaz.
- **Botões nas listas:** «Duplicados» nas listas de empresas, contactos e leads, ao lado de «Importar CSV».

### Fora do 9k2
- Avisar de um duplicado ao criar um registo na ficha.
- Juntar registos de tipos diferentes (uma lead com um contacto).
- Desfazer uma junção.
- Ver e retirar os pares «não são duplicados».
- Procurar por semelhança aproximada (nomes parecidos, erros de escrita).

### Migração
- Tabela `DuplicateDismissal`: o tipo, os dois ids (ordenados, únicos por tipo e par), quem e quando.
- Não mexe nas tabelas existentes.

### Validação prevista
- **Unitários:**
  - as chaves e os grupos (o encadeamento por chaves diferentes, os pares ignorados);
  - a cobertura das referências e das colunas contra o modelo do Prisma.
- **E2E:**
  - juntar empresas com um registo em cada tabela que aponta para elas: tudo passa, nada fica órfão, os repetidos
    únicos resolvem-se;
  - a escolha dos campos e as observações juntas;
  - os personalizados e os calculados;
  - contactos de empresas diferentes;
  - leads (as convertidas recusadas);
  - «não são duplicados»;
  - as permissões, a auditoria, a timeline e o webhook.
- Bateria completa, sem drift, prova por mutação, typecheck, `vite build`, browser e imagens Docker.

### Execução do 9k2 (2026-12-27)
- **Backend:**
  - pasta `duplicates/`:
    - `duplicate-keys.ts`: as chaves de cada tipo e os grupos;
    - `merge-map.ts`: o que aponta para cada tipo e o que fazer a cada coluna;
    - `duplicates.service.ts`: procurar, comparar, juntar e «não são duplicados»;
    - dois controladores: empresas e contactos no núcleo; as leads pedem o módulo;
  - migração `20261227220000_duplicate_dismissals`: só a tabela nova;
  - webhooks `company.merged`, `contact.merged`, `lead.merged`.
- **Velocidade:** procurar em 20 000 empresas (1000 grupos): ~1,2 s.
- **Frontend:**
  - página «Duplicados» (`/duplicados`): o tipo e a pesquisa; os grupos, com os motivos; «Não são duplicados»;
    «Comparar e juntar»;
  - diálogo lado a lado:
    - o registo que fica e os que entram;
    - em cada campo que difere, de qual vem o valor (com os campos iguais escondidos);
    - o que está ligado a cada um;
    - a confirmação «não se desfaz»;
  - «Duplicados» nas listas de empresas, contactos e leads (só para quem pode escrever);
  - os rótulos da auditoria.
- **Validação:**
  - unitários: 612;
  - e2e: bateria completa com 776 (9 em `duplicates.e2e-spec.ts`), mais a repetição dos duplicados depois dos
    acertos;
  - sem drift; typecheck, `vite build` e imagens Docker;
  - browser como Backoffice:
    - juntar as duas «Gráfica São João»: os contactos, a tarefa e a nota passaram; a timeline diz o que não ficou;
    - juntar dois contactos pelo telemóvel `+351`;
    - «Não são duplicados» nas leads;
  - como Leitura apenas: sem botão e sem acesso à página.
- **Acertos que o browser apanhou:**
  - o NIF escrito de outra maneira («PT 509 999 990») aparecia na timeline como valor que não ficou. O NIF, o email
    e os telefones comparam-se normalizados, como nas chaves;
  - «O outro empresa desaparece» passa a «O outro registo desaparece»;
  - «Não há leads duplicados» passa a «duplicadas».
- **Prova por mutação:** 51 de 51 apanhadas, depois destes acertos:
  - um nome que fosse só a forma jurídica («Lda») caía no nome completo; passa a ficar como está, porque a forma
    jurídica só sai depois de um espaço. O código a mais saiu;
  - testes novos: o telemóvel com `00351`; «não são duplicados» com quatro registos (6 pares) e com o mesmo id
    repetido; o calculado que depende de um personalizado vindo do outro registo.
- **Ensaio da migração:** a migração não se ensaiou numa cópia da base de desenvolvimento (fica por fazer). Só cria
  uma tabela, sem tocar nas que existem.
