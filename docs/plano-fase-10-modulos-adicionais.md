# Fase 10 — Módulos adicionais

**Estado:** em curso (10a, 10b1, 10b2 e 10c1 feitos a 2026-12-28; 10c2, 10d1, 10d2, 10d3, 10e1 e 10e2 feitos a 2026-12-29; 10e3, 10f1, 10f2 e 10f3 feitos a 2026-12-30; 10g1 feito a 2026-12-31; 10g2, 10h1 e 10h2 feitos a 2027-01-01). Põe em prática o
[plano dos módulos adicionais](plano-modulos-adicionais.md) (chat, atendimento, ponto, férias, mapas). Antes dos
módulos, vêm as peças de plataforma que eles pedem (§3 desse plano).

## O que já existe das peças de plataforma
- **Tarefas agendadas (§3.4):** o catálogo e o agendador do núcleo (Fase E1.2), com o registo de cada passagem.
- **Definições dos módulos (parte de §3.1):** `settings` no manifesto, com formulário gerado.
- **Salas por utilizador no tempo real:** cada ligação entra em `user:<id>` (usado hoje só para desligar um utilizador
  desativado).
- **Auditoria:** o registo de auditoria (só de acrescentar).

## O que falta
- **Notificações (§3.3).** Não existe nenhuma: os lembretes das tarefas gravam-se mas nunca chegam a ninguém, e quem
  aprova propostas só sabe que há pedidos se abrir a página.
- **Hierarquia e âmbitos (§3.2):** `managerId`, permissões «os meus / a minha equipa / todos», privacidade acima do
  papel.
- **Dados pessoais (§3.8):** conservação, exportação e anonimização por módulo.
- **Tempo real com salas por recurso (§3.6):** só o chat precisa.

## Pacotes (ordem proposta)

Segue a decisão M2 (férias + ponto → chat → mapas → atendimento). As decisões M5 (o Administrador não lê mensagens
privadas; chat mínimo, construído) e M6 (`managerId` + âmbitos) ficaram assumidas, sem resposta; confirmam-se no
pacote de cada uma.

| Pacote | Entrega | Depende de | Risco |
|---|---|---|---|
| **10a — Notificações** | Sino com as não lidas, página das notificações, preferências por tipo (na aplicação e por email); os lembretes das tarefas passam a ser entregues; tarefas atribuídas, aprovações pedidas e decididas; ação «Notificar» nas automações | — | Médio |
| **10b1 — Hierarquia e âmbitos (leads e negócios)** | Responsável direto de cada utilizador; o avaliador dos âmbitos (os meus, a minha equipa, todos) e a sua configuração por papel; aplicado às leads e aos negócios | — | Alto |
| **10b2 — Âmbitos nas tarefas e assistências** | O mesmo avaliador nas tarefas e assistências (agenda, calendário, indicadores); filtro «A minha equipa» nas listas | 10b1 | Alto |
| **10c1 — Dados pessoais dos colaboradores** | Registo de todas as referências a utilizadores e o que lhes acontece; saída de um colaborador (reatribuir o trabalho em curso e desativar); exportar e anonimizar os dados de um colaborador | 10b | Médio |
| **10c2 — Dados pessoais dos clientes e conservação** | Exportar e anonimizar um contacto ou uma lead (com emails, chamadas e timeline); prazos de conservação configuráveis com limpeza agendada (auditoria, emails, gravações, leads perdidas) | 10c1 | Médio |
| **10d1 — Férias: pedidos, aprovação e saldos** | Tipos de ausência, feriados, saldo como livro de movimentos, pedidos com meio-dia, aprovação pelo responsável, notificações | 10a, 10b, 10c | Alto |
| **10d2 — Férias: calendário e mapa** | Calendário da equipa, limite de ausências em simultâneo, ausências na agenda, aviso ao marcar trabalho a quem está ausente, mapa anual exportável | 10d1 | Médio |
| **10d3 — Férias: fecho do ano** | Transporte e caducidade dos dias não gozados, o primeiro ano de trabalho, os pedidos na saída do colaborador | 10d2 | Médio |
| **10e1 — Ponto: registos e correções** | Entradas, saídas e pausas pelo próprio (hora do servidor), saídas esquecidas marcadas sem inventar horas, correções pedidas e aprovadas pela hierarquia, área restrita que o Administrador não tem por omissão, leituras por terceiros na auditoria | 10b, 10c | Alto |
| **10e2 — Ponto: horários e mapa mensal** | Horários por pessoa e tolerâncias, saldo de horas por dia, semana e mês, férias e feriados no mapa, mapa mensal exportável | 10e1, 10d | Alto |
| **10e3 — Ponto: quiosque com PIN** | Quiosque partilhado na loja com PIN individual (bloqueio por tentativas), sem biometria nem localização | 10e1 | Médio |
| **10f — Chat** (10f1, 10f2, 10f3) | Canais e mensagens diretas, tempo real, anexos, menções, ligação ao CRM, presença e conservação | 10a, 10c | Alto |
| **10g — Mapas e rotas** | Moradas no mapa, rota do dia das visitas; fornecedor público em desenvolvimento e auto-alojado em produção | — | Médio |
| **10h — Atendimento** | Caixa multicanal dos pedidos de clientes (email primeiro), atribuição e conversão em assistência | 10a | Alto |

Cada módulo novo passa pela lista de verificação do §4 do plano dos módulos adicionais. Os campos dos registos novos
declaram-se no dicionário dos campos e as gravações passam pelas regras (Fase F).

---

## Pacote 10a — Notificações (plano, 2026-12-28)

### Tipos (catálogo no código)
| Tipo | Quem recebe | Quando | Por omissão |
|---|---|---|---|
| `TASK_ASSIGNED` — «Tarefas atribuídas a mim» | o responsável da tarefa (ou assistência) | criada ou reatribuída por outra pessoa, pela API, pela entrada por email ou por uma automação | na aplicação |
| `TASK_REMINDER` — «Lembretes das minhas tarefas» | o responsável da tarefa | à hora do lembrete, se a tarefa ainda estiver aberta | na aplicação |
| `APPROVAL_REQUESTED` — «Aprovações pedidas» | quem pode decidir aprovações (área «approvals»), menos quem pediu | pedido criado (à mão ou automático) | na aplicação |
| `APPROVAL_DECIDED` — «As minhas aprovações decididas» | quem pediu | aprovado, recusado ou cancelado por outra pessoa | na aplicação |
| `AUTOMATION` — «Avisos das automações» | o escolhido na regra | ação «Notificar» | na aplicação |

- **Não se notifica:**
  - quem faz a ação a si próprio (atribuir-se uma tarefa, decidir o próprio pedido);
  - as tarefas novas de uma série recorrente: a série já é da pessoa, e os lembretes continuam a chegar.
- **Lembretes:**
  - uma tarefa agendada do núcleo, de minuto a minuto, entrega os lembretes vencidos (`Reminder.sentAt`);
  - os de tarefas fechadas marcam-se como tratados, sem notificar;
  - **a migração marca como tratados os lembretes que já passaram:** sem isso, no primeiro minuto chegavam todos os
    lembretes antigos de uma vez.

### Modelo
- `Notification`:
  - quem recebe, o tipo, o título, o texto e a ligação (o caminho na aplicação);
  - o registo a que se refere (tipo e id, para a ligação), lida em, criada em;
  - `inApp` (aparece no sino) e o estado do email: por enviar, enviado (quando) ou o erro.
- `NotificationPreference`: utilizador × tipo, com «na aplicação» e «por email». Sem linha vale a omissão do catálogo.
- `Reminder.sentAt`.
- Com as duas opções desligadas não se grava nada.

### Entrega
- **Na aplicação:**
  - aviso em tempo real só para a sala do utilizador (`user:<id>`), sem dados, como o resto: o browser volta a pedir
    a contagem;
  - o sino conta as não lidas.
- **Por email:**
  - pela conta de email do CRM (a mesma da recuperação da password);
  - a mesma tarefa agendada envia as pendentes, em lotes;
  - sem conta configurada, fica o erro na notificação e não se tenta outra vez;
  - o email leva o título, o texto, a ligação completa (`FRONTEND_URL`) e onde mudar as preferências.
- **Conservação:**
  - as lidas apagam-se ao fim de 90 dias; todas ao fim de um ano;
  - tarefa agendada diária.

### Ligações
- **Tarefas:** `/tarefas?abrir=<id>` (a lista abre a tarefa). As assistências levam para `/assistencias/<id>`.
- **Aprovações:** `/aprovacoes`.
- **Automações:** a ficha do registo da regra:
  - propostas, contratos e cobranças: a ficha própria;
  - tarefas: como acima;
  - negócios e leads: a lista (`/funis`, `/leads`), porque não têm ficha própria.

### Ação «Notificar» nas automações
- **Destinatário:** o responsável do registo, quem causou o evento, ou um utilizador escolhido.
- **Mensagem:** um modelo com as variáveis da regra (`{titulo}`, `{valor}`...). O título da notificação é o nome da
  regra.
- **Histórico da regra:** «Notificado: X», ou «Sem destinatário» quando o registo não tem responsável.

### Permissões e API
- **Só as próprias:** cada pessoa vê e marca só as suas, mesmo o Administrador.
- **Todos os papéis,** incluindo Leitura apenas: marcar como lida e mudar as preferências não altera dados do
  negócio.
- **Rotas:**
  - `GET /notifications` (com `unread=1` e o cursor) e `GET /notifications/unread-count`;
  - `POST /notifications/:id/read` e `POST /notifications/read-all`;
  - `GET /notifications/preferences` e `PUT /notifications/preferences`.
- Sem auditoria nem webhooks: são avisos pessoais, não dados do negócio.

### Interface
- **Sino** no topo do menu lateral, com o número das não lidas, que leva à página.
- **Página «Notificações»** (`/notificacoes`):
  - «Todas» e «Não lidas»;
  - clicar marca como lida e abre a ligação;
  - «Marcar todas como lidas»;
  - «Mais» para carregar as seguintes;
  - por baixo, as preferências: uma linha por tipo, «Na aplicação» e «Por email», e «Guardar». O email avisa que
    precisa da conta de email do CRM.
- **Tarefas:** a lista abre a tarefa de `?abrir=`.

### Fora do 10a
- Notificações no browser (push) e resumo diário por email.
- Menções (`@nome`) nas notas.
- Outros tipos: negócio ou lead atribuídos, SLA em risco (hoje faz-se com a ação «Notificar» nas automações),
  cobranças. Acrescentam-se ao catálogo quando fizerem falta.

### Migração
- Tabelas novas `Notification` e `NotificationPreference`, coluna nova `Reminder.sentAt`.
- Os lembretes que já passaram ficam marcados como tratados.

### Validação prevista
- **Unitários:** o catálogo (tipos, omissões); as ligações por tipo de registo.
- **E2E:**
  - tarefa atribuída (a outra pessoa sim, a si próprio não, série recorrente não);
  - lembretes: vencidos entregues uma vez, os de tarefas fechadas não, os futuros não;
  - aprovações pedidas e decididas;
  - a ação «Notificar»;
  - as preferências (desligar na aplicação; email pendente e enviado ou com erro);
  - só as próprias (outra pessoa recebe 404);
  - Leitura apenas marca como lida;
  - a conservação.
- **Verificações finais:**
  - bateria completa, sem drift, prova por mutação;
  - typecheck, `vite build`, imagens Docker;
  - browser: o sino, a página, as preferências, a ligação para a tarefa.

### Execução do 10a (2026-12-28)
- **Backend:**
  - pasta `notifications/`: o catálogo dos tipos e as ligações (`notification-types.ts`), o serviço e o controlador;
  - módulo global do núcleo;
  - duas tarefas agendadas no catálogo: «Entrega das notificações» (de minuto a minuto) e «Limpeza das notificações»
    (diária);
  - ligações nas tarefas (criar e reatribuir), na entrada por email, nas aprovações (depois de gravar, com os
    webhooks) e nas automações (ação nova «Notificar»; a «Atribuir» avisa nas tarefas);
  - `RealtimeService.emitTo` para a sala de um utilizador;
  - `@OwnDataWrite`, para Leitura apenas marcar as suas notificações e mudar as preferências;
  - migração `20261228090000_notifications`.
- **Junção de duplicados (9k2):**
  - o teste de cobertura do 9k2 apanhou `Notification.entityId` como referência nova;
  - a junção passa a mover as notificações para o registo que fica.
- **Frontend:**
  - o sino no topo do menu, com as não lidas;
  - a página «Notificações», com as preferências;
  - `?abrir=` na lista das tarefas;
  - o formulário da ação «Notificar» no editor das automações.
- **Validação:**
  - **unitários:** 616;
  - **e2e:**
    - bateria completa com 783 (7 em `notifications.e2e-spec.ts`);
    - os testes antigos que listam as ações das automações passam a incluir «NOTIFY»;
    - a entrada por email verifica os avisos;
  - sem drift; typecheck, `vite build` e imagens Docker;
  - **browser:**
    - como Backoffice: o sino com o número, o lembrete entregue pela tarefa agendada, abrir a tarefa pela notificação;
    - também: as preferências, «Marcar todas como lidas», e uma tarefa atribuída por outra pessoa a chegar ao sino sem
      recarregar;
    - como Leitura apenas: a página, marcar todas e guardar as preferências;
    - como Administrador: o formulário «Notificar».
- **Prova por mutação:** 50 de 50 apanhadas. Antes disso:
  - **acrescentou-se:**
    - o caso de mais de um lote de lembretes antigos: sem o filtro do `sentAt`, os novos nunca chegavam;
    - um desativado não recebe;
    - a lista não mostra as que são só por email;
    - o `always` da entrada por email, também verificado no e2e da entrada por email;
  - **tirou-se:** o filtro dos ativos na lista de quem aprova, que repetia o do `notify`.

## Pacote 10b1 — Hierarquia e âmbitos nas leads e negócios (plano, 2026-12-28)

**Porquê partir o 10b.** O âmbito de leitura toca em todas as perguntas à base de dados de cada registo: listas,
ficha, contagens, dashboard, agenda, timeline, campos personalizados, duplicados, e as ligações a partir de outros
registos. Fazê-lo para tudo de uma vez seria um pacote enorme e difícil de provar. O 10b1 constrói a peça inteira
(hierarquia, avaliador, configuração) e aplica-a ao funil comercial (leads e negócios), onde é mais pedida («cada
comercial vê os seus»). O 10b2 aplica-a às tarefas e assistências.

**Empresas e contactos ficam fora (decisão a rever).** São a base comum, referida por propostas, encomendas,
contratos, cobranças, equipamentos e devoluções; esconder uma empresa a quem vende a outra pessoa da mesma empresa
partiria esses fluxos. Continuam visíveis a todos.

**Permissões restritas** (que o Administrador não tem por omissão: ponto, mensagens diretas) entram com o primeiro
módulo que as usa (10e ponto, 10f chat): sem um consumidor, ficariam por provar.

### Hierarquia
- `User.managerId` (responsável direto, opcional). Na gestão de utilizadores, só o Administrador o define.
- **Validação:** existe; não é o próprio; está ativo; não cria um ciclo (o responsável não pode estar abaixo do
  utilizador).
- **A equipa** de alguém são todos os que estão abaixo dele, diretos e indiretos (a chefia da chefia também vê),
  incluindo desativados (os registos deles continuam a existir). Calcula-se a partir da tabela dos utilizadores em
  cada pedido (dezenas de linhas), sem cache para não ficar desatualizada.
- Desativar um utilizador não lhe tira o responsável nem os subordinados (o Administrador reatribui quando quiser).

### Âmbitos
- **Três âmbitos:** `OWN` (os meus), `TEAM` (os meus e os da minha equipa), `ALL` (todos).
- **Configuração por área e papel** (Configurações › Permissões, secção nova «O que cada papel vê»). Áreas do 10b1:
  «Leads» (o responsável da lead) e «Negócios» (o responsável do negócio).
- **Por omissão `ALL` para todos os papéis:** nada muda até o Administrador configurar.
- O Administrador vê sempre tudo (não configurável, como nas escritas).
- **Leads sem responsável** ficam visíveis a todos: estão por atribuir (ex.: vieram da entrada por email ou do
  site). Decisão a rever.
- **Um só avaliador** (`ScopesService`): dado o utilizador e a área, devolve o filtro para juntar à pergunta à base
  de dados (nunca filtrar depois, em memória), ou confirma que um registo é visível (`404` se não for, como se não
  existisse).
- **Código do sistema** (automações, tarefas agendadas, importações, entrada por email) não tem utilizador e vê tudo.
  Os serviços recebem o utilizador (`viewer`) só a partir dos controllers.

### Onde se aplica
- **Leads:** lista paginada e contagens por estado; ficha; alterar, eliminar e converter (`404` fora do âmbito).
- **Negócios:** quadro e resumo por fase; ficha; alterar, mover e eliminar.
- **Registos ligados:**
  - timeline e campos personalizados de uma lead ou negócio (`GET` com `entityType`/`entityId`);
  - mensagens da entrada por email de uma lead.
- **Ligar a partir de outro registo:** criar ou alterar uma tarefa com um negócio que não se vê dá `404`; uma
  proposta dá `400` «Negócio não encontrado», como para um negócio que não existe (não se liga ao que não se vê). As
  chamadas não ficam ligadas ao negócio (o `dealId` do pedido não se grava), por isso não precisam de verificação.
- **Dashboard:** leads novas, negócios abertos, ganhos, perdidos, valor em aberto, parados e a divisão por funil
  contam só o que a pessoa vê.
- **Agenda:** a próxima ação das leads só aparece a quem as vê.
- **Duplicados:** os grupos de leads só juntam leads que a pessoa vê; juntar exige vê-las todas.
- **Não se aplica:**
  - nomes de leads ou negócios mostrados dentro de outros registos (uma proposta mostra o título do negócio);
  - a API pública (as chaves não são utilizadores; têm os seus próprios âmbitos);
  - os eventos em tempo real, que não levam dados.

### API
- `GET /me/permissions` passa a devolver também `readScopes` (o âmbito do próprio por área), para a interface avisar
  «Vês só as tuas leads e as da tua equipa».
- **Configuração (só o Administrador, auditadas):**
  - `GET /permissions/read-scopes`;
  - `PATCH /permissions/read-scopes/:area` com `{ role, scope }`;
  - `DELETE /permissions/read-scopes/:area` (volta à predefinição).
- `PATCH /users/:id` aceita `managerId` (ou `null`); a lista dos utilizadores mostra o responsável direto.

### Interface
- **Utilizadores:**
  - o diálogo do utilizador ganha «Responsável direto» (seletor com pesquisa);
  - a tabela mostra a coluna.
- **Permissões:** secção «O que cada papel vê», uma linha por área e um seletor por papel (Os seus / Da equipa /
  Todos). O Administrador aparece fixo em «Todos».
- **Leads e Negócios:** uma nota discreta no topo quando o âmbito não é `ALL` («Vês as tuas leads, as da tua
  equipa e as que não têm responsável»).

### Migração
- `User.managerId` (FK para o próprio `User`, `SET NULL`, com índice).
- `enum ReadScope` e a tabela `ReadScopeSetting(area, role, scope)`.
- Sem dados a mexer.

### Validação prevista
- **Unitários:**
  - o cálculo da equipa (diretos, indiretos, ciclos impossíveis);
  - um teste estrutural: nos controllers das leads e dos negócios, todas as rotas recebem o utilizador.
- **e2e:**
  - hierarquia: validações e ciclos;
  - âmbitos por omissão: nada muda;
  - `OWN` e `TEAM` em cada ponto da lista acima, com `404` fora do âmbito;
  - configuração só pelo Administrador, auditada;
  - o Administrador vê sempre tudo.
- **Prova por mutação:** cada ponto de aplicação.
- **No browser:**
  - um Comercial com `OWN` (lista, quadro, dashboard e agenda) e um chefe de equipa com `TEAM`;
  - a configuração e o seletor do responsável direto.

### Execução do 10b1 (2026-12-28)
- **Backend:**
  - `auth/read-scopes.ts`: as áreas com âmbito (leads e negócios) e o cálculo da equipa (`teamOf`, diretos e indiretos,
    protegido contra ciclos);
  - `ScopesService` (no `PermissionsModule`, global): a configuração por papel em memória, o filtro de cada área e o
    `assertVisible` (`404` fora do âmbito);
  - aplicado nas leads, nos negócios (incluindo a posição ao mover), na timeline, nos campos personalizados, no
    dashboard, na agenda, nos duplicados das leads, nos emails da entrada por email e ao ligar tarefas e propostas a um
    negócio;
  - `GET/PATCH/DELETE /permissions/read-scopes`, auditados; `me/permissions` devolve também `readScopes`;
  - `managerId` nos utilizadores, com as validações (o próprio, inexistente, desativado, ciclo);
  - migração `20261228120000_read_scopes`.
- **Frontend:**
  - secção «O que cada papel vê» em Configurações › Permissões;
  - «Responsável direto» no diálogo e na lista dos utilizadores (o seletor não oferece a própria pessoa);
  - aviso por baixo do título das leads e do quadro quando a pessoa não vê tudo.
- **Validação:**
  - **unitários:** 627 (11 em `read-scopes.spec.ts`, incluindo o teste estrutural das rotas que recebem o utilizador);
  - **e2e:** bateria completa com 789 (6 em `read-scopes.e2e-spec.ts`); sem drift; typecheck, `vite build` e imagens
    Docker;
  - **browser:**
    - como Administrador: a configuração (Comercial = os seus, Backoffice = da equipa), o responsável direto atribuído
      e tirado pelo diálogo, a coluna na lista;
    - como Comercial: só as suas leads e as sem responsável, com o aviso; o quadro, o dashboard e a agenda só com o
      que é seu;
    - como Backoffice (chefe): os registos da Comercial e de quem está abaixo dela, não os de fora da equipa.
- **Prova por mutação:** 62 de 62 apanhadas. Antes disso, acrescentou-se:
  - o Administrador continua a ver tudo mesmo com uma linha para ele posta à mão na base de dados;
  - com `TEAM`, a pessoa vê também os seus (não só os da equipa).
- **Por fazer:** o ensaio da migração numa cópia da base de dados de desenvolvimento (o modo automático não permite
  criá-la daqui); a migração só acrescenta (uma coluna opcional, um enum e uma tabela), sem mexer em dados.

## Pacote 10b2 — Âmbitos nas tarefas e assistências (plano, 2026-12-28)

Aplica o avaliador do 10b1 (`ScopesService`) ao trabalho do dia a dia. Sem migração: a configuração usa a tabela
`ReadScopeSetting` com uma área nova.

### Área
- **Uma área nova, «Tarefas e assistências»** (`workItems`), pelo responsável (`assigneeId`). As assistências são
  tarefas com dados próprios (a mesma tabela `WorkItem`), aparecem também na lista das tarefas e mudam de mãos da
  mesma forma; uma área só evita que a mesma linha seja visível numa lista e não na outra.
- **Decisão a rever:** se um papel tiver de ver todas as assistências mas só as suas tarefas, parte-se em duas áreas
  (o filtro passa a depender de a tarefa ter assistência).
- A tarefa tem sempre responsável (`assigneeId` obrigatório), por isso não há o caso «sem responsável» das leads.
- Por omissão `ALL`; o Administrador vê sempre tudo; o código do sistema (tarefas agendadas, automações, SLA,
  recorrências, notificações) vê tudo.

### Onde se aplica
- **Tarefas:**
  - lista paginada, calendário e quadro (as contagens por passo);
  - ficha, alterar e eliminar (`404` fora do âmbito);
  - checklist da tarefa (ler, acrescentar, marcar, tirar);
  - repetição (configurar e parar) e a lista das séries (só as séries com alguma tarefa visível).
- **Assistências:** lista, ficha, alterar, criar a ficha do equipamento e as peças (ler, acrescentar, alterar, tirar).
- **Registo de tempo:**
  - o resumo e a lista de uma tarefa, e iniciar ou lançar tempo numa tarefa, pedem que ela seja visível;
  - a lista geral mostra os registos das tarefas visíveis e sempre os do próprio;
  - alterar e apagar um registo seguem as regras que já existem (do próprio, ou do Administrador): os registos são de
    quem os fez.
- **Registos ligados:** timeline (`TASK`) e campos personalizados (`WORK_ITEM`) de uma tarefa; mensagens da entrada
  por email de uma tarefa.
- **Dashboard:** tarefas de hoje e atrasadas.
- **Agenda:** as tarefas.
- **Indicadores das assistências:** abertas por passo, criadas, concluídas e canceladas, tempos, horas, peças e SLA
  contam só as assistências visíveis (o filtro do responsável continua a funcionar dentro do âmbito).
- **Não se aplica:** a API pública; os nomes das tarefas mostrados noutros registos; o temporizador ativo do próprio
  (é dele).

### Filtro «A minha equipa»
- Nas tarefas (lista, calendário e quadro), nas assistências e na agenda, o filtro do responsável ganha duas opções
  rápidas: «As minhas» e «Da minha equipa» (eu e quem está abaixo de mim).
- É um filtro, não uma permissão: junta-se ao âmbito (um chefe com `ALL` usa-o para ver só a equipa).
- API: `assignedTo=ME|TEAM` nas listas (combinável com `assigneeId`, que continua a escolher uma pessoa).
- `GET /me/permissions` passa a dizer se a pessoa tem equipa (`hasTeam`), para só mostrar a opção a quem a tem.

### Interface
- Configurações › Permissões: a linha nova «Tarefas e assistências» na secção «O que cada papel vê».
- Aviso por baixo do título nas tarefas, nas assistências e na agenda quando o âmbito não é `ALL`.
- As opções «As minhas» e «Da minha equipa» no filtro do responsável.

### Validação prevista
- **Unitários:** o teste estrutural das rotas passa a incluir as tarefas, as assistências, as checklists das
  tarefas, as repetições e o registo de tempo.
- **e2e:** cada ponto acima com `OWN` e `TEAM` (`404` fora do âmbito); o filtro `assignedTo`; as contagens do
  dashboard e dos indicadores.
- **Prova por mutação:** cada ponto de aplicação (com tempo limite por mutação).
- **No browser:** um Técnico com `OWN` (tarefas, assistências, agenda, dashboard) e um chefe com «Da minha equipa».

### Execução do 10b2 (2026-12-28)
- **Backend:**
  - área `workItems` em `auth/read-scopes.ts`; no `ScopesService`, o filtro das tarefas (`workItemWhere`), a lista de
    responsáveis para as perguntas em SQL (`workItemAssignees`, com `auth/scope-sql.ts`) e o `canSee` das tarefas
    (`TASK` e `WORK_ITEM`);
  - aplicado nas tarefas (lista, calendário, quadro, ficha, alterar, eliminar), assistências (lista, ficha, alterar,
    equipamento, peças), checklists e repetições das tarefas, registo de tempo, emails de uma tarefa, dashboard,
    agenda e indicadores das assistências (incluindo tempos, horas, peças e SLA);
  - `assignedTo=ME|TEAM` nas tarefas, assistências e agenda; `hasTeam` em `GET /me/permissions`;
  - sem migração.
- **Frontend:**
  - o seletor «Todas / As minhas / Da minha equipa» nas tarefas (lista, calendário e quadro), assistências e agenda
    («Da minha equipa» só a quem tem equipa);
  - o aviso do âmbito nas tarefas, assistências, indicadores e agenda;
  - a linha «Tarefas e assistências» aparece sozinha em «O que cada papel vê».
- **Testes antigos:** os dois testes dos âmbitos limpam a configuração no fim. A app da suíte seguinte carrega-a ao
  arrancar, antes de limpar a base, e o SLA falhava (o Comercial ficava a ver só as suas assistências).
- **Validação:**
  - **unitários:** 632 (16 em `read-scopes.spec.ts`: o teste estrutural com as rotas novas e o auxiliar de SQL);
  - **e2e:** bateria completa com 794 (5 em `read-scopes-work.e2e-spec.ts`); sem drift; typecheck, `vite build` e
    imagens Docker;
  - **browser:**
    - como Administrador: a linha nova na configuração;
    - como Comercial com «Os seus»: só a sua tarefa e assistência (lista e assistências), com o aviso; o dashboard
      com 1 tarefa de hoje e 0 atrasadas; a agenda; «Da minha equipa» oferecido (tem alguém abaixo);
    - como Backoffice (chefe) com «Da equipa»: as tarefas e assistências da equipa (diretos e indiretos), «As minhas»
      vazio, os indicadores e a agenda com «Da minha equipa».
- **Prova por mutação:** 56 de 56 apanhadas. Antes disso, acrescentou-se:
  - o cruzamento do âmbito com «As minhas» (um chefe com «Da equipa» que filtra pelas suas);
  - o auxiliar de SQL com uma lista vazia (teste unitário: o âmbito e o filtro incluem sempre o próprio, por isso a
    lista vazia não acontece pela API);
  - o tempo de resolução e o SLA dos indicadores (uma política geral, prazos passados e uma assistência resolvida).

---

## Pacote 10c1 — Dados pessoais dos colaboradores (plano, 2026-12-28)

O 10c ficou dividido em dois, como o 10b: primeiro os colaboradores (o que o ponto, as férias e o chat vão precisar),
depois os clientes e a conservação (10c2).

### Registo das referências a utilizadores
- Uma tabela no código (`personal-data/user-references.ts`) diz, para **cada coluna** que aponta para um utilizador,
  o que lhe acontece:
  - **Responsável** (trabalho em curso): passa para outra pessoa na saída. Empresas e contactos (todos), leads por
    fechar (`NOVO`, `CONTACTADO`, `SEM_RESPOSTA`), negócios por fechar, tarefas e assistências por fechar, encomendas
    por entregar, propostas por decidir, contratos sem fim ou com fim no futuro, cobranças em aberto, regras da
    entrada por email, chaves de API e webhooks (as tarefas criadas por uma chave vão para quem a criou) e o
    responsável direto de quem estava abaixo.
  - **Autor** (quem fez): fica, porque é o rasto do que aconteceu. Com a anonimização passa a mostrar o nome anónimo.
  - **Da pessoa**: os registos de tempo, as notificações e as suas preferências, o registo de auditoria. Entram na
    exportação.
- **Teste estrutural:** lê o modelo do Prisma e falha se uma coluna que aponta para `User` não estiver na tabela (ou se
  a tabela tiver uma que já não existe). Um módulo novo (ponto, férias, chat) tem de decidir o que acontece aos seus
  dados quando alguém sai.

### Saída de um colaborador
- `GET /users/:id/offboarding`: o que está em nome da pessoa, por tipo (só o que passaria para outra pessoa), e os
  avisos: regras de automação e definições de módulos que a referem (guardadas em JSON, não se alteram sozinhas).
- `POST /users/:id/offboard { reassignToId }`: numa transação, passa o trabalho em curso para `reassignToId`; quem
  estava abaixo passa para o responsável direto de quem sai (ou fica sem responsável); desativa a conta (as mesmas
  regras de hoje: não a própria, fica sempre um Administrador ativo), termina a sessão e pára o cronómetro.
  - `reassignToId` tem de ser outra pessoa, ativa.
  - Regista-se na auditoria (`user.offboarded`) com as contagens.
  - **Sem notificações nem eventos na timeline por registo:** seriam centenas; a auditoria guarda o resumo.
  - As gravações em massa não passam pelas regras dos campos (Fase F): só muda o responsável.

### Exportar os dados de um colaborador
- `GET /users/:id/personal-data` (só Administrador): um JSON com o perfil, o responsável direto, as preferências das
  notificações, as notificações, os registos de tempo, o que fez na auditoria e o que está em seu nome (tipo, id e
  título). Regista `user.personal_data_exported` na auditoria.

### Anonimizar um colaborador
- `POST /users/:id/anonymize` (só Administrador; a conta tem de estar desativada e sem trabalho em curso em seu nome):
  - nome «Antigo colaborador N» (N sequencial), email `anonimo-<id>@anonimizado.invalid`, password impossível,
    sessão e pedido de recuperação apagados, sem responsável direto;
  - apaga as notificações e as preferências;
  - `User.anonymizedAt` (migração: uma coluna nova, opcional);
  - irreversível: a conta já não se pode reativar nem editar.
- **Fica de fora:** o nome guardado na auditoria (`actorName`) e os textos já escritos na timeline (p. ex. «Tempo
  acertado (Nome)»). A auditoria só se acrescenta; os prazos de conservação (10c2) tratam dela.

### Interface (Configurações › Utilizadores)
- Por utilizador, um menu com «Saída do colaborador» (o resumo, os avisos e a escolha de quem fica com o trabalho),
  «Exportar dados» (descarrega o JSON) e «Anonimizar» (só desativados; confirmação a dizer que é irreversível).
- Os anonimizados aparecem com a etiqueta «Anonimizado» e sem ações.

### Validação prevista
- Unitários: o teste estrutural; as regras da anonimização.
- e2e: a pré-visualização e a saída (cada tipo passa; o que está fechado fica; quem estava abaixo; a conta
  desativada; recusas: a própria, o último Administrador, reatribuir a um desativado ou a si mesmo), a exportação, a
  anonimização (recusada com a conta ativa ou com trabalho em curso; depois não se reativa) e a auditoria.
- Prova por mutação, browser, Docker.

### Execução do 10c1 (2026-12-28)
- **Backend:**
  - `personal-data/user-references.ts`: 47 colunas declaradas (13 de responsável, 30 de autor, 4 da pessoa). Cada
    responsável tem dois nomes: o do que passa na saída («Leads por fechar») e o do tipo na exportação («Leads»),
    porque a exportação lista também o que já fechou;
  - `PersonalDataService` e as rotas `GET /users/:id/offboarding`, `POST /users/:id/offboard`,
    `GET /users/:id/personal-data` e `POST /users/:id/anonymize`, só do Administrador;
  - no `UsersService`, as regras de desativar passaram para `assertCanLoseRights` e `afterDeactivate`, usadas também
    na saída; um anonimizado é recusado ao alterar e ao definir a password;
  - migração `20261228150000_user_anonymized`: a coluna `anonymizedAt` e um CHECK (anonimizado ⇒ desativado). O ensaio
    da migração numa cópia da base de desenvolvimento ficou por fazer;
  - na auditoria, as contagens da saída vão numa lista (`moved: [{ ref, count }]`): o filtro de segredos apagava a
    chave `ApiKey.createdById`.
- **Frontend:** na ficha do utilizador, a secção «Dados pessoais» (saída, exportação, anonimização); o diálogo da
  saída com o resumo, os avisos e quem fica com o trabalho; a ficha de um anonimizado só de leitura; a etiqueta
  «Anonimizado»; o tempo real de `users` atualiza também encomendas, propostas, contratos, cobranças, regras da
  entrada por email, chaves de API e webhooks.
- **Validação:**
  - **unitários:** 636 (4 em `user-references.spec.ts`, com o teste estrutural);
  - **e2e:** 797 na bateria completa, 3 deles novos em `personal-data.e2e-spec.ts`;
    - houve uma falha em `products.e2e-spec.ts` (500: «Unable to start a transaction in the given time», com a
      máquina carregada); a suíte sozinha passou duas vezes;
    - sem drift; typecheck, `vite build` e imagens Docker;
  - **browser:** como Administrador:
    - a saída do Carlos para a Eva: o resumo só com o que está em curso, o aviso da automação e o destino de quem
      estava abaixo; depois, desativado e com o David a passar para o Bruno;
    - a exportação (pela API);
    - a anonimização com a confirmação; a ficha fica só de leitura.
  - **correção feita no browser:** a exportação usava o nome do «em curso» para o que já fechou; passou a usar o nome
    do tipo.
- **Prova por mutação:** 49 de 49 apanhadas. Antes disso, acrescentou-se ao teste:
  - a sessão guardada e o cronómetro a correr na saída;
  - um evento da auditoria de outro tipo com o mesmo id (a exportação «sobre a pessoa» filtra o tipo).
---

## Pacote 10c2 — Dados pessoais dos clientes e conservação (plano, 2026-12-29)

Os titulares são os **contactos** e as **leads** (pessoas). As empresas ficam de fora: são pessoas coletivas (um
empresário em nome individual trata-se pelo contacto).

### Exportar
- `GET /contacts/:id/personal-data` e `GET /leads/:id/personal-data` (só Administrador; a das leads com o módulo
  ligado). Um JSON com:
  - a ficha (campos de base e personalizados com o rótulo), a empresa e o responsável;
  - no contacto, as leads ligadas;
  - os emails (direção, de, para, assunto, data, texto e os nomes dos anexos); no contacto, pela ligação do email; na
    lead, pela entrada por email;
  - as chamadas do contacto (direção, números, data, duração, link da gravação);
  - a timeline do registo;
  - o que está ligado ao registo (negócios, tarefas e assistências, encomendas, propostas, contratos, cobranças,
    equipamentos), com o id e o título. São registos do negócio: ficam, mas assim veem-se para rever à mão os textos
    livres.
- Regista `contact.personal_data_exported` / `lead.personal_data_exported` na auditoria.

### Anonimizar (irreversível)
- `POST /contacts/:id/anonymize` e `POST /leads/:id/anonymize` (só Administrador). Numa transação:
  - **ficha:**
    - nome «Contacto anonimizado N» ou «Lead anonimizada N» (N sequencial por tipo);
    - apagam-se o email, os telefones, o cargo, o departamento, as observações, o canal preferido, o NIF (leads de
      pessoa) e os valores dos campos personalizados;
    - decisor e consentimento de marketing ficam a «não»;
    - `anonymizedAt` fica com a data;
    - os calculados recalculam-se a partir do que fica;
  - **emails ligados:** ficam como registo de que existiram (data, direção, caixa e ligação), sem remetente,
    destinatários, assunto, corpo nem anexos (os ficheiros apagam-se do MinIO depois da transação). Guardam o
    `messageId`, para a sincronização não os voltar a trazer. Marcam-se com `redactedAt`;
  - **chamadas do contacto:** sem os números nem o link da gravação (a gravação está na Zadarma: o CRM só guarda o
    link e não a pode apagar lá);
  - **timeline do registo:** apaga-se (as notas escritas à mão falam da pessoa);
  - **notificações:** apagam-se as que apontam para o registo;
  - **o contacto leva as suas leads:** anonimizar um contacto anonimiza também as leads ligadas a ele. Uma lead
    convertida recusa-se sozinha: «Esta lead foi convertida no contacto «X»: anonimiza o contacto».
- Depois:
  - a ficha fica só de leitura: a alteração, a conversão da lead e uma segunda anonimização são recusadas;
  - sai da pesquisa de duplicados;
  - os emails e as chamadas novas já não se ligam a ela, porque já não há email nem telefone com que as associar.
- Na auditoria: `contact.anonymized` / `lead.anonymized`, só com as contagens (sem nomes).
- **Fica de fora** (dito no aviso da confirmação):
  - os textos livres de outros registos (título de uma tarefa «Ligar ao João», observações da empresa);
  - os dados fiscais das cobranças (nome e NIF do cliente vindos do programa de faturação), que têm prazo legal
    próprio;
  - a gravação guardada na Zadarma.
- **Restrições na base de dados (CHECK):** um contacto anonimizado não tem email nem telefones; uma lead anonimizada
  não tem email nem telefone.

### Prazos de conservação
- **Tabela `RetentionSetting`** (`category` como chave, `days` vazio = nunca). Por omissão nada se apaga.
- **Categorias:**

  | Categoria | O que acontece passado o prazo | Mínimo |
  |---|---|---|
  | Auditoria | apagam-se os eventos | 365 dias |
  | Emails | limpa-se o conteúdo (como na anonimização) | 90 dias |
  | Gravações das chamadas | apaga-se o link | 30 dias |
  | Leads perdidas | anonimizam-se as leads `PERDIDO` sem alterações há mais do que o prazo | 30 dias |

- **API:** `GET /privacy/retention` e `PUT /privacy/retention` (só Administrador). A alteração regista
  `retention.updated` com o antes e o depois.
- **Tarefa agendada do núcleo:** `privacy.retention`, todos os dias às 4:00. Trabalha por lotes, com um limite por
  passagem; o resto fica para o dia seguinte. O resumo diz quantos de cada.
  - Corre também com os módulos desligados: a conservação é uma obrigação legal e não depende de o módulo estar
    ligado.
  - Cada passagem com trabalho regista `retention.purged` na auditoria, com as contagens. Esse registo, por ser
    novo, fica.
- **As constantes de hoje mantêm-se:** o histórico das automações (90 dias), as passagens das tarefas agendadas (30
  dias) e as notificações (90/365 dias) já se limpam sozinhas.

### Interface
- **Ficha do contacto e ficha da lead** (só Administrador): «Exportar dados pessoais» (descarrega o JSON) e
  «Anonimizar» (a confirmação diz o que se apaga, o que fica e que é irreversível). Um registo anonimizado mostra a
  etiqueta «Anonimizado» e fica só de leitura.
- **Emails limpos:** mostram «Conteúdo apagado (conservação de dados)».
- **Configurações › Conservação de dados:** as quatro categorias (ligar e o prazo em dias), com o mínimo e a ligação
  para a tarefa agendada.

### Migração
- `Contact.anonymizedAt`, `Lead.anonymizedAt` e `EmailMessage.redactedAt` (colunas opcionais);
- a tabela `RetentionSetting`;
- os dois CHECK.

### Validação prevista
- **Unitários:** os mínimos dos prazos e a limpeza de um email.
- **e2e:**
  - a exportação de um contacto e de uma lead;
  - a anonimização do contacto: a ficha, os campos personalizados e os calculados, as leads ligadas, os emails sem
    conteúdo e com o `messageId`, os anexos, as chamadas, a timeline, as notificações e a auditoria;
  - as recusas: lead convertida, segunda vez, alterar depois, não Administrador, módulo das leads desligado;
  - os CHECK da base de dados;
  - os duplicados;
  - os prazos: os mínimos, cada categoria só apaga o que passou do prazo, nada com os prazos vazios, e a
    auditoria da passagem.
- Prova por mutação, browser e Docker.

### Execução do 10c2 (2026-12-29)
- **Backend:**
  - `personal-data/client-references.ts`: 8 ligações a contactos e leads com o título que vai na exportação, e 4
    tratadas à parte (emails, entrada por email, chamadas, lead convertida). Um teste lê o modelo do Prisma;
  - `ClientDataService`: a exportação e a anonimização do contacto (com as suas leads) e da lead. Os ficheiros dos
    anexos apagam-se do MinIO depois da transação (`MinioService.remove`, que conta as falhas e nunca lança);
  - `RetentionService` e a tarefa `privacy.retention` (núcleo, às 4:00, por lotes de 500 e até 5000 por categoria
    em cada passagem);
  - rotas `GET /contacts/:id/personal-data`, `POST /contacts/:id/anonymize`, as mesmas nas leads (módulo das leads)
    e `GET`/`PUT /privacy/retention`, só do Administrador;
  - um anonimizado recusa-se ao alterar, nos campos personalizados, ao converter, nas notas novas da timeline e nos
    duplicados;
  - migração `20261229090000_client_personal_data`: as colunas `anonymizedAt` e `redactedAt`, a tabela
    `RetentionSetting`, os dois CHECK e a nova função do trigger da auditoria (o DELETE só com o limite declarado na
    transação e nunca com menos de 365 dias). O ensaio da migração numa cópia da base de desenvolvimento ficou por
    fazer.
- **Frontend:**
  - o cartão «Dados pessoais» na ficha do contacto e no diálogo da lead; numa lead convertida, a anonimização
    leva ao contacto;
  - a ficha anonimizada fica só de leitura (incluindo os campos personalizados e as notas);
  - os emails limpos nas listas e no detalhe;
  - Configurações › Conservação de dados;
  - os rótulos da auditoria (também os do 10c1, que faltavam);
  - o texto da página da auditoria passa a referir o prazo.
- **Validação:**
  - **unitários:** 642 (3 em `client-references.spec.ts`, 3 em `retention.spec.ts`);
  - **e2e:** 803 na bateria completa, 7 deles em `client-data.e2e-spec.ts`;
    - houve uma falha em `equipment.e2e-spec.ts` (500: «Unable to start a transaction in the given time», com a
      máquina carregada; o mesmo que no 10c1 nos produtos); a suíte sozinha passou duas vezes;
    - sem drift; typecheck, `vite build` e imagens Docker;
  - **browser:**
    - como Administrador: a exportação (pela API), a anonimização do João (a lead convertida foi com ele, o email
      ficou sem conteúdo, a chamada sem números), a lead convertida a mandar para o contacto, os prazos (a validação
      do mínimo e o guardar), «Correr agora» na tarefa (a lead perdida há 40 dias foi anonimizada) e a auditoria;
    - como Comercial: sem o cartão, sem o menu e 403 na API;
  - **correções feitas no browser:**
    - a ficha anonimizada ainda deixava acrescentar notas: a API recusa e a interface esconde;
    - a página dos prazos desalinhava as caixas dos dias;
    - o aviso de anonimizado passou para a faixa de só leitura que já existia.
- **Prova por mutação:** 59 de 61 apanhadas. As duas que sobrevivem são equivalentes:
  - tirar o `searchText` da exportação, que o `PrismaService` já omite (o código redundante saiu);
  - procurar as ligações de contactos e leads juntas na exportação: só daria outro resultado se um contacto e uma lead
    tivessem o mesmo UUID.

  Antes disso, acrescentou-se ao teste uma chamada de outra pessoa (não pode ir na exportação) e o duplicado na mesma
  empresa.


## Pacote 10d1 — Férias: pedidos, aprovação e saldos (plano, 2026-12-29)

O 10d ficou dividido em dois, como o 10b e o 10c: primeiro o que cada pessoa usa (pedir, aprovar, saber o saldo);
depois o que se vê em conjunto (calendário da equipa, limite de ausências em simultâneo, agenda, mapa anual) e o fecho
do ano (transporte e caducidade dos dias).

> **Valores legais.** Nada fica fixo em código: os dias por ano, os tipos de ausência e os feriados são configuráveis,
> com valores por omissão (22 dias úteis; os feriados nacionais) a confirmar contra o Código do Trabalho e o contrato
> coletivo.

### Módulo
- `ferias` — «Férias e ausências», opcional, **desligado por omissão**: precisa de ser configurado (feriados, dias por
  ano) e guarda dados pessoais dos colaboradores.
- Área de escrita nova **`leave` — «Férias: gestão»** (por omissão Administrador e Backoffice): os tipos, os
  feriados, a política, os saldos (atribuir e acertar), registar ausências por outra pessoa (ex.: uma baixa) e ver as
  ausências de todos.
- **Pedir as próprias ausências é de todos os papéis,** incluindo Leitura apenas: são dados da própria pessoa, como as
  notificações (`@OwnDataWrite`).

### Modelo
- **`LeaveType`:**
  - nome (único), cor, ativo e ordem;
  - unidade: dias úteis ou dias seguidos;
  - «precisa de aprovação», «desconta do saldo» e «reservado»;
  - não se apaga, desativa-se (os pedidos apontam para ele).
  - A migração cria:

    | Tipo | Conta | Aprovação | Desconta | Reservado |
    |---|---|---|---|---|
    | Férias | dias úteis | sim | sim | não |
    | Falta justificada | dias úteis | sim | não | não |
    | Doença | dias seguidos | não | não | sim |
    | Formação | dias úteis | sim | não | não |
    | Outra ausência | dias úteis | sim | não | não |

- **`Holiday`:**
  - data (única) e nome;
  - origem: nacional (acrescentada pelo botão) ou da empresa (à mão: o feriado municipal, a véspera de Natal...);
  - um só calendário para a empresa; os feriados municipais por local de trabalho ficam fora.
- **`LeavePolicy`** (uma linha): os dias por ano (por omissão 22) e «permitir saldo negativo» (por omissão não).
- **`LeaveRequest`:**
  - a pessoa, o tipo, o primeiro e o último dia;
  - meio-dia no início (começa à tarde) e no fim (acaba ao meio-dia);
  - os dias (calculados ao pedir e guardados);
  - o estado: pendente, aprovado, recusado ou cancelado;
  - as observações de quem pede e a nota de quem decide;
  - quem registou, quem decidiu (quando) e quem cancelou (quando).
  - **CHECK na base:**
    - o fim não é antes do início;
    - o pedido não atravessa o ano (faz-se um em cada ano);
    - os dias são positivos;
    - num só dia não há os dois meios-dias.
- **`LeaveLedgerEntry` (o saldo como livro de movimentos, como o stock):**
  - a pessoa, o ano, o tipo de movimento, os dias (com sinal), o pedido, a nota, quem lançou e quando;
  - os movimentos:
    - `GRANT`: o direito do ano;
    - `ADJUST`: um acerto, com nota obrigatória;
    - `USE`: o gozo de um pedido aprovado (negativo);
    - `RETURN`: a devolução de um aprovado que se cancelou (positivo);
  - **nunca se edita nem se apaga:** um erro corrige-se com um acerto;
  - **índices únicos na base:** um só `GRANT` por pessoa e ano; um só `USE` e um só `RETURN` por pedido.
- **Saldo de um ano:**
  - a soma dos movimentos;
  - **disponível** = saldo − os dias dos pedidos pendentes que descontam.

### Contar os dias
- Os dias úteis tiram os sábados, os domingos e os feriados; nos dias seguidos conta-se tudo.
- Cada meio-dia tira 0,5.
- Um período sem nenhum dia útil recusa-se («Nesse período não há dias úteis»).
- Os dias ficam guardados no pedido: mudar os feriados depois não mexe nos pedidos que já existem.
- «Hoje» é o dia em Lisboa.

### Pedir
- **Quem:** a própria pessoa, ou quem tem a área `leave` em nome de outra (ex.: registar uma baixa).
- **Recusas:**
  - o tipo desativado;
  - as datas inválidas;
  - um período que se sobrepõe a outro pedido pendente ou aprovado da mesma pessoa. Fecha-se a linha da pessoa
    (`SELECT … FOR UPDATE`): dois pedidos ao mesmo tempo não passam os dois;
  - nos tipos que descontam: o disponível não chega, salvo se a política o permitir.
- **Sem aprovação** (ex.: doença): fica logo aprovado.
- **Com aprovação:** fica pendente e notifica quem decide.
- **Não se altera um pedido:** cancela-se e pede-se outro.

### Aprovar
- **Quem decide:** o responsável direto ou qualquer pessoa acima dele na hierarquia, e o Administrador. Ninguém decide
  o próprio pedido.
- **Quem recebe o aviso:** o responsável direto. Sem responsável ativo, os Administradores.
- **Sem ninguém que possa decidir** (ex.: o único Administrador, sem responsável): o pedido fica aprovado logo ao
  pedir. Decisão a rever.
- **Aprovar** volta a verificar o saldo (entretanto pode ter sido aprovado outro) e lança o `USE`.
- **Recusar** pede uma nota.

### Cancelar
- **Pelo próprio:** um pendente a qualquer altura; um aprovado só antes do primeiro dia.
- **Por quem tem a área `leave`, ou pelo Administrador:** a qualquer altura.
- Um aprovado que desconta lança o `RETURN`.

### Notificações (catálogo da 10a)
- **`LEAVE_REQUESTED` — «Pedidos de ausência da minha equipa»:** a quem decide, quando há um pedido novo e quando um
  aprovado é cancelado pelo próprio.
- **`LEAVE_DECIDED` — «Os meus pedidos de ausência»:** a quem pediu, quando outra pessoa aprova, recusa ou cancela o
  pedido, ou o regista em seu nome.
- A ligação é `/ferias?abrir=<id>`.

### Quem vê o quê
- **Cada pessoa:** as suas ausências e o seu saldo.
- **Quem tem pessoas abaixo:** as da equipa, diretas e indiretas (a mesma equipa dos âmbitos da 10b).
- **O Administrador e quem tem a área `leave`:** todas.
- **Tipos reservados** (doença): quem vê pela equipa vê «Ausência», sem o tipo nem as observações. Só a própria
  pessoa, o Administrador e a área `leave` veem o tipo.
- Um pedido que não se vê dá 404, como os âmbitos.

### Saldos
- **Atribuir o direito de um ano** (área `leave`):
  - uma lista de pessoas com os dias de cada uma (por omissão, os da política);
  - quem já tem o direito desse ano fica de fora e vem na resposta;
  - **um primeiro ano de trabalho incompleto acerta-se aqui à mão** (ex.: 10 dias): o cálculo automático (2 dias por
    mês, até 20) fica para o 10d2.
- **Acerto:** dias com sinal e uma nota obrigatória.
- **A lista dos saldos:** por ano, com o direito, os acertos, os gozados, os pendentes e o disponível. Tem as mesmas
  regras de quem vê.

### Feriados
- A lista por ano; acrescentar e apagar (área `leave`).
- **«Acrescentar os feriados nacionais de AAAA»:**
  - os 13 obrigatórios: 1 de janeiro, Sexta-feira Santa, Páscoa, 25 de Abril, 1 de Maio, Corpo de Deus, 10 de Junho,
    15 de Agosto, 5 de Outubro, 1 de Novembro, 1 de Dezembro, 8 de Dezembro e 25 de Dezembro (a Páscoa calculada);
  - os que já existem ficam;
  - o Carnaval e o feriado municipal acrescentam-se à mão.

### Campos configuráveis (Fase F)
- **No dicionário dos campos:** o pedido (`LEAVE_REQUEST`), com as observações e a nota da decisão. As regras dos campos
  aplicam-se nas gravações.
- **Campos personalizados nos pedidos:**
  - escreve quem pediu, enquanto estiver pendente, e quem tem a área `leave`;
  - leem as mesmas pessoas que veem o pedido;
  - para isto, o registo das entidades dos campos personalizados ganha duas regras próprias, opcionais: quem vê e
    quem escreve.

### Dados pessoais (10c)
- **Referências a utilizadores:**
  - a pessoa do pedido e do movimento: `SELF`;
  - quem registou, decidiu, cancelou ou lançou: `AUTHOR`.
- **Exportação de um colaborador:** passa a levar os seus pedidos e movimentos.
- **Anonimização:**
  - os pedidos e os movimentos ficam: são registos laborais com prazo legal próprio, e ficam com o nome anónimo;
  - por isso também ficam fora dos prazos de conservação do 10c2.
- **Na saída de um colaborador,** os pedidos pendentes dele ficam como estão; cancelá-los fica para o 10d2. Os pedidos
  da equipa de quem sai vão para o novo responsável sozinhos, porque quem decide calcula-se na hora.

### API (módulo `ferias`)
- **Pedidos:**
  - `GET /leave/requests`: `scope=mine|team|all`, `status`, `userId`, `year` e o cursor;
  - `GET /leave/requests/:id`;
  - `GET /leave/preview`: os dias e o disponível, para o diálogo;
  - `POST /leave/requests`;
  - `POST /leave/requests/:id/approve`, `/reject` e `/cancel`.
- **Saldos:**
  - `GET /leave/balances?year=`;
  - `POST /leave/balances/grant` e `POST /leave/balances/adjust`;
  - `GET /leave/ledger?userId=&year=`.
- **Configuração:**
  - `GET`, `POST` e `PATCH /leave/types`;
  - `GET /leave/holidays?year=`, `POST /leave/holidays`, `POST /leave/holidays/national` e
    `DELETE /leave/holidays/:id`;
  - `GET` e `PUT /leave/policy`.
- **Tempo real:** recurso `leave`.

### Interface
- **Menu «Férias»:**
  - **«As minhas»:**
    - o saldo do ano (direito, gozados, pendentes, disponível);
    - os pedidos;
    - «Pedir ausência»: o tipo, as datas e os meios-dias, com os dias e o disponível calculados enquanto se escreve;
  - **«Equipa»** (só para quem tem equipa ou vê tudo):
    - primeiro, os pendentes que a pessoa pode decidir, com «Aprovar» e «Recusar» (com nota);
    - depois, a lista com filtros (pessoa, estado, ano);
  - **«Saldos»:** a tabela do ano; com a área `leave`, também «Atribuir o direito do ano» e «Acerto»;
  - **o pedido aberto:**
    - o estado, quem decidiu e a nota;
    - os campos personalizados;
    - «Cancelar» quando é possível.
- **Configurações › Férias** (área `leave`):
  - a política;
  - os tipos de ausência;
  - os feriados do ano, com o botão dos nacionais.

### Fora do 10d1 (vai para o 10d2)
- O calendário da equipa e o limite de ausências em simultâneo.
- As ausências na agenda, e o aviso ao atribuir uma assistência a quem está ausente.
- O mapa anual exportável.
- O transporte dos dias não gozados, a caducidade e o cálculo do primeiro ano.
- Cancelar os pedidos pendentes na saída do colaborador.
- Os feriados por local de trabalho.

**Fora da v1:** salários, subsídios e baixas médicas além do registo da ausência.

### Migração
- **Tabelas novas:**
  - `LeaveType` (com os cinco tipos);
  - `Holiday`;
  - `LeavePolicy` (com a linha por omissão);
  - `LeaveRequest`;
  - `LeaveLedgerEntry`.
- **Enumerações, CHECK e índices únicos parciais.**
- Nada muda nas tabelas existentes.

### Validação prevista
- **Unitários:**
  - a contagem dos dias (fins de semana, feriados, meios-dias, dias seguidos);
  - a Páscoa e os feriados nacionais de vários anos;
  - quem decide;
  - o catálogo das notificações;
  - a cobertura dos controllers, das áreas e das referências a utilizadores.
- **e2e:**
  - pedir (os dias, as sobreposições, o saldo, os pedidos ao mesmo tempo, o tipo sem aprovação);
  - aprovar e recusar (quem pode, o próprio não, o saldo verificado outra vez, os movimentos);
  - cancelar (o próprio antes e depois do início, a gestão, o `RETURN`);
  - quem vê (o próprio, a equipa, os tipos reservados, todos, o 404);
  - os saldos (atribuir duas vezes, acerto);
  - os feriados (nacionais, sem repetir);
  - os campos personalizados e as regras;
  - as notificações;
  - o módulo desligado (404);
  - a exportação do colaborador;
  - os CHECK e os índices únicos da base.
- **Prova por mutação, browser e Docker.**

### Execução do 10d1 (2026-12-29)
- **Backend (`src/leave/`):**
  - `leave-rules.ts`: a contagem dos dias, a Páscoa e os feriados nacionais, quem decide e a quem se avisa (funções
    puras, com testes unitários);
  - `LeaveService`: pedir (com a pré-visualização dos dias e do saldo), decidir, cancelar, as listas por âmbito, os
    saldos e os movimentos; cada escrita fecha a linha da pessoa (`FOR UPDATE`);
  - `LeaveSettingsService`: os tipos (um tipo novo vai para o fim da lista), os feriados (os nacionais de um ano com um
    botão) e a política;
  - a área `leave` («Férias: gestão»), o módulo `ferias` (desligado por omissão), as notificações `LEAVE_REQUESTED` e
    `LEAVE_DECIDED` e o `LeaveController` na lista dos que escrevem dados próprios;
  - os campos configuráveis: `LEAVE_REQUEST` no registo das entidades, com a regra de escrita própria (`canWrite`, nova
    no registo), no dicionário dos campos (observações e nota da decisão) e nos âmbitos (`ScopesService.canSee`);
  - as referências a utilizadores declaradas e as férias na exportação do colaborador;
  - migração `20261229150000_leave`: as tabelas, os CHECK, os índices únicos parciais, o trigger que não deixa alterar
    nem apagar movimentos, a política e os cinco tipos. Gerada por diferença entre esquemas (a base sombra já não
    existia); o ensaio numa cópia da base de desenvolvimento ficou por fazer.
- **Frontend:**
  - a página «Férias»: o que espera a minha decisão, «As minhas» (com o saldo do ano), «Da minha equipa», «Todas» (a
    gestão) e «Saldos» (atribuir os dias do ano, acertos e os movimentos de cada pessoa);
  - o diálogo do pedido com os dias contados e o saldo à medida que se escolhem as datas;
  - o detalhe com aprovar, recusar (com motivo), cancelar e os campos personalizados; abre por `?abrir=` (as
    notificações);
  - Configurações › Férias e ausências (política, tipos, feriados) e o separador nos Campos.
- **Validação:**
  - **unitários:** 651 (9 em `leave-rules.spec.ts`);
  - **e2e:** 815 na bateria completa, todos a passar (12 em `leave.e2e-spec.ts`); o teste das predefinições das
    permissões passou a ter a área nova;
  - sem drift; typecheck, `vite build` e imagens Docker;
  - **browser:**
    - como Comercial (responsável): o pedido da equipa, a doença vista só como «Ausência», aprovar com nota, pedir com
      um feriado e meio dia (3,5 dias);
    - como Administradora: a notificação abre o pedido, recusar com motivo, atribuir os dias de 2027 (um com 24,5 e
      um de fora), o acerto e os movimentos, criar um tipo e um feriado da empresa;
    - como Técnico: o tipo sem aprovação fica logo registado; os campos personalizados preenchidos no pedido pendente;
    - como Leitura apenas: pede, mas sem campos personalizados, sem configuração e 403 na API;
  - **correções feitas no browser:**
    - um tipo novo ficava em primeiro (e passava a ser o escolhido no diálogo): vai para o fim;
    - «Aprovado» aparecia duas vezes nos pedidos sem aprovação;
    - os campos de um pedido já decidido diziam «O teu papel só pode consultar»: passam a dizer porquê;
    - a tabela dos saldos transbordava na largura de 1024 px.
- **Prova por mutação:** 80 de 80 apanhadas. Antes disso, acrescentaram-se ao teste o pedido que gasta exatamente o
  saldo (com pendentes de outro ano e de tipos que não descontam), o responsável desativado entre os que decidem,
  mudar o nome de um tipo para um que já existe, e a ordem de um tipo novo.

## Pacote 10d2 — Férias: calendário e mapa (plano, 2026-12-29)
O 10d2 do quadro inicial era grande. Divide-se em dois:
- **10d2:** o calendário da equipa e o mapa;
- **10d3:** o fecho do ano (transporte, caducidade, primeiro ano, saída do colaborador).

**Os feriados por local de trabalho ficam fora dos dois.** Só fazem falta com lojas em concelhos diferentes, e pedem
uma entidade «local de trabalho» que ainda não existe. Decisão a rever.

### Quem vê (igual ao 10d1)
- A própria pessoa, quem está acima dela e a gestão das férias. É a mesma regra no calendário, na agenda e no mapa.
- Os tipos reservados (doença) aparecem como «Ausência» a quem não é a pessoa nem a gestão.
- Os colegas do mesmo nível não se veem uns aos outros. Decisão a rever: há equipas que querem ver as férias dos
  colegas para combinar.

### Calendário da equipa (separador «Calendário» na página «Férias»)
- **Vista de um mês:** uma linha por pessoa, uma coluna por dia.
  - As ausências aprovadas aparecem a cheio, com a cor do tipo; as pendentes, tracejadas.
  - Um meio dia ocupa meia célula.
  - Os fins de semana e os feriados ficam sombreados.
  - Os dias em que uma equipa passa o limite (abaixo) ficam marcados no cabeçalho.
- **De quem:** «Da minha equipa» (eu e quem está abaixo de mim) e «Todos» (só a gestão).
- Clicar numa ausência abre o pedido.
- **API:** `GET /leave/calendar?from=&to=&scope=` (no máximo 62 dias). Devolve:
  - as pessoas (com o responsável);
  - os feriados;
  - as ausências pendentes e aprovadas que tocam no intervalo;
  - o limite e os dias que o passam.

### Limite de ausências em simultâneo
- **Política nova:** `maxAbsentPerTeam`, o máximo de pessoas da mesma equipa ausentes no mesmo dia. Vazio = sem limite
  (por omissão).
- **A equipa** é quem tem o mesmo responsável direto. Quem não tem responsável não entra em nenhuma.
- **Conta:** as ausências aprovadas de qualquer tipo, nos dias úteis (sem fins de semana nem feriados). Meio dia conta
  como ausente.
- **Verifica-se ao aprovar um pedido pendente.** Se passar o limite em algum dia, a aprovação é recusada (400) com o
  dia e quem já lá está. Não se verifica:
  - nos tipos sem aprovação (doença);
  - no que a gestão regista por outra pessoa: é um facto, não um pedido.

  Decisão a rever: avisar em vez de impedir.
- **No detalhe do pedido**, quem decide vê os colegas de equipa ausentes no mesmo período (aprovados e pendentes):
  `GET /leave/requests/:id/overlaps`.

### Agenda
- **Fonte nova `LEAVE`** (módulo `ferias`): as ausências aprovadas, uma entrada por dia do período, de dia inteiro.
  - O título é o tipo (ou «Ausência») e o nome da pessoa.
- **Aplicam-se os filtros da agenda:**
  - quem vê (a regra acima);
  - a pessoa («Responsável»);
  - «As minhas» / «Da minha equipa».
- O filtro por tipo de tarefa tira a fonte, como nas leads.
- Abrir uma entrada abre o pedido.

### Aviso ao marcar trabalho a quem está ausente
- **No diálogo da tarefa** (tarefas e visitas das assistências): se o responsável tem uma ausência aprovada no dia da
  marcação (ou, sem marcação, no do prazo), aparece um aviso. Não impede de gravar.
- **API:** `GET /leave/absent?userId=&from=&to=` devolve só os períodos aprovados (sem o tipo nem as observações).
  - Responde a qualquer utilizador: quem marca trabalho tem de saber quem está ausente, mas não porquê. Decisão a
    rever.

### Mapa anual
- **Botão «Exportar o mapa de AAAA»** na página: um CSV com uma linha por ausência aprovada desse ano e as colunas:
  - Pessoa; Tipo; Primeiro dia; Último dia; Dias.
- **Âmbito:** o do separador (as minhas, a minha equipa, todas). «Todas» é só da gestão.
- **Formato:** `;`, UTF-8 com BOM, CRLF (abre bem no Excel português), como os ficheiros da faturação.
  - Os valores que começam por `=`, `+`, `-` ou `@` levam um apóstrofo à frente, para o Excel não os correr como
    fórmulas.
- **API:** `GET /leave/map?year=&scope=` (`text/csv`).
- É o mapa de todas as ausências. Para o mapa legal das férias, filtra-se o tipo no Excel. Decisão a rever.

### Campos configuráveis
- O 10d2 não cria registos novos com campos.
- A política ganha uma coluna. A política é uma definição, não entra no dicionário dos campos.

### Migração
- `LeavePolicy.maxAbsentPerTeam` (inteiro, opcional, com CHECK ≥ 1).

### Validação prevista
- **Unitários:**
  - os dias que passam o limite (função pura);
  - o CSV (escapes e fórmulas);
  - a estrutura das fontes da agenda.
- **e2e:**
  - o calendário: quem vê, o tipo reservado, as pendentes, o intervalo máximo;
  - o limite ao aprovar: no limite passa, acima recusa; não se aplica à doença nem ao que a gestão regista;
  - os colegas sobrepostos no detalhe;
  - a agenda: quem vê, os filtros, o módulo desligado;
  - o endpoint dos ausentes;
  - o mapa: âmbito, reservado, escapes;
  - a política nova.
- **Prova por mutação, browser e Docker.**

### Execução do 10d2 (2026-12-29)
Feito como planeado, com estes acertos:
- **O separador «Calendário» é um mês de cada vez**: a API aceita até 62 dias, a página pede o mês. «Eu e a minha
  equipa» inclui quem lê (a lista dos pedidos «Da minha equipa» não inclui).
- **O mapa tem uma coluna «Meio dia»** («começa à tarde», «acaba ao meio-dia»); os dias levam vírgula decimal e as
  datas são DD/MM/AAAA.
- **As aprovações da mesma equipa esperam em fila** (um bloqueio por equipa na base), para duas aprovações ao mesmo
  tempo não passarem o limite. Não há teste automático desta corrida.
- **A mensagem do limite** diz o dia e quem já lá está: «A 08/01/2027 já estão ausentes Leonor Leitura e Tiago
  Técnico da mesma equipa: o limite é de 1 pessoa ausente ao mesmo tempo».
- **Validação:**
  - unitários 657/657;
  - e2e completo 823/823 (72 suites) antes dos últimos acertos; os ficheiros das férias e da agenda voltaram a correr
    depois (31/31);
  - prova por mutação 53/54: a que sobrevive tira o corte por dia dentro da fonte da agenda, que o serviço da agenda
    volta a fazer (só pesa no desempenho);
  - sem deriva entre o schema e as migrações;
  - browser: Comercial (responsável), Backoffice (gestão);
  - imagens Docker, auditoria (5 moderadas, já existentes).
- **O ensaio da migração numa cópia da base de desenvolvimento não foi feito** (como no 10d1).
- **Fica para o 10d3:** o transporte e a caducidade dos dias, o primeiro ano de trabalho, cancelar os pedidos
  pendentes na saída do colaborador.

## Pacote 10d3 — Férias: fecho do ano (plano, 2026-12-29)
O saldo continua a ser por ano, um livro de movimentos que não se altera (10d1). O fecho do ano acrescenta
movimentos: nunca muda os que lá estão.

**As regras legais não ficam fixas em código.** As fontes consultadas discordam no prazo dos dias não gozados (até 30
de abril do ano seguinte, ou caducam a 1 de janeiro). Por isso tudo é política configurável, com valores por omissão a
rever contra o Código do Trabalho e o contrato coletivo.

### Política (novos campos)
- **Máximo de dias transportados** (`carryOverMaxDays`): vazio = todos; 0 = nenhum (o que sobra caduca no fecho).
  Por omissão, vazio.
- **Prazo dos dias transportados** (`carryOverUntil`, dia e mês do ano seguinte): vazio = não caducam. Por omissão,
  30 de abril.
- **Primeiro ano de trabalho:** dias por mês completo (`firstYearDaysPerMonth`, 2) e máximo (`firstYearMaxDays`, 20).

### Fechar o ano (gestão das férias)
- **Botão «Fechar o ano AAAA»** no separador dos saldos. Só para um ano que já acabou (em Lisboa).
- **Antes de confirmar, mostra por pessoa:** o saldo, quanto transporta, quanto caduca, e quem fica por fechar.
- **Por cada pessoa com saldo positivo**, numa transação com a pessoa fechada (como os pedidos):
  - no ano fechado, «Transporte para AAAA+1» (`CARRY_OUT`, negativo) e, acima do máximo, «Caducidade» (`EXPIRE`);
  - no ano seguinte, «Transporte de AAAA» (`CARRY_IN`, positivo), com o prazo guardado no movimento.
- **Quem tem pedidos pendentes que descontam nesse ano fica por fechar** e vem na resposta: primeiro decide-se o pedido.
- **Fechar outra vez não duplica:** depois do fecho o saldo é 0. Um acerto feito depois volta a poder transportar-se,
  sem passar o máximo (conta o que já se transportou).
- **Um saldo negativo não se transporta:** fica no ano, à vista. Decisão a rever.

### Caducidade dos dias transportados
- **Os dias transportados gastam-se primeiro:** um gozo que começa até ao prazo come-os antes dos dias do ano.
- **Tarefa agendada nova, `leave.expire`** (todos os dias, módulo `ferias`):
  - para cada transporte com o prazo passado e ainda por tratar, lança uma «Caducidade» com o que ficou por gozar;
  - liga-a ao transporte (um índice único: nunca caduca duas vezes).
- **Ao pedir e ao aprovar**, um pedido que começa depois do prazo não conta com os dias transportados que vão
  caducar até lá. A mensagem diz quantos caducam e quando.

### Primeiro ano de trabalho
- **Data de admissão** (`User.hiredOn`, opcional): a gestão das férias preenche-a no diálogo «Atribuir os dias».
- **O diálogo propõe os dias:**
  - a quem entrou nesse ano, os dias por mês completo até ao fim do ano, sem passar o máximo (entrou a 1 de março:
    10 meses, 20 dias; a 15 de março: 9 meses, 18 dias);
  - a quem entrou depois desse ano, 0;
  - aos outros, os da política.
  - Os dias continuam editáveis.
- **Fica fora** a regra de só gozar ao fim de 6 meses e o limite de 30 dias no ano seguinte. Decisão a rever.

### Saída do colaborador (10c1)
- Na saída, **os pedidos pendentes da pessoa e os aprovados que ainda não começaram são cancelados** (os aprovados
  devolvem os dias).
- Os que já começaram ficam.
- A pré-visualização mostra quantos são; a auditoria guarda a contagem. Sem notificações.

### Dados pessoais
- **A exportação do colaborador leva a data de admissão.** A anonimização mantém-na: é um registo laboral, como os
  movimentos.
- **A ligação nova** (`LeaveLedgerEntry.sourceId`) não é uma referência a utilizadores.

### Campos configuráveis
- O 10d3 não cria registos novos com campos.
- A data de admissão não entra no dicionário dos campos: é dos utilizadores, que não têm campos configuráveis.

### Saldos
- **A lista dos saldos ganha** o transportado (entrou e saiu), o que caducou, e o que vai caducar com a data.
- **Os movimentos novos** aparecem no diálogo dos movimentos: «Transporte de 2026», «Transporte para 2028»,
  «Caducidade».

### Migração
- **`LeaveLedgerKind`:** os tipos `CARRY_IN`, `CARRY_OUT` e `EXPIRE`.
- **`LeaveLedgerEntry`:** as colunas `expiresOn` (só nos `CARRY_IN`) e `sourceId`, com um índice único em `sourceId`.
- **`LeavePolicy`:** os quatro campos, com CHECKs.
- **`User.hiredOn`.**
- **O CHECK dos movimentos é atualizado:**
  - os sinais por tipo;
  - `expiresOn` só nos transportes que entram;
  - `sourceId` só nas caducidades.

### Validação prevista
- **Unitários:**
  - os dias do primeiro ano;
  - os transportes que caducam (os gozos primeiro, a ordem dos prazos, o saldo como teto);
  - a estrutura das tarefas.
- **e2e:**
  - a política nova;
  - o fecho (a pré-visualização, o transporte, o máximo, os pendentes, o ano que ainda não acabou, fechar duas vezes,
    o acerto depois);
  - a caducidade pela tarefa (os gozos antes do prazo, uma vez só);
  - pedir depois do prazo;
  - o primeiro ano no diálogo;
  - a saída do colaborador;
  - a exportação.
- **Prova por mutação, browser e Docker.**

### Execução do 10d3 (2026-12-29)
Feito como planeado, com estes acertos:
- **A tarefa `leave.expire`** corre todos os dias às 4:30. Um transporte todo gozado não lança nada; volta a ver-se no
  dia seguinte (é barato).
- **O saldo é o teto da caducidade** também entre dois transportes do mesmo ano (um segundo fecho depois de um
  acerto): o que caducou no primeiro já conta para o segundo.
- **As ausências que não descontam** (formação, doença) não comem os dias transportados, nem os pedidos pendentes
  desses tipos deixam uma pessoa por fechar.
- **Na lista dos saldos**, a coluna «Transporte» mostra o saldo do que entrou e saiu (+ do ano anterior, − para o
  seguinte); por baixo do saldo, «N caducam a DD/MM/AAAA».
- **Nas Configurações**, o prazo escreve-se DD/MM (guarda-se MM-DD).
- **Validação:**
  - unitários 665/665;
  - e2e completo 830/830 (73 suites), depois o ficheiro do fecho com mais um teste e os das férias (28/28) depois dos
    últimos acertos;
  - prova por mutação 51/55: as 4 que sobrevivem são equivalentes (a ordem em que se percorrem os gozos não muda o
    resultado — confirmado com 200 000 casos ao acaso; o próprio pedido nunca come os transportes que caducam antes
    dele; duas são só o filtro da consulta, que o serviço volta a fazer);
  - sem deriva entre o schema e as migrações;
  - browser: Backoffice (fechar 2025, saldos de 2026), Administrador (tarefa da caducidade, atribuir os dias com a
    admissão, saída do colaborador, configurações), Técnico (pedido depois do prazo, movimentos);
  - imagens Docker, auditoria (5 moderadas, já existentes).
- **O ensaio da migração numa cópia da base de desenvolvimento não foi feito** (como no 10d1 e no 10d2).

---

## Pacote 10e1 — Ponto: registos e correções (plano, 2026-12-29)

O 10e fica dividido em três, como o 10d:
- **10e1:** o que cada pessoa regista, os esquecimentos e as correções, e quem vê o quê;
- **10e2:** os horários, o saldo de horas, as férias e os feriados no mapa, e o mapa mensal exportável;
- **10e3:** o quiosque partilhado com PIN.

> **Aviso legal.** O registo dos tempos de trabalho é uma obrigação do empregador e um dado pessoal do colaborador.
> O desenho segue a decisão M3:
> - sem biometria, sem localização, sem fotografias e sem monitorização;
> - a hora é sempre a do servidor;
> - nada se apaga.
>
> O prazo de conservação e o desenho final validam-se com um jurista antes de produção.

### Módulo e permissões
- **O módulo:**
  - `ponto` — «Marcação de ponto»;
  - opcional e **desligado por omissão**: guarda dados pessoais dos colaboradores.
- **A primeira área restrita (privacidade acima do papel, §3.2):**
  - `timeclock` — «Ponto: gestão»;
  - deixa ver os registos de todos, decidir as correções de qualquer pessoa, corrigir diretamente em nome de outra
    pessoa e configurar o ponto;
  - por omissão só o Backoffice. **O Administrador não a tem por omissão** (decisão a rever);
  - o Administrador pode dar-se a área em Configurações › Permissões. Fica na auditoria, como qualquer alteração de
    permissões;
  - as áreas passam a poder ser marcadas `restricted`. Nessas áreas o Administrador não entra por regra: a sua
    caixa na matriz desbloqueia-se, e é desligada por omissão.
- **Registar o próprio ponto e pedir correções é de todos os papéis,** incluindo Leitura apenas: são dados da própria
  pessoa (`@OwnDataWrite`, como nas férias).

### Modelo
- **`TimeClockEntry`** (o registo):
  - a pessoa, o tipo e a hora (UTC, sempre a do servidor);
  - a origem: `WEB` (o próprio), `CORRECTION` (uma correção aprovada) ou `SYSTEM` (as saídas por registar);
  - quem registou e a correção que o criou;
  - os tipos:
    - `IN` (entrada);
    - `BREAK_START` e `BREAK_END` (pausa e regresso);
    - `OUT` (saída);
    - `MISSING_OUT` (saída por registar: marca um turno esquecido, sem hora de saída);
  - **nunca se altera nem se apaga** (trigger na base de dados, como os movimentos das férias);
  - **CHECK:**
    - a origem `CORRECTION` tem a correção, e as outras não a têm;
    - `MISSING_OUT` é sempre da origem `SYSTEM`, e a origem `SYSTEM` só regista `MISSING_OUT`.
- **`TimeClockCorrection`** (a correção):
  - a pessoa;
  - o registo que substitui (opcional);
  - o tipo e a hora novos (opcionais, os dois ou nenhum);
  - o motivo (obrigatório);
  - o estado: pendente, aprovada, recusada ou cancelada;
  - quem pediu, quem decidiu (e quando, com a nota), e quando foi cancelada;
  - **três formas:**
    - **acrescentar** um registo em falta: só o tipo e a hora novos;
    - **mudar** um registo (a hora ou o tipo), ou **indicar a saída** de um turno esquecido: o registo e o tipo e a
      hora novos;
    - **tirar** um registo feito por engano: só o registo;
  - **CHECK:**
    - tem um registo a substituir ou um tipo novo;
    - o tipo novo nunca é `MISSING_OUT`;
  - **índice único parcial:** um registo tem no máximo uma correção pendente ou aprovada.
- **Os registos que contam** são os que nenhuma correção aprovada substituiu. Aprovar cria o registo novo (origem
  `CORRECTION`), e o original fica, marcado como substituído.
- **`TimeClockPolicy`** (uma linha):
  - **`maxShiftHours`** (por omissão 16; de 4 a 24): um turno aberto há mais tempo é um esquecimento;
  - **`correctionMaxDays`** (por omissão 31; vazio = sem limite): até quantos dias para trás a própria pessoa pede
    correções. A hierarquia e a área `timeclock` não têm limite.

### A sequência (regras puras)
- **Os estados:**
  - fora → `IN` → a trabalhar;
  - a trabalhar → `BREAK_START` → em pausa;
  - em pausa → `BREAK_END` → a trabalhar;
  - a trabalhar ou em pausa → `OUT` (ou `MISSING_OUT`) → fora.
- **Qualquer outra passagem é recusada,** com uma mensagem que diz o estado (ex.: «Já tens uma entrada às 08:58»).
- **Dois registos da mesma pessoa no mesmo minuto** recusam-se.
- **O dia de um turno** é o dia em Lisboa da entrada: um turno da noite conta no dia em que começou.
- **Um turno com saída** não passa de `maxShiftHours`.

### Registar (o próprio)
- `POST /timeclock/punch` com o tipo; a hora é a do servidor.
- **Fecha a linha da pessoa** (`SELECT … FOR UPDATE`): dois toques ao mesmo tempo não passam os dois.
- **Um turno aberto há mais de `maxShiftHours` é um esquecimento:**
  - uma `IN` marca primeiro a saída por registar desse turno (`MISSING_OUT`) e depois entra;
  - a marca fica no fim do tempo máximo do turno, ou logo a seguir ao último registo dele: é só uma marca, não uma
    hora de saída (não conta tempo);
  - as outras recusam-se: «O turno de DD/MM ficou sem saída: pede uma correção».

### Saídas esquecidas (tarefa agendada)
- **`timeclock.close-forgotten`:** de hora a hora (aos 10 minutos).
- **O que faz:**
  - marca `MISSING_OUT` nos turnos abertos há mais de `maxShiftHours` (com a mesma hora da marca);
  - **nunca inventa uma hora de saída;**
  - avisa a pessoa (notificação).
- **Resumo:**
  - «N saída(s) por registar»;
  - sem nada a marcar: «Nada a marcar» (passagem sem trabalho, sem registo).

### Os dias (o que se mostra)
- **Por dia** (o dia da entrada):
  - a primeira entrada e a última saída;
  - o tempo trabalhado e as pausas;
  - os registos, incluindo os substituídos (riscados, com a correção);
  - o estado:
    - completo;
    - em curso (conta até agora);
    - com saída por registar;
    - com correções pendentes.
- **Um troço que acaba numa saída por registar não conta** (a hora não se sabe) até alguém a corrigir.
- **Os períodos:** no máximo 62 dias por pedido.

### Correções
- **Pedir:**
  - quem: a própria pessoa (dentro de `correctionMaxDays`, nunca para o futuro);
  - a hora nova escreve-se em hora de Lisboa:
    - uma hora que não existe na mudança da hora (ex.: 01:30 do último domingo de março) recusa-se;
    - uma hora que existe duas vezes (o último domingo de outubro) é a primeira (a de verão);
  - **a sequência que ficaria tem de ser válida** (as mesmas regras). Também se valida outra vez ao aprovar: entretanto
    pode ter mudado;
  - uma saída por registar só se corrige com a hora da saída (não se tira);
  - fica pendente e avisa quem decide.
- **Quem decide:**
  - quem está acima na hierarquia (direto ou indireto) e quem tem a área `timeclock`;
  - **nunca o próprio, e o Administrador só se tiver a área** (privacidade acima do papel);
  - sem ninguém que possa decidir, a correção fica pendente. A página avisa: «Ninguém pode decidir as tuas correções:
    o Administrador tem de dar a área «Ponto: gestão» a alguém». **Não se aprova sozinha,** ao contrário das férias:
    seria a própria pessoa a mexer no seu registo. Decisão a rever.
- **Quem é avisado:**
  - o responsável direto, se estiver ativo;
  - senão, quem tem a área `timeclock` (ativos, sem o próprio).
- **Aprovar:**
  - volta a validar;
  - cria o registo novo (se houver) e substitui o antigo (se houver).
- **Recusar** pede uma nota.
- **Cancelar:** quem pediu, enquanto estiver pendente.
- **Corrigir em nome de outra pessoa** (quem pode decidir as correções dela):
  - fica logo aprovada;
  - avisa a pessoa.
- **Na auditoria:** `timeclock.correction_applied` sempre que uma correção passa a contar (aprovada ou direta), com a
  pessoa e a forma.

### Quem vê o quê
- **Cada pessoa:** os seus registos e correções.
- **Quem tem pessoas abaixo:** os da equipa (diretos e indiretos).
- **Quem tem a área `timeclock`:** os de todos.
- **O Administrador:** como qualquer outra pessoa (os seus e os da sua equipa), salvo se se der a área.
- **Uma correção que não se vê dá 404.**
- **Ver os registos de outra pessoa fica na auditoria** (`timeclock.viewed`, com a pessoa e o período):
  - no máximo uma vez por pessoa vista, por quem vê e por dia;
  - pedir uma correção, ou decidi-la, não conta como leitura detalhada.

### Notificações (catálogo da 10a)
- **`TIMECLOCK_CORRECTION_REQUESTED`** — «Correções do ponto da minha equipa»: uma correção pedida para decidir.
- **`TIMECLOCK_CORRECTION_DECIDED`** — «As minhas correções do ponto»: outra pessoa aprovou ou recusou uma correção
  minha, ou corrigiu o meu ponto.
- **`TIMECLOCK_MISSING_OUT`** — «Saídas por registar»: o meu turno ficou sem saída.
- **As ligações:** `/ponto?correcao=<id>` e `/ponto?dia=<AAAA-MM-DD>`.

### Campos configuráveis (Fase F)
- **No dicionário dos campos:** a correção (`TIMECLOCK_CORRECTION`), com o motivo e a nota da decisão. As regras dos
  campos aplicam-se nas gravações.
- **Campos personalizados nas correções:**
  - escreve quem pediu, enquanto estiver pendente, e quem tem a área `timeclock`;
  - leem as mesmas pessoas que veem a correção.

### Dados pessoais (10c)
- **Referências a utilizadores:**
  - a pessoa do registo e da correção: `SELF`;
  - quem registou, pediu e decidiu: `AUTHOR`.
- **Exportação de um colaborador:** leva os registos e as correções.
- **Anonimização:**
  - os registos e as correções ficam, com o nome anónimo: são registos laborais com prazo legal próprio;
  - por isso também ficam fora dos prazos de conservação do 10c2.
- **Na saída de um colaborador:**
  - as correções pendentes dele ficam: são sobre o passado e ainda se decidem;
  - um turno aberto fecha-se pela tarefa agendada, como qualquer outro.

### API (módulo `ponto`)
- **O próprio:**
  - `GET /timeclock/status`: o estado, desde quando, o trabalhado hoje e o que pode registar a seguir;
  - `POST /timeclock/punch`.
- **Os dias e as pessoas:**
  - `GET /timeclock/days?userId=&from=&to=`;
  - `GET /timeclock/people`: as pessoas que quem lê pode ver.
- **Correções:**
  - `GET /timeclock/corrections`: `scope=mine|team|all`, `status`, `userId` e o cursor;
  - `GET /timeclock/corrections/to-decide`;
  - `GET /timeclock/corrections/:id`;
  - `POST /timeclock/corrections`;
  - `POST /timeclock/corrections/:id/approve`, `/reject` e `/cancel`.
- **Configuração** (área `timeclock`): `GET` e `PUT /timeclock/policy`.

### Interface
- **Menu «Ponto»:**
  - **«O meu ponto»:**
    - o estado (fora / a trabalhar desde HH:MM / em pausa desde HH:MM), o trabalhado hoje e os botões do que se pode
      registar a seguir;
    - os dias do mês: entrada, saída, pausas, trabalhado e estado; ao abrir um dia, os registos;
    - «Pedir correção» num registo (mudar, tirar, indicar a saída) e num dia (acrescentar);
    - as minhas correções;
  - **«Equipa»** (só para quem tem equipa ou a área):
    - primeiro, as correções que a pessoa pode decidir, com «Aprovar» e «Recusar» (com nota);
    - depois, uma pessoa e o mês (com o aviso de que a consulta fica registada) e as correções com filtros;
    - «Corrigir» em nome da pessoa.
- **Configurações › Ponto** (área `timeclock`): a política.
- **Configurações › Permissões:**
  - a área restrita mostra «Restrita»;
  - a caixa do Administrador desbloqueia-se nessa área.

### Fora do 10e1
- **Para o 10e2:**
  - os horários, as tolerâncias e o saldo de horas;
  - as férias, as ausências e os feriados no mapa;
  - o mapa mensal exportável (CSV).
- **Para o 10e3:** o quiosque com PIN.
- **Fora da v1:** a localização no registo (desligada até haver validação jurídica) e o processamento salarial.

### Migração
- **Tabelas novas:**
  - `TimeClockPolicy` (com a linha por omissão);
  - `TimeClockEntry` (com o trigger que impede alterar e apagar);
  - `TimeClockCorrection`.
- **Enumerações, CHECK e índices únicos parciais.**
- Nada muda nas tabelas existentes.

### Validação prevista
- **Unitários:**
  - a sequência (todas as passagens, o mesmo minuto, o turno longo);
  - os dias (pausas, turno da noite, em curso, saída por registar, substituídos);
  - aplicar uma correção à sequência;
  - a hora de Lisboa (a mudança da hora nos dois sentidos);
  - quem decide e quem é avisado;
  - a área restrita (o Administrador fora por omissão, a caixa desbloqueada);
  - o catálogo das notificações, das tarefas, das referências a utilizadores e a cobertura dos controllers.
- **e2e:**
  - registar (a sequência, os toques ao mesmo tempo, o turno esquecido na entrada seguinte);
  - a tarefa agendada;
  - as três formas de correção (pedir, aprovar, recusar, cancelar, validar outra vez ao aprovar, o limite de dias);
  - quem decide (o responsável, a área, o Administrador sem a área recusado, o próprio recusado);
  - corrigir em nome de outra pessoa;
  - quem vê (o próprio, a equipa, a área, o Administrador sem a área, o 404) e a auditoria das leituras (uma por
    dia);
  - os campos personalizados e as regras;
  - as notificações;
  - o módulo desligado (404);
  - a exportação do colaborador;
  - o trigger, os CHECK e os índices únicos.
- **Prova por mutação, browser e Docker.**

### Execução do 10e1 (2026-12-29)
Feito como planeado, com estes acertos:
- **A página** tem três separadores: «O meu ponto», «A minha equipa» (ou «As pessoas», para quem tem a área; só aparece
  a quem vê outras pessoas) e «Correções» (as minhas, as da equipa e, com a área, todas). As correções a decidir ficam
  num quadro acima dos separadores, à vista em qualquer um.
- **O limite de dias para trás verifica-se antes da sequência:** quem pede uma correção antiga recebe a mensagem do
  limite, e não um erro de sequência. Conta o dia novo e o dia do registo corrigido.
- **A descrição de uma correção** à saída por registar não mostra a hora da marca (não é uma hora de saída).
- **Ler a política** (duas regras, sem dados pessoais) é de todos; alterá-la é da área.
- **Um turno esquecido ainda por marcar** (a tarefa corre de hora a hora) conta como «em curso» até ser marcado; o
  aviso no estado diz que passou do tempo máximo.
- **Validação:**
  - unitários 676/676;
  - e2e completo 845/846 (74 suites): o que falhou era a lista das áreas por omissão do Backoffice, que não tinha a
    área nova; atualizada, o ficheiro das permissões passou (8/8);
  - prova por mutação 78/79: a que sobrevive é equivalente (a tarefa só marca turnos esquecidos; sem essa
    verificação a marca ficaria no futuro e já não se grava). Três que sobreviviam na primeira passagem ganharam
    testes: o fecho da linha da pessoa (provado com uma transação que a segura), um registo tirado deixar de contar
    no estado, e a saída por registar não se registar à mão;
  - sem deriva entre o schema e as migrações;
  - browser: Técnico (os dias, a saída por registar, pedir a correção), Comercial com equipa (o turno esquecido,
    aprovar, os dias da equipa com o registo substituído riscado), Administrador sem a área (só a sua cadeia, sem
    Configurações › Ponto, a caixa «Restrita» desbloqueada nas permissões), Backoffice (a política com os limites,
    recusar com nota, corrigir em nome da pessoa, o aviso de que ninguém decide as suas correções);
  - imagens Docker, auditoria (5 moderadas, já existentes).
- **O ensaio da migração numa cópia da base de desenvolvimento não foi feito** (como no 10d1, 10d2 e 10d3).

---

## Pacote 10e2 — Ponto: horários e mapa mensal (plano, 2026-12-29)

Assenta no 10e1 (os registos e as correções) e no 10d (os feriados e as ausências). O saldo de horas é uma **conta
derivada** dos registos, nunca guardada: o registo legal continua a ser o dos registos do 10e1.

### Horários (configuração, área `timeclock`)
- **`TimeClockSchedule`** (um horário):
  - o nome (único), o tipo e a tolerância (minutos, de 0 a 60; 5 por omissão);
  - ativo ou desativado (um desativado não se atribui; os já atribuídos continuam a valer);
  - **os tipos:**
    - **fixo:** por dia da semana, a hora de entrada, a hora de saída e a pausa (minutos); o previsto é a diferença
      menos a pausa. Sem turnos que passem a meia-noite (fica para depois);
    - **flexível:** por dia da semana, só as horas previstas;
    - **isenção de horário:** sem previsto e sem saldo (regista-se na mesma).
- **`TimeClockScheduleDay`:** um dia da semana de um horário (1 = segunda … 7 = domingo; único por horário). Um dia que
  não está no horário é de descanso. CHECK: entrada e saída as duas ou nenhuma, a saída depois da entrada, o previsto
  entre 1 minuto e 24 horas, a pausa não negativa.
- **Os dias de um horário fixam-se quando é atribuído pela primeira vez:** mudar um horário em uso mudaria o saldo
  passado de todas as pessoas. Para mudar, cria-se outro e atribui-se a partir de uma data. O nome, a tolerância
  e o estado ativo mudam sempre. A tolerância também mexe no saldo passado, mas só no arredondamento de cada dia.
  Decisão a rever.
- **Os horários são configuração** (como os tipos de ausência): ficam fora do dicionário dos campos e sem campos
  personalizados.

### Atribuir horários
- **`TimeClockScheduleAssignment`:** a pessoa, o horário e a data a partir da qual vale. Único por pessoa e data.
  - O horário de um dia é o da atribuição mais recente até esse dia.
  - Antes da primeira atribuição não há previsto: o ponto regista-se, mas não há saldo nem «sem registo». Assim, quem
    entra a meio do mês começa a contar no dia em que o horário lhe é atribuído.
- **Tirar uma atribuição** (um engano) é possível, a qualquer data. Fica na auditoria, tal como atribuir.

### O dia (regras puras)
- **O previsto:**
  - o do dia da semana no horário, ou 0 num dia de descanso;
  - 0 num feriado (nacional ou da empresa);
  - 0 num dia de ausência aprovada, de qualquer tipo; metade num meio dia (arredondado ao minuto). Decisão a rever:
    uma formação fora conta como ausência, não como trabalho;
  - sem horário, ou com isenção de horário: não há previsto.
- **Os feriados e as ausências só entram com o módulo das férias ligado.** Desligado, um feriado é um dia como os
  outros.
- **O saldo do dia** = trabalhado − previsto, só nos dias que já acabaram em Lisboa:
  - dentro da tolerância (para mais ou para menos) conta 0;
  - um dia com uma saída por registar não tem saldo (o trabalhado não se sabe), e fica marcado;
  - um dia de trabalho sem registos e sem ausência fica marcado «sem registo», com o saldo negativo do previsto;
  - trabalhar num feriado ou num dia de descanso dá saldo positivo.
- **Atraso e saída antecipada** (só no horário fixo, num dia inteiro de trabalho): a primeira entrada depois da hora
  mais a tolerância e a última saída antes da hora menos a tolerância ficam marcadas, com os minutos. Não mexem no saldo
  (o trabalhado já os conta).
- **Os dias do mapa:** os que têm registos, os de trabalho previsto, os feriados e as ausências, até hoje. Os de
  descanso sem nada não aparecem.
- **As somas:** por semana (segunda a domingo) e por mês, com o previsto, o trabalhado e o saldo. Os dias sem saldo
  não somam.
- **Sem banco de horas acumulado** entre meses: o regime legal pede acordo e regras próprias. Fica para depois.

### O que se mostra
- **Os dias** (`GET /timeclock/days`, como no 10e1) passam a trazer, por dia:
  - o horário, o previsto e o saldo;
  - as ocorrências: feriado, ausência (o tipo, ou «Ausência» nos reservados para quem não é a própria pessoa nem tem a
    área), sem registo, saída por registar, atraso e saída antecipada.
  O total do mês passa a ter o previsto e o saldo.
- **O resumo do mês** (`GET /timeclock/summary?month=&search=&cursor=`): uma linha por pessoa visível (a própria,
  a equipa, ou todas com a área), com o horário, o previsto, o trabalhado, o saldo, os dias sem registo e as saídas
  por registar. Paginado e com pesquisa.
- **Quem vê:** as mesmas regras do 10e1. O Administrador sem a área vê só a sua cadeia.

### Mapas exportáveis (CSV, como o mapa das férias)
- **`GET /timeclock/map.csv?userId=&month=`:** o mapa de uma pessoa, um dia por linha: dia, dia da semana, horário,
  entrada, saída, pausas, trabalhado, previsto, saldo e ocorrências.
- **`GET /timeclock/summary.csv?month=`:** o resumo de todas as pessoas visíveis.
- **Fora:** o PDF.

### Auditoria
- Ler o resumo do mês: `timeclock.summary_viewed` (com o mês), no máximo uma vez por dia por quem lê e por mês.
- Exportar: `timeclock.exported`, sempre (o mapa de outra pessoa, ou o resumo, com o número de pessoas). Exportar o
  próprio mapa não se regista.
- Os horários: `timeclock.schedule_saved`, `timeclock.schedule_assigned` e `timeclock.schedule_unassigned`.

### Dados pessoais (10c)
- **Referências a utilizadores:** a pessoa da atribuição é `SELF`, quem atribuiu é `AUTHOR`.
- **Exportação do colaborador:** leva as atribuições de horário.
- **Anonimização:** as atribuições ficam, como os registos.

### API (módulo `ponto`)
- **Horários** (área `timeclock`):
  - `GET /timeclock/schedules`, `POST /timeclock/schedules` e `PUT /timeclock/schedules/:id`;
  - `GET /timeclock/schedule-people?search=&cursor=`: as pessoas ativas com o horário de hoje;
  - `GET /timeclock/schedule-assignments?userId=`: o histórico de uma pessoa;
  - `POST /timeclock/schedule-assignments` e `DELETE /timeclock/schedule-assignments/:id`.
- **O mapa:** `GET /timeclock/summary`, `GET /timeclock/summary.csv` e `GET /timeclock/map.csv`.

### Interface
- **Configurações › Ponto:**
  - **«Horários»:** a lista e o diálogo (nome, tipo, tolerância, e os sete dias com entrada, saída e pausa, ou as
    horas); os dias ficam só de leitura num horário em uso;
  - **«Horários das pessoas»:** a lista das pessoas (com pesquisa) e o horário de hoje; «Atribuir» (o horário e a data)
    e o histórico, com «Tirar».
- **A página «Ponto»:**
  - **os dias do mês:** as colunas «Previsto» e «Saldo», as ocorrências no estado e uma linha com a soma de cada semana;
  - **o cabeçalho do mês:** o previsto, o trabalhado e o saldo, e «Exportar (CSV)»;
  - **o separador da equipa:** o resumo do mês (com pesquisa, «Mais» e «Exportar (CSV)»); escolher uma pessoa abre os
    seus dias.

### Fora do 10e2
- Os turnos que passam a meia-noite no horário fixo.
- O banco de horas acumulado e as horas extraordinárias com as suas regras legais.
- O PDF.
- Notificações de «sem registo».
- **Para o 10e3:** o quiosque com PIN.

### Migração
- **Tabelas novas:** `TimeClockSchedule` (com o enum do tipo), `TimeClockScheduleDay` e
  `TimeClockScheduleAssignment`, com os CHECK e os índices únicos.
- Nada muda nas tabelas existentes.

### Validação prevista
- **Unitários:**
  - o previsto (horário fixo e flexível, isenção, descanso, feriado, ausência inteira e meio dia, antes da primeira
    atribuição, mudança de horário a meio do mês);
  - o saldo (a tolerância nos dois sentidos, sem registo, saída por registar, hoje sem saldo, trabalho num feriado);
  - o atraso e a saída antecipada;
  - as somas da semana e do mês;
  - o CSV.
- **e2e:**
  - os horários (criar, os dias fixos depois de atribuído, desativado não se atribui, só a área);
  - as atribuições (a data, tirar, a auditoria);
  - os dias com o previsto e o saldo, com e sem o módulo das férias;
  - a ausência reservada vista por outra pessoa;
  - o resumo (quem vê, a paginação, a pesquisa, a auditoria de uma vez por dia);
  - os CSV (quem pode, a auditoria);
  - a exportação do colaborador;
  - os CHECK.
- **Prova por mutação** nas regras e no serviço; browser; Docker; auditoria das dependências.

### Execução do 10e2

- **Feito como planeado.** Os horários (fixo, flexível, isenção), as atribuições a partir de uma data, o previsto e o
  saldo de cada dia (regras puras em `timeclock-plan.ts`), as somas da semana e do mês, o resumo do mês da equipa, os
  mapas em CSV (de uma pessoa e o resumo) e a auditoria de leitura e exportação.
- **Ajustes durante a execução:**
  - no CSV o saldo vai em minutos (um número): o texto com sinal («+1:05») seria tratado como fórmula e levaria um
    apóstrofo;
  - o dia de hoje sem registos mostra «—» (não «Completo») e não conta como «sem registo»;
  - as somas do mês só contam o saldo dos dias que o têm (hoje e as saídas por registar ficam de fora); o previsto
    mostrado é o do mês até hoje.
- **Validação:**
  - unitários 685/685; e2e 851/851 (5 testes novos dos horários e do mapa); a base de testes igual ao schema;
  - prova por mutação: 72 de 75 apanhadas. As 3 que sobrevivem são equivalentes: o feriado já tira a ausência no
    `else if`; o horário flexível não tem hora de entrada (não há atraso a calcular); mudar o tipo de um horário muda
    sempre os dias (cada tipo pede dias diferentes);
  - browser (técnico, comercial com equipa, backoffice com a área, leitura apenas): o mês com o previsto, o saldo, as
    semanas e as ocorrências; a ausência reservada como «Ausência» para o responsável; o resumo da equipa; os CSV; criar
    e editar horários (os dias fixos depois de atribuído); atribuir, a data repetida e tirar;
  - Docker; auditoria das dependências (5 moderadas, já existentes).
- **Por fazer:** o ensaio da migração numa cópia da base de desenvolvimento (não autorizado nesta sessão, como no 10d e
  no 10e1).

---

## Pacote 10e3 — Ponto: quiosque com PIN (plano, 2026-12-30)

Um computador ou tablet partilhado na loja, onde cada pessoa regista o ponto com o seu PIN sem iniciar sessão. Segue
a decisão M3:
- sem biometria, sem localização e sem fotografias;
- a hora é sempre a do servidor;
- os registos do quiosque são registos como os outros: nunca se alteram nem se apagam, e têm a origem «Quiosque».

### O quiosque (o dispositivo)
- **`TimeClockKiosk`:**
  - o nome (único, sem distinguir maiúsculas), se está ativo, quem o criou e quando foi usado pela última vez;
  - **as pessoas que o podem usar** (`TimeClockKioskMember`). O ecrã do quiosque só mostra os nomes delas, e não a
    lista de todos os colaboradores;
  - **o código do dispositivo:**
    - 32 bytes aleatórios, mostrado **uma única vez** (ao criar o quiosque ou ao pedir um código novo);
    - guarda-se só o resumo (SHA-256). O código tem entropia que chegue para não precisar de um hash lento;
  - **nunca se apaga,** porque os registos apontam para ele: desativa-se. Um código novo faz o antigo deixar de
    funcionar.
- **Ativar um dispositivo:**
  - quem tem a área `timeclock` abre no dispositivo a ligação `/quiosque#codigo=…`;
  - a página guarda o código no próprio dispositivo e tira-o do endereço;
  - depois, o código vai em cada pedido, no cabeçalho `X-Kiosk-Token`;
  - o código vai no fragmento (`#`) porque o navegador não o envia ao servidor, e por isso não fica nos registos dos
    pedidos.
- **Configurar o quiosque é da área restrita `timeclock`:**
  - criar, mudar o nome e as pessoas, desativar e pedir um código novo;
  - tudo fica na auditoria.

### O PIN (de cada pessoa)
- **`TimeClockPin`,** com uma linha por pessoa:
  - o resumo do PIN (bcrypt, como as passwords) e quando foi definido;
  - as tentativas erradas seguidas, o bloqueio temporário e o bloqueio até desbloquear.
- **Só a própria pessoa define o PIN,** em «O meu ponto», com a password da conta (como quando muda a password). Quem
  tem a área não o pode definir: se soubesse o PIN de alguém, podia registar por essa pessoa.
- **O formato:**
  - de 4 a 8 algarismos;
  - não pode ter os algarismos todos iguais (1111) nem ser uma sequência (1234, 9876).
- **Tentativas erradas** (regras puras):
  - à 5.ª tentativa errada seguida, o PIN fica bloqueado 15 minutos;
  - à 10.ª seguida, sem nenhuma certa pelo meio, fica bloqueado até a pessoa definir outro ou a gestão o desbloquear;
  - um PIN certo põe as tentativas a zero.
- **As tentativas contam-se uma de cada vez:** a linha do PIN fecha-se (`FOR UPDATE`) antes de comparar. Assim, vários
  pedidos ao mesmo tempo não passam do limite.
- **Os números ficam fixos no código** (5 tentativas, 15 minutos, 10 tentativas). Decisão a rever: passam para a
  política se for preciso.
- **Avisos:**
  - em cada bloqueio, a pessoa recebe a notificação `TIMECLOCK_PIN_LOCKED` («PIN do ponto bloqueado»). Chega na
    aplicação; por email só se a pessoa o ligar nas preferências, como as outras (decisão da 10a);
  - no bloqueio até desbloquear, também recebe quem tem a área.
- **A gestão** (área `timeclock`):
  - vê quem tem PIN e o estado de cada um;
  - pode desbloquear um PIN (põe as tentativas a zero) ou tirá-lo.

  A própria pessoa também pode tirar o seu.

### O ecrã do quiosque (`/quiosque`, sem sessão)
- **O cabeçalho:** o nome do quiosque e a hora (o relógio acerta-se pelo servidor).
- **Escolher a pessoa:** as pessoas do quiosque que estão ativas e têm PIN, com pesquisa.
- **O PIN:** um teclado no ecrã, que também aceita o teclado físico. Os algarismos não se mostram.
- **O estado da pessoa:**
  - só o mínimo: o nome, «fora», «a trabalhar desde HH:MM» ou «em pausa desde HH:MM», e o trabalhado hoje;
  - os botões do que a pessoa pode registar a seguir, com as mesmas regras do 10e1 (incluindo o turno esquecido);
  - o histórico, os saldos e as correções não aparecem aqui: ficam em «O meu ponto», com sessão.
- **Depois de registar:** aparece «Entrada registada às 08:58». O ecrã volta à lista ao fim de 5 segundos, ou ao fim de
  30 segundos sem nada.
- **O PIN não fica guardado:** fica só na memória da página enquanto o estado está à vista, e vai outra vez com o
  registo (cada pedido confirma o PIN).

### API
- **Quiosque.** O `KioskGuard` confirma o código do dispositivo; depois, o módulo `ponto` tem de estar ligado (senão
  404).
  - **As rotas:**
    - `GET /kiosk`: o nome e a hora do servidor;
    - `GET /kiosk/people?search=&cursor=`: as pessoas do quiosque que estão ativas e têm PIN;
    - `POST /kiosk/identify` `{ userId, pin }`: o estado da pessoa;
    - `POST /kiosk/punch` `{ userId, pin, kind }`: regista com a hora do servidor e devolve o estado.
  - **As respostas:**
    - código errado ou quiosque desativado: 401;
    - PIN errado: 403;
    - PIN bloqueado: 423, com a hora do fim do bloqueio ou «pede para o desbloquear»;
    - pessoa que não é do quiosque, que não tem PIN ou que está desativada: 404.
  - **Limite:** no máximo 30 pedidos por minuto e por endereço em `identify` e `punch`, além do bloqueio por pessoa.
- **O próprio** (módulo `ponto`, todos os papéis):
  - `GET /timeclock/pin`: se tem PIN, desde quando, o estado e os quiosques ativos onde está;
  - `PUT /timeclock/pin` `{ password, pin }`: define ou muda o PIN (no máximo 5 por minuto, como a password);
  - `DELETE /timeclock/pin`.
- **A gestão** (área `timeclock`; o serviço confirma a área também nas leituras):
  - `GET` e `POST /timeclock/kiosks`;
  - `PUT /timeclock/kiosks/:id`;
  - `POST /timeclock/kiosks/:id/token`: um código novo;
  - `GET /timeclock/pins?search=&cursor=`: as pessoas e o estado do PIN de cada uma;
  - `POST /timeclock/pins/:userId/unlock`;
  - `DELETE /timeclock/pins/:userId`.

### Os registos
- **A origem nova é `KIOSK`,** com o quiosque (`kioskId`). Quem registou é a própria pessoa.
- **CHECK:** a origem `KIOSK` tem o quiosque, e as outras origens não o têm.
- **Nos dias** (do próprio, da equipa e da área), o registo mostra «no quiosque Loja».
- **A exportação do colaborador** leva o quiosque de cada registo.

### Auditoria
- **O quiosque:** `timeclock.kiosk_saved` (criar e alterar) e `timeclock.kiosk_token_issued`.
- **O PIN:** `timeclock.pin_set`, `timeclock.pin_removed` e `timeclock.pin_unlocked`.
- **O bloqueio:** `timeclock.pin_locked`, sem autor (é o sistema). Leva a pessoa, o quiosque, o endereço e se o
  bloqueio é até desbloquear.

### Dados pessoais (10c)
- **Referências a utilizadores:**
  - o PIN e as pessoas de cada quiosque: `SELF`;
  - quem criou o quiosque: `AUTHOR`.
- **Exportação:**
  - se tem PIN, desde quando e o estado (nunca o resumo);
  - os quiosques onde está.
- **Anonimização:** apaga o PIN e tira a pessoa dos quiosques.

### Campos configuráveis
O quiosque e o PIN são configuração, e não registos de negócio. Por isso ficam fora do dicionário dos campos, como os
horários.

### Fora do 10e3
- **Cartões ou códigos de barras** para identificar a pessoa.
- **A posição** do registo: fica fora até haver validação jurídica.
- **Funcionar sem rede:** o quiosque precisa do servidor, porque a hora é sempre a dele.

### Migração
- **Tabelas novas:** `TimeClockKiosk`, `TimeClockKioskMember` e `TimeClockPin`.
- **`TimeClockSource` ganha `KIOSK`,** e `TimeClockEntry` ganha `kioskId`.
- **O CHECK compara a origem como texto,** porque um valor novo de uma enumeração não se pode usar na mesma transação em
  que é criado.
- **A coluna nova não toca nos registos que já existem:** o trigger só impede `UPDATE` e `DELETE` de linhas.

### Validação prevista
- **Unitários:**
  - o formato do PIN;
  - as tentativas: 5 erradas bloqueiam 15 minutos, 10 bloqueiam até desbloquear, a certa põe a zero, e o bloqueio que
    já passou deixa de contar;
  - o código do dispositivo (o resumo e a comparação);
  - a cobertura dos controllers: o `KioskGuard` só no controller do quiosque;
  - o catálogo das notificações e as referências a utilizadores.
- **e2e:**
  - **o quiosque:**
    - criar (só a área);
    - o código mostrado uma vez e um código novo que desliga o antigo;
    - o quiosque desativado e o módulo desligado;
  - **as pessoas:** só as do quiosque que estão ativas e têm PIN;
  - **o PIN:**
    - definir com a password, e o formato;
    - o PIN errado, os bloqueios e as notificações;
    - vários pedidos ao mesmo tempo sem passar do limite;
    - desbloquear e tirar;
  - **registar:** a origem e o quiosque, as regras da sequência e o turno esquecido;
  - **os dias,** com o quiosque;
  - **a auditoria;**
  - **os dados pessoais:** a exportação e a anonimização;
  - **a base de dados:** os CHECK.
- **O resto:**
  - prova por mutação nas regras e no serviço;
  - browser, com o quiosque num separador sem sessão;
  - Docker;
  - auditoria das dependências.

### Execução do 10e3

- **Feito como planeado:**
  - os quiosques: só a área «Ponto: gestão» os gere; o código de ativação aparece uma vez e só se guarda o SHA-256; um
    código novo desliga o antigo;
  - o PIN de cada pessoa, definido com a password da conta;
  - o bloqueio: 15 minutos ao fim de 5 tentativas erradas e, ao fim de 10, até a pessoa mudar o PIN ou a gestão o
    desbloquear, com notificação à pessoa e (no bloqueio) à gestão;
  - o ecrã `/quiosque` sem sessão: lista, teclado, estado e registo;
  - os registos com origem «quiosque» e o nome do quiosque no mês;
  - os dados pessoais (exportação e anonimização).
- **Ajustes durante a execução:**
  - `TimeClockKiosk.tokenHash` e `tokenIssuedAt` entram nas exceções dos campos com nome de segredo (o primeiro é um
    SHA-256 de um código aleatório de 256 bits, o segundo é uma data);
  - no ecrã do quiosque:
    - o teclado físico também conta como atividade;
    - o espaço da mensagem de erro fica reservado, para as teclas não mudarem de sítio;
    - com um só botão, ele ocupa a largura toda;
    - a data começa por maiúscula só na primeira letra.
- **Validação:**
  - unitários 692/692; e2e 856/856 (5 testes novos do quiosque e do PIN, incluindo 12 tentativas em simultâneo); a
    base de testes igual ao schema;
  - prova por mutação: 50 de 50 apanhadas;
  - browser:
    - o quiosque num separador sem sessão: sem código, a ativação pela ligação, a lista só com quem tem PIN, o PIN
      errado, o bloqueado e a entrada registada;
    - o cartão do PIN (a sequência recusada, definir e mudar);
    - o registo «no quiosque Loja» no mês;
    - a gestão como backoffice (criar o quiosque, desbloquear);
    - o administrador sem a área;
  - Docker; auditoria das dependências (5 moderadas, já existentes).
- **Por fazer:** o ensaio da migração numa cópia da base de desenvolvimento (não autorizado nesta sessão, como no 10d e
  no 10e1).

---

## Pacote 10f — Chat (divisão, 2026-12-30)

Conversa interna entre colaboradores (§5 do plano dos módulos adicionais). Segue a decisão M5, assumida e confirmada
aqui:
- **construir o mínimo**, sem perseguir a paridade com o Slack; quem quiser mais liga um Mattermost como extensão;
- **o Administrador não lê mensagens diretas nem canais privados**: não há nenhuma rota que mostre uma conversa a
  quem não é membro;
- a moderação só chega aos canais públicos.

O chat fica dividido em três, como as férias e o ponto:

| Pacote | Entrega |
|---|---|
| **10f1 — Conversas e mensagens** | Canais públicos e privados, mensagens diretas (1-1 e grupos até 8), enviar sem duplicar, editar e apagar a própria, moderação dos canais públicos, lidas e não lidas, atualização ao vivo pelas salas de cada pessoa |
| **10f2 — Anexos, menções e ligação ao CRM** | Anexos (MinIO), menções `@pessoa` com notificação, aviso da primeira mensagem direta por ler, a conversa ligada a uma empresa ou negócio e o cartão «Conversa» na ficha |
| **10f3 — Presença e conservação** | Quem está ligado e «a escrever…» (o espaço de nomes `/rt` do §3.6, em memória), o prazo de conservação das mensagens com a limpeza agendada (10c2) |

---

## Pacote 10f1 — Chat: conversas e mensagens (plano, 2026-12-30)

### Módulo e permissões
- **Módulo `chat`** («Chat»): desligado por omissão (guarda conversas dos colaboradores: liga-se quando for preciso).
- **Usar o chat é de todos os papéis**, incluindo «Leitura apenas»: escrever no chat é comunicar, não alterar dados
  do CRM (como registar o próprio ponto).
- **Área nova «Chat: moderação»** (`chat`, por omissão só o Administrador), só para os canais públicos:
  - apagar qualquer mensagem;
  - mudar o nome e a descrição e arquivar.
- **Não é uma área restrita:** só alcança os canais públicos, que qualquer pessoa pode abrir.

### Conversas
- **Canal público:**
  - qualquer pessoa o encontra em «Procurar canais» e entra; para o ler, entra;
  - quem o cria fica a geri-lo; também a área «Chat: moderação».
- **Canal privado:**
  - só os membros o veem;
  - quem o cria fica a geri-lo e acrescenta e tira pessoas;
  - nem a moderação o vê.
- **Mensagem direta:**
  - entre 2 e 8 pessoas (contando com quem a começa);
  - o mesmo grupo de pessoas dá sempre a mesma conversa (chave única com os ids ordenados);
  - não tem nome nem gestor, ninguém entra nem sai;
  - não se arquiva.
- **Nome dos canais:**
  - de 1 a 80 caracteres e único entre os canais (sem distinguir maiúsculas);
  - descrição até 500.
- **Sair de um canal:** quem sai deixa de o ver. Se era o último a geri-lo, passa a gestão a quem está no canal há mais
  tempo; o último a sair arquiva-o.
- **Arquivar:** o canal fica só de leitura para os membros e sai da procura. Reabrir fica para depois.

### Mensagens
- **Texto:**
  - de 1 a 4000 caracteres, sem formatação (as quebras de linha mantêm-se);
  - as ligações aparecem como ligações.
- **Enviar:**
  - é um pedido normal à API, com um `clientMessageId` gerado no browser;
  - o mesmo id da mesma pessoa devolve a mensagem já gravada, sem duplicar (rede lenta, duplo clique);
  - o mesmo id noutra conversa é recusado.
- **Editar a própria:** sem limite de tempo; fica «editada».
- **Apagar a própria:** o texto apaga-se e fica «Mensagem apagada» no seu lugar, para a conversa não perder o fio.
- **Moderação:** nos canais públicos apaga qualquer mensagem; fica na auditoria (quem, em que canal, de quem era, sem
  o texto).
- **Ordem e páginas:**
  - cada mensagem tem um número crescente (`seq`), e as páginas andam por ele: 50 de cada vez para trás («Mensagens
    anteriores»);
  - a atualização ao vivo pede as mais recentes do que a última que o browser tem.

### Lidas e não lidas
- Cada membro guarda o número da última mensagem que leu.
- **Abrir a conversa marca-a como lida até à última mensagem mostrada.**
- **Não lidas:** as mensagens dos outros, não apagadas, depois da última lida.
- O menu mostra o total das não lidas ao lado de «Chat», e a lista das conversas mostra o número de cada uma.
- Na conversa, uma linha «Novas mensagens» marca onde começam.

### Tempo real
- O canal atual mantém a regra de nunca levar conteúdo: o servidor avisa a sala de cada membro (`user:<id>`) com
  `{ resource: "chat" }` e o browser pede as mensagens novas pela API, que verifica que a pessoa é membro.
- Assim não há salas que um cliente escolha.
- O espaço de nomes `/rt` com dados (presença e «a escrever…») fica para o 10f3.

### Lista das conversas
- **As minhas conversas:**
  - por ordem da última mensagem, com pesquisa pelo nome;
  - nas diretas, pesquisa pelos nomes das pessoas;
  - em páginas.
- **Cada conversa mostra:** o nome (nas diretas, as outras pessoas), as não lidas e a última mensagem (início do texto,
  de quem e quando).
- **Procurar canais:** os públicos não arquivados, com pesquisa, o número de membros e se já estou.

### Campos configuráveis (Fase F)
- **No dicionário dos campos:** o canal (`CHAT_CHANNEL`: nome e descrição). As regras dos campos aplicam-se ao criar e
  ao alterar.
- **Campos personalizados nos canais:**
  - leem quem vê o canal (num privado, só os membros);
  - escreve quem gere o canal (num público, também a moderação).
  - As mensagens diretas não os mostram.
- **As mensagens ficam de fora:** são texto livre que as pessoas escrevem. Regras como as iniciais maiúsculas
  alterariam o que alguém disse, e uma mensagem não é um registo do CRM.

### Notificações
Nenhuma no 10f1. As não lidas no menu chegam para as conversas. As menções e a primeira mensagem direta por ler
entram no 10f2, para não encher o sino com cada mensagem.

### Dados pessoais (10c)
- **Referências a utilizadores:**
  - o autor da mensagem, quem a apagou e quem criou o canal: `AUTHOR`;
  - a pessoa de cada membro: `SELF`.
- **Exportação de um colaborador:**
  - as conversas de que é membro (nome e tipo);
  - as mensagens que escreveu (conversa, data, texto; as apagadas sem texto).
- **Anonimização:**
  - sai das conversas;
  - as mensagens ficam com o nome anónimo: fazem parte da conversa dos outros;
  - o prazo de conservação (10f3) apaga-as com as restantes.
- **Na saída de um colaborador:** nada passa para outra pessoa; um canal que só ele geria passa, ao sair, a quem lá
  está há mais tempo (a mesma regra de sair).

### Auditoria
- Fica registado:
  - criar, alterar e arquivar canais;
  - acrescentar e tirar membros;
  - apagar pela moderação.
- O texto das mensagens nunca vai para a auditoria.

### API (módulo `chat`)
- **Conversas:**
  - `GET /chat/conversations` (as minhas, em páginas, com pesquisa);
  - `GET /chat/unread` (o total);
  - `GET /chat/channels` (procurar os públicos);
  - `POST /chat/channels` (criar canal);
  - `POST /chat/direct` (abrir ou criar a direta);
  - `GET /chat/conversations/:id`;
  - `PUT /chat/channels/:id` (nome e descrição);
  - `POST /chat/channels/:id/archive`.
- **Membros:**
  - `POST /chat/channels/:id/join`;
  - `POST /chat/channels/:id/leave`;
  - `GET /chat/conversations/:id/members` (em páginas);
  - `POST /chat/channels/:id/members`;
  - `DELETE /chat/channels/:id/members/:userId`.
- **Mensagens:**
  - `GET /chat/conversations/:id/messages?before=&after=`;
  - `POST /chat/conversations/:id/messages`;
  - `PUT /chat/messages/:id`;
  - `DELETE /chat/messages/:id`;
  - `POST /chat/conversations/:id/read`.
- **Respostas de erro:**
  - quem não é membro recebe 404 (não se revela que a conversa existe), salvo nos canais públicos, onde entra;
  - um arquivado recusa escrever (409).

### Interface
- **«Chat» no menu principal**, com o total das não lidas.
- **Página `/chat` em duas colunas:**
  - à esquerda as conversas, com pesquisa, «Novo canal», «Nova mensagem direta» e «Procurar canais»;
  - à direita a conversa aberta.
- **No telemóvel:** uma coluna de cada vez.
- **A conversa:**
  - **Cabeçalho:** nome, descrição e número de membros, com o menu «Membros», «Editar», «Sair» e «Arquivar» conforme
    quem é.
  - **Mensagens:** separadores por dia, «Mensagens anteriores», «editada» e «Mensagem apagada».
  - **Ações:** editar e apagar as próprias; apagar pela moderação.
  - **Caixa de escrita:** Enter envia e Shift+Enter muda de linha.
  - **Envio:** a mensagem aparece logo, como «a enviar», e acerta-se com a resposta; se falhar, mostra «Não enviada»
    com «Tentar de novo».
- **Escolher pessoas:** sempre com pesquisa.
- **O endereço guarda a conversa aberta** (`/chat/:id`).

### Migração
- **Tabelas e sequência:**
  - `ChatChannel`, `ChatMember` e `ChatMessage`;
  - o enum do tipo de conversa;
  - a sequência de `seq`.
- **Índices:**
  - `(channelId, seq)` nas mensagens;
  - `(authorId, clientMessageId)` único;
  - `directKey` único;
  - nome único nos canais (sem distinguir maiúsculas, verificado ao gravar com o canal bloqueado, como os quiosques).
- **CHECK:**
  - o nome existe nos canais e não existe nas diretas;
  - a chave existe só nas diretas;
  - uma mensagem apagada não tem texto e uma por apagar tem.

### Fora do 10f1
- Anexos, menções, notificações e ligação ao CRM (10f2).
- Presença, «a escrever…» e conservação (10f3).
- Reabrir arquivados, fixar e silenciar conversas, reações e respostas em fio.
- Pesquisa no texto das mensagens.

### Validação prevista
- **Unitários:**
  - a chave das diretas;
  - quem pode o quê (ler, escrever, gerir, moderar), como regras puras;
  - as não lidas;
  - o sucessor da gestão.
- **e2e:**
  - os três tipos de conversa e a privacidade (o Administrador e a moderação não veem privados nem diretas: 404);
  - entrar e sair;
  - a gestão que passa;
  - enviar sem duplicar (o mesmo id em paralelo);
  - editar e apagar;
  - a moderação com auditoria;
  - as páginas por `seq`;
  - as não lidas e marcar como lida;
  - arquivar;
  - o módulo desligado;
  - os dados pessoais;
  - os CHECK.
- **Prova por mutação** nas regras e no serviço.
- **Browser:**
  - duas pessoas: uma no browser e outra pela API, a mensagem chega ao vivo;
  - criar canais e diretas;
  - não lidas no menu;
  - editar e apagar;
  - o telemóvel.
- **Docker e auditoria das dependências.**

### Execução do 10f1

- **Feito como planeado:**
  - os canais públicos e privados e as mensagens diretas (2 a 8 pessoas, sempre a mesma conversa para as mesmas
    pessoas);
  - ninguém lê uma conversa de que não é membro, nem o Administrador; a moderação (área «Chat: moderação») só nos
    canais públicos, com auditoria;
  - as mensagens: enviar sem duplicar (identificador do envio), editar e apagar as próprias, «Mensagem apagada» no
    lugar, páginas de 50 para trás;
  - as não lidas por conversa e no menu; o tempo real só para os membros, sem conteúdo;
  - a gestão dos canais (passa a quem está há mais tempo; o último a sair arquiva);
  - os canais no dicionário dos campos, com campos personalizados no diálogo «Editar o canal»;
  - os dados pessoais (exportação e anonimização).
- **Ajustes durante a execução:**
  - a moldura da aplicação passou a ter a altura do ecrã: o menu lateral é mais alto do que muitos ecrãs e deslocava a
    janela, levando a conversa e a caixa de escrever para fora da vista. Agora o menu e a página deslocam-se cada um
    por si (ver `docs/decisoes.md`);
  - os itens do menu podem ter um número ao lado (`badge` na contribuição do módulo): o chat mostra as não lidas;
  - a conversa aberta marca-se como lida com o separador à vista (sem exigir o foco da janela).
- **Validação:**
  - unitários 702/702; e2e 862/862 (6 testes novos do chat). Na corrida completa passaram 860. Os outros 2 passaram
    quando os repeti à parte:
    - o das permissões, depois de contar a área nova;
    - um dos equipamentos, que tinha falhado com um limite de tempo a abrir a transação;
  - a base de testes igual ao schema;
  - prova por mutação: 81 de 86 apanhadas; as 5 restantes repetem uma verificação que o código já faz antes
    (equivalentes);
  - browser:
    - as não lidas no menu e na lista, a linha «Novas mensagens» e os dias;
    - uma mensagem de outra pessoa a chegar ao vivo, e uma mensagem direta nova a aparecer na lista;
    - Enter envia e Shift+Enter muda de linha; editar («editada») e apagar («Mensagem apagada»);
    - criar um canal privado com uma pessoa escolhida no seletor; o campo personalizado guardado no canal;
    - procurar canais sem acentos e entrar;
    - o separador «Canais do chat» em Campos;
    - a moldura: o menu com a sua barra, as páginas a deslocar-se na área principal;
  - Docker: as imagens do backend e do frontend constroem; `pnpm audit`: 5 moderadas (as de antes).
- **Não feito:** o ensaio da migração numa cópia da base de desenvolvimento (o modo automático não deixa criar a
  cópia).

---

## Pacote 10f2 — Chat: anexos, menções e ligação ao CRM (plano, 2026-12-30)

### Anexos
- **Enviar um ficheiro:**
  - primeiro carrega-se (`POST /chat/conversations/:id/attachments`, um ficheiro por pedido), depois envia-se a
    mensagem com os ids (`attachmentIds`). Assim o envio repetido (o mesmo `clientMessageId`) não volta a carregar
    nada;
  - só quem pode escrever na conversa carrega;
  - até 25 MB por ficheiro e 10 por mensagem;
  - uma mensagem com anexos pode não ter texto;
  - um anexo só entra numa mensagem de quem o carregou, na mesma conversa, e uma vez.
- **Os carregados e não enviados:**
  - quem os carregou pode tirá-los antes de enviar;
  - a tarefa agendada «Limpeza dos anexos do chat» apaga os que ficaram por enviar há mais de 24 horas.
- **Descarregar:**
  - só os membros da conversa (a regra M5: nem o Administrador nem a moderação);
  - por um link assinado do MinIO, válido 5 minutos, sempre como descarga (o browser não abre o ficheiro na página);
  - as imagens (PNG, JPEG, GIF, WebP; não SVG) aparecem em miniatura na conversa.
- **Apagar a mensagem** (pela própria pessoa ou pela moderação) apaga também os anexos, da base de dados e do MinIO.
- **Onde ficam:** no mesmo bucket do MinIO, com o prefixo `chat/<conversa>/`.
- **Sem o MinIO:** carregar responde 503 («Não foi possível guardar o ficheiro»); o resto do chat continua.

### Menções
- **Na caixa de escrita:** `@` abre a lista dos membros da conversa (com pesquisa). Escolher alguém escreve `@Nome` e
  junta a pessoa às menções (`mentionIds`).
- **O servidor só guarda uma menção** quando a pessoa:
  - é membro da conversa;
  - não é quem escreve;
  - aparece no texto como `@Nome`.
  As outras ignora, sem erro (a pessoa pode ter apagado o nome antes de enviar).
- **Mencionar quem não está na conversa não avisa ninguém** (mesmo nos canais públicos): para chamar alguém,
  acrescenta-se ao canal ou a pessoa entra. Decisão a rever.
- **Na conversa:** as menções aparecem destacadas, e as minhas com mais força.
- **Editar a mensagem:** só as pessoas mencionadas de novo recebem o aviso; as que saíram do texto deixam de contar.

### Notificações
- **Dois tipos novos**, na aplicação por omissão e sem email:
  - **«Menções no chat»** (`CHAT_MENTION`): «Bruno mencionou-te em #Geral»;
  - **«Mensagens diretas»** (`CHAT_DIRECT`): «Mensagem direta de Bruno». Só a primeira por ler: enquanto a
    conversa tiver mensagens por ler, as seguintes não avisam outra vez.
- **Sem o texto da mensagem:** a notificação diz quem e onde, mas não o que se escreveu. O conteúdo fica só no chat:
  não sai por email e o prazo de conservação (10f3) não tem cópias para procurar.
- **Ler a conversa até ao fim** marca como lidas as notificações do chat dessa conversa.
- **Numa direta com uma menção**, a pessoa recebe um só aviso (o da direta, se for a primeira por ler).

### Ligação ao CRM
- **Um canal (público ou privado) pode ficar ligado a uma empresa ou a um negócio** (um só registo). As diretas não
  se ligam.
- **Quem liga:** quem cria o canal ou quem o gere, em «Editar». Tem de ver o registo; os negócios seguem o âmbito de
  leitura (10b1).
- **O cabeçalho da conversa** mostra o registo ligado, com a ligação para a ficha. Para quem não vê o registo, mostra
  só «Negócio (sem acesso)».
- **Cartão «Conversas» nas fichas da empresa e do negócio:**
  - os canais ligados que a pessoa encontra: os públicos e os privados de que é membro (os outros privados não
    aparecem);
  - com as não lidas e «Entrar» nos públicos;
  - «Novo canal» já com o registo ligado;
  - em páginas.
- **Apagar o registo** desliga os canais, que ficam como estavam.

### Dados pessoais e auditoria
- **Referências a utilizadores:**
  - quem carregou o anexo: `AUTHOR`;
  - a pessoa mencionada: `SELF`.
- **Exportação de um colaborador:** os anexos das suas mensagens (nome, tamanho, data), sem o conteúdo.
- **Anonimização:**
  - as menções da pessoa apagam-se;
  - os anexos ficam, como as mensagens;
  - o `@Nome` escrito pelos outros fica no texto deles, como noutros textos livres do CRM.
- **Auditoria:**
  - a ligação ao registo entra no registo de alterar o canal;
  - apagar pela moderação regista também quantos anexos foram.

### API (novo)
- **Anexos:**
  - `POST /chat/conversations/:id/attachments` (multipart, campo `file`);
  - `DELETE /chat/attachments/:id` (um meu, por enviar);
  - `GET /chat/attachments/:id/url`.
- **Mensagens:**
  - `POST /chat/conversations/:id/messages` aceita `attachmentIds` e `mentionIds`;
  - `PUT /chat/messages/:id` aceita `mentionIds`.
- **Canais:** `POST /chat/channels` e `PUT /chat/channels/:id` aceitam `companyId` ou `dealId`.
- **Cartão:** `GET /chat/linked?companyId=` ou `?dealId=` (em páginas).

### Migração
- **Tabelas:**
  - `ChatAttachment` (a mensagem pode ficar vazia enquanto não se envia; quem carregou, a conversa, nome, tipo,
    tamanho, chave);
  - `ChatMention` (mensagem e pessoa).
- **Colunas** `companyId` e `dealId` no canal (`ON DELETE SET NULL`).
- **CHECK:**
  - no máximo uma ligação, e nunca nas diretas;
  - a mensagem por apagar já pode não ter texto (os anexos verificam-se ao gravar); a apagada continua sem texto;
  - o tamanho do anexo é positivo.

### Fora do 10f2
- Avisar quem não está na conversa, `@todos`, reações, respostas em fio e pesquisa no texto.
- Pré-visualizar PDFs e outros ficheiros que não sejam imagens.
- Abrir o negócio a partir da conversa (os negócios só têm o quadro dos funis: a ligação abre os funis).
- Presença, «a escrever…» e conservação (10f3).

### Validação prevista
- **Unitários:**
  - as menções que contam;
  - quem recebe o aviso da direta;
  - as imagens com miniatura;
  - a ligação (uma só, nunca nas diretas).
- **e2e** (o MinIO falso, em memória):
  - carregar, enviar, descarregar e apagar, só pelos membros;
  - os limites (tamanho, número, de outra pessoa, de outra conversa, já enviado);
  - a limpeza dos não enviados;
  - as menções e as notificações (só uma da direta enquanto estiver por ler; ler marca-as);
  - a ligação: o âmbito dos negócios, o cartão sem os privados dos outros, apagar o registo;
  - os dados pessoais e os CHECK.
- **Prova por mutação** nas regras e no serviço.
- **Browser:**
  - um ficheiro e uma imagem (com o MinIO local);
  - `@` com a lista e a notificação no sino;
  - o cartão na ficha da empresa e no negócio.
- **Docker e auditoria das dependências.**

### Execução do 10f2

- **Feito como planeado:**
  - os anexos: até 10 por mensagem, 25 MB cada, no MinIO com o prefixo `chat/`; só os membros os abrem, por um link
    temporário que força a descarga com o nome original; as imagens (PNG, JPEG, GIF, WebP) com miniatura;
  - os anexos carregados e nunca enviados apagam-se ao fim de 24 h (tarefa agendada «chat.attachments-cleanup», de
    hora a hora);
  - uma mensagem pode ser só anexos; apagá-la apaga os anexos e os ficheiros;
  - as menções com `@` (lista dos membros, setas, Enter ou Tab); editar acrescenta ou tira menções e só avisa as
    novas;
  - as notificações «Menções no chat» e «Mensagens diretas» (na aplicação, não por email, sem o texto da mensagem);
    ler a conversa até ao fim marca-as como lidas;
  - os canais ligados a uma empresa ou a um negócio (um só, nunca nas diretas); o cartão «Conversas» nas fichas, sem
    os canais privados de que a pessoa não é membro; o negócio que a pessoa não vê aparece como «Negócio (sem
    acesso)»;
  - os dados pessoais (os anexos na exportação; as menções saem na anonimização) e a junção de empresas duplicadas.
- **Ajustes durante a execução:**
  - a lista das menções voltava a abrir depois de escolher alguém (o texto ainda acabava em `@Nome `), e Enter
    escolhia outra vez em vez de enviar. Agora um `@...` acabado num espaço não abre a lista;
  - o link das miniaturas ficou fora das queries `["chat", …]`: as invalidações do tempo real voltavam a pedi-lo depois
    de a mensagem ser apagada (404 inofensivo na consola);
  - o teste da junção de duplicados passou a criar um canal ligado à empresa (a tabela nova aponta para empresas).
- **Validação:**
  - unitários 711/711 (mais um caso do nome do ficheiro depois da prova por mutação); e2e 868/868: na corrida
    completa passaram 867; o da junção de duplicados passou depois de contar o canal ligado (repetido à parte com os
    do chat, 15/15);
  - a base de testes igual ao schema;
  - prova por mutação: 90 de 91 apanhadas; a que resta (`<=` → `<` no corte do nome com 255 caracteres) dá o mesmo
    resultado (equivalente);
  - browser:
    - `@ti` abre a lista com o Tiago; Enter escolhe, outro Enter envia; a menção destacada (a âmbar para quem é
      mencionado);
    - uma imagem e um ficheiro com acento no nome, com o progresso; a miniatura; o link devolve
      `Content-Disposition: attachment` com o nome em UTF-8; «2 anexos» na lista das conversas;
    - a notificação «… mencionou-te em #Geral» no sino do Tiago; abri-la leva à conversa e deixa-a lida;
    - o cartão «Conversas» na empresa e no negócio; «Novo canal» a partir de cada um, com a ligação fixa; o Tiago
      não vê o canal privado do Carlos ligado à mesma empresa;
    - uma mensagem só com uma imagem, apagada sem erros;
  - Docker: as imagens do backend e do frontend constroem; `pnpm audit`: 5 moderadas (as de antes).
- **Não feito:** o ensaio da migração numa cópia da base de desenvolvimento (o modo automático não deixa criar a
  cópia).

---

## Pacote 10f3 — Chat: presença, «a escrever…» e conservação (plano, 2026-12-30)

### O espaço de nomes `/rt` (§3.6)
- **Ligação:** a mesma autenticação do canal atual (token no handshake, origem verificada, utilizador ativo). Cada
  ligação entra na sala `user:<id>`, só usada pelo servidor (desligar, tirar das salas).
- **Salas por recurso com autorização ao entrar:** o browser pede `rt:join` com o nome da sala e recebe `{ ok }`. O
  servidor só junta quem o dono da sala deixa (um registo de salas por prefixo, como os outros registos). Não há
  salas que um cliente escolha sem essa verificação.
- **Salas do chat:**
  - `chat:<id>`: membro da conversa (a mesma regra da leitura pela API);
  - `presence`: qualquer pessoa, com o módulo do chat ligado (registada pelo chat, o único que a usa).
- **A autorização acompanha as mudanças:**
  - quem sai ou é tirado de um canal sai logo da sala;
  - com o módulo desligado, as salas do chat recusam entradas e deixam de enviar seja o que for (quem já lá estava
    deixa de receber);
  - desativar um utilizador fecha também as ligações do `/rt`.
- **Eventos com dados**, só para a sala: a presença e «a escrever…». As mensagens continuam a chegar pelo aviso sem
  conteúdo do canal atual e pela API (10f1).
- **Em memória:** nada vai para a base de dados. Um só backend, como hoje; mais de um exige o adaptador Redis (já
  documentado).
- **No browser:** a ligação ao `/rt` abre-se com o módulo do chat ligado, em qualquer página (uma contribuição nova
  dos módulos, «em segundo plano»), e volta a pedir as salas depois de cada religação.

### Presença
- **Três estados:**
  - **ligado:** pelo menos um separador com o CRM aberto e usado nos últimos 5 minutos;
  - **ausente:** aberto, mas sem uso (teclado, rato, toque) ou escondido há 5 minutos;
  - **desligado:** nenhum separador aberto.
- **Sem «visto pela última vez»:** o servidor só sabe quem está ligado agora; ao fechar o último separador a pessoa
  passa a desligada.
- **Onde aparece:**
  - um ponto ao lado das mensagens diretas na lista das conversas (a de 2 pessoas; nas de grupo não);
  - «Ligado» ou «Ausente» no cabeçalho da direta de 2 pessoas;
  - na lista das pessoas de cada conversa.
- **Quem vê:** quem está na sala `presence` recebe o estado de todos os colaboradores (ao entrar, a lista de
  quem está ligado ou ausente; depois, cada mudança).

### «A escrever…»
- Só chega a quem está na sala da conversa (membro, com a conversa aberta); quem escreve não o recebe.
- **No browser:**
  - enquanto se escreve, avisa no máximo a cada 3 segundos;
  - enviar ou apagar o texto todo avisa que parou;
  - quem recebe deixa de o mostrar 6 segundos depois do último aviso (se a ligação cair a meio, não fica preso).
- **Texto:** «Tiago está a escrever…», «Tiago e Ana estão a escrever…», «3 pessoas estão a escrever…».
- **No servidor:** só aceita o aviso de quem está na sala, e no máximo um por segundo de cada ligação (o resto
  ignora-se).

### Conservação das mensagens (10c2)
- **Categoria nova «Mensagens do chat»** nos prazos de conservação:
  - mínimo 30 dias; por omissão vazia (nada se apaga);
  - aparece na página dos prazos só com o módulo do chat ligado; um prazo já definido aplica-se mesmo com o módulo
    desligado (as mensagens continuam guardadas).
- **O que apaga:** as mensagens mais antigas do que o prazo, de vez, com os anexos (também no MinIO) e as menções. As
  conversas ficam, mesmo vazias; as não lidas acertam-se sozinhas (só contam mensagens que existem).
- **Lotes:** 500 de cada vez, até 5000 por passagem (o resto fica para a passagem seguinte), como as outras
  categorias.
- Fica na auditoria com as outras categorias (`retention.purged`).

### Dados pessoais
- A presença e «a escrever…» não se guardam: não entram na exportação nem na anonimização.

### Fora do 10f3
- «Visto pela última vez» e notificações push.
- Uma opção para esconder a própria presença (fica como decisão a rever).
- Mais de um backend (adaptador Redis).

### Validação prevista
- **Unitários:** o estado de cada pessoa a partir das suas ligações; o nome das salas; o texto de «a escrever…»; o
  limite de um aviso por segundo.
- **e2e** (com o cliente do Socket.io):
  - sem token ou com outra origem, recusado; desativar fecha;
  - entrar numa conversa de que não se é membro, recusado; numa sala desconhecida, recusado; com o módulo
    desligado, recusado;
  - «a escrever…» só aos outros da sala; o de quem não entrou ignora-se; sair do canal tira da sala;
  - a presença: a lista ao entrar, ausente, ligado outra vez, desligado ao fechar o último separador;
  - a conservação: apaga as antigas com os anexos e as menções, deixa as recentes, o mínimo de 30 dias.
- **Prova por mutação** no serviço do `/rt`, na presença e na conservação do chat.
- **Browser:** o ponto e o estado com duas pessoas; «a escrever…» de outra pessoa ao vivo; a categoria nova na
  página dos prazos.
- **Docker e auditoria das dependências.**

### Execução do 10f3

- **Feito como planeado:**
  - o espaço de nomes `/rt` com salas autorizadas pelo dono (o chat regista `chat:<id>`, só membros, e `presence`);
    a autenticação partilhada com o canal atual (`socket-auth.ts`);
  - a autorização acompanha as mudanças: sair ou ser tirado de um canal tira da sala; desativar fecha as ligações do
    `/rt`; com o módulo desligado as salas recusam entradas e não recebem nada;
  - a presença em memória (ligado, ausente, desligado), no ponto da lista das diretas, no cabeçalho da direta de 2
    pessoas e na lista das pessoas da conversa;
  - «a escrever…» só para os outros da sala, no máximo um aviso por segundo no servidor (o browser manda um a cada
    3 s; quem recebe esconde-o 6 s depois);
  - a categoria «Mensagens do chat» nos prazos de conservação (mínimo 30 dias; com os anexos, no MinIO também, e as
    menções; as conversas ficam).
- **Ajustes durante a execução:**
  - a sala da presença chama-se `presence` (sem o prefixo `chat:`, que é das conversas);
  - com o módulo desligado, em vez de expulsar as ligações das salas, o servidor deixa de enviar para lá (verifica-o
    em cada envio): o mesmo efeito, sem ter de acompanhar o liga-desliga dos módulos;
  - o aviso «a escrever…» leva o nome de quem escreve (lido ao ligar, junto com o resto da autenticação);
  - os módulos do frontend ganharam a contribuição «em segundo plano» (um componente montado com o módulo ativo), para
    a ligação ao `/rt` existir em qualquer página.
- **Validação:**
  - unitários 715/715; e2e 873/873 (5 testes novos do `/rt` e da conservação);
  - a base de testes igual ao schema (o 10f3 não tem migração);
  - prova por mutação: 45 de 47 apanhadas. As 2 restantes são equivalentes: o estado de uma ligação que o servidor
    não conhece não pode chegar (regista-se sempre ao ligar), e um id que não é UUID dá zero na base de dados de
    qualquer forma. Uma terceira sobreviveu primeiro (o módulo desligado com «a escrever…»): o teste já não tinha
    ninguém na sala para receber, e passou a ter;
  - browser (o Carlos no browser, o Tiago num script ligado ao `/rt` do backend de teste):
    - o ponto do Tiago vazio (desligado), verde quando ele liga, «Ligado» no cabeçalho;
    - «Tiago está a escrever…» por cima da caixa, a desaparecer quando ele para e «Desligado» quando fecha;
    - «Ausente» a âmbar quando o separador dele fica parado;
    - o Carlos a escrever chega ao Tiago com o nome, e apagar o texto avisa que parou;
    - a categoria «Mensagens do chat» na página dos prazos;
  - Docker: as imagens do backend e do frontend constroem; `pnpm audit`: 5 moderadas (as de antes).

---

## Pacote 10g — Mapas e rotas (divisão, 2026-12-31)

Moradas no mapa e a rota do dia (§9 do plano dos módulos adicionais). Segue a decisão M4: **os contratos já, o
fornecedor público só para testes e o auto-alojado em produção**.

**O que existe:** só as **empresas** têm morada (morada, código postal, localidade, país). Os contactos e as leads não
têm. As visitas são tarefas do tipo «Visita» (e as assistências, do tipo «Assistência»), com o horário marcado e a
empresa.

**As regras dos serviços públicos** (lidas a 2026-12-31 nas páginas da OSM Foundation, que podem mudar sem aviso):
- **Nominatim público:**
  - no máximo 1 pedido por segundo, somando todos os utilizadores da aplicação;
  - os pedidos periódicos contam como geocodificação em massa: no máximo 4 por minuto;
  - um único processo, os resultados guardados do nosso lado, e nunca a mesma pesquisa repetida;
  - sem autocompletar;
  - uma identificação própria da aplicação no `User-Agent`.
- **Mosaicos do openstreetmap.org:**
  - o endereço `https://tile.openstreetmap.org/{z}/{x}/{y}.png`, sem descarregar para usar sem rede;
  - a atribuição «© OpenStreetMap» sempre à vista no mapa;
  - o navegador envia o `Referer` (a página não o pode esconder).

O módulo fica dividido em dois:

| Pacote | Entrega |
|---|---|
| **10g1 — Moradas no mapa** | O módulo e os fornecedores (Nominatim público ou próprio, mosaicos configuráveis), a posição de cada empresa (fila com ritmo, guardada e reaproveitada), a correção à mão, a página do mapa com agrupamento e filtros, a lista «Por localizar» e o cartão «Mapa» na ficha |
| **10g2 — Rota do dia** | As visitas do dia de uma pessoa por ordem, a distância e a duração (OSRM público ou próprio; sem fornecedor, em linha reta), a ligação para a navegação (Google Maps), o aviso de quem está ausente |

---

## Pacote 10g1 — Mapas: moradas no mapa (plano, 2026-12-31)

### Módulo e definições
- **Módulo `mapas`** («Mapas e rotas»): desligado por omissão (pode enviar as moradas dos clientes a um serviço de
  fora: liga-se quando se escolher o fornecedor). Declara `net:egress:configured` e `jobs:schedule`.
- **Definições** (Configurações › Extensões, o formulário do manifesto):
  - **«Localização das moradas»:**
    - «Só à mão» (por omissão: nenhuma morada sai da rede);
    - «Nominatim público (só para testes)»: a descrição diz que as moradas vão para a OSM Foundation e que o ritmo é
      de 4 por minuto;
    - «Nominatim próprio (auto-alojado)».
  - **«Endereço do Nominatim próprio»** (ex.: `http://nominatim:8080`).
  - **«País por omissão»** (Portugal), para as empresas sem país.
  - **«Endereço dos mosaicos»**, por omissão o da OSM, com `{z}`, `{x}` e `{y}`.
  - **«Atribuição dos mosaicos»** (texto, opcional): junta-se à atribuição fixa «© OpenStreetMap», que fica sempre
    (os mosaicos auto-alojados também vêm dos dados da OSM).
- **Endereços inválidos** (sem `http(s)://`, ou mosaicos sem `{z}`/`{x}`/`{y}`): o mapa e a localização avisam e não
  os usam. A página das definições não valida endereços (é texto, como nas outras extensões).

### Os fornecedores (contratos)
- **`GeocodingProvider`:** `geocode(morada) → { latitude, longitude, precisão } | null`, com um erro próprio para as
  falhas que se repetem mais tarde (tempo esgotado, 5xx, 429). O adaptador do **Nominatim** serve os dois (o
  público e o próprio falam a mesma API).
- **`TileProvider`:** só o endereço e a atribuição, que o navegador usa; o servidor não toca nos mosaicos.
- **Regra de dois:** o contrato da geocodificação fixa-se quando houver um segundo fornecedor real (um comercial, se
  algum dia for preciso). Até lá vive no módulo.
- **O pedido ao Nominatim:**
  - `GET /search?format=jsonv2&limit=1` com a morada estruturada (`street`, `postalcode`, `city`, `country`) e
    `accept-language=pt`;
  - sem resultado, uma segunda tentativa só com o código postal, a localidade e o país;
  - `User-Agent: OpenCRM/1 (geocodificação)`, 10 s de tempo máximo, sem redireções, resposta até 1 MB;
  - não vai nenhum dado além da morada (nem o nome da empresa).
- **A precisão** vem do `place_rank` e do `addresstype` da resposta:
  - «Porta» (30 ou mais);
  - «Rua» (26 a 29);
  - «Código postal» (o tipo `postcode`);
  - «Localidade» (13 a 25);
  - «Região» (abaixo de 13).

### A posição de cada empresa
- **Tabela própria `MapLocation`**, uma linha por empresa (apaga-se com ela). Guarda:
  - o estado: «À espera», «Encontrada», «Não encontrada» ou «Falhou»;
  - a latitude, a longitude e a precisão;
  - a origem: «Localizada» ou «À mão», e quem a pôs à mão;
  - o fornecedor e a data;
  - as tentativas e quando tentar outra vez.
- **O módulo não altera as tabelas do núcleo:** desligado, as posições ficam guardadas e não aparecem em lado nenhum.
- **A chave da morada:** é a morada, o código postal, a localidade e o país, em minúsculas e sem espaços a mais (uma
  função SQL, `maps_address_key`). Quando a morada da empresa muda, a posição antiga deixa de valer:
  - a linha volta a «À espera», sem coordenadas;
  - mesmo que tivesse sido posta à mão, porque era a posição da morada antiga.
- **Empresas sem morada nenhuma** não entram (a linha apaga-se), exceto se alguém as posicionar à mão.

### A fila (tarefa agendada `maps.geocode`, de minuto a minuto)
1. **Acerta as linhas com as empresas**, por SQL e sem pedidos para fora:
   - cria as que faltam;
   - volta a pôr «À espera» as de morada mudada;
   - apaga as de empresas sem morada.
2. **Localiza as que estão «À espera»** e chegou a hora:
   - **Público:** no máximo 4 pedidos por passagem, com 1 s entre eles. Cada empresa gasta 1 ou 2 pedidos.
   - **Próprio:** até 120 por passagem.
   - **«Só à mão»:** não localiza nenhuma.
3. **Antes de pedir, procura a mesma morada já localizada** (noutra empresa) e copia o resultado, «Não encontrada»
   incluída. A mesma pesquisa nunca vai duas vezes ao fornecedor.
4. **Não encontrada:** fica assim até a morada mudar ou alguém pedir «Localizar outra vez».
5. **Falhas que se repetem:**
   - volta a tentar ao fim de 5 min, 10, 20… até 24 h;
   - à quinta, fica «Falhou» (na lista «Por localizar», com «Tentar outra vez»);
   - um 429 ou 403 do fornecedor para a passagem inteira.
- **O registo da passagem** diz quantas foram localizadas, não encontradas e falhadas. Nenhuma morada vai para o
  registo.
- **Um só processo:** os pedidos ao Nominatim público passam por um só limitador. O «Localizar agora» da ficha e a
  fila partilham-no.

### A página do mapa (`/mapa`)
- **O mapa:** Leaflet, carregado só nesta página e no cartão da ficha. Abre em Portugal.
- **Agrupamento no servidor, por quadrículas** do tamanho de uns 64 píxeis no zoom pedido:
  - `GET /maps/companies?south=&west=&north=&east=&zoom=` devolve grupos (posição média e quantas) e pontos (as
    quadrículas com uma só empresa);
  - no máximo 1000 quadrículas, com aviso «há mais: aproxima»;
  - o tamanho da resposta tem limite, seja qual for o número de empresas.
- **Filtros**, numa linha por cima do mapa:
  - o estado da empresa;
  - o responsável (seletor com pesquisa);
  - «Com assistências em aberto» (só com o módulo das assistências).
- **Pontos** coloridos pelo estado da empresa:
  - clicar mostra o nome, a morada e a precisão, com a ligação para a ficha;
  - clicar num grupo aproxima o mapa sobre ele.
- **Procurar uma empresa** (o seletor de empresas): o mapa vai até ela. Sem posição, diz porquê.
- **«Perto de mim»:** centra na posição do navegador. Não se guarda nem vai ao servidor. Só aparece onde o navegador
  a dá (HTTPS ou localhost).
- **Lista «Por localizar»** ao lado, paginada e com pesquisa:
  - as «À espera», «Não encontrada», «Falhou» e as de precisão fraca (código postal, localidade, região);
  - cada linha tem «Posicionar»: aparece um marcador para arrastar, com «Guardar» e «Cancelar».
- **A atribuição** fica sempre no canto do mapa.

### O cartão «Mapa» na ficha da empresa
- **Um mapa pequeno com a posição**, a precisão e a origem («Posta à mão por …»), ou o estado:
  - «À espera de localização»;
  - «Morada não encontrada»;
  - «A localização falhou»;
  - «Sem morada».
- **Ações (quem pode alterar a empresa):**
  - **«Corrigir no mapa»:** arrastar o marcador e guardar;
  - **«Localizar outra vez»:** tira a correção à mão e pede já ao fornecedor (só com um configurado);
  - **«Ver no mapa grande».**

### Permissões
- **Ver o mapa e as posições:** quem vê as empresas (todos os papéis; as empresas não têm âmbitos).
- **Corrigir e pedir a localização:** a área de escrita «Empresas». «Leitura apenas» só vê.

### Campos configuráveis (Fase F)
**A posição não entra no dicionário dos campos.** Não é um campo que alguém escreva num formulário: vem do fornecedor
ou do arrastar do marcador, como a coluna de pesquisa das empresas. Não há campos personalizados numa posição. A
morada, de onde vem, já é um campo da empresa com as suas regras. Decisão a rever.

### Tempo real
Uma passagem que mude posições, e cada correção, avisam `maps` (o mapa e o cartão voltam a pedir).

### Dados pessoais (10c)
- **Quem pôs a posição à mão:** `AUTHOR` (fica, com o nome anónimo).
- **A posição é da empresa:** apaga-se com ela.
- **Um empresário em nome individual** tem a morada como dado pessoal. Por isso:
  - o fornecedor por omissão é «Só à mão»;
  - o público diz para onde vão as moradas;
  - a produção usa o próprio (M4).

### Auditoria
- **Fica registado:**
  - corrigir à mão (`maps.location.manual`, com a empresa e as coordenadas);
  - pedir outra vez (`maps.location.relocate`).
- **As definições** já ficam registadas pelas extensões.
- **As moradas não vão para a auditoria nem para os registos das passagens.**

### API (módulo `mapas`)
- `GET /maps/config`: os mosaicos (endereço e atribuição), o fornecedor e se está pronto.
- `GET /maps/companies?south=&west=&north=&east=&zoom=&status=&ownerId=&openService=`: os grupos e os pontos.
- `GET /maps/pending?problem=&q=&cursor=&limit=`: a lista «Por localizar» (`{items,nextCursor}`, máximo 100, pesquisa
  sem acentos).
- `GET /maps/companies/:id/location`: a posição de uma empresa (ou o estado).
- `PUT /maps/companies/:id/location`: corrigir à mão (`{latitude, longitude}`).
- `POST /maps/companies/:id/locate`: localizar outra vez. Sem fornecedor, 400 «Sem fornecedor de localização:
  posiciona à mão».

### Migração
- **Os tipos novos:** `MapLocationStatus`, `MapAccuracy` e `MapLocationSource`.
- **A tabela `MapLocation`:**
  - os índices pelo estado e pela hora da tentativa, e pela latitude e longitude;
  - CHECK: «Encontrada» exige coordenadas e só ela as tem;
  - CHECK: a latitude entre -90 e 90 e a longitude entre -180 e 180.
- **A função `maps_address_key`.**
- Só acrescenta: nada muda nas tabelas existentes.

### Fora do 10g1
- **A rota do dia** (10g2).
- **Moradas nos contactos e nas leads:** não têm morada; entram quando a tiverem.
- **As zonas por responsável** (§9, «mais tarde»).
- **Arrastar a morada a partir do mapa** (geocodificação inversa).

### Validação prevista
- **Unitários:**
  - a precisão;
  - o pedido ao Nominatim;
  - a leitura da resposta;
  - o tamanho das quadrículas;
  - a caixa do mapa;
  - as esperas entre tentativas;
  - os endereços dos mosaicos;
  - o ritmo de cada fornecedor.
- **e2e com um Nominatim falso** (um servidor HTTP local, como «Nominatim próprio»):
  - o módulo desligado;
  - a fila cria, localiza, tenta só com o código postal, «Não encontrada» e reaproveita a mesma morada (um só pedido);
  - a morada mudada;
  - as falhas e as esperas;
  - «Só à mão» não faz pedidos;
  - corrigir à mão e as permissões;
  - localizar outra vez;
  - os grupos e os pontos com os filtros;
  - a lista paginada com pesquisa.
- **Prova por mutação.**
- **Navegador:** o mapa com os mosaicos, os grupos, os filtros, a correção e o cartão na ficha, com o Nominatim falso.
- **O resto, como sempre:**
  - o tsc e a compilação do frontend;
  - a base de testes igual ao schema;
  - o Docker;
  - o `pnpm audit`.

### Execução do 10g1

- **Feito como planeado:**
  - o módulo `mapas` (desligado por omissão) com «Só à mão» por omissão, o Nominatim público (só para testes) e o
    próprio; as definições validadas em conjunto (o endereço do próprio, os mosaicos com `{z}`, `{x}` e `{y}`);
  - a tabela `MapLocation` (uma por empresa) com a chave da morada calculada na base de dados, para a fila acertar
    as posições com as moradas num só `UPDATE`;
  - a fila `maps.geocode` de minuto a minuto, ao ritmo de cada fornecedor (o público: 4 por passagem, 1 por segundo),
    com a segunda tentativa só pelo código postal e a localidade, o reaproveitamento da mesma morada sem pedido, as
    esperas crescentes e a paragem quando o fornecedor responde 429 ou 403;
  - a página `/mapa` (grupos, pontos, filtros, «Perto de mim», a lista «Por localizar» paginada com pesquisa) e o
    cartão «Mapa» na ficha, com a correção à mão e «Localizar outra vez».
- **Ajustes durante a execução:**
  - as fusões de empresas não passam a posição da que desaparece para a que fica (cada empresa só tem uma): o mapa das
    fusões ganhou a marca «não se move», e o teste estrutural continua a exigir todas as chaves para a empresa;
  - no browser, dois grupos de quadrículas vizinhas podiam ficar quase no mesmo sítio (um tapava o outro e o número à
    vista ficava errado): o mapa junta os marcadores a menos de 40 píxeis, somando as empresas;
  - «Localizar outra vez» sobre uma posição posta à mão pede confirmação (perdia-a sem aviso).
- **Validação:**
  - unitários 729/729; e2e 881 (8 testes novos dos mapas, com um Nominatim falso). Uma corrida completa teve 2 falhas:
    a das fusões (corrigida, acima) e uma corrida no teste dos números de série concorrentes dos equipamentos, que
    passa sozinha e não toca no código do 10g1;
  - a base de testes igual ao schema; a migração verificada contra uma base sombra;
  - prova por mutação: 67 de 67 apanhadas. A última («agrupa sempre», `>=` trocado por `>` no zoom sem grupos) só foi
    apanhada depois de o teste ganhar duas empresas no mesmo prédio;
  - browser (o Carlos, comercial, com o Nominatim falso):
    - os mosaicos da OSM com «© OpenStreetMap», os grupos a dividirem-se ao aproximar, os pontos com a cor do estado
      e a bolha com a morada e a precisão;
    - os filtros (estado, só com assistências em aberto);
    - «Posicionar» a partir da lista, a arrastar o marcador, e a lista a baixar de 2 para 1;
    - o cartão na ficha: «Precisão: porta», a correção à mão («Posta à mão por Carlos Comercial») e «Localizar outra
      vez» com a confirmação;
    - a leitura apenas vê o cartão sem as ações (e a API recusa com 403);
    - uma empresa nova localizada pela tarefa agendada («1 localizada(s)»), e as definições do módulo;
  - Docker: as imagens do backend e do frontend constroem;
  - `pnpm audit`: 5 moderadas e 4 altas. As altas são todas do `ws` 8.23.1 (vem com o socket.io), avisos novos que
    também estão no master; o Leaflet não traz nenhuma;
  - não ensaiada numa cópia da base de desenvolvimento (a migração só acrescenta).

---

## Pacote 10g2 — Mapas: rota do dia (plano, 2027-01-01)

As visitas de um dia de uma pessoa, por ordem, no mapa, com a distância e a duração e a ligação para a navegação.

**As regras dos serviços** (lidas a 2027-01-01, podem mudar sem aviso):
- **OSRM público** (`router.project-osrm.org`, servidor de demonstração):
  - no máximo 1 pedido por segundo;
  - um `User-Agent` próprio da aplicação;
  - só uso razoável e não comercial, sem garantias;
  - a atribuição dos dados (ODbL) e da origem das rotas (OSRM) à vista.
- **API do OSRM:**
  - as coordenadas vão como `longitude,latitude` separadas por `;`;
  - a distância vem em metros e a duração em segundos, por troço (`legs`);
  - o serviço `trip` (a ordem mais curta) só aceita uma rota aberta com o fim fixo (`roundtrip=false` exige
    `source=first&destination=last`). Por isso **a ordem calcula-se do nosso lado**, sobre a matriz do serviço
    `table`.
- **Ligações do Google Maps** (`https://www.google.com/maps/dir/?api=1`):
  - sem chave;
  - origem, destino e paragens intermédias (`waypoints`, separadas por `|`) aceitam `latitude,longitude`;
  - no máximo 9 paragens intermédias (3 nos browsers dos telemóveis);
  - sem origem, parte da posição do aparelho.

### O que entra na rota
- **As tarefas do dia:**
  - as de uma pessoa (a responsável), com o momento na agenda (o início marcado, senão o prazo) nesse dia, no fuso do
    browser;
  - dos tipos escolhidos: por omissão «Visita» e, com o módulo das assistências ligado, «Assistência»;
  - as canceladas ficam de fora; as concluídas entram, marcadas «Feita» (a rota é o dia, não só o que falta).
- **A paragem é a empresa da tarefa**, na posição que o 10g1 guardou:
  - duas tarefas na mesma empresa são uma paragem só (com as duas);
  - as tarefas sem empresa ficam de fora, numa lista «Sem empresa»;
  - as empresas sem posição também ficam de fora, numa lista «Sem posição», com a ligação para a ficha.
- **No máximo 25 paragens.** Se houver mais, ficam as primeiras 25 pela hora, com um aviso.

### A ordem
- **«Pela hora»** (por omissão): pelo momento na agenda; empate pelo nome da empresa.
- **«Mais curta»:**
  - ignora as horas e começa no ponto de partida;
  - ordena pelo vizinho mais próximo, melhorado com 2-opt (determinístico; com 25 paragens é instantâneo);
  - usa a matriz de durações do OSRM (`table`) ou, sem fornecedor, as distâncias em linha reta;
  - com «Voltar ao ponto de partida», o caminho fecha no início.
- **O ponto de partida:**
  - «Sede»: a definição `routeBase` (`latitude, longitude`); é a partida por omissão quando está definida;
  - «A minha posição»: a do browser, só em contexto seguro. Vai no pedido e não se guarda;
  - «A primeira paragem»: a partida por omissão sem sede.

### Distância e duração (o contrato `RoutingProvider`)
- **A definição `router`:**
  - «Em linha reta» (por omissão): nada sai da rede. A distância é a do círculo máximo e a duração não se mostra;
  - «OSRM público» (só para testes);
  - «OSRM próprio» (`osrmUrl`).
- **Os pedidos:**
  - `table` (só para «Mais curta») e `route` com a geometria simplificada em GeoJSON, para desenhar o caminho pelas
    estradas;
  - ao OSRM vão **só coordenadas**, nunca moradas nem nomes;
  - o público a 1 pedido por segundo (o mesmo `RequestPacer` do 10g1), com o `User-Agent` do OpenCRM;
  - uma memória de 10 minutos para o mesmo pedido (as mesmas coordenadas e opções), no máximo 200 entradas: mudar de
    separador e voltar não repete pedidos.
- **Se o OSRM falhar:** a rota é em linha reta, com o aviso «O OSRM não respondeu: distâncias em linha reta».
- **Atribuição:** a rota vinda do OSRM mostra «Rotas: OSRM» junto de «© OpenStreetMap».

### Ausências (módulo `ferias`)
- Se a pessoa tiver uma ausência aprovada nesse dia: «Ausente neste dia» (ou «de manhã» / «à tarde» nos meios dias).
- **O tipo da ausência** só aparece a quem o pode ver, com a regra da agenda (os tipos sensíveis escondem-se).
- **O aviso** só aparece a quem vê as ausências dessa pessoa (a própria, as chefias e a gestão das férias). Aos
  outros não se diz nada.

### A navegação
- **«Abrir no Google Maps»:** a partida, as paragens e o fim (ou o regresso).
  - Com mais de 9 paragens intermédias, parte-se em várias ligações («Parte 1», «Parte 2»…), cada uma a começar onde
    a anterior acabou.
  - Com a partida «A primeira paragem», a primeira ligação não tem origem: o Google Maps parte da posição do aparelho.
- **Em cada paragem, «Navegar»:** só o destino, a partir da posição do aparelho.

### A página
- **Separadores «Mapa» e «Rota do dia» na página do mapa** (`/mapa` e `/mapa/rota`).
- **Filtros:**
  - a pessoa (por omissão, quem está a ver);
  - o dia (por omissão, hoje), com «‹» e «›»;
  - os tipos;
  - a ordem, a partida e o regresso.
- **O mapa:** as paragens numeradas, a partida e o caminho (o do OSRM, ou segmentos em linha reta).
- **A lista:**
  - a hora, a empresa, a morada, as tarefas (com ligação) e a precisão da posição, quando não é a porta ou a rua;
  - o troço até lá (km e minutos);
  - os totais;
  - «Navegar» em cada paragem.

### Permissões
- **Ver a rota:** todos os papéis. A pessoa tem de estar no âmbito das tarefas de quem pergunta (as suas, as da
  equipa ou todas). Fora do âmbito: 403 «Não podes ver as tarefas desta pessoa».
- **As tarefas** passam pelo mesmo âmbito.
- **Escrita:** não há. Por isso não há auditoria.

### Campos configuráveis, dados pessoais e migração
- **Campos configuráveis:** sem entidade nova, por isso nada no dicionário dos campos.
- **Dados pessoais:**
  - a posição do browser não se guarda;
  - as ausências seguem as regras do 10d.
- **Migração:** não há. As definições novas ficam nas do módulo.

### API (módulo `mapas`)
- `GET /maps/route?userId&date&tz&typeIds&order=TIME|SHORTEST&start=BASE|FIRST|HERE&lat&lng&roundTrip`. Devolve:
  - as paragens, por ordem;
  - os troços e os totais;
  - a geometria;
  - o fornecedor usado;
  - os avisos;
  - as listas «Sem empresa» e «Sem posição»;
  - as ligações do Google Maps.
- `GET /maps/config` ganha `router`, `routerProblem` e `hasRouteBase`.

### Tempo real
- As mudanças nas tarefas, assistências, empresas e posições atualizam a rota aberta (chave `maps-route`).

### Fora do 10g2
- Zonas por responsável.
- Guardar rotas ou reordenar à mão.
- Janelas de horário na otimização.
- O Waze (só aceita um destino).

### Validação prevista
- **Unitários:**
  - a ordem (vizinho mais próximo e 2-opt, aberta e fechada, partida fixa, 0, 1 e 2 paragens);
  - a distância em linha reta;
  - a leitura das respostas do OSRM;
  - as ligações do Google Maps e a divisão em partes;
  - as definições (`routeBase`, `osrmUrl`).
- **e2e com um OSRM falso** (um servidor HTTP local, como «OSRM próprio»):
  - o módulo desligado;
  - o âmbito;
  - os tipos, e as assistências desligadas;
  - as paragens juntas por empresa, «Sem empresa» e «Sem posição»;
  - as duas ordens, as três partidas e o regresso;
  - a ausência (e o tipo sensível escondido);
  - a falha do OSRM;
  - a memória (um pedido para dois iguais);
  - o limite de 25 paragens.
- **Prova por mutação.**
- **Browser:** a rota de um comercial com o OSRM falso, a troca de ordem e de partida, as ligações, e o aviso de
  ausência.
- **O resto, como sempre:**
  - o tsc e a compilação do frontend;
  - a base de testes igual ao schema;
  - o Docker;
  - o `pnpm audit`.

### Execução do 10g2

- **Feito como planeado:**
  - a rota do dia em `/mapa/rota`, ao lado do mapa (separadores «Mapa» e «Rota do dia»), com a pessoa e o dia no
    endereço;
  - as visitas e as assistências por omissão, juntas por empresa, com as concluídas marcadas «Feita» e as listas
    «Sem posição no mapa» e «Sem empresa»; no máximo 25 paragens, com aviso;
  - a ordem pela hora ou a mais curta (vizinho mais próximo e 2-opt sobre a matriz do OSRM), a partida da sede, da
    posição do browser ou da primeira paragem, e o regresso;
  - o OSRM público (ao ritmo de 1 pedido por segundo) ou o próprio, só com coordenadas, com 10 minutos de memória e a
    queda para a linha reta com aviso;
  - o aviso de ausência pelas regras das férias, as ligações para o Google Maps partidas em troços, e «Navegar» por
    paragem.
- **Ajustes durante a execução:**
  - o vizinho mais próximo e o 2-opt ficaram em funções separadas, para se poderem testar sozinhos: a prova por
    mutação mostrou que o teste da ordem mais curta não distinguia um vizinho errado nem um 2-opt de uma só volta;
  - saiu código que não fazia nada: a chave da memória do OSRM já não leva os parâmetros (são fixos por serviço), as
    ligações do Google já não têm um caso especial para a partida sozinha, e o erro de fuso desconhecido da base de
    dados não pode acontecer (o fuso é validado antes);
  - no browser, com uma só paragem e sem partida aparecia «1 paragem · 0 m» e a atribuição do OSRM sem rota nenhuma:
    os totais só aparecem com troços, e a atribuição só quando o OSRM desenhou o caminho;
  - no seletor da pessoa, limpar a escolha volta à própria pessoa («Eu»), em vez de «Sem responsável».
- **Validação:**
  - unitários 745/745 (16 novos da rota). Numa das corridas, um teste da faturação por ficheiros excedeu os 5 s com o
    disco ocupado; sozinho passa;
  - e2e 888 (7 testes novos da rota, com um OSRM falso). A corrida completa teve 3 falhas em duplicados e contratos
    (um `beforeEach` a exceder os 30 s ao limpar a base, e o que veio daí); as duas suites passam sozinhas (16/16) e
    não tocam no código do 10g2;
  - a base de testes igual ao schema (o 10g2 não tem migração);
  - prova por mutação: 92 de 92 apanhadas. Quatro ficaram de fora por serem equivalentes: o `Math.min(1, …)` do
    haversine, o 2-opt a aceitar trocas iguais, a chave da memória sem o endereço (há uma memória por serviço) e as
    posições não encontradas (não têm coordenadas);
  - browser (o Carlos, comercial, com um OSRM falso):
    - a rota pela hora (6 paragens, 63 km, 1 h 57 min) e a mais curta com regresso (43,1 km), com o caminho no mapa,
      os troços, «Feita», «Posição aproximada: código postal», o regresso, «Sem posição no mapa» e «Sem empresa»;
    - a ligação do Google com a sede como origem, «Navegar» só com o destino, ambas num separador novo;
    - o Tiago (equipa do Carlos): «Ausente neste dia» sem o tipo (doença, sensível), e a assistência a abrir a página
      dela;
    - o dia seguinte pelo botão e a partida na primeira paragem;
    - o OSRM desligado: o aviso, as linhas tracejadas, «(em linha reta)» sem duração e sem a atribuição do OSRM;
    - as definições (como administradora): a sede mal escrita recusada com a mensagem certa;
  - Docker: as imagens do backend e do frontend constroem;
  - `pnpm audit`: 5 moderadas, nenhuma alta.

---

## Pacote 10h — Atendimento (plano, 2027-01-01)

A caixa dos pedidos dos clientes (decisão M1, leitura 1): cada pedido é um item de trabalho do tipo «Pedido de
atendimento», com a conversa à parte, independente do canal. É grande de mais para um pacote só:

| Pacote | Entrega |
|---|---|
| **10h1 — Pedidos por email** | O módulo, o tipo, a conversa; a entrada pelas regras da entrada por email; as respostas do cliente a juntarem-se ao pedido; responder e notas internas a partir do CRM, com os modelos de email; a caixa com os separadores; a conversão em assistência |
| **10h2 — Outros canais** | O contrato `ChannelProvider` (email + WhatsApp, regra de dois); WhatsApp a entrar e a sair pela API pública (o n8n + WAHA que já existe); a chamada perdida (Zadarma) a criar pedido; o formulário pela API pública; o pedido criado à mão (telefone, balcão) |
| **10h3 — Fila e prazos** | Os pedidos por atribuir e a atribuição por regra (rotativa); etiquetas; prazos de primeira resposta e de resolução (as políticas de SLA) |
| **10h4 — Métricas e conversões** | Métricas (primeira resposta, resolução, volume por canal e por pessoa); a conversão em lead e em encomenda (dividido do 10h3 a 2027-01-02) |

### 10h1 — Pedidos por email

**Módulo `atendimento`** («Atendimento»): desligado por omissão, depende de «Entrada por email» (que depende de
«Email»). Desligado:
- não há API;
- as regras que criam pedidos falham no registo das entradas, com o motivo, como os outros destinos;
- as respostas aos pedidos juntam-se à ficha como nota na timeline, como na entrada por email.

**O tipo:**
- tipo de sistema `PEDIDO`, «Pedido de atendimento» (ícone `headphones`, cor `indigo`);
- só o atendimento cria itens deste tipo: as tarefas não se criam com ele nem mudam de ou para ele (os pedidos
  precisam do canal e do cliente);
- apagar o pedido apaga a conversa; os emails ficam na caixa.

**Modelo:**
- `ServiceRequest`, com chave = o item de trabalho:
  - `number` sequencial (`AT-0001`) e `channel` (`EMAIL`; os outros no 10h2);
  - o cliente: `customerName` e `customerAddress` (o email, em minúsculas);
  - a caixa de onde se responde (`accountId`);
  - `firstResponseAt`, `lastMessageAt` e `awaiting` (`US`: a última mensagem é do cliente; `CUSTOMER`: é nossa);
  - a assistência em que se converteu (`serviceCaseId`).
- `ServiceRequestMessage`:
  - o pedido, o tipo (`INBOUND`, `OUTBOUND`, `NOTE`), o canal e o autor (nas nossas);
  - o email (`emailMessageId`, único) ou o texto (`body`, só nas notas);
  - a data.
- **O texto dos emails não se copia:** lê-se do email. Assim a conservação e a anonimização dos emails (10c2) valem
  também para a conversa.
- O contacto e a empresa são os do item de trabalho (`contactId`, `companyId`); a prioridade, o responsável e o
  estado também.

**Estados** (os do item de trabalho, com nomes de atendimento):
- `PENDING` «Novo»: ainda sem resposta nossa;
- `IN_PROGRESS` «Em curso»;
- `DONE` «Resolvido»;
- `CANCELLED` «Fechado» (lixo, sem tratamento).

**Transições:**
- a primeira resposta passa «Novo» a «Em curso»;
- uma resposta do cliente a um pedido resolvido reabre-o («Em curso»);
- num pedido fechado, a resposta só se junta;
- «À espera de nós» e «À espera do cliente» vêm de `awaiting`, nos pedidos em aberto.

**A entrada:**
- **Regras:** a entrada por email ganha o destino «Pedido de atendimento».
- **O que se cria:**
  - o título é o assunto (ou «Email de …»);
  - o cliente é o remetente, com o contacto e a empresa que o email já encontrou;
  - a caixa é a da mensagem, e o responsável é o da regra, avisado como nas outras entradas;
  - a mensagem fica como primeira da conversa, e o registo das entradas fica como hoje.
- **As respostas do cliente:** antes das regras e das outras fichas, a mensagem junta-se ao pedido em dois casos.
  1. O `In-Reply-To` ou as `References` apontam para qualquer email da conversa, nosso ou dele.
  2. O assunto tem `[AT-0001]` e o remetente é o cliente do pedido (sem isto, qualquer pessoa entrava na conversa de
     outra).
- **Ao juntar-se:**
  - a mensagem fica na conversa e o pedido passa a «À espera de nós»;
  - reabre se estava resolvido;
  - o responsável é avisado (notificação nova «Respostas nos meus pedidos»), exceto se foi ele a escrever.

**Responder** (`POST /service-requests/:id/reply`, texto até 20 000 caracteres, com «e resolver» opcional):
- sai da caixa do pedido (ou da primeira, se a do pedido já não existir) para o cliente;
- o assunto é `Re: <assunto> [AT-0001]`, com a marca uma só vez;
- os cabeçalhos: `In-Reply-To` = o último email do cliente, e `References` = os emails da conversa (os últimos 20);
- fica como email enviado na caixa, ligado ao contacto e à empresa do pedido, e como mensagem nossa na conversa;
- se o SMTP falhar: `502` «O email não saiu: …» e nada se grava;
- texto simples, sem anexos nem Cc (fica para depois).

**O resto do pedido:**
- **Notas internas** (`POST /service-requests/:id/notes`, até 5 000 caracteres): ficam na conversa, marcadas, e
  nunca saem.
- **Modelos:** o compositor insere um modelo de email ativo com as variáveis de sempre (`{nome_cliente}`, `{empresa}`,
  `{responsavel}`, `{telefone}`, `{email}`), como no «Novo email».
- **Responsável, prioridade, estado, contacto e empresa:** mudam-se pela API das tarefas (`PATCH /tasks/:id`), com
  as regras, as automações e os avisos de sempre.
- **Converter em assistência** (`POST /service-requests/:id/convert`, com o módulo das assistências ligado):
  - cria a assistência pelo serviço das assistências: o título do pedido, o problema = o texto do primeiro email, o
    contacto, a empresa, a prioridade e o responsável escolhido (por omissão, o do pedido);
  - guarda a ligação, deixa uma nota «Convertido na assistência AS-0007» e resolve o pedido (opcional, ligado por
    omissão);
  - só uma vez por pedido (`409`).

**A caixa:**
- `GET /service-requests`, com os separadores:
  - «Em aberto», «À espera de nós», «À espera do cliente», «Resolvidos» e «Fechados»;
  - «Só os meus»;
  - pesquisa sem acentos (número, título, cliente);
  - paginada por cursor, a mais recente primeiro (`lastMessageAt`).
- `GET /service-requests/counts`: os meus à espera de nós (no menu).
- `GET /service-requests/:id`: o pedido.
- `GET /service-requests/:id/messages`: a conversa, paginada (50 de cada vez, das mais recentes para trás), com os
  anexos e a marca «conteúdo apagado».

**Permissões:**
- ver um pedido = ver a tarefa (o âmbito das tarefas, 10b2);
- responder, notas e converter = a área «Tarefas» para escrever, mais ver o pedido;
- a leitura apenas lê.

**Tempo real:** o recurso `service-requests` (e `tasks`), a cada mensagem e mudança.

**Dados pessoais:**
- o autor das mensagens entra no registo das referências a utilizadores (autor);
- anonimizar um contacto apaga o nome e o endereço do cliente nos pedidos dele;
- as notas são texto livre: a exportação do contacto já lista as tarefas (os pedidos incluídos), para se reverem.

**Campos configuráveis:**
- o pedido é um item de trabalho: o título, a descrição, a prioridade e os campos personalizados das tarefas passam
  pelas regras;
- as colunas do `ServiceRequest` são de sistema e não entram no dicionário.

**Migração:**
- o destino novo nas regras e o tipo `PEDIDO`;
- as duas tabelas, com a sequência do número e as restrições (uma mensagem tem email ou texto).

**Interface:**
- `/atendimento` (menu «Atendimento», com o número dos meus à espera de nós);
- **a caixa** à esquerda;
- **à direita, a conversa:** os emails com os anexos, as nossas respostas e as notas com outra cor;
- **o compositor:** «Responder» ou «Nota interna», o modelo, e «Responder e resolver»;
- **o painel do pedido:**
  - o cliente (ligações e seletores do contacto e da empresa), o responsável, a prioridade e o estado;
  - «Resolver», «Fechar» e «Reabrir», e «Converter em assistência»;
- abrir um pedido a partir da agenda ou das tarefas leva ao atendimento;
- nas regras da entrada por email, o destino «Pedido de atendimento».

**Fora do 10h1:**
- os outros canais e o pedido à mão (10h2);
- os pedidos por atribuir, as etiquetas, o SLA e as métricas (10h3);
- anexos, HTML e Cc nas respostas;
- juntar dois pedidos.

**Validação:**
- unitários: a marca do assunto, os cabeçalhos da resposta, o «à espera de» e as transições;
- e2e:
  - a entrada pela regra;
  - as respostas pelos cabeçalhos e pela marca (e a marca de outro remetente não junta);
  - responder, com o SMTP falso, os cabeçalhos e a falha;
  - as notas, a reabertura, o fechado que não reabre;
  - os separadores e a pesquisa, o âmbito, a leitura apenas, o módulo desligado;
  - a conversão, a notificação, a anonimização;
- prova por mutação, a base de testes igual ao schema, a migração contra a base sombra, o Docker e o browser.

### Execução do 10h1

- **Feito como planeado:**
  - o módulo `atendimento` (desligado por omissão, depende da entrada por email), o tipo fechado `PEDIDO` e as duas
    tabelas, com a restrição «email ou texto» e a pesquisa sem acentos por trigger;
  - a entrada pelo destino novo das regras, as respostas do cliente pelos cabeçalhos ou pela marca do próprio cliente,
    a reabertura do resolvido e o aviso ao responsável;
  - responder da caixa do pedido (assunto, `In-Reply-To` e `References`), o `502` sem gravar nada quando o SMTP falha,
    as notas internas, os modelos e «Enviar e resolver»;
  - a caixa com os separadores, «Só os meus», a pesquisa pelo cliente, pelo assunto e pelo número, as contagens no menu
    e a conversa paginada;
  - converter em assistência uma só vez, com o texto do primeiro email, a nota e a ligação;
  - a anonimização do cliente e dos emails da conversa, o autor das mensagens nas referências a utilizadores.
- **Ajustes durante a execução:**
  - «Enviar e resolver» recusado por uma regra ou por uma checklist obrigatória deixa a resposta gravada com aviso, e o
    pedido passa pelo menos a «Em curso», como numa resposta simples;
  - a anonimização limpa também os emails da conversa que chegaram antes de o pedido estar ligado ao contacto (esses
    emails não tinham o contacto);
  - a substituição das variáveis dos modelos passou para `lib/email-templates-api.ts`, partilhada pelo «Novo email» e
    pelo atendimento;
  - no diálogo das tarefas, o tipo de um pedido fica fixo e o tipo «Pedido de atendimento» não se oferece nas outras
    tarefas; abrir um pedido a partir das tarefas, da agenda ou do registo das entradas leva ao atendimento;
  - no browser, a caixa, a conversa e o painel só cabem lado a lado em ecrãs largos (2xl): abaixo disso, com um pedido
    aberto, a caixa esconde-se e «← Pedidos» volta a ela;
  - a conversa pede 30 mensagens de cada vez (o plano dizia 50).
  - Não ficou feito: o aviso ao responsável é sempre enviado, mesmo que seja ele o remetente (caso raro, fica para o
    10h3).
- **Validação:**
  - unitários 751/751 (6 novos das regras do atendimento);
  - e2e 895/895 na corrida completa; depois disso, 1 teste novo (a resposta sai da primeira caixa quando a do pedido já
    não existe) e testes reforçados pela prova por mutação, com as 8 do atendimento a passar;
  - a base de testes igual ao schema e a migração contra a base sombra sem diferenças;
  - prova por mutação: 76 apanhadas e 2 equivalentes. Uma é a mensagem repetida (a entrada de emails já descarta o
    `messageId` repetido antes de juntar), e a outra a caixa inexistente (a chave estrangeira põe a caixa a nulo, por
    isso nunca fica um id sem caixa). A primeira corrida deixou 6 sobreviventes por testes fracos: o último email do
    cliente nos cabeçalhos, a resposta com o módulo desligado, a marca com o remetente em maiúsculas, a contagem sem os
    resolvidos, o assunto vindo do email e o responsável escolhido na conversão;
  - Docker: as imagens do backend e do frontend constroem-se;
  - browser (com um SMTP falso): a caixa e o contador no menu, responder com um modelo (assunto e cabeçalhos
    verificados no SMTP), a resposta do cliente a chegar em tempo real, a nota, a conversão em assistência, o destino
    novo nas regras, e a leitura apenas sem compositor nem botões;
  - a migração não foi ensaiada numa cópia da base de desenvolvimento (o modo automático não o permite); ficou
    verificada contra a base sombra.

### 10h2 — Outros canais (plano, 2027-01-01)

Os pedidos deixam de chegar só por email: WhatsApp, chamadas perdidas, o formulário do site e o pedido registado à mão.
O pedido, a caixa, os estados e a conversa são os do 10h1; muda por onde entra e por onde se responde.

**Canais** (`ServiceChannel`, o canal por onde o pedido entrou):
- `EMAIL` (10h1), `WHATSAPP`, `PHONE` (chamada perdida ou registada à mão), `FORM` (o formulário do site) e `COUNTER`
  (balcão, registado à mão).
- **Por onde se responde** (regra pura `replyChannel`):
  - pedido de WhatsApp com número → WhatsApp;
  - outro pedido com email do cliente → email (da caixa do pedido, ou da primeira, como no 10h1);
  - sem nenhum dos dois (uma chamada perdida, um pedido ao balcão sem email) → não se responde no CRM: só notas (liga-se
    ao cliente e deixa-se nota). Responder dá `400` com a razão.
- **O cliente:** `customerAddress` é o endereço do canal de resposta (o email, ou o número de WhatsApp); a coluna nova
  `customerPhone` guarda o telefone quando se sabe (WhatsApp, chamadas, formulário, à mão) e entra na pesquisa.

**O contrato `ChannelProvider`** (regra de dois: email + WhatsApp):
- `send(pedido, texto)` envia ou põe na fila a resposta e devolve o que se grava na conversa (o email enviado, ou o
  texto com o estado de envio); se lançar, nada se grava;
- `afterSave(mensagem)` corre depois de gravada (no WhatsApp, avisa o n8n);
- o email passa a ser o primeiro adaptador (o código do 10h1, sem mudar o comportamento); o WhatsApp o segundo;
- uma suite de conformidade corre os dois adaptadores contra serviços falsos: cada um devolve um email ou um texto,
  nunca os dois nem nenhum (a mesma regra da base de dados).

**As mensagens com texto** (WhatsApp, formulário, chamadas, o pedido à mão):
- guardam o texto na conversa (`body`), porque não há email de onde o ler;
- `externalId` (o id do WAHA ou da chamada), único por canal: a mesma mensagem duas vezes não duplica;
- o estado de envio das nossas por WhatsApp (`PENDING`, `SENT`, `FAILED`, com o erro);
- `redactedAt`: anonimizar o contacto ou o prazo de conservação apaga o texto e fica a data;
- a restrição da base de dados passa a «email, ou texto, ou texto apagado».

**WhatsApp** (pela API pública, com o n8n + WAHA que já existe; o CRM nunca fala com o WAHA):
- **A entrar:** `POST /api/v1/whatsapp/messages` (`external_id`, `from`, `name`, `text`, `sent_at`).
  - O número limpa-se (`351912345678@c.us` → `+351912345678`).
  - Junta-se ao pedido de WhatsApp mais recente do número, se estiver em aberto, ou se estiver resolvido há menos de 7
    dias (reabre-o). Senão, cria um pedido novo (o título é a primeira linha do texto; o contacto e a empresa vêm do
    telefone, como nas chamadas).
  - O responsável de um pedido novo é quem criou a chave, como nas leads pela API («uma chave não é uma pessoa»).
  - O aviso e o tempo real são os das respostas por email.
  - Um `external_id` repetido devolve a mensagem que já existe (`duplicate: true`), sem juntar outra vez.
- **A sair:** responder grava a mensagem «a enviar» e dispara o evento `service_request.whatsapp_reply` (ids só). O
  n8n lê o texto e o número em `GET /api/v1/whatsapp/outbox/:id`, envia pelo WAHA e confirma em
  `POST /api/v1/whatsapp/outbox/:id/result` (`sent` com o `external_id`, ou `failed` com o erro).
  - `GET /api/v1/whatsapp/outbox`: as que estão por enviar, as mais antigas primeiro, paginadas. Para quem prefira ir
    buscá-las de tempos a tempos em vez do webhook, ou para apanhar alguma perdida.
  - Ao contrário do email (`502` e nada se grava), a falha do WhatsApp chega depois: a mensagem fica «Não saiu: …» na
    conversa, com «Tentar outra vez» (volta a «a enviar» e dispara outra vez o evento).
  - Um resultado repetido não muda nada. `sent` depois de `failed` conta (o envio atrasado), e `failed` depois de
    `sent` não.
- **Âmbito novo** `whatsapp:relay` («Passar mensagens de WhatsApp: entregar as que chegam, ler e confirmar as respostas
  a enviar»). É uma chave só para o n8n: a chave do formulário não entra nas conversas.

**O formulário do site** (`POST /api/v1/service-requests`, âmbito novo `service-requests:write`, `Idempotency-Key`
obrigatória):
- o nome, o email e/ou o telefone (pelo menos um), o assunto (opcional) e a mensagem;
- cria um pedido `FORM`: o título é o assunto (ou «Pedido de <nome>»), a mensagem é a primeira da conversa, e o
  contacto e a empresa vêm do email (ou do telefone);
- o responsável é quem criou a chave; responde-se por email, se o cliente o deu.

**A chamada perdida** (Zadarma):
- **Definições novas do atendimento:** «Chamadas perdidas criam pedidos» (desligado por omissão) e «Responsável dos
  pedidos das chamadas perdidas» (um utilizador). Por isso, as definições das extensões ganham o tipo `user`: um
  seletor de utilizadores, validado contra os utilizadores ativos.
- **Perdida** = chamada recebida que não foi atendida (`disposition` diferente de `answered`), com número.
- Na sincronização das chamadas (`zadarma.sync`), cada chamada perdida nova:
  - junta-se ao pedido `PHONE` em aberto do mesmo número, com uma mensagem «Chamada perdida de …»;
  - ou cria um pedido novo («Chamada perdida de <contacto ou número>»), com o contacto e a empresa da chamada, para o
    responsável das definições.
- Com o atendimento desligado, a opção desligada ou sem responsável ativo, não se cria nada (o resumo da tarefa diz
  quantas ficaram de fora e porquê).

**O pedido à mão** (`POST /service-requests`, área «Trabalho do dia»):
- o canal (`PHONE` «Telefone» ou `COUNTER` «Balcão»), o título, o que o cliente pediu (a primeira mensagem, marcada com
  quem a registou), o contacto e a empresa (seletores), o nome, o email e o telefone do cliente, o responsável (por
  omissão, quem regista) e a prioridade;
- o email, se houver, é por onde se responde.

**O resto:**
- **Converter em assistência:** o problema reportado é o texto da primeira mensagem do cliente (o email ou o texto).
- **Dados pessoais:**
  - anonimizar um contacto apaga também o telefone do cliente e o texto das mensagens dos pedidos dele (as notas ficam,
    como no 10h1); uma resposta por WhatsApp ainda por enviar passa a «Não saiu: o contacto foi anonimizado»;
  - a exportação do contacto inclui as mensagens com texto dos pedidos dele;
  - prazo de conservação novo, «Mensagens do atendimento» (só com o módulo ligado, mínimo 90 dias): as mensagens com
    texto mais antigas ficam sem texto. Os emails seguem o prazo dos emails, e as notas ficam.
- **Tempo real:** o do 10h1, a cada mensagem e a cada resultado de envio.
- **Campos configuráveis:** nada de novo (as colunas do pedido são de sistema; o item de trabalho passa pelas regras).

**Interface:**
- o ícone do canal na caixa e no pedido;
- **Novo pedido** na caixa (o diálogo do pedido à mão);
- na conversa, as mensagens com texto: do cliente, as nossas por WhatsApp com o estado de envio e «Tentar outra vez»,
  e «texto apagado»;
- o compositor diz por onde sai a resposta («Responder por email para …» ou «Responder por WhatsApp para …»); sem canal
  de resposta, só a nota interna, com a explicação;
- no painel, o canal e o telefone do cliente;
- nas definições do atendimento, as duas das chamadas perdidas.

**Fora do 10h2:**
- anexos e fotografias do WhatsApp (o n8n pode pôr «[imagem]» no texto);
- falar com o WAHA diretamente, sem o n8n;
- juntar pedidos de canais diferentes do mesmo cliente;
- a fila por atribuir, as etiquetas, os prazos e as métricas (10h3).

**Validação:**
- unitários: o canal de resposta, o número limpo, juntar ou criar no WhatsApp (em aberto, resolvido há 6 e 8 dias,
  fechado), a chamada perdida, a suite de conformidade dos dois adaptadores, o tipo `user` das definições;
- e2e:
  - o WhatsApp a entrar (novo, junta, reabre, repetido), as respostas pela fila, o evento, o resultado e o reenvio;
  - os âmbitos (a chave do formulário não entra no WhatsApp), o módulo desligado;
  - o formulário, o pedido à mão, responder sem canal;
  - as chamadas perdidas pela sincronização (a Zadarma simulada);
  - a anonimização, a exportação e o prazo de conservação;
- prova por mutação, a base de testes igual ao schema, a migração contra a base sombra, o Docker e o browser.

### Execução do 10h2

- **Feito como planeado:**
  - o contrato `ChannelProvider` com os adaptadores do email (o código do 10h1) e do WhatsApp, e a suite de conformidade
    que corre os dois;
  - o WhatsApp pela API pública: a entrada idempotente pelo id da mensagem, o corte dos 7 dias, a fila das respostas
    com o webhook só com os ids, o resultado do envio e «Tentar outra vez»;
  - o formulário do site (`POST /api/v1/service-requests`, com `Idempotency-Key` obrigatória), os dois âmbitos novos e
    a documentação na especificação OpenAPI e em `docs/api-publica.md`;
  - as chamadas perdidas na sincronização da Zadarma, com as duas definições novas do atendimento e o tipo `user` nas
    definições das extensões;
  - o pedido registado à mão (telefone, balcão), com o diálogo «Novo pedido»;
  - a procura do contacto e da empresa pelo email ou pelo telefone, o telefone na pesquisa;
  - os dados pessoais: anonimizar, exportar e o prazo «Mensagens do atendimento».
- **Ajustes durante a execução:**
  - o número do WhatsApp ignora o dispositivo antes do `@` (`351912345678:12@s.whatsapp.net`), que de outra forma
    entrava no número;
  - os pedidos de telefone juntam-se pelo número tal como chega. Um número nacional e o mesmo em formato internacional
    não se juntam (a Zadarma manda sempre o mesmo formato, por isso chega);
  - a resposta por enviar de um contacto anonimizado passa a «não saiu», para o n8n nunca enviar um texto que já se
    apagou;
  - no ecrã do pedido, sem canal de resposta o compositor abre nas notas e o separador da resposta explica porquê.
- **Validação:**
  - unitários 767/767 (16 novos: as regras dos canais, a conformidade dos dois adaptadores e o tipo `user`);
  - e2e: 901 na corrida completa, com uma suite nova de 5 testes. Quatro testes antigos falharam porque as listas
    fechadas (os âmbitos, as chaves da exportação e as extensões com definições) passaram a ter os itens novos. Foram
    corrigidos e voltaram a correr.
    Um deles, o das fórmulas das extensões, falhou uma vez sem relação com o 10h2 (a auditoria do disjuntor é gravada
    em segundo plano) e passou ao correr outra vez;
  - a base de testes igual ao schema e a migração contra a base sombra sem diferenças;
  - prova por mutação: 90 mutações, todas apanhadas, e 1 equivalente (validar a mensagem devolvida pelo canal: os dois
    adaptadores devolvem sempre uma válida, e a suite de conformidade prova-o). A primeira corrida deixou 4
    sobreviventes:
    - o número com o que vem depois do `@`, que levou ao ajuste do dispositivo;
    - a mensagem repetida depois de o pedido fechar;
    - o telefone inválido no formulário com email;
    - a chamada perdida a juntar-se a um pedido resolvido (o teste usava o mesmo número em formatos diferentes);
  - Docker: as imagens do backend e do frontend constroem-se;
  - browser (com um SMTP falso e o n8n simulado pela API):
    - a caixa com o ícone de cada canal;
    - a conversa do WhatsApp com o contacto encontrado pelo telefone;
    - responder por WhatsApp, «não saiu» com a razão em tempo real, «Tentar outra vez» e «enviada»;
    - o pedido do formulário só com telefone (só notas, com a razão);
    - o pedido ao balcão com o contacto encontrado pelo email e a resposta por email verificada no SMTP;
    - as definições das chamadas perdidas, com o erro sem responsável e o seletor com pesquisa;
    - a leitura apenas sem compositor nem «Novo pedido»;
  - a migração não foi ensaiada numa cópia da base de desenvolvimento (o modo automático não o permite); ficou
    verificada contra a base sombra.

### 10h3 — Fila e prazos (plano, 2027-01-02)

O 10h3 previsto era grande de mais para um pacote: divide-se em dois.

| Pacote | Entrega |
|---|---|
| **10h3 — Fila e prazos** | A equipa do atendimento; a atribuição dos pedidos novos (a quem os recebe, rotativa, ou por atribuir); a fila dos pedidos por atribuir; as etiquetas; os prazos de resposta e de resolução (as políticas de SLA do 9c) |
| **10h4 — Métricas e conversões** | As métricas (primeira resposta, resolução, cumprimento dos prazos, volume por canal e por pessoa); a conversão em lead e em encomenda |

**A equipa do atendimento** (`ServiceAgent`, uma linha por pessoa):
- quem recebe os pedidos na atribuição rotativa e é avisado dos pedidos por atribuir;
- gere-se em Configurações › Atendimento (só o Administrador), com um seletor de utilizadores com pesquisa;
- `lastAssignedAt`: quando a rotativa lhe deu o último pedido (a ordem da rotativa);
- na anonimização de um utilizador, sai da equipa (referência `SELF`, como as pessoas dos quiosques do ponto).

**A atribuição dos pedidos novos** (definição nova do atendimento, «Atribuição dos pedidos novos»):
- **«A quem os recebe»** (por omissão, como no 10h2): o responsável da regra da entrada por email, quem criou a chave
  da API, ou o responsável das chamadas perdidas;
- **«Rotativa pela equipa»:**
  - fica para quem da equipa está há mais tempo sem receber um pedido da rotativa (quem nunca recebeu primeiro,
    depois pelo nome);
  - salta quem está desativado e quem tem uma ausência aprovada hoje (com o módulo das férias ligado);
  - sem ninguém disponível, fica para quem o recebe;
  - dois pedidos ao mesmo tempo não vão para a mesma pessoa por engano (um trinco na escolha);
- **«Por atribuir»:** o pedido fica com quem o recebe, marcado como por atribuir (`queuedAt`), e a equipa é avisada
  (notificação nova «Pedidos por atribuir»);
- vale para os pedidos que entram sozinhos (email, WhatsApp, formulário, chamadas perdidas). O pedido registado à mão
  continua a ter o responsável escolhido no diálogo;
- uma mensagem que se junta a um pedido que já existe não muda nada.

**Os pedidos por atribuir:**
- **Saem da fila** quando alguém:
  - carrega em «Ficar com ele» (`POST /service-requests/:id/claim`: o responsável passa a ser quem carrega, pela API
    das tarefas);
  - muda o responsável, por qualquer caminho (a ficha, as tarefas, uma automação), mesmo que escolha a mesma pessoa;
  - responde ao cliente (quem responde fica com o pedido). As notas internas não contam;
  - fecha o pedido (resolvido ou fechado sem resolver): um pedido fechado já não espera por ninguém.
- **Quem os vê:** todos os que usam o atendimento, seja qual for o âmbito das tarefas (como as leads por atribuir). Podem
  abri-los, ler a conversa, responder, deixar notas e ficar com eles. O resto (estado, prioridade) continua a seguir o
  âmbito das tarefas.
- **Na caixa:**
  - o separador «Por atribuir» (em aberto e na fila);
  - o número no menu soma os meus à espera de nós e os por atribuir.

**As etiquetas** (`ServiceTag`: o nome, único sem acentos; a cor; ativa):
- geridas em Configurações › Atendimento (só o Administrador), na lista paginada com pesquisa;
- desativar deixa-as nos pedidos onde já estão, mas deixam de se oferecer; apagar tira-as dos pedidos;
- **nos pedidos** (`PUT /service-requests/:id/tags`, até 10): quem escreve no atendimento e vê o pedido. Só as ativas
  se acrescentam; as desativadas que lá estão podem ficar;
- **na caixa:** o filtro por etiqueta (seletor com pesquisa) e as etiquetas em cada linha e no painel do pedido.

**Os prazos** (as políticas de SLA do 9c, regra de dois: assistências e pedidos):
- **A política dos pedidos:**
  - `SlaPolicy.forRequests`: no máximo uma política é a dos pedidos de atendimento (como a geral, marcar uma tira a
    marca à outra);
  - tem de estar ativa, e o módulo «SLA» tem de estar ligado (depende das assistências);
  - sem ela, os pedidos ficam sem prazos.
- **Ao criar o pedido:** fica com a política dos pedidos e os prazos, contados da criação pela prioridade, com o horário
  de trabalho das definições do SLA. Mudar a política depois não mexe nos pedidos que já existem.
- **Mudar a prioridade** de um pedido em aberto recalcula os prazos, como nas assistências.
- **Resposta** = a primeira vez que o pedido sai de «Novo» (a primeira resposta passa-o a «Em curso»; num pedido sem
  canal de resposta, marca-se «Em curso» depois de ligar ao cliente). A base de dados mantém-na, como nas assistências.
- **Resolução** = fechar (resolvido ou fechado). Reabrir volta a contar com o mesmo prazo (se já passou, fica falhado).
- **O relógio não para** à espera do cliente (como nas assistências; fica para depois).
- **Estados:** os do 9c (a cumprir, em risco, falhado; cumprido ou falhado depois de feito).
- **Na caixa:** o separador «Em atraso» (em aberto, com algum prazo falhado), e o estado do prazo em cada linha.
- **No painel:** os dois prazos, com a hora e o estado.
- **Automações:** os gatilhos «SLA em risco» e «SLA falhado» passam a valer também para os pedidos (são itens de
  trabalho). A regra do sistema «Avisar SLA falhado» fica só para as assistências (ganha a condição do tipo), para não
  criar tarefas novas a quem já usa o atendimento sem o pedir.
- **A política em uso** conta também os pedidos (não se apaga; desativa-se).

**Permissões:**
- a equipa e as etiquetas: configurá-las é do Administrador; ler as etiquetas é de quem usa o atendimento;
- ficar com um pedido e pôr etiquetas: a área «Trabalho do dia», sobre um pedido que se vê (os por atribuir veem-se
  sempre);
- a leitura apenas lê.

**Tempo real:** o recurso `service-requests`, a cada atribuição, etiqueta e mudança da equipa.

**Dados pessoais:** nada de novo nos clientes. A equipa é uma referência a utilizadores (`SELF`): entra na exportação do
utilizador e sai na anonimização.

**Campos configuráveis:** as etiquetas e a equipa são configuração, e as colunas novas do pedido são de sistema: nada
entra no dicionário.

**Migração:**
- as tabelas `ServiceAgent`, `ServiceTag` e `ServiceRequestTag`;
- no pedido: `queuedAt`, a política e os prazos (`slaPolicyId`, `responseDueAt`, `responseRiskAt`, `resolutionDueAt`,
  `resolutionRiskAt`) e `respondedAt`, com as restrições do 9c;
- `SlaPolicy.forRequests`, com a restrição «verdadeiro ou vazio»;
- o trigger da resposta passa a servir também os pedidos;
- os pedidos que já existem: `respondedAt` = a primeira resposta, nos que já não estão em «Novo»; ficam sem prazos;
- a regra do sistema «Avisar SLA falhado» ganha a condição do tipo (assistência).

**Interface:**
- **a caixa:** os separadores «Por atribuir» e «Em atraso», o filtro por etiqueta, e em cada linha as etiquetas, o
  estado do prazo e «Por atribuir»;
- **o painel do pedido:** «Por atribuir» com «Ficar com ele», as etiquetas (seletor com pesquisa) e os prazos;
- **Configurações › Atendimento:** a equipa e as etiquetas;
- **nas definições do atendimento:** «Atribuição dos pedidos novos»;
- **nas políticas de SLA:** «Política dos pedidos de atendimento».

**Fora do 10h3:**
- as métricas e as conversões (10h4);
- parar o relógio à espera do cliente, e políticas diferentes por canal;
- várias equipas ou filas, e regras de atribuição por canal ou por etiqueta;
- etiquetas postas sozinhas (pelas regras da entrada ou pelas automações).

**Validação:**
- unitários: a escolha da rotativa (há mais tempo, nunca recebeu, nomes, saltar ausentes e desativados, ninguém), o
  que tira da fila, as etiquetas (até 10, só ativas a entrar);
- e2e:
  - as três atribuições pelas entradas (email, WhatsApp, formulário, chamadas perdidas), a rotativa a dar a volta e a
    saltar ausentes;
  - a fila: ver sem âmbito, «Ficar com ele», mudar o responsável pelas tarefas, responder;
  - as etiquetas: configurar, pôr, tirar, filtrar, desativar e apagar;
  - os prazos: a política dos pedidos, a resposta e a resolução, a prioridade, os separadores, os gatilhos e a regra do
    sistema só nas assistências;
  - as permissões, a leitura apenas e o módulo desligado;
- prova por mutação, a base de testes igual ao schema, a migração contra a base sombra, o Docker e o browser.

### Execução do 10h3

- **Feito como planeado:**
  - a equipa (`ServiceAgent`) e a definição «Atribuição dos pedidos novos», com a rotativa e a fila dos por atribuir
    nas quatro entradas (email, WhatsApp, formulário, chamadas perdidas);
  - «Ficar com ele», a saída da fila por qualquer mudança do responsável, pela resposta e ao fechar;
  - as etiquetas (configuração paginada com pesquisa, até 10 por pedido, o filtro da caixa);
  - os prazos pela política dos pedidos (`SlaPolicy.forRequests`), o separador «Em atraso», os gatilhos e a regra do
    sistema só nas assistências;
  - Configurações › Atendimento, a política dos pedidos nas políticas de SLA, o painel e a caixa.
- **Ajustes durante a execução:**
  - **fechar também tira da fila:** um pedido fechado já não espera por ninguém, e não ficava nos por atribuir para
    sempre;
  - **responder a um pedido por atribuir nunca dá erro depois de a resposta sair:**
    - se outra pessoa pegou entretanto, o aviso diz com quem ficou;
    - se a atribuição for recusada, o pedido volta à fila com a razão;
  - **o número no menu não conta duas vezes** um pedido meu por atribuir;
  - **as cores das etiquetas são as dos tipos de tarefa** (a mesma lista no backend e no frontend);
  - o módulo «SLA» passou a chamar-se «SLA (prazos)», porque já não é só das assistências.
- **Validação:**
  - **unitários:** 776/776 (9 novos: a rotativa, as etiquetas e os separadores novos);
  - **e2e:** 905 na corrida completa, com uma suite nova de 4 testes.
    - Três testes antigos falharam: dois porque as listas fechadas (as contagens e as definições do atendimento)
      passaram a ter os itens novos, e foram corrigidos.
    - O terceiro, o do mapa, falhou uma vez sem relação com o 10h3 (a tarefa do mapa ainda estava a correr) e passou
      ao correr outra vez.
    - O teste dos dados pessoais passou a cobrir a equipa na exportação e na anonimização;
  - **base de dados:** a base de testes igual ao schema, e as migrações contra a base sombra sem diferenças;
  - **prova por mutação:** 70 mutações, 67 apanhadas e 3 equivalentes:
    - a rotativa sem ninguém: a API das tarefas já põe quem cria, que é sempre quem recebe;
    - contar os por atribuir já fechados: fechar tira sempre da fila;
    - aceitar uma política dos pedidos desativada: não pode ficar desativada.
  - A primeira corrida deixou 7 sobreviventes, que levaram a testes novos:
    - o desempate pelo nome;
    - a ausência que já acabou e a que ainda não começou;
    - a corrida na escrita condicional (também no «Ficar com ele»), em três mutações;
    - o id da etiqueta em maiúsculas;
    - a prioridade de um pedido fechado;
  - **Docker:** as imagens do backend e do frontend constroem-se. **`pnpm audit`:** como antes, 5 moderadas e nenhuma
    alta;
  - **browser:**
    - a atribuição «Ficam por atribuir» nas definições;
    - três pedidos por WhatsApp com «Por atribuir» e o número no menu;
    - o painel com os prazos e as etiquetas (pesquisa sem acentos, as desativadas não se oferecem);
    - «Ficar com ele» como Comercial da equipa, com os avisos da fila;
    - «Em atraso» com os prazos falhados;
    - a equipa e uma etiqueta nova em Configurações › Atendimento;
    - a política dos pedidos nas políticas de SLA;
  - a migração não foi ensaiada numa cópia da base de desenvolvimento (o modo automático não o permite); ficou
    verificada contra a base sombra.

### 10h4 — Métricas e conversões (plano, 2027-01-02)

O último pacote do atendimento: os indicadores, e converter um pedido em lead ou em encomenda (a conversão em
assistência já existe desde o 10h1).

**Os indicadores** (`GET /service-requests/indicators`, página «Atendimento › Indicadores»):
- **o período:** [from, to), por omissão o mês corrente, no máximo 10 anos (como os indicadores das assistências);
- **filtros:** a pessoa (seletor com pesquisa) e o canal;
- **quem vê:** todos os que usam o atendimento, com o âmbito das tarefas (como na caixa: os pedidos dos responsáveis
  que se veem, e os por atribuir);
- **os números:**
  - recebidos no período; resolvidos e fechados sem resolver no período (pela data de fecho);
  - agora, em aberto: o total, à espera de nós, à espera do cliente e por atribuir;
  - **a primeira resposta:** a média e a mediana do tempo da entrada à primeira resposta ao cliente, nos pedidos
    respondidos no período. Os pedidos sem canal de resposta (uma chamada perdida, o balcão sem email) não têm
    resposta escrita e não entram;
  - **a resolução:** a média e a mediana do tempo da entrada à resolução, nos resolvidos no período;
  - **os prazos** (com o módulo «SLA»): respostas e resoluções no período dentro e fora do prazo (e a percentagem
    cumprida), e os em aberto em risco e falhados agora;
  - **por canal:** recebidos, resolvidos e a mediana da primeira resposta;
  - **por pessoa** (o responsável atual): recebidos, resolvidos, em aberto agora e a mediana da primeira resposta;
  - **as conversões no período:** em assistência, em lead e em encomenda (pela data de criação do que se criou).
- Sem gráficos: números e tabelas, como os indicadores das assistências.

**Converter em lead** (`POST /service-requests/:id/convert-lead`, com o módulo «Leads» ligado):
- quem pode: quem escreve nas leads e vê o pedido;
- a lead fica com:
  - o nome: a empresa do pedido (numa lead de empresa), senão o contacto, o nome do cliente, o email ou o telefone;
  - o email (se o pedido se responde por email) e o telefone do pedido;
  - a empresa e o contacto do pedido, quando os tem;
  - a origem «Atendimento»;
  - nas notas, o código e o título do pedido e o que o cliente escreveu primeiro (até ao limite das notas);
  - o responsável escolhido (por omissão, o do pedido);
- o tipo (empresa ou pessoa) segue o modo das leads, como na entrada por email;
- passa pelas regras dos campos das leads, pelas automações («Primeiro contacto da lead») e pelo webhook
  `lead.created`, como qualquer lead nova.

**Converter em encomenda** (`POST /service-requests/:id/convert-order`, com o módulo «Encomendas» ligado):
- quem pode: quem escreve nas encomendas e vê o pedido;
- o pedido tem de ter a empresa ou o contacto (uma encomenda precisa de cliente): senão, `400` com a razão;
- cria um rascunho com o cliente do pedido, o responsável escolhido (por omissão, o do pedido) e, nas notas, o
  código, o título e o que o cliente escreveu primeiro. As linhas põem-se na encomenda;
- passa pelas regras dos campos e pelo webhook `order.created`, como qualquer encomenda nova.

**Nas três conversões:**
- cada pedido converte-se no máximo uma vez em cada coisa (uma assistência, uma lead, uma encomenda). Pode ter as três;
- uma nota na conversa («Convertido na lead …», «Convertido na encomenda EN-0001») e um evento na timeline do que se
  criou («Criada a partir do pedido de atendimento AT-0001»);
- «resolver o pedido» (por omissão, sim), como na assistência;
- dois pedidos ao mesmo tempo para a mesma conversão: o segundo recebe `409`;
- apagar a lead ou o rascunho da encomenda desfaz a ligação (o pedido pode voltar a converter-se).

**Modelo de dados:** no pedido, `leadId` e `orderId` (únicos, a apagar desligam).

**Campos configuráveis:** as ligações são de sistema; a lead e a encomenda passam pelas regras dos seus campos.

**Dados pessoais:** nada de novo. A lead fica com os dados do cliente e segue as regras das leads (anonimizar,
exportar).

**Interface:**
- **no painel do pedido:** «Converter em…» com assistência, lead e encomenda (cada um com o módulo ligado e a
  permissão); um diálogo com o responsável e «resolver o pedido»; depois, a ligação ao que se criou;
- **na caixa:** o botão «Indicadores»;
- **a página dos indicadores:** o período (os mesmos atalhos das assistências), a pessoa e o canal.

**Fora do 10h4:** gráficos ao longo do tempo, exportar os indicadores, e converter em proposta ou em negócio.

**Validação:**
- unitários: o nome e os dados da lead a partir do pedido, as notas, a mediana;
- e2e:
  - os indicadores: os números num período com pedidos de vários canais e pessoas, os prazos, as conversões, o âmbito
    e os filtros;
  - converter em lead e em encomenda: os dados, a nota e o evento, resolver ou não, uma vez só, sem cliente, os módulos
    desligados e as permissões, apagar o que se criou;
- prova por mutação, a base de testes igual ao schema, a migração contra a base sombra, o Docker e o browser.

### Execução do 10h4

Feito como planeado, com estes acertos:
- o email da lead vem do pedido quando se responde por email e, sem ele, do contacto (o mesmo para o telefone);
- o responsável por omissão é o do pedido só se ainda está ativo; senão, quem converte;
- a regra dos campos que recuse a lead ou a encomenda recusa a conversão inteira (o teste usa o comprimento máximo das
  observações da encomenda);
- as peças comuns das páginas de indicadores (o período, os números, as barras) passaram a um componente partilhado;
- a lead do pedido não é única: juntar leads duplicadas passa os pedidos para a que fica (os testes estruturais da junção
  e dos dados pessoais apanharam a coluna nova);
- a exportação dos dados de uma lead lista os pedidos de onde veio (as ligações dos dados pessoais aceitam uma chave que
  não se chama `id`);
- a barra dos indicadores fica vazia num zero (antes mostrava sempre um traço).

**Validação:**
- unitários (os dados da lead, as notas, as horas e as percentagens): 791, todos a passar;
- e2e com 3 testes novos (converter em lead e em encomenda, incluindo um pedido por email com o texto apagado, a junção
  de leads e a exportação; os indicadores com vários canais, pessoas, prazos, conversões, filtros e âmbito); a corrida
  completa, 908 testes, toda a passar;
- prova por mutação: 61 mutações, todas apanhadas (a primeira corrida deixou 9, todas por buracos nos testes, que se
  taparam);
- a base de testes igual ao schema, e as migrações contra a base sombra sem diferenças;
- as imagens Docker; `pnpm audit` como antes (5 moderadas, nenhuma alta);
- no browser: os indicadores (este mês, últimos 30 dias, o filtro do canal), converter em lead e em encomenda (sem
  resolver), a encomenda e a lead criadas, e o Técnico só com «Converter em assistência».
