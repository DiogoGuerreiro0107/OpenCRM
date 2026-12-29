# Fase 10 — Módulos adicionais

**Estado:** em curso (10a, 10b1, 10b2 e 10c1 feitos a 2026-12-28; 10c2 feito a 2026-12-29). Põe em prática o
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
| **10d — Férias** | Pedidos, aprovação pelo responsável, saldos, feriados, calendário da equipa | 10a, 10b, 10c | Alto |
| **10e — Ponto** | Entradas e saídas (pessoal e quiosque com PIN, sem biometria nem localização), correções auditadas, mapa mensal | 10b, 10c, 10d (feriados) | Alto |
| **10f — Chat** | Canais e mensagens diretas, tempo real por sala, anexos | 10a, 10c | Alto |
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
