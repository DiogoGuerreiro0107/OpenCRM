# Fase 10 — Módulos adicionais

**Estado:** em curso (10a feito a 2026-12-28). Põe em prática o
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
| **10b — Hierarquia e âmbitos** | Responsável direto de cada utilizador; permissões com âmbito (próprio, equipa, todos); permissões restritas que o Administrador não tem por omissão | — | Alto |
| **10c — Dados pessoais** | Conservação, exportação e anonimização declaradas por módulo; o que acontece quando um colaborador sai | 10b | Médio |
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
