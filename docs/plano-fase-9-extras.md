# Fase 9 — Extras

**Estado:** em curso (9a e 9b feitos a 2026-12-07). Os extras vêm do §4 do [plano da reorganização modular](plano-reorganizacao-modular.md).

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
| **9j — Devoluções** | Devolução de cliente (linhas da encomenda, entrada no stock, pedido de nota de crédito à faturação) e ao fornecedor (RMA, «fora para reparação») | 6, 7 | Alto |
| **9k — Importar CSV e duplicados** | Importar empresas, contactos e leads de CSV (ex.: exportação do Bitrix24) com pré-visualização e tudo ou nada; encontrar e juntar empresas e contactos duplicados | — | Médio |

A ordem põe primeiro o que outros pacotes usam (equipamentos → contratos e SLA) e deixa para o fim os de maior risco
nos dados (devoluções, importação e junção). Pode mudar-se a qualquer altura.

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
