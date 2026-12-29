# Fase 10 — Módulos adicionais

**Estado:** em curso (10a, 10b1, 10b2 e 10c1 feitos a 2026-12-28; 10c2, 10d1, 10d2 e 10d3 feitos a 2026-12-29). Põe em prática o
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
