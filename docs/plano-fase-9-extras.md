# Fase 9 — Extras

**Estado:** em curso (9a feito a 2026-12-07). Os extras vêm do §4 do [plano da reorganização modular](plano-reorganizacao-modular.md).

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
