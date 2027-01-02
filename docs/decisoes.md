# Decisões de arquitetura

## Fase 0 — Setup inicial (2026-07-01)

- Monorepo com **pnpm workspaces** (`apps/backend`, `apps/frontend`, `apps/email-worker`, `packages/shared-types`), conforme `CLAUDE.md`.
- Backend NestJS montado manualmente (sem `nest new` interativo) para controlo total da estrutura dentro do monorepo.
- Autenticação: JWT de acesso (15m) + refresh token (7d) guardado com hash (`bcrypt`) na tabela `User`; estratégias Passport separadas (`jwt`, `jwt-refresh`); `RolesGuard` + decorator `@Roles()` prontos a usar em módulos futuros (ainda não aplicados globalmente).
- RBAC com 3 papéis fixos no enum Prisma `Role`: `ADMIN`, `GESTOR`, `COMERCIAL`.
- Frontend: componentes shadcn/ui (`Button`, `Input`, `Label`, `Card`) criados manualmente (sem CLI `shadcn`), para evitar dependência de rede/config extra nesta fase.
- Seed inicial cria `admin@globaltoner.local` / `admin123` com papel `ADMIN` — **trocar password antes de qualquer exposição além da rede local**.
- `email-worker` existe só como placeholder de package.json (Fase 4).
- Docker/Docker Compose ainda por instalar na máquina de desenvolvimento; `docker-compose.yml` já escrito e não testado (`docker compose up` pendente).

## Fase 1 — Contactos/Empresas + histórico de atividades (2026-07-01)

- Modelo de dados: `Company` 1—N `Contact` (nullable, `onDelete: SetNull` — apagar uma empresa não apaga os seus contactos); `ActivityLog` liga-se opcionalmente a `Contact` e/ou `Company` (`onDelete: Cascade`) e sempre a um `User` autor. Tipo de atividade fixo no enum `ActivityType` (`NOTE`, `CALL`, `EMAIL`, `MEETING`, `FILE`).
- Sem restrição de RBAC por papel nos endpoints de Companies/Contacts/ActivityLog — qualquer utilizador autenticado (`ADMIN`/`GESTOR`/`COMERCIAL`) pode gerir contactos e empresas. `RolesGuard` fica disponível para quando houver necessidade de restringir (ex.: eliminar registos só para `ADMIN`/`GESTOR`).
- Frontend: `AuthContext` guarda o utilizador autenticado e inicializa a sessão a partir do `accessToken` em `localStorage`, validando com `GET /auth/me`; o interceptor do axios (`lib/api.ts`) tenta um refresh automático em qualquer 401 antes de desistir — testado e confirmado a funcionar (access token de 15m expirou durante os testes e a sessão recuperou sem pedir novo login).
- `ActivityTimeline` é um componente partilhado entre a ficha de Contacto e de Empresa (recebe `activities` + `onAdd`), para não duplicar a UI de registo de atividade.
- Página de "Novo contacto" aceita `?companyId=` na URL para pré-selecionar a empresa quando se cria o contacto a partir da ficha da empresa.
- Ainda sem paginação nas listagens (Companies/Contacts) — aceitável para o volume atual, a rever se a lista de contactos crescer muito.

## Fase 2 — Funis de vendas / Kanban (2026-07-01)

- Sem campo `status` redundante no `Deal`. O estado "aberto/ganho/perdido" deriva do `type` da `Stage` onde o negócio está (`StageType`: `OPEN`/`WON`/`LOST`). Mover um negócio para uma fase `WON`/`LOST` define `closedAt` automaticamente no backend (`DealsService.move`/`create`); mover de volta para `OPEN` limpa `closedAt`. Evita ter dois estados (fase + status) que podiam dessincronizar.
- Cada `Pipeline` novo é criado já com 4 fases por omissão (`Novo`, `Em negociação` — `OPEN`; `Ganho` — `WON`; `Perdido` — `LOST`), tanto no seed como no endpoint `POST /pipelines`.
- Ordenação (`order`) em `Stage` e `Deal` é normalizada só na coluna de destino ao mover um negócio (`PATCH /deals/:id/move` recebe `{ stageId, index }` e reatribui `order` sequencial nessa coluna); a coluna de origem fica com gaps nos números, o que não afeta a ordenação relativa.
- Eliminar uma `Stage` com negócios associados é bloqueado (400) — é preciso mover/eliminar os negócios primeiro. Eliminar um `Pipeline` inteiro faz cascade a fases e negócios (ação explícita e destrutiva, âmbito diferente de eliminar só uma fase).
- Kanban implementado com `@dnd-kit/core` + `@dnd-kit/sortable`, seguindo o padrão "multiple containers" documentado pela biblioteca (um `SortableContext` por coluna, coluna também `useDroppable` para permitir largar em coluna vazia).
- Diálogo (`components/ui/dialog.tsx`) construído à mão em vez de trazer `@radix-ui/react-dialog`, para não aumentar dependências só por causa de um modal simples.
- **Nota de teste**: o drag-and-drop foi validado a testar o endpoint `PATCH /deals/:id/move` diretamente (mesma chamada que o `onDragEnd` do Kanban dispara) e confirmando que a UI reflete corretamente o resultado após reload. A simulação de gestos de arrastar via eventos de pointer sintéticos não foi fiável neste ambiente de testing automatizado (browsers restringem `setPointerCapture` a eventos "trusted"/reais), pelo que o gesto de arrastar em si (clique + arrastar com o rato) deve ser confirmado manualmente.

## Fase 3 — Tarefas e Calendário (2026-07-02)

- `Task` liga-se opcionalmente a `Contact`/`Company`/`Deal` (`onDelete: SetNull`) e sempre a um `User` responsável (`assigneeId`, por omissão o utilizador autenticado que cria a tarefa). `Reminder` pertence sempre a uma `Task` (`onDelete: Cascade`).
- Lembretes são substituídos por inteiro a cada `PATCH /tasks/:id` que inclua o campo `reminders` (`deleteMany` + `create`), em vez de expor endpoints CRUD próprios para lembretes individuais — simplifica o contrato da API já que os lembretes são sempre editados em conjunto com a tarefa no diálogo do frontend.
- Sem endpoint de disparo/notificação de lembretes nesta fase (isso pertence à Fase 4/email-worker, ou a um scheduler dedicado mais tarde). Os lembretes ficam guardados e visíveis na tarefa; ainda não acionam nada automaticamente.
- Adicionado `GET /users` (lista resumida: id/name/email/role) para o dropdown de "Responsável" — não existia nenhum endpoint de listagem de utilizadores até agora.
- O campo `dealId` existe no modelo e na API de `Task`, mas não está exposto no diálogo do frontend nesta fase, porque ainda não há uma página de detalhe de negócio individual (`Deal`) de onde faria sentido associar uma tarefa — só uma listagem `GET /deals` com `pipelineId` obrigatório. Fica pronto a usar quando essa vista existir.
- Vista de calendário construída à mão (grelha mensal simples), sem trazer uma biblioteca como `react-big-calendar`, dado que o requisito é mostrar tarefas por dia, não gerir eventos com duração/recorrência.
- **Bug corrigido durante o teste**: a grelha do calendário usava `Date.toISOString().slice(0,10)` para gerar a chave de cada dia a partir de objetos `Date` em hora local — isto desloca a data em fusos horários UTC positivos (meia-noite local vira o dia anterior em UTC), fazendo tarefas aparecerem um dia à frente da data real. Corrigido para construir a chave a partir dos componentes locais da data (`getFullYear`/`getMonth`/`getDate`), tanto para as células da grelha como para o agrupamento das tarefas por `dueDate`.
- **Nota de teste**: diálogos nativos do browser (`window.confirm`, usados no botão "Eliminar") bloqueiam a execução de JavaScript neste ambiente de automação de testes (não há forma de os aceitar/rejeitar via automação), pelo que os fluxos de eliminação não foram testados através da UI — foram usadas chamadas diretas à API/SQL para limpar dados de teste. Isto é uma limitação do ambiente de testing, não da aplicação; o comportamento é normal num browser real.

## Fase 4 — Integração de Email IMAP/SMTP (2026-07-02)

- **`email-worker` sem acesso direto à base de dados.** Em vez de partilhar o Prisma Client entre dois processos (o que obrigaria a mover o `schema.prisma` para um pacote partilhado), o worker fala com o backend por HTTP: `POST /email/ingest`, autenticado por uma chave partilhada (`INTERNAL_API_KEY`, header `x-internal-api-key`, validada por um `InternalApiKeyGuard` dedicado — não usa JWT de utilizador). Mais simples de manter e mais realista para produção (o worker não precisa de credenciais de base de dados).
- **Sem estado de "status" próprio no envio/receção.** Idempotência garantida pela coluna `EmailMessage.messageId` (`@unique`, o `Message-ID` RFC822 da mensagem): o worker pode reprocessar a caixa inteira sem criar duplicados — `ingest()` devolve a mensagem existente se o `messageId` já existir. Isto foi validado na prática: um email enviado pelo CRM para a própria caixa de teste foi sincronizado de volta pelo worker e reconhecido como o mesmo registo (o SMTP e o IMAP viram o mesmo `Message-ID`), sem duplicar a mensagem.
- O worker também guarda um `lastUid` num ficheiro local (`apps/email-worker/.sync-state.json`, fora do git) para não reprocessar mensagens antigas a cada ciclo — mas mesmo que este ficheiro se perca (ex.: novo container sem volume persistente), a deduplicação por `messageId` no backend protege contra duplicados; só custa mais tempo a ressincronizar.
- **Anexos em MinIO** (novo serviço no `docker-compose.yml`, S3-compatible, cliente `@aws-sdk/client-s3`). O worker faz upload diretamente para o MinIO (precisa das credenciais no seu próprio `.env`) e só envia ao backend a chave do objeto (`storageKey`); o backend nunca vê os bytes do anexo, só gera URLs de download pré-assinadas (`GetObjectCommand` + `getSignedUrl`, validade de 5 minutos) quando pedido.
- **Corpo HTML de email renderizado num `<iframe sandbox="">` com `srcDoc`**, nunca com `dangerouslySetInnerHTML` — email HTML é conteúdo não confiável (pode conter scripts/tracking), e o sandbox isola-o completamente da página (sem JS, sem acesso ao DOM pai, sem submissão de formulários).
- **Associação automática a Contact/Company** por correspondência exata (case-insensitive) do endereço de origem/destino com `Contact.email` — sem heurísticas mais complexas (domínio, nome, etc.) nesta fase.
- **`EmailAccount` continua a ser uma única conta partilhada**, semeada a partir de variáveis de ambiente (`EMAIL_ADDRESS`/`EMAIL_PASSWORD`/`IMAP_*`/`SMTP_*`) em vez de gerida por UI — conforme a nota do `CLAUDE.md` ("o email-worker pode nascer mais simples, leitura de uma única caixa partilhada"). O `email.service.ts` já usa `findFirst()` para a conta de envio, pronto a evoluir para seleção de conta quando houver suporte a múltiplas.
- **Bug real encontrado e corrigido durante o teste**: a password da caixa de email continha um `#` (ex.: `exemplo#123`), que o `dotenv` interpreta como início de comentário em valores não citados — a password ficava truncada na parte antes do `#`, tanto no `.env` como na tabela `EmailAccount` semeada a partir dele (o `seed.ts` original também não atualizava a password num `upsert` já existente). Corrigido: valores com `#`, espaços ou outros caracteres especiais devem ser postos entre aspas no `.env` (`EMAIL_PASSWORD="exemplo#123"`); e o `upsert` do `EmailAccount` no seed passou a atualizar todos os campos de configuração em vez de um `update: {}` vazio.
- **Testado com credenciais reais** (`claude.test@globaltoner.pt` em `mail.globaltoner.pt`): ligação IMAP e SMTP confirmadas isoladamente antes de integrar; sincronização de uma mensagem real com 4 anexos validada de ponta a ponta (IMAP → parsing → upload MinIO → Postgres → UI); envio testado através da UI, mas **só com a própria caixa de teste como destinatário** (auto-envio), para não enviar email não solicitado a terceiros — o operador deve validar o envio a destinatários reais manualmente.

## CLAUDE.md revisto (2026-07-02): lacunas identificadas e plano de aplicação

O `CLAUDE.md` foi atualizado com revisões às Fases 0-4 já implementadas (mais papéis, mais campos, timeline genérica, templates de email) e fases novas (1.5 Leads, 2.5 Campos Personalizados, 7 Integrações). Por instrução do utilizador: **as revisões às fases já implementadas ficam para uma revisão final**, depois de todas as fases do roadmap consolidado estarem construídas — para não interromper o fluxo com retrofits parciais a meio. As fases novas são implementadas na ordem do roadmap consolidado.

## Fase 1.5 — Módulo de Leads (2026-07-02)

- Modelo `Lead` com campos alinhados ao `CLAUDE.md` revisto (`name`, `companyName`, `phone`, `email`, `source`, `interest`, `status`, `responsavelId`, `nextActionAt`, `notes`), mais `convertedDealId` (`@unique`, liga ao `Deal` criado na conversão — permite bloquear reconversão e mostrar o negócio resultante na ficha do lead).
- **Task ganhou um `leadId` opcional** (extensão mínima ao schema desta fase, não uma das revisões pendentes) — necessário para a tarefa automática "Contactar lead: {nome}" criada em `LeadsService.create()` (responsável = `responsavelId` do lead, ou o utilizador que o criou; prazo = amanhã).
- **Conversão (`POST /leads/:id/convert`)**: cria `Company` (só se `companyName` preenchido), `Contact`, e `Deal` na primeira fase `OPEN` do primeiro `Pipeline` existente (`findFirst()` — só há um pipeline "Vendas" nesta fase); bloqueia reconversão (400 se `convertedDealId` já definido); regista um `ActivityLog` no contacto/empresa criados a documentar a origem. Sem heurística de deduplicação de empresa (cria sempre uma `Company` nova, mesmo que já exista uma com o mesmo nome) — a decidir na revisão final se vale a pena adicionar procura por nome antes de criar.
- Sem `TimelineEvent` genérico ainda (faz parte da revisão pendente da Fase 1) — a conversão usa o `ActivityLog` já existente para documentar a origem do lead, consistente com o resto da aplicação nesta fase.

## Fase 2.5 — Campos Personalizados (2026-07-02)

- Modelo `CustomField` (definição) + `CustomFieldValue` (valor por entidade), conforme o `CLAUDE.md` revisto. `fieldName` é gerado automaticamente por slug a partir de `fieldLabel` se não for indicado (ex.: "Data de Renovação" → `data_de_renovacao`), único por `(entityType, fieldName)`.
- **Armazenamento polimórfico por colunas tipadas** (`valueText`, `valueNumber`, `valueDate`, `valueBoolean`, `valueJson`) em vez de uma única coluna genérica — mantém os valores nativamente tipados na base de dados (permite comparações/ordenação corretas no Postgres) à custa de o serviço ter de mapear o tipo do campo para a coluna certa em `buildValueColumns`/`extractValue`.
- `POST /custom-fields/values` faz upsert em lote (transação) por `(customFieldId, entityId)` — substitui sempre os valores enviados, não faz merge parcial.
- **Bug real encontrado e corrigido durante o teste**: o `ValidationPipe` global usa `whitelist: true` (desde a Fase 0), que remove silenciosamente qualquer propriedade do corpo do pedido sem pelo menos um decorador `class-validator`. O campo `value` do DTO de upsert é polimórfico (string/número/booleano/array conforme o tipo do campo) e não tinha nenhum decorador — ficava sempre removido antes de chegar ao serviço, pelo que todos os valores eram guardados como `null`. Corrigido com `@IsOptional()` no campo (não valida o tipo, mas evita a remoção pelo whitelist). **Isto é uma classe de bug a que vale a pena estar atento em DTOs futuros com campos de tipo dinâmico/`unknown`** — qualquer propriedade sem decorador desaparece silenciosamente com `whitelist: true`, sem erro nem aviso.
- Renderização dinâmica (`CustomFieldsSection`) integrada nas fichas de Empresa e Contacto (sempre visível, a entidade já tem ID) e nos diálogos de Lead e Negócio (só em modo edição, quando já existe um ID — não é possível guardar valores antes de a entidade existir).
- **Por implementar/decidir na revisão final**: inclusão dos campos personalizados nos filtros/pesquisa das listagens existentes (`isFilterable`/`isSearchable` já existem no modelo mas não têm efeito ainda); `isAutomationEnabled` e `permissions` são campos reservados para as Fases 5 (automações) e a revisão de RBAC, sem lógica associada por agora.

## Fase 5 — Automações via webhooks n8n (2026-07-02)

- **`WebhooksService` global, fire-and-forget.** Uma única variável (`N8N_WEBHOOK_URL`) configura um endpoint n8n partilhado; `trigger(event, payload)` nunca é `await`ado pelos serviços que o chamam e nunca lança — se o n8n estiver em baixo, mal configurado, ou a variável não estiver definida, a operação principal do CRM (criar lead, mover negócio, etc.) tem de continuar a funcionar sem qualquer impacto. Erros são só registados via `Logger.warn`.
- **Eventos disparados para o n8n**: `lead.created` (ao criar um lead — complementa, não substitui, a tarefa automática local já criada na Fase 1.5), `deal.created` (novo negócio), `deal.stage_changed` (qualquer mudança de fase, não só uma fase específica — a nota do `CLAUDE.md` revisto menciona a fase `proposta_enviada`, que ainda não existe como conceito nesta implementação; o evento genérico permite que o workflow n8n decida o que fazer com base no nome/tipo da fase recebida).
- **Eventos locais, sem n8n** (`ActivityLog`, não o `TimelineEvent` genérico ainda pendente): "Empresa criada" ao criar uma `Company` (exige que `CompaniesController.create` passe a receber o utilizador autenticado, que antes não era necessário); "Tarefa concluída" quando `PATCH /tasks/:id` transita `status` para `DONE` E a tarefa tem `contactId` ou `companyId` associado (tarefas ligadas só a um `Lead`/`Deal` sem contacto/empresa direto não geram este evento, dada a restrição atual do `ActivityLog` de exigir um dos dois).
- Testado com um recetor de webhook local (`http://localhost:4001`) a confirmar os 3 payloads (`lead.created`, `deal.created` implícito, `deal.stage_changed`) e os 2 eventos locais na timeline; dados de teste removidos no fim.

## Fase 6 — Dashboard e KPIs (2026-07-02)

- `GET /dashboard/summary`: um único endpoint agregado (várias queries Prisma em paralelo com `Promise.all`) em vez de vários endpoints por KPI — mais simples para o frontend (um só pedido, um só estado de loading) e evita N+1 chamadas à API para uma página que mostra tudo de uma vez.
- **"Oportunidades paradas"** definido como negócios em fase `OPEN` cujo `updatedAt` não muda há mais de 14 dias (constante `STALE_DEAL_DAYS`, não configurável via UI nesta fase) — usa `updatedAt` como proxy de "sem movimento" porque não existe histórico de mudanças de fase separado; qualquer alteração ao negócio (não só mudança de fase) reinicia a contagem.
- **KPI "propostas enviadas" do `CLAUDE.md` revisto foi omitido** — depende da fase `proposta_enviada` que ainda não existe como conceito nesta implementação (só `OPEN`/`WON`/`LOST` via `StageType`). A revisitar na revisão final se/quando essa fase for introduzida.
- Taxa de conversão por funil = `ganhas / (ganhas + perdidas) × 100`, arredondada; `0%` quando não há negócios fechados (evita divisão por zero).
- Gráfico de barras com `recharts` (biblioteca já recomendada no `CLAUDE.md` para dashboards), um único gráfico simples (abertos/ganhos/perdidos por funil) — sem introduzir mais tipos de visualização do que o pedido "KPIs mínimos" exige.
- `/dashboard` passou a ser a rota inicial (`/`) e o destino após login, substituindo `/empresas`.

## Fase 7 — Estrutura de Integrações Futuras (2026-07-02)

- `apps/backend/src/integrations/`: só interfaces TypeScript (`BitrixService`, `ZadarmaService`, `GmailService`, `MicrosoftGraphService`, `MailProviderService`, `WhatsAppService`), sem classes NestJS `@Injectable()` nem providers registados em nenhum módulo — não há nada a instanciar ainda, e criar stubs vazios só para existirem introduziria código morto. Ficam prontas a implementar (e a passar a `@Injectable()` com um `providers`/`imports` próprio) quando a integração real de cada uma avançar.
- `MailProviderService` está deliberadamente desligado do `EmailService` da Fase 4 — o `CLAUDE.md` sugere que a Fase 4 "pode já implementar este contrato", mas isso seria uma alteração a uma fase já construída, pelo que fica para a revisão final em vez de ser feita agora fora de ordem.
- Sem alterações ao schema, à API, nem ao frontend nesta fase — é puramente estrutural/preparatória, conforme descrito no `CLAUDE.md`.
- **Esta é a última fase do roadmap consolidado antes da revisão final.** A partir daqui, o trabalho passa a ser: aplicar as revisões pendentes marcadas no `CLAUDE.md` para as Fases 0-4 (6 papéis, campos completos em Empresa/Contacto/Negócio/Tarefa, `TimelineEvent` genérico a substituir o `ActivityLog`, templates de email, recuperação de password).

## Revisão final — Área 1: 6 papéis (roles) + guard de só-leitura (2026-07-02)

- **Enum `Role`**: substituído `ADMIN | GESTOR | COMERCIAL` por `ADMINISTRADOR | COMERCIAL | TECNICO | BACKOFFICE | FINANCEIRO | LEITURA_APENAS`, conforme `CLAUDE.md`. Atualizado também em `packages/shared-types/src/index.ts` (estava desatualizado, ainda com o enum de 3 valores).
- **Migração de dados existentes**: `prisma migrate dev` recusa-se a correr em modo não-interativo neste ambiente, e uma migração de enum "cega" gerada pelo Prisma falharia de qualquer forma (o valor antigo `ADMIN` não existe no novo enum). Solução: migração escrita à mão (`20260702100000_revise_roles_6_papeis`) que faz `ALTER COLUMN ... TYPE "Role_new" USING (CASE ...)` com o mapeamento `ADMIN → ADMINISTRADOR`, `GESTOR → BACKOFFICE`, `COMERCIAL → COMERCIAL` (inalterado), antes de trocar o tipo antigo pelo novo. Aplicada com `prisma migrate deploy` e verificada diretamente na base de dados — o único utilizador existente (`admin@globaltoner.local`) ficou corretamente com `role = ADMINISTRADOR`.
- **`prisma/seed.ts`**: `role: "ADMIN"` → `role: "ADMINISTRADOR"` na criação do utilizador admin por omissão.
- **Restrição de escrita para `LEITURA_APENAS`**: não foi criado um novo guard global — a app já tem um `RolesGuard`/`@Roles()` por rota, mas nenhum controller o usa, e a ordem de resolução de guards do Nest (globais antes dos guards de controller) impediria um guard global de aceder a `request.user`, que só fica populado depois do `JwtAuthGuard` correr. Em vez disso, o `handleRequest()` do `JwtAuthGuard` existente (já aplicado com `@UseGuards(JwtAuthGuard)` em todos os controllers protegidos) foi sobreposto: bloqueia com `403 Forbidden` qualquer pedido `POST/PATCH/PUT/DELETE` de um utilizador `LEITURA_APENAS`, exceto em rotas `/auth/*` (para não impedir login/logout/refresh).
- **Validação**: testado diretamente pela API (fora do browser, por ser mais rápido a cobrir os casos) — utilizador `LEITURA_APENAS` de teste consegue `GET /companies` (200) mas recebe `403` em `POST /companies`; `GET /auth/me` continua acessível; utilizador `ADMINISTRADOR` continua a conseguir criar/apagar normalmente. Utilizador de teste removido da base de dados após validação (`DELETE` com `WHERE email = ...`, nunca sem filtro).

## Revisão final — Área 2: campos completos em Empresa/Contacto/Negócio/Tarefa (2026-07-02)

- **Empresa**: adicionados `legalName` (nome fiscal), `email`, `postalCode`, `city`, `country`, `status` (enum `CompanyStatus`: `ATIVO|POTENCIAL|INATIVO|PERDIDO`, default `POTENCIAL`), `source` (enum `CompanySource`: `SITE|LOJA|CHAMADA|CAMPANHA|IMPORTACAO|RECOMENDACAO|OUTRO`), `ownerId` (responsável, FK para `User`). `taxId`/`phone`/`address`/`notes` já existiam desde a Fase 1 e mantiveram-se.
- **Contacto**: adicionados `mobilePhone` (telemóvel), `department`, `preferredChannel` (enum `PreferredChannel`: `TELEFONE|EMAIL|WHATSAPP|PRESENCIAL`), `isDecisionMaker` (bool, default `false`), `marketingConsent` (bool, default `false`), `ownerId`.
- **Negócio (`Deal`)**: adicionados `type` (reaproveita o enum já existente `LeadInterest`, renomeado para `BusinessArea` já que passa a ser partilhado entre `Lead.interest` e `Deal.type` — mesmo domínio de valores: impressão/software/informática/papelaria/POS/assistência/outro), `estimatedMargin` (margem estimada), `lossReason` (motivo de perda).
- **Tarefa**: adicionados `type` (enum `TaskType`: `CHAMADA|EMAIL|VISITA|PROPOSTA|COBRANCA|ASSISTENCIA|OUTRO`), `priority` (enum `TaskPriority`: `BAIXA|NORMAL|ALTA|URGENTE`, default `NORMAL`), `result` (resultado, preenchido ao concluir).
- **Migração** (`20260702110000_campos_completos_revisao`): todas as colunas novas são opcionais ou têm `DEFAULT`, por isso não foi necessário mapear dados existentes como na revisão de roles — só o rename do enum (`ALTER TYPE "LeadInterest" RENAME TO "BusinessArea"`) tocou em dados já existentes, e é uma operação segura (preserva os valores).
- **Motivo de perda obrigatório**: em vez de validar com uma constraint de base de dados (Postgres não suporta bem "NOT NULL condicional" sem triggers), a regra "obrigatório quando fase = perdida" é aplicada em `DealsService.move()` — rejeita com `400` se a fase de destino for `type = LOST` e não houver `lossReason` nem no pedido nem já gravado no negócio.
- **Regra "proposta enviada" → webhook**: o `CLAUDE.md` pede que mover um negócio para a fase `proposta_enviada` dispare o webhook de automação da Fase 5. Como não existe um conceito de "fase de proposta" no `StageType` (só `OPEN|WON|LOST`), a deteção é feita por nome de fase (`stage.name.trim().toLowerCase() === "proposta enviada"`, em `DealsService.move()`), disparando o evento `deal.proposal_sent`. O seed (`prisma/seed.ts`) passou a criar uma fase "Proposta enviada" (`OPEN`) entre "Em negociação" e "Ganho" no pipeline "Vendas" por omissão; ambientes já existentes precisam de criar esta fase manualmente (ou via UI de gestão de funis) para que a regra tenha efeito.
- **Pesquisa e filtros**: `GET /companies` passou a aceitar `search` (por nome, nome fiscal, NIF, telefone, email), `status`, `source`, `ownerId`. `GET /contacts` passou a aceitar `search` (por nome, email, telefone, telemóvel), `ownerId`, `companyId`. `GET /tasks` ganhou `type`, `priority`, `companyId`, `contactId`, e dois filtros de conveniência `overdue`/`dueToday` (booleanos como string, mesma lógica de datas já usada no dashboard) para cobrir as "views adicionais" pedidas no `CLAUDE.md` (tarefas atrasadas, tarefas de hoje).
- **Bug encontrado e corrigido durante validação**: `DealsService.create()` construía o objeto `data` do Prisma campo a campo (em vez de espalhar o DTO, como as outras entidades fazem), pelo que os novos campos `type`, `estimatedMargin` e `lossReason` do `CreateDealDto` eram silenciosamente ignorados na criação (ficavam sempre `null`, mesmo enviando valores válidos) — só a edição (`update()`, que já espalha o DTO) os gravava. Corrigido passando os três campos explicitamente no `data` do `create()`. Detetado por teste direto da API antes da validação no browser, não pelo utilizador.
- **Frontend**: formulários de Empresa (`NewCompanyPage`/`CompanyDetailPage`), Contacto (`NewContactPage`/`ContactDetailPage`), Negócio (`DealDialog`) e Tarefa (`TaskDialog`) atualizados com os novos campos; listagens de Empresas e Tarefas ganharam separadores/filtros adicionais (estado da empresa; atrasadas/hoje para tarefas) e colunas novas (estado, prioridade). Como o Kanban não sabe a que fase o utilizador está a arrastar um negócio até ao momento do `drop`, a UX escolhida para o `lossReason` obrigatório foi: o campo existe sempre no formulário do negócio (pode preencher-se antes de mover), e se um `drag-and-drop` para a fase perdida falhar por falta de motivo, a página mostra uma mensagem inline a pedir para abrir o negócio e preencher o motivo antes de mover — sem bloquear a UI com `window.prompt()`/`confirm()`.

## Revisão final — Área 3: TimelineEvent genérico a substituir o ActivityLog (2026-07-02)

- **Modelo**: `ActivityLog` (fixo a `Contact`/`Company` via duas FKs nullable) substituído por `TimelineEvent`, polimórfico via `entityType` (enum `TimelineEntityType`: `COMPANY|CONTACT|LEAD|DEAL|TASK`) + `entityId` (string livre, sem FK — o mesmo padrão já usado por `CustomFieldValue` nesta base de código). O enum `ActivityType` foi reaproveitado (não recriado do zero) e renomeado para `TimelineEventType`, com um novo valor `SYSTEM` para eventos gerados automaticamente (antes usava-se sempre `NOTE` para isso, o que confundia notas manuais com eventos do sistema).
- **Migração** (`20260702120000_timeline_event_generico`): dados existentes do `ActivityLog` (5 registos) migrados para `TimelineEvent` antes de o eliminar — `entityType` derivado de `contactId IS NOT NULL` (`CONTACT`, senão `COMPANY`), `entityId = COALESCE(contactId, companyId)`, `description = content`. `ALTER TYPE ... ADD VALUE 'SYSTEM'` corre na mesma transação da migração porque o valor não é usado nessa mesma migração (só passa a ser usado no código da aplicação depois do deploy), o que é permitido a partir do Postgres 12.
- **Backend**: módulo `activity-log/` substituído por `timeline/` — `GET /timeline?entityType=X&entityId=Y` e `POST /timeline` (genéricos, sem endpoints por entidade). Todos os pontos que criavam `ActivityLog` diretamente (criação de empresa, conversão de lead, conclusão de tarefa) foram reescritos para `prisma.timelineEvent.create()`/`createMany()`. Duas mudanças de comportamento por causa do modelo deixar de aceitar dois `entityId` na mesma linha: (1) a nota de conversão de lead, que antes ficava numa única linha visível em Contacto E Empresa, passa a criar até 3 eventos (`CONTACT`, `COMPANY` se existir, `LEAD`) — o `LEAD` é novo, não existia antes; (2) a conclusão de tarefa, que antes só registava em `contactId`/`companyId`, passa a registar também no próprio `TASK` e, se existirem, em `DEAL`/`LEAD` associados — cobre mais casos do que antes, sem perder nenhum.
- **Frontend**: `ActivityTimeline` (componente controlado, recebia `activities` do pai) substituído por `TimelineSection` (auto-suficiente, busca por `entityType`/`entityId` via TanStack Query — mesmo padrão do `CustomFieldsSection` já existente). Adicionado às fichas de Empresa e Contacto (como antes) e também aos diálogos de Lead e Negócio (novo — antes não tinham nenhuma timeline).
- **Limitação aceite (não é regressão)**: tal como o `CustomFieldValue`, o `TimelineEvent` não tem FK real para a entidade a que pertence (é só `entityId` livre), por isso eliminar uma Empresa/Contacto/Negócio/Tarefa/Lead não apaga em cascata os seus eventos de timeline — ficam órfãos na tabela, sem efeito visível (nunca são consultados sem um `entityId` de uma entidade existente). Aceite pelo mesmo motivo que já se aceita para `CustomFieldValue`: limpar isto exigiria triggers ou apagar manualmente em cada `remove()`, o que não compensa para o volume de dados esperado.
- **Validado**: via API (criação de empresa dispara evento `SYSTEM`; nota manual via `POST /timeline`; conclusão de tarefa associada a empresa cria eventos em `TASK` e `COMPANY`) e no browser (ficha de Empresa mostra os 3 eventos pela ordem certa, adicionar nota manual pelo formulário funciona, sem erros de consola). Dados de teste removidos por API/SQL scoped, incluindo os eventos de timeline órfãos resultantes de apagar a empresa/tarefa de teste.

## Revisão final — Área 4: Templates de email (2026-07-02)

- **Modelo**: `EmailTemplate { id, name, subject, body, category?, active, createdAt, updatedAt }`, conforme CLAUDE.md. Sem relação com `EmailAccount`/`EmailMessage` — é só um repositório de texto reutilizável, não fica ligado a uma conta de email específica.
- **Backend**: módulo `email-templates/` com CRUD simples (`GET/POST /email-templates`, `PATCH/DELETE /email-templates/:id`), mesmo padrão dos outros módulos CRUD (Companies, Contacts). Sem disparo automático de envio, conforme pedido explicitamente no `CLAUDE.md` ("nesta fase não é necessário disparo automático — apenas gestão dos templates").
- **Substituição de variáveis**: o `CLAUDE.md` descreve a substituição como acontecendo "no email-worker", mas o envio de emails desta aplicação não passa pelo `email-worker` (esse serviço só faz sincronização IMAP de entrada) — o envio é feito diretamente no backend via `nodemailer`, em `EmailService.send()`. Por isso a substituição foi implementada no frontend, no `ComposeEmailDialog`: ao escolher um modelo, os placeholders `{nome_cliente}`, `{empresa}`, `{responsavel}`, `{telefone}`, `{email}` são substituídos com dados do contacto/empresa selecionados (e do utilizador autenticado, para `{responsavel}`) antes de o assunto/corpo ficarem editáveis no formulário. `{link_proposta}` resolve sempre para vazio — não existe ainda uma fonte de dados para esse link (não há uma noção de "proposta" com URL própria no modelo atual); fica registado aqui para a eventual revisão que introduza isso.
- **Frontend**: página de gestão em Configurações > Templates de Email (listar, criar, editar, ativar/desativar, eliminar — mesmo padrão do `CustomFieldsSettingsPage`), e um seletor "Usar modelo" no `ComposeEmailDialog` (só mostra modelos ativos) que preenche assunto/mensagem já substituídos, continuando editáveis.
- **Validado**: via API (CRUD completo) e no browser (página de gestão lista o modelo criado; no diálogo de "Novo email" a partir da ficha de um contacto, selecionar o modelo substitui corretamente `{nome_cliente}` → nome do contacto, `{empresa}` → nome da empresa associada, `{responsavel}` → nome do utilizador autenticado). Sem erros de consola. Modelo de teste removido após validação.

## Revisão final — Área 5: Recuperação de password (2026-07-02, última área)

- **Modelo**: em vez de uma tabela `PasswordResetToken` separada, os campos `resetToken` (único, nullable) e `resetTokenExpiresAt` foram adicionados diretamente ao `User` — mesmo padrão já usado para `refreshToken` (também um campo simples no `User`, não uma tabela de sessões à parte). Um utilizador só pode ter um pedido de reset pendente de cada vez, o que é suficiente para este caso de uso.
- **Fluxo**: `POST /auth/forgot-password { email }` gera um token aleatório (`crypto.randomBytes(32)`, 1h de validade), grava-o no utilizador e envia um email com o link (`FRONTEND_URL/redefinir-password?token=...`). Responde sempre com a mesma mensagem genérica, exista ou não o email — evita confirmar a um atacante que um endereço está registado. `POST /auth/reset-password { token, newPassword }` valida o token (existe e não expirou), atualiza a password e limpa `resetToken`/`resetTokenExpiresAt` **e** `refreshToken` (força novo login em todos os dispositivos, prática de segurança comum após reset de password). O token é de utilização única — depois de consumido fica `null`, uma segunda tentativa com o mesmo token falha.
- **Envio de email**: reutiliza a mesma conta SMTP já configurada na Fase 4 (`EmailAccount`), através de um novo método `EmailService.sendRaw()` que só envia (sem registar como `EmailMessage`, já que o destinatário é um `User`, não um `Contact`). Falhas de envio são apanhadas e só registadas como aviso no log — o pedido de recuperação continua a responder com sucesso mesmo que o SMTP falhe, para não revelar informação sobre a configuração do servidor a quem está a testar endereços.
- **Nova variável de ambiente**: `FRONTEND_URL` (default `http://localhost:5173`), usada para construir o link no email. Adicionada a `.env.example` e ao `.env` local.
- **Frontend**: páginas `/esqueci-a-password` e `/redefinir-password` (fora do `ProtectedRoute`, tal como `/login`), com link "Esqueceste-te da password?" na página de login. A página de reset mostra "Link inválido" se não houver `token` no URL, e valida no cliente que a confirmação de password coincide antes de submeter.
- **Validado**: fluxo completo testado via API com um utilizador de teste com email real (`claude.test@globaltoner.pt`, removido após o teste) — token gerado e persistido, email enviado com sucesso (sem avisos no log), reset com token inválido rejeitado (`400`), reset com token válido aceite (`200`), reuso do mesmo token rejeitado (`400`), login com a password antiga rejeitado (`401`) e com a nova aceite (`200`). O valor do token nunca foi impresso na transcrição da sessão — foi sempre capturado numa variável de shell e passado diretamente ao `curl` seguinte, por ser uma credencial funcional de acesso à conta (o classificador de segurança bloqueou corretamente uma tentativa de o imprimir diretamente). No browser, validados os estados "link inválido" (sem token no URL) e "passwords não coincidem" (validação client-side); o consumo real de um token válido através da UI não foi testado no browser pela mesma razão de higiene de credenciais, mas a lógica subjacente (o mesmo endpoint) já foi validada exaustivamente via API.

## Gestão de Funis/Fases + Automações (2026-07-02)

Fora do roadmap original e da revisão do `CLAUDE.md` — pedido direto do utilizador após rever a funcionalidade de Funis já construída (Fase 2): faltava UI para editar/eliminar funis e fases (o backend já suportava tudo desde a Fase 2, só não estava exposto no frontend), e não existia nenhum automatismo para mover negócios entre fases/funis com base em eventos.

### Gestão de funis e fases

- **Backend**: adicionado um guard em `PipelinesService.remove()` que bloqueia a eliminação de um funil com negócios associados (`400`), espelhando o guard já existente para eliminar uma fase — sem isto, `onDelete: Cascade` na relação `Deal.pipeline` apagaria silenciosamente todos os negócios do funil.
- **Frontend**: novo `ManagePipelineDialog`, aberto a partir de um botão "Gerir funil" na página de Funis. Permite renomear o funil, eliminar o funil (com confirmação e mensagem de erro clara se houver negócios associados), e gerir as fases — renomear (guardado ao sair do campo), mudar o tipo (aberta/ganha/perdida), reordenar (botões cima/baixo, chamando `PATCH /pipelines/:id/stages/reorder`), eliminar (bloqueado com erro se a fase tiver negócios) e adicionar novas fases.

### Motor de automações

- **Modelo**: `AutomationRule { name, active, pipelineId?, stageId?, triggerType, triggerConfig (Json), actionType, actionConfig (Json) }`. `triggerConfig`/`actionConfig` ficam como JSON livre em vez de colunas tipadas, porque o formato depende do `triggerType`/`actionType` escolhido (dias parado vs. campo+operador+valor vs. fase de destino vs. nome de evento) — tipar isto em colunas separadas geraria muitas colunas sempre nulas. Ambos os campos têm `@IsObject()` no DTO para não serem removidos pelo `ValidationPipe({ whitelist: true })` global (a mesma classe de bug já documentada na Fase 2.5, desta vez evitada à partida).
- **`Deal.stageEnteredAt`**: novo campo, atualizado sempre que a fase de um negócio muda (manualmente via `DealsService.move()` ou automaticamente via automação) — necessário para a regra "tempo parado numa fase", já que `updatedAt` muda com qualquer edição do negócio, não só mudanças de fase.
- **Três tipos de gatilho**, conforme escolhido pelo utilizador:
  - `STAGE_IDLE_TIME`: avaliado por um cron (`@nestjs/schedule`, `EVERY_HOUR`) que procura negócios na fase configurada com `stageEnteredAt` mais antigo que `N` dias. Não precisa de marcar "já disparado" — mover o negócio para outra fase automaticamente tira-o da condição, por isso nunca dispara duas vezes para o mesmo negócio na mesma fase.
  - `TASK_COMPLETED`: avaliado sincronamente em `TasksService.update()` sempre que uma tarefa passa a `DONE` — verifica se **todas** as tarefas do negócio associado estão concluídas antes de disparar.
  - `FIELD_CHANGED`: avaliado sincronamente em `DealsService.update()`, comparando o valor antigo com o novo para os campos `value`, `probability`, `estimatedMargin` (campos numéricos, para manter o comparador `gt/gte/lt/lte/eq` simples).
- **Duas ações**: `MOVE_STAGE` (move o negócio para outra fase, possivelmente de outro funil — atualiza `pipelineId` e `stageId` em conjunto, cumprindo o pedido de "ir de um funil para outro") e `TRIGGER_WEBHOOK` (reaproveita o `WebhooksService` da Fase 5 para notificar o n8n com um nome de evento à escolha do utilizador — esta é a integração formal com "automatismos via n8n" que já existia informalmente).
- **Sem dependência circular**: `AutomationsModule` não depende de `DealsModule`/`TasksModule` (só de `PrismaService`/`WebhooksService`, já globais); são estes dois módulos que importam `AutomationsModule`, não o contrário.
- **Decisão consciente**: negócios movidos por automação **não** passam pela validação de `motivo de perda obrigatório` que existe no `move()` manual — exigir isso bloquearia a automação à espera de intervenção manual, o que anula o propósito. A ação escreve diretamente via Prisma em vez de reutilizar `DealsService.move()`.
- **Frontend**: página em Configurações > Automações (listar regras com resumo legível do gatilho/ação, ativar/desativar, eliminar) e `AutomationRuleDialog` com campos condicionais consoante o tipo de gatilho/ação escolhido (dias parado; campo+condição+valor; funil+fase de destino; nome do evento de webhook).
- **Validado**: via API — funil/fase renomeados e eliminados (com o guard a bloquear corretamente quando há negócios associados); regra `FIELD_CHANGED` criada e disparada com sucesso (negócio com `value` a subir acima do limite moveu-se de fase automaticamente); regra `TASK_COMPLETED` criada e disparada com sucesso (concluir a única tarefa de um negócio moveu-o de fase). A regra `STAGE_IDLE_TIME` foi validada por revisão de código e confirmação de que `stageEnteredAt` é atualizado corretamente em todos os pontos de mudança de fase — não foi forçado um tick do cron horário por não ser prático dentro da sessão. No browser: diálogo "Gerir funil" (renomear, listar/reordenar/editar fases) e página de Automações (criar regra `STAGE_IDLE_TIME` com âmbito de funil/fase, listagem com resumo correto) validados sem erros de consola. Todos os dados de teste (funil, negócios, tarefas, regras) removidos por API após validação.

## Correções: edição de leads convertidos e notas não guardavam (2026-07-03)

Dois bugs reportados pelo utilizador ao testar a app.

- **Lead convertido não podia ser guardado**: o botão "Guardar" do `LeadDialog` tinha `disabled={... || isConverted}` — depois de um lead ser convertido, o formulário inteiro ficava impossível de submeter, mesmo para campos que não estavam bloqueados (notas, próxima ação, origem, interesse, responsável). Como o único lead existente no ambiente de testes já estava convertido, isto explicava por completo o "não consigo alterar as leads". Corrigido removendo `isConverted` da condição do botão — os campos de identidade (nome, empresa, telefone, email, estado) continuam bloqueados via `disabled={isConverted}` em cada input, mas o resto do formulário volta a ser editável e guardável.
- **Notas (TimelineEvent) e Campos Personalizados não guardavam dentro de diálogos**: `TimelineSection` e `CustomFieldsSection` renderizavam o seu próprio `<form>` com um botão `type="submit"`. Nas fichas de Empresa/Contacto isto nunca foi um problema (estão em `<Card>`s separados, fora do formulário principal), mas no `LeadDialog` e no `DealDialog` (Kanban) ambos os componentes ficam **dentro** do `<form>` principal do diálogo. `<form>` aninhado é inválido em HTML — o parser do browser não cria um segundo elemento de formulário, pelo que o botão "Adicionar"/"Guardar campos" (sem um formulário próprio a associá-lo) acaba a submeter o formulário **exterior** (o do Lead/Negócio) em vez do interior — daí "clico em adicionar as notas e não guarda", porque a ação executada era gravar o Lead, não criar o evento de timeline. Corrigido convertendo ambos os componentes de `<form onSubmit>` para `<div>` simples com um botão `type="button"` e `onClick` a chamar a mutação diretamente — evita depender de semântica de formulário HTML que não se aplica quando o componente pode ser embebido dentro de outro formulário.
- **Validado**: via API (`PATCH /leads/:id` num lead convertido aceita e grava alterações a `notes`; `POST /timeline` para `LEAD` cria o evento corretamente — confirmando que o backend nunca foi o problema, era puramente um bug de UI). Frontend rebuilds sem erros; como o utilizador tinha o próprio `pnpm dev` a correr com HMR do Vite, as correções ficam aplicadas automaticamente sem precisar de reiniciar o servidor.

## Editar/eliminar notas da timeline (2026-07-03)

Pedido do utilizador ao testar a correção anterior — só era possível criar notas, não editar nem eliminar.

- **Backend**: `PATCH /timeline/:id` e `DELETE /timeline/:id`, com um guard que bloqueia ambas as operações em eventos `type = SYSTEM` (`403 Forbidden`) — esses eventos são gerados automaticamente pela aplicação (empresa criada, tarefa concluída, negócio convertido) e editar/apagar o texto quebraria a integridade do que realmente aconteceu. Eventos manuais (`NOTE`, `CALL`, `EMAIL`, `MEETING`, `FILE`) podem ser editados (só a descrição) e eliminados por qualquer utilizador autenticado, sem restrição de autoria — consistente com o resto da aplicação, que não impõe "só o autor pode editar" em mais nenhum módulo.
- **Frontend**: cada entrada da timeline em `TimelineSection` ganhou ícones de editar/eliminar (só visíveis em eventos não-`SYSTEM`) junto à data/autor. Editar troca a descrição por um `Textarea` com "Guardar"/"Cancelar" inline; eliminar pede confirmação antes de chamar a API.
- **Validado**: via API — evento `NOTE` de teste editado e eliminado com sucesso; evento `SYSTEM` inserido diretamente na base de dados para testar o guard, confirmado `403` em ambos os métodos, depois removido. Frontend a recompilar sem erros no `pnpm dev` do utilizador (HMR).


## Integração com Zadarma (2026-07-03)

Pedido do utilizador: chamadas com um clique a partir de um número no CRM (como no Bitrix24), com registo de estatísticas de chamadas e gravações. Sem webhooks (exigiriam expor um endpoint público, o que contraria a regra "só rede local" do `CLAUDE.md`) — decisão explícita do utilizador por **polling periódico** em vez de tempo real, e a build foi feita **sem credenciais reais** (o utilizador ainda não tem conta Zadarma) — estrutura pronta a validar em produção assim que existirem.

- **Modelo**: `ZadarmaAccount { apiKey, apiSecret, callerExtension?, active, lastSyncAt? }` (linha única, mesmo padrão do `EmailAccount` da Fase 4) e `CallRecord { externalId @unique, direction (INBOUND|OUTBOUND), fromNumber, toNumber, duration, disposition?, recordingUrl?, contactId?, companyId?, startedAt }`. `externalId` único garante que o polling periódico é idempotente (re-sincronizar o mesmo intervalo de tempo não duplica registos).
- **Nunca expõe `apiKey`/`apiSecret`**: `ZadarmaService.getAccount()` faz `select` explícito só dos campos não-secretos e devolve `hasCredentials: true` em vez do valor real — mesmo padrão já usado para `EmailAccount.password`. `SaveZadarmaAccountDto` tem `apiKey`/`apiSecret` opcionais para suportar "deixar em branco para manter o valor atual" na atualização; só são obrigatórios na configuração inicial (validado em `saveAccount()`, não no DTO).
- **Assinatura HMAC**: implementada a partir da documentação pública da Zadarma (ordenar parâmetros, `md5` da query string, `hmac-sha1` de `caminho + query + md5params` com o `apiSecret`, `base64`, header `Authorization: "{apiKey}:{assinatura}"`). **Não testada com uma conta real** — validado indiretamente: um pedido com credenciais fictícias chegou à API real da Zadarma e recebeu um `401` genuíno (não um erro de formato de pedido), o que confirma que a estrutura do pedido está bem formada; a assinatura em si só pode ser confirmada com uma `apiSecret` real.
- **Click-to-call**: `POST /zadarma/call` chama `/v1/request/callback/` da Zadarma, que liga primeiro para a extensão/número do utilizador (`callerExtension`, configurado nas definições) e só depois liga automaticamente para o número de destino quando atendida — evita ter de embutir um softphone no browser. Erros da chamada à API externa (rede, credenciais inválidas) são apanhados e convertidos num `400` com mensagem acionável ("Verifica as credenciais da Zadarma") em vez de deixarem escapar como `500 Internal server error` — corrigido durante a validação, quando um pedido com credenciais fictícias produziu inicialmente um 500 genérico.
- **Sincronização de histórico**: `@Cron(EVERY_10_MINUTES)` chama `/v1/statistics/` desde o último `lastSyncAt` (ou as últimas 24h, na primeira sincronização) e faz upsert por `externalId`. O número do outro interveniente é comparado com `Contact.phone`/`mobilePhone`/`Company.phone` por `normalizePhone()` (últimos 9 dígitos, tolerante a indicativos/espaços/"+") — mesmo padrão de correspondência tolerante já usado noutras partes da app.
- **Frontend**: página em Configurações > Zadarma (ligação à conta, extensão, ativar/desativar); `CallButton` reutilizável (ícone de telefone com `confirm()` antes de ligar) junto aos campos de telefone/telemóvel em Contacto, Empresa e Lead; `CallHistorySection` (cartão "Chamadas") nas fichas de Contacto e Empresa, junto ao padrão já existente do cartão "Email".
- **Validado sem credenciais reais**: build limpo (backend e frontend); rotas mapeadas corretamente no arranque do Nest; no browser — botão de ligar aparece corretamente junto ao campo de telefone só quando este tem valor, cartão "Chamadas" aparece em Contacto e Empresa com "Ainda sem chamadas registadas"; via API — `GET/POST /zadarma/account` com validação correta (obrigatório só na primeira configuração, nunca devolve segredos, "deixar em branco" preserva o valor); `POST /zadarma/call` sem conta configurada devolve `404` claro; com conta configurada (credenciais fictícias) devolve `400` claro em vez de `500`. O clique real no botão "Ligar" (que usa `confirm()` nativo do browser) não foi possível de automatizar até ao fim nesta sessão — o `confirm()` bloqueia a thread principal da página e a ferramenta de preview usada não consegue interagir com diálogos nativos do browser, ao contrário do que acontece com um utilizador humano; o comportamento antes do diálogo (aparecimento do botão, nenhuma chamada disparada prematuramente) e depois dele (validado diretamente pela API) foram ambos confirmados. Conta de teste (credenciais fictícias) removida da base de dados após validação.
- **Nota operacional**: a app teve de ser reiniciada (`pnpm dev` do utilizador parado) durante esta sessão para libertar o lock do motor do Prisma no Windows e correr `prisma generate` depois da migração desta fase — mesma limitação já documentada em sessões anteriores.


## Endurecimento — Pacote A: dependências e segurança HTTP (2026-11-06)

Plano completo em [plano-endurecimento.md](plano-endurecimento.md). Ponto de partida: `pnpm audit --prod` com 89 vulnerabilidades (2 críticas, 40 altas).

- **Dependências diretas atualizadas:** `bcrypt` 5→6 (deixa de usar `node-pre-gyp`/`tar`, que eram a origem da vulnerabilidade crítica e de várias altas, e passa a usar binários pré-compilados via `node-gyp-build`), `nodemailer` 6→10, `axios` →1.21 (backend, frontend e email-worker), `imapflow` 1→2 e `mailparser` →3.14 (email-worker), `react-router-dom` →6.30.6. A API usada em cada um (`createTransport/sendMail`, `ImapFlow.connect/getMailboxLock/fetch`, `simpleParser`, `bcrypt.hash/compare`) é a mesma, por isso não foi preciso alterar código aplicacional.
- **Dependências transitivas:** `overrides` em `pnpm-workspace.yaml` para `multer`, `lodash`, `ip-address`, `proxy-addr`, `follow-redirects`, `body-parser` e `qs` (versão mínima corrigida, sempre dentro do mesmo major). Ficam como dívida a rever quando as dependências diretas as atualizarem por si.
- **Resultado:** 0 vulnerabilidades críticas e 0 altas (`pnpm audit --prod`). **Restam 5 moderadas, deliberadamente não corrigidas** porque a correção exige saltar de major: `@nestjs/core` (corrigido só na v11), `react-router` (só na v7) e 2× `file-type` (v21 é ESM-only; é usado internamente pelo Nest apenas na validação de ficheiros enviados, que esta app não usa). Migrar NestJS 10→11 e React Router 6→7 fica no backlog como trabalho próprio.
- **helmet:** ativo com `crossOriginResourcePolicy: cross-origin` (o frontend noutra porta consome a API).
- **Rate limiting (`@nestjs/throttler`):** 300 pedidos/min/IP globalmente; `POST /auth/login`, `/auth/forgot-password` e `/auth/reset-password` limitados a 5/min/IP; `POST /email/ingest` isento (o email-worker pode enviar muitas mensagens seguidas). Limitação conhecida: o contador é em memória e por instância do backend (suficiente para uma única instância na rede local).
- **CORS:** deixou de aceitar qualquer origem. Aceita pedidos sem `Origin` (curl, email-worker), origens em `CORS_ORIGINS` (nova variável opcional) e, por omissão, qualquer origem cujo host seja `localhost`, IP privado (10.x, 172.16–31.x, 192.168.x, 127.x) ou `*.local`. Isto preserva o acesso a partir de outros computadores da rede por IP (decisão "IP-based" do utilizador) e bloqueia origens públicas. A lógica está em `common/security.ts`, como funções puras.
- **Segredos em produção:** com `NODE_ENV=production` o backend recusa arrancar se `JWT_SECRET`, `JWT_REFRESH_SECRET` ou `INTERNAL_API_KEY` estiverem em falta ou começarem por `changeme`. Em desenvolvimento nada muda.
- **Validado** com o backend real a correr: cabeçalhos do helmet presentes; origem `http://192.168.50.10:5173` aceite e `https://evil.example.com` sem cabeçalho CORS; 5 logins falhados seguidos dão `401` e o 6.º `429`; login legítimo do administrador (hash criado com `bcrypt` 5) continua a funcionar após o upgrade para `bcrypt` 6. Builds de backend e frontend limpos.


## Endurecimento — Pacote B: permissões por papel (2026-11-06)

Antes deste pacote os 6 papéis existiam mas só `LEITURA_APENAS` tinha efeito (o `@Roles()` não era usado em nenhum controller): um Técnico ou Financeiro podia fazer o mesmo que um Comercial ou Administrador.

- **Modelo:** a **leitura** continua aberta a qualquer utilizador autenticado (CRM interno de uma equipa pequena); a **escrita** (POST/PATCH/PUT/DELETE) passa a depender do papel. Exceções de leitura, só para o Administrador: `GET /automation-rules` e `GET /zadarma/account` (configuração e credenciais).
- **Matriz num único ficheiro** — `apps/backend/src/auth/permissions.ts` (`WRITE_ACCESS`). Resumo: Administrador tudo; Comercial e Backoffice escrevem empresas/contactos/leads/negócios/tarefas/timeline/email; Técnico e Financeiro só o trabalho do dia-a-dia (tarefas, notas, valores de campos personalizados), mais ligar (Técnico) e empresas (Financeiro); templates de email: Administrador e Backoffice; estrutura de funis, definição de campos personalizados, automações e conta Zadarma: só Administrador. A matriz completa está em [plano-endurecimento.md](plano-endurecimento.md). **É uma proposta** — para mudar o que um papel pode fazer basta editar esse ficheiro.
- **`@WriteRoles()`** (novo): define quem pode *alterar* dados numa classe ou método (o método sobrepõe a classe). `@Roles()` mantém o significado "restringe leitura e escrita" e também conta como política de escrita.
- **`RolesGuard` falha em segurança:** um pedido de escrita autenticado numa rota sem nenhuma política é recusado com `403`. Assim, um endpoint novo nunca fica aberto por esquecimento. Aplicado como `@UseGuards(JwtAuthGuard, RolesGuard)` em todos os controllers (não pode ser global: os guards globais correm antes dos de controller e ainda não têm `request.user` — o mesmo motivo já documentado na revisão de roles). Ficam de fora, por desenho, as rotas `/auth/*` e `POST /email/ingest` (protegida pela chave interna do email-worker). O bloqueio de `LEITURA_APENAS` no `JwtAuthGuard` mantém-se como segunda barreira.
- **Casos especiais:** `POST /custom-fields/values` (preencher valores numa ficha) é do trabalho diário, ao contrário de criar/editar a *definição* dos campos; `POST /zadarma/call` é de quem pode ligar, ao contrário de `POST /zadarma/account`; `POST /email/send` só Administrador/Comercial/Backoffice.
- **Frontend:** `lib/permissions.ts` espelha o essencial para esconder o que o papel não pode usar — itens do menu de Configurações filtrados por papel, rotas protegidas com `<RequireRole>` (acesso direto por URL mostra "Sem permissão"), botões "Gerir funil"/"Novo funil" só para o Administrador. É apenas conforto de UX: a segurança é a do backend. **Limitação conhecida:** os restantes botões de escrita (ex.: "Novo contacto") continuam visíveis para papéis sem permissão e, ao usá-los, o backend responde `403` e a UI mostra a mensagem de erro genérica — esconder cada botão por papel fica no backlog.
- **Validado** com o backend real a correr: 6 utilizadores de teste (um por papel, com tokens assinados diretamente por causa do rate limit do login) × 22 rotas = **132/132 verificações corretas** (quem tem permissão passa o guard e falha só na validação do corpo vazio; quem não tem recebe `403`; nenhum dado foi alterado). No browser: `COMERCIAL` não vê nenhuma página de Configurações no menu, o acesso direto por URL mostra "Sem permissão" e o quadro de Funis não mostra "Gerir funil"/"Novo funil", mas mantém "+ Negócio"; o Administrador vê tudo. Utilizadores de teste removidos. Esta verificação em massa passa a ser teste automático no pacote C.


## Endurecimento — Pacote C: testes automáticos e CI (2026-11-06)

Antes deste pacote a aplicação tinha **zero testes** e nenhum CI; toda a validação era manual (API + browser).

- **Ferramentas:** Jest 29 + ts-jest + supertest no backend. `pnpm test` (unitários) e `pnpm test:e2e` (e2e, `--runInBand` porque partilham uma base de dados).
- **Unitários (72):** `RolesGuard` (papel × leitura/escrita, falha segura, método sobrepõe classe), `JwtAuthGuard` (bloqueio de `LEITURA_APENAS`), regras de segurança HTTP (CORS, IPs privados incluindo tentativas de contornar com `192.168.1.1.evil.com`, segredos em produção), assinatura HMAC e normalização de telefones da Zadarma, e atomicidade da conversão de leads.
- **Teste estrutural de permissões** (`auth/rbac-coverage.spec.ts`): descobre no disco todos os `*.controller.ts` e falha se **qualquer** rota de escrita não tiver `JwtAuthGuard` + `RolesGuard` + política (exceto `/auth/*` e a rota do email-worker com chave interna). Impede que um endpoint novo fique aberto por esquecimento — não é preciso lembrar-se de atualizar o teste.
- **E2E (159):** arrancam o `AppModule` real (com a mesma `configureApp()` do `main.ts`, extraída para `app.setup.ts` para não haver duas configurações) contra Postgres real. Cobrem: cabeçalhos do helmet, CORS, tokens inválidos/adulterados, login e o limite de 5 tentativas (429), a matriz de permissões completa (**6 papéis × 23 rotas**), conversão de lead (sem funil, sucesso, duplicada, sem empresa, edição de lead convertido), motor de automações (campo alterado, tarefas concluídas só quando *todas* estão feitas, regra desativada, mover para "Perdido" sem motivo), e proteção dos eventos `SYSTEM` da timeline.
- **Base de dados de testes isolada com salvaguarda:** os e2e usam `opencrm_test` (criada e migrada automaticamente no mesmo Postgres) e fazem `TRUNCATE` de tudo entre cenários. `test-env.ts` **recusa correr** se o nome da base não contiver "test", e `env.ts` força `N8N_WEBHOOK_URL=""` para os testes nunca dispararem webhooks reais para o n8n.
- **Os testes foram verificados por mutação**, não só por passarem: removi um `@WriteRoles` (o teste estrutural falhou a apontar as 3 rotas), tirei o Comercial da matriz de leads (o e2e falhou) e voltei a escrever fora da transação na conversão de leads (o unitário falhou). Em todos os casos o código foi reposto.
- **Refatorações mínimas para permitir testar:** assinatura HMAC e `normalizePhone` extraídos para `zadarma/zadarma.utils.ts` (funções puras, comportamento idêntico). **Aviso honesto:** os valores de referência da assinatura foram calculados de forma independente a partir da documentação pública da Zadarma; protegem contra regressões, mas **não provam compatibilidade com a Zadarma** — isso continua dependente de credenciais reais.
- **CI** (`.github/workflows/ci.yml`): job `test` (Postgres como serviço → `pnpm install --frozen-lockfile` → `prisma generate` → build de tudo → unitários → e2e) e job `audit` separado (`pnpm audit --prod --audit-level=high`, falha com altas/críticas). Os mesmos comandos foram corridos localmente pela mesma ordem; o workflow em si **só foi validado sintaticamente** (não há como correr o GitHub Actions localmente) — a primeira execução real é a do PR.
- **Script `lint` removido** (backend, frontend e raiz): apontava para um ESLint que nunca esteve instalado, por isso falhava sempre. O `tsc` do build já apanha erros de tipos. Adicionar ESLint com configuração própria fica no backlog.

### Problemas reais encontrados e corrigidos durante este pacote

1. **Conversão de lead não era atómica.** `LeadsService.convert()` criava empresa, contacto, negócio e eventos em passos separados; uma falha a meio deixava registos órfãos com o lead por converter, e tentar de novo duplicava tudo. Agora corre numa única transação (`prisma.$transaction`).
2. **A imagem de produção do backend nunca arrancaria.** O build gerava `dist/src/main.js` (o `prisma/seed.ts` também era compilado, o que mudava a raiz de compilação) mas o `Dockerfile` e o script `start` executam `dist/main.js`. Adicionado `tsconfig.build.json` (só `src/`, sem testes); verificado com `node dist/main.js` a arrancar e a responder.

### Problemas encontrados e NÃO corrigidos (backlog)

- Os `Dockerfile` não copiam o `pnpm-lock.yaml` mas usam `pnpm install --frozen-lockfile` — as imagens Docker (backend, frontend, email-worker) **nunca foram construíveis**; só o modo `pnpm dev` foi validado até hoje. Pede um trabalho próprio (construir e validar as 3 imagens + o compose de produção). Nota: no compose, o backend corre com `NODE_ENV=production` no `Dockerfile`, por isso o novo controlo do pacote A recusará arrancar com os segredos `changeme_*` do `.env.example` — é o comportamento pretendido.
- Não existe gestão de utilizadores (só `GET /users`); novos utilizadores só se criam por seed/SQL.
- Sem tempo real (Socket.io), Nginx/domínio interno, ferramenta de migração do Bitrix24, produtos/orçamentos, importação CSV, cópias de segurança, nem ESLint.


## Imagens Docker e arranque de produção (2026-11-06)

Plano em [plano-docker-producao.md](plano-docker-producao.md). Ponto de partida: as imagens Docker **nunca tinham sido construídas** — só o modo `pnpm dev` fora validado.

**Problemas encontrados e corrigidos**
- Os 3 `Dockerfile` não copiavam o `pnpm-lock.yaml` (o `--frozen-lockfile` falhava) e usavam `node:20`, quando o `packageManager` (pnpm 11.9) exige Node ≥ 22.13 → `node:22-alpine`, lockfile + `package.json` de todo o workspace na camada de dependências, `openssl` para o motor do Prisma em Alpine.
- **Sem `.dockerignore`**: `COPY apps/backend` levaria o `.env` (segredos) e `node_modules`/`dist` do Windows para dentro da imagem. Criado; verificado que a imagem não contém nenhum `.env`.
- **Nada aplicava as migrações** no compose → serviço `migrate` (corre `prisma migrate deploy` e termina; o backend só arranca com `service_completed_successfully`). O mesmo serviço serve para o seed.
- **Utilizador inicial**: o seed criava o admin com a password fixa `admin123`. Passa a usar `SEED_ADMIN_PASSWORD` (o valor antigo mantém-se só como omissão para desenvolvimento). Verificado: com a variável definida, a password nova entra e `admin123` é recusada. O seed continua a não alterar um admin já existente (`update: {}`).
- **`VITE_API_URL` só em runtime não funciona no Vite** (é lida na compilação e embutida no JS) → passou a `ARG` de build. Verificado no JS servido.
- **Links de download de anexos** eram assinados com `minio:9000` (inalcançável pelo browser) → `MINIO_PUBLIC_URL` opcional, com um segundo cliente S3 só para assinar (o host entra na assinatura, não basta trocá-lo depois). Coberto por teste unitário; **não testado com um anexo real em Docker** (precisava de uma caixa de email configurada).
- **Bug de porta**: o compose passava `PORT: ${BACKEND_PORT}` ao contentor mas publicava `${BACKEND_PORT}:3000` — só funcionava com `BACKEND_PORT=3000`. Apanhado porque o teste usou uma porta alternativa. O contentor escuta sempre na 3000.
- `N8N_WEBHOOK_URL` e `FRONTEND_URL` não eram passados ao backend no compose (webhooks e links de recuperação de password não funcionariam em Docker).
- **Exposição de rede**: o Postgres estava publicado em `0.0.0.0:5432` com a password de exemplo → `127.0.0.1` (o `pnpm dev` continua a funcionar); consola do MinIO também só local. Portas do anfitrião configuráveis (`POSTGRES_HOST_PORT`, `MINIO_HOST_PORT`, `MINIO_CONSOLE_HOST_PORT`).
- **CI**: novo job `docker` que constrói as imagens (`docker compose build`) para não voltarem a apodrecer.

**Validação (ponta a ponta)**: stack completa num projeto compose à parte (`opencrm-dockertest`, volumes novos, portas alternativas, segredos aleatórios num ficheiro temporário fora do repositório, tudo apagado no fim): build das 3 imagens → migrações a partir de uma base vazia (14 aplicadas) → seed → login, 5 rotas autenticadas, helmet, CORS (origem pública recusada, LAN aceite, preflight do frontend ok) → frontend servido com a URL certa embutida → **login pela UI** e dashboard a carregar contra o backend em Docker. O `.env` e os contentores reais do utilizador não foram tocados; depois dos testes o `pnpm dev` foi revalidado com o compose alterado (Postgres recriado, dados preservados).

**Limitações conhecidas (backlog)**
- Sem HTTPS/Nginx nem domínio interno (acesso por `http://IP:porta`).
- A imagem do backend leva as devDependencies (copia o `node_modules` inteiro do estágio de build): maior do que o necessário, mas simples e o serviço `migrate` precisa delas.
- Sem *healthchecks* nos serviços da aplicação; imagem `minio/minio:latest` sem versão fixa.
- O `email-worker` sem credenciais de email regista "Falha na sincronização:" (mensagem vazia) a cada intervalo, sem cair — comportamento já existente.
- Cópias de segurança dos volumes (`postgres_data`, `minio_data`) ainda não existem.


## Gestão de utilizadores pela UI (2026-11-06)

Plano em [plano-gestao-utilizadores.md](plano-gestao-utilizadores.md). Até aqui só existia `GET /users`; os utilizadores criavam-se por seed ou SQL.

- **Desativar em vez de eliminar** (`User.active`, migração `20261106100000_utilizadores_ativo`, `DEFAULT true`): o utilizador está ligado a negócios, tarefas, leads, empresas, contactos e à timeline; eliminar apagaria ou bloquearia o histórico. Um desativado não entra, não aparece nos dropdowns (`GET /users` lista só ativos) e não recebe email de recuperação de password, mas o histórico mantém o nome.
- **O papel e o estado são lidos da base de dados em cada pedido autenticado** (`JwtStrategy.validate`), não do token. Antes, o papel vinha no JWT: mudar o papel ou desativar alguém só teria efeito ao fim de 15 minutos. Agora é imediato. Custo: uma consulta por pedido (aceitável a esta escala). **Verificado por mutação:** repondo o `JwtStrategy` antigo, 4 testes e2e falham (desativar, reativar, mudar papel, utilizador inexistente).
- **Proteções contra ficar sem acesso:** ninguém pode desativar-se nem alterar o próprio papel; nunca se pode deixar o sistema sem pelo menos um Administrador ativo (esta segunda regra só é alcançável com um Administrador a agir sobre outro quando a primeira não chega — fica como defesa em profundidade, coberta por teste unitário com Prisma simulado). O frontend também bloqueia estes controlos na própria conta, com explicação.
- **Rotas:** `GET /users/manage` (Administrador), `POST /users`, `PATCH /users/:id`, `POST /users/:id/password` (todas de escrita só para o Administrador, via `@WriteRoles` — o teste estrutural do pacote B continua a garantir que nenhuma rota fica sem política) e `POST /auth/change-password` (qualquer utilizador autenticado, inclusive `LEITURA_APENAS`, por estar em `/auth/*`; com o limite estrito de 5/min).
- **Alterar a própria password** apaga o refresh token (termina as *outras* sessões) mas devolve tokens novos, para a sessão de quem alterou continuar. A primeira versão não o fazia e a sessão atual teria expirado ao fim de ≤15 minutos, ao contrário do que a UI dizia — apanhado a rever o texto do diálogo, antes de chegar a um utilizador. Quando é o Administrador a definir a password de outro, as sessões desse utilizador terminam.
- **Emails normalizados** (minúsculas, sem espaços) ao criar e ao procurar no login; duplicado (mesmo com outra capitalização) → `409` com mensagem clara, que a UI mostra. Password mínima de 8 caracteres, igual à recuperação de password. Nenhuma resposta devolve `passwordHash`, `refreshToken` nem `resetToken` (`select` explícito; coberto por teste que procura esses nomes em todas as respostas).
- **Frontend:** página `/configuracoes/utilizadores` (só Administrador: `RequireRole` + menu), diálogo criar/editar, diálogo de nova password partilhado com o "Alterar password" do rodapé do menu (`PasswordDialog`), e um helper `errorMessage()` que mostra a mensagem do backend em vez de um "não foi possível guardar" genérico (reutilizável nas outras páginas).
- **Testes:** +14 unitários (regras com Prisma simulado) e +22 e2e (permissões dos 5 papéis não-administrador, criar/listar/duplicado/validação, efeito imediato de desativar/reativar/mudar papel/token de utilizador inexistente, passwords). Total: 90 unitários + 181 e2e.
- **Validado no browser** contra o backend real: criar um Técnico pela UI (password curta bloqueia o botão; email duplicado em maiúsculas mostra "Já existe um utilizador com este email"); o Técnico entra por API, tem `403` em `/users/manage` e em `POST /companies`; **desativado pela UI, o mesmo token ainda na validade passa a `401` de imediato**, tal como o login; na própria conta o papel e o "Ativo" estão bloqueados; o diálogo "Alterar password" valida mínimo e confirmação. O submit real de alterar a password do administrador não foi feito na UI (para não alterar a password real em uso) — está coberto pelos e2e. Utilizador de teste removido da base.
- **Defeito de UX apanhado a validar:** o diálogo de edição não tinha botão "Cancelar" (só se fechava clicando fora) — corrigido.

**Fora de âmbito / backlog:** eliminar utilizadores definitivamente, convites por email, política de passwords mais exigente, 2FA, registo de auditoria (quem mudou o quê). Nota: não há limite de tentativas *por conta* no login (só por IP).


## Cópias de segurança e restauro (2026-11-06)

Plano em [plano-backups.md](plano-backups.md). Antes disto os dados viviam em dois volumes Docker sem nenhuma cópia: uma avaria de disco ou um `docker compose down -v` por engano perdia clientes, negócios, notas e anexos.

- **Serviço `backup` no compose** (imagem `postgres:16-alpine`, que já traz `pg_dump`/`pg_restore`; sem imagem nova): uma cópia ao arrancar e depois a cada `BACKUP_INTERVAL_HOURS` (24), para `./backups` (ou `BACKUP_DIR`, que deve apontar a **outro disco**). Cada cópia = `pg_dump -Fc` + `tar.gz` do volume do MinIO. Scripts POSIX `sh` em `scripts/backup/` (`backup.sh`: `loop|once|list|restore`; `restore.sh`), montados só de leitura. `.gitattributes` força LF nos `*.sh` (senão o Git no Windows convertia para CRLF e partia os scripts no contentor — verificado: 0 CRLF dentro do contentor). `backups/` está no `.gitignore` e no `.dockerignore`.
- **Integridade:** a cópia escreve para um `.partial` e só é renomeada depois de `pg_restore --list` a conseguir ler; se falhar, é descartada e o ciclo termina com erro (visível em `docker compose ps`; o Docker repete). Nos anexos, o que decide é o arquivo ser legível até ao fim (`tar tzf`), não o código de saída do `tar` (que sai com 1 por "ficheiro mudou durante a leitura" sem o arquivo estar mau).
- **Restauro seguro:** valida o ficheiro **antes** de tocar em dados; exige `--yes` (sem ele mostra o que seria substituído e sai com código 2); corre numa única transação (`--single-transaction --exit-on-error`), por isso se falhar a meio a base atual fica intacta; para os anexos recusa-se a avançar com o MinIO a correr (substituir o volume dele em execução corrompia-o). Pede-se sempre o dump, mesmo para restaurar só anexos — são um par com o mesmo carimbo.
- **O que NÃO fazem (assumido):** não incluem o `.env` (tem os segredos; espalhá-los pelas cópias seria pior), não cifram (exigiria uma chave, outro segredo a perder), não protegem de roubo/incêndio se `BACKUP_DIR` for no mesmo disco, nem são incrementais (granularidade diária). O MinIO é copiado sem o parar (objetos imutáveis; no pior caso um anexo a meio entra na cópia seguinte).

**Validação — restaurar de facto, numa stack isolada** (projeto compose à parte, segredos aleatórios temporários, volumes e portas novos; tudo apagado no fim):
- Dados reconhecíveis (utilizador do seed + uma empresa + um ficheiro no MinIO) → cópia automática ao arrancar (dump 54 KB + anexos) → **desastre simulado** (empresa apagada, hash da password do admin estragado, anexo apagado) → restauro → **voltaram**: a empresa, o hash do admin **idêntico ao original**, as 15 migrações na base, e o anexo.
- Recusas, todas sem alterar a base: sem `--yes` (exit 2), ficheiro inexistente (exit 1), dump corrompido (truncado; exit 1), restaurar anexos com o MinIO a correr (exit 1).
- Falha real: `pg_dump` com password errada → exit 1, **nenhuma cópia nem `.partial`** deixados.
- Retenção com `KEEP_DAYS=14`: cópia de 21 dias removida, de 5 dias mantida, a nova criada.
- **Erros meus a validar, para registo:** dois dos testes de retenção foram mal montados à primeira (o `touch -d "30 days ago"` não existe no busybox; um glob no `cp` apanhou ficheiros a mais; o Git Bash converteu `/backups/rettest` num caminho do Windows). Foram repetidos corretamente — as conclusões acima são das repetições. Para quem usar o Git Bash no Windows: `MSYS_NO_PATHCONV=1` evita essa conversão ao passar caminhos a `docker`.
- **Não validado:** o ciclo `loop` de 24 h em tempo real (só a cópia ao arrancar e o `once`), o comportamento com `BACKUP_DIR` num disco de rede, e a proteção "nunca apagar a mais recente" da função `prune` isoladamente — é defensiva, porque a limpeza só corre depois de criar uma cópia nova, que é sempre a mais recente.

**Backlog:** cópia fora do local (S3/rclone), cifra, alertas se uma cópia falhar (hoje só se vê nos logs/estado do contentor), restauro só dos anexos sem tocar na base, e testar o restauro automaticamente no CI.


## UX por papel: esconder o que o papel não pode fazer (2026-11-06)

Plano em [plano-ux-permissoes.md](plano-ux-permissoes.md). Resolve a limitação deixada no pacote B do endurecimento ("os restantes botões de escrita continuam visíveis para papéis sem permissão e o backend responde 403"). **Só conforto de UI: a segurança continua a ser do backend.**

- **Espelho da matriz no frontend** (`lib/permissions.ts`: `WRITE_ACCESS`, `canWrite`, hook `useCanWrite(área)`), com as listas `ADMIN_ONLY`/`EMAIL_TEMPLATE_MANAGERS` derivadas dela. **Contra o desvio silencioso entre as duas matrizes** há um teste no backend (`permissions-frontend-sync.spec.ts`) que importa a do frontend e compara área a área; **verificado por mutação** (tirar um papel só do frontend faz o teste falhar).
- **Formulários e diálogos só de consulta** com `<fieldset disabled>` (o HTML desativa de uma vez campos, selects e botões lá dentro) + faixa "O teu papel só pode consultar esta informação" (`components/ReadOnly.tsx`). Aplicado às fichas de empresa e contacto e aos diálogos de lead, negócio e tarefa; nos diálogos o rodapé passa a um único botão "Fechar". **Escolha deliberada:** os `fieldset` envolvem só os campos próprios, nunca as secções embebidas (timeline, campos personalizados), porque um `fieldset disabled` aninhado não se volta a ativar e essas secções têm permissões diferentes (o Técnico não edita a empresa mas escreve notas nela).
- **Escondidos** os botões de criar ("Nova empresa", "Novo contacto", "Novo lead", "Nova tarefa", "+ Negócio", "Novo email", "Adicionar contacto") e, na timeline, o formulário de notas e os ícones de editar/eliminar; nos campos personalizados, "Guardar campos". **Kanban:** `readOnly` passa `sensors=[]` ao `DndContext` (não se arrasta) e esconde "+ Negócio".
- **Botão de ligar** é agora um `<span role="button" tabIndex=0>` com teclado (Enter/Espaço) em vez de um `<button>`: vive dentro de formulários de ficha que ficam em `fieldset disabled`, e um `<button>` seria desativado com eles — mas o Técnico pode ligar sem poder editar contactos. Mantém a confirmação antes de ligar.

**Validado no browser com 3 papéis reais** (utilizadores de teste; dados de teste próprios; tudo removido no fim):
- **Leitura apenas:** menu sem Configurações; nenhum botão de criar; as fichas de empresa (16/16) e contacto (14/14) com todos os controlos desativados (medido com `:matches(":disabled")` — a propriedade `.disabled` não reflete um `fieldset` herdado, o meu primeiro sensor estava errado); diálogos de lead (10/10), negócio (8/8) e tarefa (10/10) só com "Fechar"; sem "+ Negócio"; **um arrasto real no Kanban não moveu o cartão**.
- **Técnico:** ficha de contacto bloqueada (12/12) **mas o botão de ligar ativo**; escreveu uma nota com sucesso (apareceu na timeline); diálogo de tarefa totalmente editável (0 desativados, com "Guardar"/"Eliminar"); sem "Novo contacto/empresa/lead/email", com "Nova tarefa".
- **Comercial (controlo):** todos os botões de criar, ficha editável sem faixa, "+ Negócio" em todas as colunas, sem "Gerir funil"; **o mesmo arrasto que não fez nada ao Leitura moveu o cartão** — a prova negativa só valia com este controlo.
- O n8n não estava configurado no `.env`, por isso mover para "Proposta enviada" não disparou nenhum webhook real.

**Erros meus a registar:** (1) o primeiro sensor de "campo desativado" lia `.disabled` e dava 0/N; (2) a limpeza dos utilizadores de teste falhou à primeira porque o Técnico tinha escrito uma nota (as notas guardam o autor) — apaguei o script cedo demais e tive de o refazer; os 3 utilizadores de teste ficaram por momentos na base e foram removidos no fim (só resta o administrador). Isto confirma, na prática, a decisão da gestão de utilizadores de **desativar em vez de eliminar**.

**Não coberto / backlog:** páginas `/empresas/novo` e `/contactos/novo` continuam acessíveis por URL direto (só se escondeu o botão; o backend recusa o guardar); sem testes automáticos de interface (o frontend não tem runner — só o teste de desvio da matriz); permissões por registo (ex.: só o responsável edita) e mensagens de erro de permissão nos diálogos mais antigos.


## Atualizações em tempo real com Socket.io (2026-11-06)

Plano em [plano-tempo-real.md](plano-tempo-real.md). Estava previsto no `CLAUDE.md` original ("atualizações ao vivo do kanban e notificações") e nunca fora feito: com várias pessoas ao mesmo tempo, cada uma só via o que as outras fizeram ao recarregar.

- **Os eventos não levam dados.** O servidor envia só `{ resource, action }` ("mudou alguma coisa em *deals*") no evento `crm:event`; o browser refaz o pedido HTTP normal, que continua sujeito aos guards e às permissões. O WebSocket não é, por isso, um segundo caminho de leitura e não pode vazar nada que a API não deixasse ver. **Coberto por teste e2e:** cria-se um negócio chamado "Negócio SEGREDO" com valor 98765 e verifica-se que nada disso, nem outras chaves além de `resource` e `action`, circula no evento.
- **Autenticação no handshake** (`RealtimeGateway`): token de acesso em `auth.token`, assinatura verificada e **utilizador lido na base de dados** (tem de existir e estar ativo, como no `JwtStrategy`). Token por parâmetro e não por cookie: um site malicioso não consegue "pegar" na sessão de ninguém. A origem verifica-se também no handshake com a regra de CORS do resto da API (`isAllowedOrigin`) porque **o CORS não protege WebSockets**. Qualquer falha dá a mesma mensagem (`unauthorized`).
- **Quem emite:** um `RealtimeInterceptor` **global** que, depois de qualquer pedido de escrita *bem-sucedido*, emite o primeiro segmento do caminho como recurso (`/stages/*` conta como `pipelines`; `/auth/*` não emite). Cobre os controllers atuais e os futuros sem ser preciso lembrar-se. Pedidos recusados (guards, validação, erros) não emitem — testado. O motor de automações move negócios fora de pedidos HTTP, por isso emite explicitamente (`AUTOMATION`).
- **Desativar um utilizador fecha-lhe as ligações abertas** (`RealtimeService.disconnectUser`) e ele deixa de receber eventos — testado.
- **Frontend** (`lib/realtime.ts`, ligado no `AuthContext`): uma ligação por sessão; `auth` como função, reavaliada em cada ligação, usa sempre o token de acesso atual (expira em 15 min). Se o servidor **recusa** a ligação (token expirado) o socket.io não volta a tentar sozinho; trata-se à mão (um pedido autenticado faz o axios renovar o token e depois religa-se). *Debounce* de 300 ms junta rajadas (uma automação + o pedido que a causou).
- **Escolha deliberada de âmbito: as fichas de empresa e de contacto NÃO atualizam em direto.** Os formulários delas copiam os dados da consulta para estado local, e uma atualização a meio da escrita apagava o que a pessoa estava a editar. Atualizam em direto: Kanban e funis, tarefas, leads, dashboard, timeline, email, campos personalizados, chamadas e utilizadores. Os diálogos (lead, negócio, tarefa) não têm esse risco: trabalham sobre uma cópia.
- **Kanban:** não reconstrói as colunas a meio de um arrasto (um aviso a chegar desfazia o gesto). A primeira versão desta proteção tinha um defeito que apanhei antes de testar: pôr `activeId` nas dependências do `useEffect` reconstruía as colunas ao largar o cartão, a partir de dados ainda antigos (o cartão saltava para trás até chegar o refetch). Passou a uma referência fora das dependências.
- Sem alterações de schema. Dependências novas: `@nestjs/websockets`, `@nestjs/platform-socket.io`, `socket.io` (backend), `socket.io-client` (frontend e testes) — a auditoria continua sem altas/críticas. Em Docker nada muda: o WebSocket sobe na mesma porta da API.

**Testes:** +10 unitários (interceptor: recurso por caminho, só escritas bem-sucedidas, nada em `/auth`, resposta intacta; desativar fecha ligações) e +15 e2e com um cliente Socket.io real contra a app a escutar (quem se pode ligar: token válido, sem token, adulterado, lixo, utilizador desativado, utilizador inexistente, origem pública recusada, origem da rede local aceite; o que recebem: payload exato, todos os clientes, `/stages`, pedido recusado, leituras e `/auth`, automação; desativar). Total: 123 unitários + 196 e2e. **Verificados por mutação:** aceitar desativados, não verificar a origem e não verificar a assinatura do token → cada um faz falhar um teste. A quarta mutação (retirar a verificação explícita de "token vazio") **não** falha, e é correto: um token vazio rebenta de qualquer forma na verificação da assinatura — essa linha é defesa em profundidade, não a barreira.

**Validado no browser** (backend real, sessão do administrador no Kanban; alterações feitas por outra via, a API, como faria outra pessoa): um negócio criado apareceu no Kanban **sem recarregar** (o marcador da página ficou intacto), movê-lo de fase mudou-o de coluna sozinho, e uma tarefa criada fez a lista passar de 6 para 7. **Controlo:** uma empresa criada da mesma forma **não** apareceu na lista de empresas (3 linhas antes e depois, como desenhado) — o que mostra que as atualizações vêm do canal em tempo real e não de um refetch ao ganhar foco. Só 3 pedidos Socket.io em vários minutos (o handshake e a subida para WebSocket, sem *polling* contínuo); sem erros de consola. Dados de teste apagados (3 empresas e 6 tarefas, como antes). **Não testado no browser:** duas pessoas diferentes ao mesmo tempo (usei uma sessão e a API), o reconetar depois de o token expirar (15 min) e o arrasto com um aviso a chegar a meio.

**Fora de âmbito / backlog:** notificações push/sonoras, presença ("quem está a ver este negócio"), edição colaborativa e resolução de conflitos, tempo real nas fichas de empresa/contacto, várias instâncias do backend (exigiria um adaptador Redis; hoje há uma só), e emitir quando a sincronização da Zadarma insere chamadas novas.


## Fase 0a: registo de módulos opcionais (2026-11-06)

Primeiro pacote da [reorganização modular](plano-reorganizacao-modular.md); plano em [plano-fase-0-fundacoes.md](plano-fase-0-fundacoes.md). **Sem mudar o comportamento de quem já usa:** por omissão todos os módulos estão ativos e a tabela nova está vazia (verificado na base real: `GET /modules` devolve os 5 ativos).

- **Módulos opcionais:** `leads`, `deals` (funis e negócios), `email` (inclui templates), `zadarma` (telefonia) e `automations` (depende de `deals`, porque as regras atuais só atuam sobre negócios). O **núcleo** (utilizadores, empresas, contactos, timeline, tarefas, campos personalizados, dashboard, definições, módulos) está sempre ativo. Os manifestos vivem em código (`modules/module-manifest.ts`: *que* módulos existem); a base de dados só guarda *se* estão ativos (`ModuleSetting`, migração de uma tabela nova — nenhum dado existente é tocado).
- **Desligar nunca apaga dados**: esconde e bloqueia. Voltar a ligar devolve tudo (testado: uma lead criada antes de desligar reaparece).
- **Backend:** `@RequireModule(id)` + `ModuleGuard` respondem **404** com o módulo desligado, **depois** da autenticação e das permissões (sem sessão continua a ser 401, para não revelar que módulos existem — testado). A cache em memória atualiza-se em cada escrita (uma só instância), por isso o guard não consulta a base de dados.
- **Efeitos fora das rotas** (o que faz um módulo desligado ser mesmo desligado): o cron de automações por tempo parado e os gatilhos de campo alterado/tarefa concluída não disparam; a sincronização periódica da Zadarma não corre; o dashboard deixa de calcular e devolver os indicadores dos módulos desligados (ficam a `null` e o frontend não os mostra); a **conversão de lead sem o módulo de negócios** cria só empresa e contacto, sem exigir funil — e passou a recusar converter duas vezes pelo *estado* da lead (antes só pelo negócio associado, o que deixaria converter de novo uma lead sem negócio).
- **Dependências:** não se desliga um módulo de que outro ativo depende, nem se liga um cuja dependência está desligada — a resposta diz qual, e a UI mostra a mensagem do backend.
- **Teste estrutural** (`modules-coverage.spec.ts`): todo o controller tem de estar na lista de *núcleo* ou ter `@RequireModule` com um módulo que existe **e** `ModuleGuard` em todas as rotas. Um controller novo sem decisão faz o teste falhar. **Verificado por mutação:** tirar um `@RequireModule` e acrescentar um controller novo sem decisão, ambos falham.
- **Encontrado a ler o `email-worker`, e corrigido:** com o módulo de email desligado o worker continuaria a ler o IMAP, o `ingest` daria 404 em cada mensagem e **o worker avançava o UID mesmo assim — as mensagens perder-se-iam para sempre ao voltar a ligar o módulo**. Agora o worker pergunta `GET /email/worker-status` (chave interna + `ModuleGuard`) **antes** de se ligar ao IMAP e espera se estiver desligado; se o módulo for desligado a meio de um ciclo, o ciclo para **sem avançar o UID**. Aproveitei para fechar a ligação IMAP num `finally` (antes ficava aberta quando o ciclo era interrompido por um erro).
- **Frontend:** `useModules()` (atualizado em tempo real: o evento `modules` já passa pelo canal de tempo real), menu e rotas filtrados (`<RequireModule>` mostra "Módulo desligado"), cartões de Email e Chamadas nas fichas, botão de ligar, dashboard sem os indicadores desligados, e a página **Configurações > Módulos** (só Administrador) com interruptores, descrições e dependências. Enquanto a lista carrega os itens opcionais ficam escondidos (não piscam).
- **Testes:** +29 unitários (regras de dependência, manifestos sem ciclos nem ids repetidos, cache, valores por omissão, módulo inexistente, linhas órfãs) e +26 e2e (estado e permissões; 404 em cada módulo desligado e de volta ao ligar; escritas também 404; 401 sem sessão; núcleo intacto com tudo desligado; dependências; dashboard; conversão de lead sem negócios; automações por gatilho e por cron; Zadarma; rota do worker). Total: **152 unitários + 222 e2e**. **Mutações:** automações a ignorar o estado do módulo (2 testes falham) e Zadarma a ignorar (1 falha) — ambos repostos.
- **Validado no browser** (backend real): a página lista os 5 módulos; desligar "Funis e negócios" com as Automações ativas é recusado com *"Não é possível desligar "Funis e negócios": Automações depende dele. Desliga primeiro."*; desligar os 5 pela ordem certa **tira do menu tudo menos o núcleo sem recarregar a página**; o dashboard mostra só Empresas, Contactos e tarefas (sem os indicadores de leads/negócios nem o gráfico de funis); `/leads`, `/funis`, `/email` e `/configuracoes/automacoes` mostram "Módulo desligado"; a ficha de contacto perde os cartões Email e Chamadas e o botão de ligar; **religar Leads por outra via (a API) fez "Leads" reaparecer no menu desta sessão sozinho** (tempo real). O `email-worker` foi executado a sério: desligado, escreve *"Módulo de email desligado no CRM: a aguardar"* e não toca no IMAP; ligado, passa a verificação. Todos os módulos foram repostos como estavam.
- **Desvio ao plano, a registar:** o plano previa correr a suite inteira em CI com "tudo ligado" e com "mínimo". Não faz sentido para os e2e atuais — quase todos precisam de leads, negócios, etc. —, por isso o equivalente é o teste e2e dedicado "com todos os módulos opcionais desligados, o núcleo funciona" (empresas, contactos, tarefas, timeline, utilizadores, campos personalizados e dashboard), e a suite normal corre com tudo ligado (valor por omissão). A rever quando houver módulos que não dependam uns dos outros.
- **Não testado:** o worker a ler uma caixa real com o módulo religado a meio de um ciclo (o `.sync-state.json` e a tabela de emails confirmam que o meu arranque de teste não alterou nada); o comportamento com várias instâncias do backend (a cache é por instância — documentado); e a página Módulos num telemóvel.

**Fora de âmbito (próximos pacotes):** assistente da primeira instalação (depende dos módulos novos existirem), opções por módulo (a coluna `options` existe mas só será usada a partir de Leads, Fase 1), campos personalizados genéricos (0b), fluxos genéricos (0c) e permissões em base de dados (0d).

## Decisão: não implementar bloqueio de login por conta (2026-11-06)

O item "limite de tentativas de login por conta" andava no backlog desde o endurecimento. Revisto, **decidiu-se não o implementar**, e fica registado porquê para não ser reaberto sem novos factos:

- **Já existe um limite por IP**: 5 tentativas/min em `/auth/login`, `/auth/forgot-password`, `/auth/reset-password` e `/auth/change-password`, mais 300/min globais. Para uma aplicação só de rede local, o atacante realista é alguém já dentro da rede, com um único IP.
- **O bloqueio por conta cria um problema novo, pior do que o que resolve**: qualquer pessoa que conheça um email (o do Administrador, por exemplo) poderia bloqueá-lo de forma contínua com 10 pedidos de 15 em 15 minutos — uma negação de serviço dirigida, e se for o único Administrador ninguém o consegue desbloquear. A alternativa (atrasos progressivos por conta) tem o mesmo defeito, mais suave.
- **As passwords têm mínimo de 8 caracteres e hash com `bcrypt`**; a tentativa por força bruta de uma conta a 5 tentativas/min é inviável na prática.
- **Rever se**: a aplicação passar a estar exposta à internet (aí o limite por IP deixa de bastar, porque o atacante tem muitos IPs, e o bloqueio por conta — ou 2FA — passa a compensar o risco de negação de serviço), ou se houver um registo de auditoria de logins falhados que justifique alertas.
## Extensões e API pública: decisões de desenho (2026-11-11)
**Proposta em [plano-extensoes-e-api.md](plano-extensoes-e-api.md) (PR #28); nada implementado.**
- O programa de faturação concreto deixa de ser relevante: o CRM define o contrato `BillingProvider` e cada programa é uma extensão.
- Três formas de estender (externa via API, interna, declarativa) + forma D (código de terceiros num *runner* isolado, fora do backend).
- **Terceiros podem instalar pacotes pela interface** (resposta do utilizador): exige pacotes assinados, editores aprovados, auditoria e *runner* isolado; sem *runner* só pacotes sem código.
- Dados das extensões em coleções do SDK; tabelas próprias só na forma B.
- Segredos de integrações (`EmailAccount.password`, `ZadarmaAccount.apiSecret`, hoje em claro) passam a ser cifrados em repouso na fase E0, antes de haver extensões.
- Por decidir: E5 (um ou vários programas de faturação) e E6 (n8n como runtime suportado).
- **(2026-11-11)** E5: um só programa de faturação por instalação. E6: n8n suportado como runtime da forma A. **E7: o CRM não emite faturas nem orçamentos, só documentos internos** (sem valor fiscal/comercial) — suspende a Fase 8 e obriga a rever a decisão D2 (substituir o `globaltoner-orcamentos`).
- **(2026-11-11)** Modelo de permissões do Node verificado: estável desde a v22.13 (`--permission`), mas **não protege contra código malicioso** e não tem permissão de rede; só serve como camada extra no *runner*, a fronteira é o contentor.
- **(2026-11-11)** D2 revista (interpretação (a)): o CRM **não substitui** o `globaltoner-orcamentos`. Guarda uma **proposta interna** (linhas, valores, margem, estado) para a equipa; o orçamento ao cliente continua a ser emitido fora do CRM. A Fase 8 deixa de estar suspensa e passa a «Propostas internas».

## Módulos adicionais (chat, atendimento, ponto, férias, mapas): viabilidade (2026-11-11)
**Proposta em [plano-modulos-adicionais.md](plano-modulos-adicionais.md); nada implementado.**
- O registo de módulos da 0a **cobre** ligar/desligar, dependências e bloqueio de rotas/tarefas, mas **não chega**: faltam permissões por âmbito (próprio/equipa/todos) e hierarquia, privacidade acima do papel, notificações, registo de tarefas agendadas, contribuições da interface, tempo real dirigido, ciclo de vida de dados pessoais, dependências fracas.
- Os cinco módulos são **embutidos** (mesmo manifesto e interruptor), não extensões de terceiros; os seus fornecedores (geocodificação, encaminhamento, canais) são pontos de extensão.
- Ponto e férias lidam com dados pessoais de colaboradores: sem biometria nem geolocalização contínua; valores legais configuráveis e a validar com jurista/contabilista.
- **(2026-11-11)** Módulos adicionais: «atendimento» = caixa multicanal de clientes; ordem férias+ponto → chat → mapas → atendimento; ponto pessoal + quiosque opcional, sem biometria nem localização; mapas público em desenvolvimento e auto-alojado em produção.

## Fase E0a: segredos em repouso (2026-11-11)
- **AES-256-GCM** (`node:crypto`, sem dependências novas) para `EmailAccount.password` e `ZadarmaAccount.apiSecret`. Formato `enc:v1:…`; o contexto `Tabela.campo` vai como dados associados, por isso um valor não decifra noutro campo.
- Chave `SECRETS_KEY` no ambiente (mín. 32 caracteres, HKDF-SHA256); em produção o backend recusa arrancar sem ela. `SECRETS_KEY_PREVIOUS` para rotação.
- **Compatível com legado:** valores em claro continuam a funcionar (com aviso) até correr `encrypt-secrets` (idempotente). Decifra sempre antes de gravar: uma chave errada falha sem alterar dados.
- **Token de recuperação de password** passa a guardar só o SHA-256 (`resetTokenHash`); a migração invalida pedidos pendentes (duram 1 h).
- Teste estrutural: um campo novo com nome de segredo (`password|secret|token|apikey`) tem de estar cifrado ou ter exceção justificada, senão o CI falha. Apanhou logo `resetTokenExpiresAt` (uma data) como falso positivo, registado como exceção.
- **Limite assumido:** a cifra protege cópias e leituras da base de dados, não um atacante com o ambiente do backend (que tem a chave).

## Fase E0b: registo de auditoria (2026-11-11)
- Tabela `AuditEvent` só de acrescentar (*trigger* recusa UPDATE/DELETE); regista ações de administração (utilizadores, módulos, Zadarma, funis, campos, automações), eventos de passwords e o comando `secrets:encrypt`. **Não** regista trabalho do dia-a-dia, logins nem leituras.
- Marcação explícita com `@Audit` + teste estrutural que obriga toda a rota de escrita só do Administrador a tê-la. Só campos de uma lista branca vão para os detalhes; chaves com nome de segredo são sempre removidas.
- Limites assumidos: o dono da tabela pode desativar o *trigger*; o evento não vai na mesma transação da ação; sem política de conservação ainda.

## Fase E0c: chaves de API e API pública /api/v1 (2026-11-11)
- Chaves `ocrm_` + 256 bits aleatórios, mostradas uma vez; só o SHA-256 fica guardado. **Duas portas separadas**: `/api/v1` só aceita chaves, a interface só aceita login (teste estrutural). Âmbitos num registo único; limite por chave (janela deslizante em memória); chave inexistente, revogada ou expirada dão o mesmo 401.
- **Idempotência** com `Idempotency-Key` (obrigatório em `POST /leads`, escopo por chave, 24 h): repetir devolve a mesma resposta, corpo diferente 422, concorrência 409; só respostas bem-sucedidas ficam guardadas.
- Contrato em **snake_case**, representações escritas à mão, erros `{ error: { code, message, details? } }`; dentro da v1 só se acrescenta (política em `docs/api-publica.md`).
- Criar/revogar chaves é auditado (sem a chave). Tarefas de leads criados por uma chave ficam para quem a criou. Limites assumidos: limitador em memória; HTTP sem TLS expõe a chave na rede.

## Fase E0d: eventos e webhooks de saída (2026-11-12)
- `WebhooksService.trigger()` continua a ser o ponto único de publicação; além do envio legado para `N8N_WEBHOOK_URL` (inalterado), cria uma **entrega persistente** por cada subscrição que queira o evento.
- Envelope `{ id, type, version, occurred_at, data }` em snake_case; assinatura `X-OpenCRM-Signature: t=…,v1=…` (HMAC-SHA256 de `t.corpo`); segredo por subscrição, mostrado uma vez e **cifrado em repouso**.
- Repetição 1 min → 5 min → 30 min → 2 h → 6 h (6 tentativas), reserva atómica contra duplicados, disjuntor às 20 falhas seguidas, reenvio manual, sem seguir redirecionamentos, sem guardar o corpo da resposta.
- Garantia **pelo menos uma vez** (o consumidor deduplica pelo `id`). **Não é um outbox transacional**: o evento é publicado depois da escrita principal; fica para quando a faturação o exigir.
- Um *bus* de eventos dentro do processo ficou de fora até haver um consumidor (regra de dois).

## Fase E0e: especificação OpenAPI e ids externos (2026-11-17)
- **Especificação OpenAPI 3.1 escrita à mão** (`public-api/openapi.ts`) em vez de gerada com `@nestjs/swagger`: as respostas vêm de mapeadores escritos à mão que o gerador não consegue inferir, e a especificação é o contrato que a política de versões protege. Testes impedem a divergência: rotas/métodos/âmbitos nos dois sentidos, e todas as respostas reais dos e2e validadas contra os esquemas (`additionalProperties: false`).
- Servida em `GET /api/v1/openapi.json` (qualquer chave) e descarregável pelo Administrador. Sem Swagger UI (evita servir JavaScript de terceiros); sem cliente TypeScript gerado (ainda não há consumidor).
- `ExternalLink` (provider, tipo, id, id externo; único nos dois sentidos). Primeiro uso: `external_id` em `POST /api/v1/leads` — repetido pela mesma chave dá 409 com o lead existente, sem limite de tempo. O id externo é reservado antes de criar o lead (concorrência segura).
- **Fase E0 (API pública, eventos e segredos) concluída.**

## Fase 0b: campos personalizados genéricos (2026-11-17)
- `entityType` dos campos personalizados passa de enum a **texto com os mesmos valores**; os tipos válidos vêm de um **registo em código** (`custom-fields/entity-registry.ts`) com módulo, permissões de escrita e verificação de existência. Um módulo novo junta uma linha.
- Corrigidos problemas encontrados na revisão: campo de outro tipo de registo aceite; valores sem validação por tipo (números, datas, opções, email, URL, telefone, obrigatório); registos inexistentes; **valores órfãos ao apagar** empresas/contactos/leads/negócios; mudar o tipo de um campo com valores.
- **Mudança de comportamento deliberada:** escrever valores exige poder editar esse tipo de registo (mesma matriz `WRITE_ACCESS`). O **Técnico** deixa de poder preencher campos personalizados de empresas, contactos, leads e negócios (já não podia editar esses registos); o Financeiro deixa de poder nos contactos. Se o Técnico precisar, a matriz da entidade é que deve mudar.
- Órfãos antigos não são apagados pela migração (nenhum na base de desenvolvimento). Âmbito por tipo e filtros por campos personalizados ficam para quando houver tipos e listagens que os usem.

## Fase 0c: fluxos genéricos (2026-11-17)
- `Pipeline`/`Stage` **renomeados** para `Workflow`/`WorkflowStep` (tabelas, colunas, índices, chaves) numa só migração transacional, **sem copiar dados**: os ids mantêm-se e negócios/regras continuam a apontar para os mesmos registos. Em `Deal`/`AutomationRule` as colunas mantêm `pipelineId`/`stageId`.
- `type` (OPEN/WON/LOST) → `category` (OPEN, IN_PROGRESS, DONE, CANCELLED) + `outcome` (WON/LOST, só em DONE, com CHECK na base de dados). Regras únicas em `workflows/workflow-steps.ts`; `Workflow.entityType` + registo em código (hoje só `DEAL`).
- **A API dos negócios não mudou** (`/pipelines` e `/stages` com `type`; ganham `category`/`outcome`). Novo: apagar uma fase com negócios escolhendo para onde os mover.
- Migração ensaiada numa cópia da base real, com reversão (`prisma/rollbacks/…down.sql`) testada até ao esquema idêntico.
- Fora (regra de dois): transições, portões, rotas `/workflows` genéricas e ações por passo — entram com o segundo módulo com fluxos.

## Fase 0d: permissões de escrita configuráveis (2026-11-17)
- A matriz de escrita por área passa a ser **configurável pelo Administrador** (Configurações > Permissões), guardada em `PermissionSetting`; sem configuração vale a predefinição em código, **igual à matriz anterior**.
- **Mesma granularidade de antes** (escrita por área), não ver/criar/editar/eliminar por tipo como dizia a reorganização (§3.11): sem caso que o peça; a área é texto, para dividir quando um módulo o exigir.
- **A administração nunca é configurável** (só Administrador), e o backend impõe: Administrador sempre incluído; Leitura apenas nunca escreve. Alterações auditadas e propagadas em tempo real.
- Rotas: `@WriteArea("…")` (resolvida em cada pedido) ou `@WriteRoles(...ADMIN_ONLY)`. O frontend deixou de copiar a matriz e usa `GET /me/permissions`.
- **Fase 0 concluída.**

## Fase 1a: leads numa só tabela, decidido por teste de carga (2026-11-18)
- 200 000 leads sintéticas nas duas formas, com os mesmos dados e índices. Pelo critério fixado antes de medir, fica **B (uma tabela com tipo)**: as primeiras páginas de B ficaram abaixo de 1 ms e nenhuma consulta de B foi mais lenta do que a de A.
- Comparação justa: A escrita à mão (ordenar e limitar em cada tabela antes de juntar) é **tão rápida como B**; a diferença é de **simplicidade** (uma consulta em vez de duas combinadas), não de desempenho.
- Confirmado: paginação por **cursor** (página funda = primeira página), e índice `(responsável, estado)` para as contagens por responsável (~24 ms → ~3 ms). Detalhes e números: `docs/plano-fase-1-leads.md`.

## Fase 1b: leads de empresa ou pessoa — modelo e API (2026-11-18)
- `Lead.kind` (COMPANY/PERSON), `taxId`, `jobTitle`, e ligação opcional a `companyId`/`contactId` existentes (sem empresa, herda a do contacto). Leads antigas: com nome de empresa → COMPANY.
- **Colunas derivadas por trigger** (`nextActionSort`, `searchText`) para a paginação por cursor e a pesquisa `pg_trgm`, com os índices validados no teste de carga — todos representáveis no Prisma.
- **Modo do módulo** (COMPANY/PERSON/BOTH, predefinição BOTH) nas opções do módulo; só restringe o que se cria; não mexe em leads existentes.
- Novas rotas `GET /leads/page` (cursor) e `GET /leads/counts`; a página continua a usar `GET /leads` até ao 1c.

## Fase 1c: página das leads e conversão por tipo (2026-11-18)
- **Campos por tipo sem mudar o esquema:** numa lead de empresa, `companyName` é a empresa e `name` o contacto principal (o nome da empresa quando não há contacto, e então a conversão não cria contacto). A API pública não muda.
- **Conversão:** registos ligados primeiro; senão duplicados (empresa pelo NIF normalizado, contacto pelo email sem maiúsculas e depois pelo telefone normalizado); senão cria. Em registos que já existiam só se preenche a empresa de um contacto que não tinha nenhuma. O resultado indica `LINKED`/`MATCHED`/`CREATED`, e a timeline da lead também.
- **Conversão concorrente:** a marcação como convertida é condicional dentro da transação; a segunda conversão falha e desfaz o que criou.
- `GET /leads` (lista sem limite) **removida**; a página usa `GET /leads/page` e `GET /leads/counts`. Medido por HTTP com 200 mil leads: p95 ≤ 49 ms em todos os pedidos da página.
- O tipo de leads (empresa/pessoa/ambos) configura-se no cartão do módulo, na página Módulos.

## Seletores de registos com pesquisa e pesquisa sem acentos (2026-11-19)
- **Regra:** escolher uma empresa, um contacto ou um utilizador faz-se sempre com pesquisa, nunca com uma lista completa.
  - Componente único `RecordPicker` (combobox acessível).
  - Empresas e contactos pesquisam no servidor, com `limit` (máx. 20 no seletor); utilizadores filtram-se localmente (lista curta).
- **Pesquisa sem acentos** em empresas, contactos e leads:
  - Colunas `searchText` mantidas por trigger com `lower(unaccent(...))` e índice GIN `pg_trgm`.
  - O termo é normalizado em TypeScript (`foldSearch`), e um e2e garante que dá o mesmo que o Postgres.
  - A coluna está escondida globalmente no cliente Prisma (`omitApi`, pré-funcionalidade do Prisma 5.22; passa a estável no Prisma 6).
- **Limpar ao editar envia `null`** (antes enviava `undefined`, e a ligação ficava). Campos opcionais vazios das fichas de empresa e contacto vão como `null`.

## Paginação e pesquisa em todas as listagens que podem crescer (2026-11-19)
- **Regra:** nenhuma rota de listagem devolve a tabela inteira.
  - As listas de empresas, contactos, tarefas, negócios, emails, timeline e chamadas devolvem sempre `{ items, nextCursor }`, com `limit` de 1 a 100 (por omissão 50).
  - Os caminhos são os mesmos. Os seletores usam a primeira página.
  - Ficam completas só as listas curtas de configuração (funis, fases, utilizadores, chaves, campos, modelos, automações).
- **Cursor por chave** (`src/common/pagination.ts`): os valores das colunas da ordenação mais o id, com a direção de cada coluna. Uma página funda custa o mesmo que a primeira.
  - As tarefas ordenam por `dueSort` (o prazo, ou 9999-12-31), coluna mantida por trigger como `Lead.nextActionSort`.
- **Pesquisa sem acentos** também em tarefas, negócios e emails (`searchText` por trigger, índice GIN).
  - O `searchText` do negócio inclui o da empresa e o do contacto, e os triggers mantêm-no quando estes mudam. Com `LEFT JOIN … OR`, a pesquisa percorria a coluna inteira.
- **Kanban:** cada coluna carrega 30 cartões de cada vez; os totais da coluna vêm do servidor (`GET /deals/summary`).
  - Os negócios novos entram no **topo** da coluna.
  - Com pesquisa ativa não se arrasta.
  - Renumerar uma coluna é uma só instrução SQL e já não mexe no `updatedAt` dos outros negócios. Antes, mexia e estragava as «oportunidades paradas».
  - `pipelineId` é obrigatório.
- **Calendário:** `GET /tasks/calendar` com intervalo obrigatório (máx. 62 dias). Devolve as 3 primeiras tarefas de cada dia e a contagem por dia, no fuso do browser.
- **Contagens sem ler tudo:** a ficha da empresa deixa de trazer os contactos (lista paginada à parte).
  - O número de contactos por empresa conta-se só para as empresas da página: o `_count` do Prisma agregava a tabela inteira.
  - O dashboard conta os negócios por fase na base de dados.
- Medido por HTTP com cerca de um milhão de linhas (`scripts/bench-listagens`): todas as listas a ≤ 65 ms de mediana (dashboard 109 ms). Detalhes em `docs/plano-paginacao-listagens.md`.

## Fase 2a: tipos de tarefa configuráveis e `Task` → `WorkItem` (2026-11-19)
Primeiro pacote da [Fase 2](plano-fase-2-itens-de-trabalho.md) (itens de trabalho, agenda e menu).
- **`Task` passa a `WorkItem`** (tabela, chaves, índices, trigger, enums e `Reminder.workItemId`), numa só migração e **sem copiar dados**, como `Pipeline` → `Workflow` na 0c. Para quem usa nada muda de nome: a API continua em `/tasks`, a interface diz «Tarefas» e a timeline continua a usar `TASK`.
- **Tipos em tabela (`WorkItemType`)**, configuráveis em Configurações > Tipos de tarefa (só Administrador, auditado): nome, ícone e cor (listas fechadas, nunca SVG ou CSS vindos da base de dados), ordem e ativo.
  - **O id é o código estável** (`VISITA`, `INSTALACAO_DE_REDE`), gerado do nome ao criar e fixo depois. Assim o tipo por omissão («Tarefa», `TAREFA`) é o valor por omissão da coluna, sem ser preciso procurá-lo.
  - **Todo o item tem tipo**: os que não tinham ficaram «Tarefa». O enum `TaskType` desapareceu.
  - Os 8 tipos de sistema estão também em código; o arranque repõe os que faltem e nunca altera os existentes. Renomeiam-se e desativam-se, não se apagam; o por omissão não se desativa. Um tipo com tarefas desativa-se em vez de se apagar.
  - Um tipo desativado sai dos formulários de criação e é recusado em tarefas novas ou que mudam de tipo; as tarefas que já o têm mantêm-no e continuam a filtrar-se.
- **Estado «cancelada»** (`CANCELLED`). «Em aberto» passa a ser pendente ou em progresso em todo o lado (atrasadas, de hoje, dashboard, automações).
  - Cancelar regista «Tarefa cancelada» na timeline (concluir continua a registar «concluída»).
  - A regra de automação «tarefas do negócio concluídas» olha para as que ficam em aberto: uma cancelada não a bloqueia, e cancelar a última também a dispara.
- Migração ensaiada numa cópia da base de desenvolvimento: os mesmos dados antes e depois (impressão digital por linha, incluindo tipo, pesquisa e ordem), e reversão (`prisma/rollbacks/20261119130000_itens_de_trabalho.down.sql`) até ao mesmo esquema, salvo a posição de uma coluna.
- **Validação:** 13 e2e novos (407 no total, e 261 unitários), 7 mutações todas apanhadas, migração sem desvio face ao esquema, e verificação no browser com a base de testes. Detalhes no plano, em «Execução do 2a».

## Fase 2b: passos, campos e página por tipo de tarefa (2026-11-19)
Segundo pacote da [Fase 2](plano-fase-2-itens-de-trabalho.md).
- **Passos opcionais por tipo:** um tipo pode ter um fluxo próprio (`WorkItemType.workflowId`, fluxo de `entityType` `WORK_ITEM`). Num tipo com passos, cada tarefa tem passo e o **estado vem da categoria do passo** (`OPEN` → pendente; as outras com o mesmo nome), gravado na mesma escrita. Listas, calendário, dashboard e automações continuam a olhar só para o estado.
  - «Dar passos» cria 4 passos (um por categoria) e põe cada tarefa no passo do seu estado; «Tirar os passos» deixa as tarefas só com o estado, que não muda.
  - Pedir só um estado (o «Concluir» das listas) vai para o primeiro passo dessa categoria, ou fica no atual se já for dessa categoria; sem passo dessa categoria, 400. Mudar de tipo resolve o passo no tipo novo.
  - Um **trigger** (`WorkItem_passo_coerente`) recusa um passo de outro fluxo, um estado que não bate com o passo e uma tarefa sem passo num tipo com passos. Lê o tipo com `FOR SHARE`: quem cria uma tarefa enquanto um administrador dá ou tira passos espera e vê o resultado (sem corridas).
- **Rotas genéricas de fluxos** (`/workflows/:id`, `/workflows/:id/steps`, `/workflow-steps/:id`), pela regra de dois: servem negócios e tarefas, respeitam o módulo de cada fluxo e só o Administrador configura. A API `/pipelines` não muda. O registo de fluxos ganhou: se há resultado (só negócios), o que fazer quando a categoria de um passo muda (tarefas: acertar o estado) e as mensagens de cada tipo.
  - **Regra nova para todos os fluxos:** o último passo não se apaga (um funil sem fases também não servia).
  - Limitação aceite: mover tarefas em bloco (apagar um passo com destino, mudar a categoria de um passo) não regista eventos na timeline nem avalia automações, tal como já acontecia com os negócios ao apagar uma fase.
- **Campos personalizados por tipo:** `CustomField.scopeId` (`""` = todas as tarefas; um id de tipo = só esse tipo), fixo depois de criado. Texto vazio em vez de `NULL` para a chave única continuar a valer (no Postgres, `NULL` não colide). Um nome não se repete entre campos que se aplicam às mesmas tarefas. Numa tarefa que muda de tipo, os valores dos campos do tipo antigo ficam guardados mas ocultos.
- **Página de cada tipo** (`/tarefas/tipo/:id`): lista, calendário e, com passos, quadro por passos (arrastar muda o passo; ordem por prazo; paginação por coluna). Até ao menu configurável (2c), chega-se lá pelo filtro de tipo da lista de tarefas e pelas configurações dos tipos.
- **Validação:** 20 e2e novos e 1 de automação (428 no total, e 263 unitários), 11 mutações todas apanhadas, migração ensaiada e revertida até ao mesmo esquema e dados, sem desvio face ao esquema, e verificação no browser com a base de testes. Detalhes no plano, em «Execução do 2b».

## Fase 2c: registo de contribuições e menu configurável (2026-11-19)
Terceiro pacote da [Fase 2](plano-fase-2-itens-de-trabalho.md).
- **Registo de contribuições no frontend** (`apps/frontend/src/modules/`): cada módulo declara os seus itens de menu, rotas e cartões nas fichas; `App.tsx`, o menu e as fichas de empresa e contacto leem o registo em vez de listas escritas à mão. As guardas de cada rota (módulo, papel, área de escrita) vêm da mesma declaração que o item de menu, por isso não podem divergir.
  - **As páginas carregam à parte** (`React.lazy`): o pacote inicial deixou de ter todas as páginas.
  - Email e Chamadas passaram a cartões registados pelos módulos `email` e `zadarma`.
  - **Widgets do dashboard ficam de fora** (regra de dois): os indicadores vêm de um único resumo do servidor que já respeita os módulos, e ainda não há um módulo com um gráfico próprio. As fontes da agenda entram com a agenda (2d).
- **Menu configurável pelo Administrador** (decisão D5), em Configurações > Menu: ordenar, renomear, ocultar e agrupar os itens do **menu principal**; as configurações ficam fixas. «Repor» volta ao menu por omissão.
  - **O servidor guarda só as preferências** (`MenuSetting`: lista ordenada de itens e cabeçalhos de grupo, por id). Desvio ao §3.10 da reorganização, que previa um `GET /menu` já filtrado: o servidor não conhece as rotas do frontend, e o backend continua a impor módulos e permissões em cada rota.
  - Itens novos (módulo ligado, tipo de tarefa no menu) aparecem no fim; preferências de itens indisponíveis guardam a posição para quando voltarem; grupos sem itens visíveis não aparecem.
  - **Ocultar não é proibir**: a página continua acessível a quem tem permissão (está escrito no ecrã).
- **Tipos de tarefa no menu:** `WorkItemType.showInMenu` («Aparece no menu» no diálogo do tipo) dá ao tipo um item próprio, com a sua página.
- **Validação:** 5 e2e novos (433 no total, e 265 unitários), 7 verificações da junção do menu, 9 mutações todas apanhadas, migração ensaiada e revertida até ao mesmo esquema e dados, e verificação no browser com a base de testes. Detalhes no plano, em «Execução do 2c».

## Fase 2d: agenda (2026-11-19)
Último pacote da [Fase 2](plano-fase-2-itens-de-trabalho.md).
- **Horário marcado** opcional nas tarefas (`scheduledStart`, `scheduledEnd`), além do prazo: uma visita tem hora marcada, uma tarefa tem prazo. O fim exige início e não é antes dele (400 no serviço e restrição `CHECK` na base de dados).
- **Momento na agenda** (`agendaAt`, coluna interna com índice, mantida pelo trigger que já calculava a pesquisa e a ordem): o início marcado, senão o prazo. A agenda e o calendário das tarefas passaram a usá-lo, por isso uma visita marcada sem prazo também aparece. Um horário de vários dias aparece no dia em que começa.
- **Fontes da agenda**, num registo no servidor (`src/agenda/agenda-sources.ts`) e no frontend (registo de contribuições): **tarefas** (núcleo) e **próxima ação das leads em aberto** (módulo `leads`, dia inteiro). Com o módulo desligado a fonte não entra. As férias e as visitas dos mapas juntam-se depois com uma linha cada.
  - `GET /agenda`: intervalo até 62 dias, dias no fuso do browser, `perDay` entre 1 e 50 com «+N» (cada fonte devolve só as primeiras de cada dia, por isso a resposta tem tamanho limitado). O filtro por responsável aplica-se às duas fontes; o filtro por tipo só às tarefas, e tira as leads.
  - A próxima ação das leads é só uma data (meia-noite UTC): conta-se no dia gravado, não no fuso do browser.
- **Página Agenda** (`/agenda`, item no menu principal, configurável como os outros): mês, semana e dia; filtros por responsável, tipo e fonte; abrir uma entrada usa o diálogo da sua fonte (tarefa ou lead); clicar num dia cria uma tarefa nesse dia.
- **Validação:** 11 e2e e 5 unitários novos (444 e2e e 270 unitários no total), 11 mutações todas apanhadas (duas só depois de acrescentar um teste), migração ensaiada e revertida até ao mesmo esquema e dados, e verificação no browser com a base de testes. Detalhes no plano, em «Execução do 2d». **A Fase 2 fica concluída.**

## Fase 3a: motor de automações genérico (2026-11-19)
Primeiro pacote da [Fase 3](plano-fase-3-automacoes.md) (automações generalizadas).
- **Regras por tipo de registo** (`entityType`; hoje só `DEAL`), com âmbito `workflowId`/`stepId` (eram `pipelineId`/`stageId`, renomeados sem copiar dados) e **gatilho e ação em texto validado por registos** em `src/automations/registry/` (tipos de registo, gatilhos, ações), em vez de enums: um módulo novo junta os seus sem migração. Códigos genéricos com a mesma semântica: `IDLE_IN_STEP`, `ALL_TASKS_CLOSED`, `FIELD_CHANGED`; `MOVE_TO_STEP`, `WEBHOOK`.
- **Condições genéricas** (`conditions`: `{ campo, operador, valor }`, todas têm de se verificar), com operadores por tipo de campo. A condição que vivia dentro do «campo alterado» passou para esta lista; o gatilho guarda só o campo.
- **Validação das regras** ao criar e alterar (a regra inteira): tipo de registo com módulo ativo, gatilho e ação desse tipo, passo obrigatório quando o gatilho o pede, fluxo e passo coerentes e do tipo certo, configurações e condições válidas. Antes, tudo se gravava sem verificação.
- **Um único ponto de entrada** (`AutomationsService.dispatch`) e um **motor sem base de dados** (`engine.ts`, testável à parte): âmbito → gatilho → condições → proteção contra ciclos → ação. Cadeias de automações param à profundidade 3, e a mesma regra não corre duas vezes para o mesmo registo na mesma cadeia.
- **Histórico de execuções** (`AutomationRun`, `GET /automation-runs`, 90 dias): sucesso, ignorada (com o motivo) e falha (com o erro). Nos gatilhos agendados, as condições não cumpridas não vão ao histórico (os mesmos registos reavaliam-se de hora a hora). Uma falha numa ação continua a não desfazer a operação que a causou.
- **Catálogo** (`GET /automation-rules/catalog`): o que os registos oferecem, para o editor genérico do 3c.
- **Migração** com o mesmo comportamento: as regras «campo alterado» passam a condição para a lista e perdem o passo (era ignorado nesse gatilho); as que não tinham operador (nunca disparavam) ficam desativadas. Ensaiada com regras no formato antigo numa cópia da base de desenvolvimento.
- O módulo «Automações» continua a depender do de negócios até ao 3b (só há regras de negócios).
- **Validação:** 10 e2e e 10 unitários novos (454 e2e e 280 unitários no total; os testes de automações de sempre passam só com os nomes adaptados), 13 mutações todas apanhadas (duas só depois de acrescentar testes), migração ensaiada com regras no formato antigo e revertida, e verificação no browser com a base de testes. Detalhes no plano, em «Execução do 3a».

## Fase 3b: gatilhos e ações novos nas automações (2026-11-19)
Segundo pacote da [Fase 3](plano-fase-3-automacoes.md).
- **Tarefas (`WORK_ITEM`) e leads (`LEAD`) passam a ter automações**, além dos negócios. As condições podem usar os campos personalizados marcados «disponível em automações» (texto, número, lista, sim/não; datas e seleção múltipla ficam de fora).
- **Gatilhos novos:** «criado» (pessoa, API pública ou outra automação), «entrou no passo» (negócios e tarefas; arrastar, editar ou automação — criar já num passo não conta) e «fechado» (negócio ganho/perdido, tarefa concluída/cancelada, lead convertida/perdida). «Campo alterado» serve os três tipos. Cada evento leva quem o causou.
- **Ações novas:** «criar tarefa» (tipo, título com variáveis do registo, responsável — o do registo, quem fez ou um utilizador fixo —, prazo em horas, dias ou dias úteis de segunda a sexta, prioridade, ligada ao registo de origem; passa pelo serviço das tarefas, por isso entra no passo certo e dispara o «criado» das tarefas) e «atribuir». «Mover para um passo» serve também tarefas (do tipo da regra), com a timeline de sempre.
- **A tarefa de primeiro contacto da lead passou a regra do sistema** («Primeiro contacto da lead», `systemKey` `lead.first_contact`): mesmo efeito, mas editável e desativável. As regras do sistema são criadas pelo arranque quando faltam e não se apagam. **Mudança assumida:** com o módulo «Automações» desligado, a lead nova deixa de criar a tarefa (está na descrição do módulo).
- **O módulo «Automações» deixou de depender de «Negócios»** (as regras de cada tipo de registo correm com o módulo desse tipo). Nenhum módulo real tem agora dependências; o mecanismo continua e testa-se com uma dependência de teste.
- O serviço das tarefas regista-se no das automações ao arrancar (as ações escrevem tarefas por ele), para não haver dependência circular entre os dois.
- A página de automações atual mostra as regras novas, mas só as edita se forem das de sempre (negócios); as outras abrem só para ativar ou desativar até ao editor genérico (3c), para não serem estragadas ao gravar.
- **Validação:** 13 e2e e 4 unitários novos (467 e2e e 284 unitários no total; os testes de leads de sempre passam sem mudanças), 15 mutações todas apanhadas (uma só depois de acrescentar um teste), migração ensaiada e revertida, e verificação no browser com a base de testes. Detalhes no plano, em «Execução do 3b».

## Fase 3c: editor de regras e histórico de automações (2026-11-20)
Último pacote da [Fase 3](plano-fase-3-automacoes.md).
- **Editor de regras genérico** (Configurações > Automações), que **lê o catálogo do servidor**: tipo de registo → gatilho → âmbito (funil e fase, ou tipo de tarefa com passos e passo) → condições em linhas (campo, operador por tipo de campo, valor escolhido de uma lista sempre que há opções ou utilizadores) → ação e a sua configuração (mover, webhook, criar tarefa com botões para as variáveis, atribuir). Um módulo novo aparece no editor sem o mudar. A validação continua no servidor e os erros aparecem como vêm.
- **A mesma frase resume a regra** na lista e na pré-visualização («Quando uma lead é criada e Interesse igual a POS, então atribuir a Rui.»).
- As regras do sistema editam-se como as outras, mas sem «Eliminar». O modo restrito do 3b (só ativar ou desativar) deixou de ser preciso.
- **Histórico** (Configurações > Automações > Histórico, rota do módulo «Automações»): data, regra, gatilho, registo (pelo nome; «(apagado)» se já não existe), resultado e detalhe; filtros por regra e resultado; paginado. As execuções desencadeadas por outra automação mostram o nível na cadeia.
- **Servidor:** o tipo de tarefa nas condições passou a lista de opções lida da base de dados (também os desativados), em vez de texto livre; o histórico devolve o nome de cada registo, lido de uma vez por tipo de registo para a página toda.
- Tempo real: as regras, o histórico (que nasce das alterações a negócios, tarefas e leads) e o catálogo (que muda com os tipos de tarefa e os campos personalizados) atualizam-se sozinhos.
- **Validação:** 2 e2e novos (469 e2e e 284 unitários no total), 4 mutações nos acertos do servidor todas apanhadas, e verificação no browser com a base de testes (encontrou e corrigiu-se um erro do editor: o responsável por omissão de «criar tarefa» não ia no pedido). Detalhes no plano, em «Execução do 3c». **A Fase 3 fica concluída.**

## Fase 4a: módulo e ficha das assistências (2026-11-20)
Primeiro pacote da [Fase 4](plano-fase-4-assistencias.md).
- **Módulo opcional «Assistências»** (`assistencias`, ligado por omissão). Uma assistência é uma tarefa do tipo
  «Assistência» com **dados próprios 1:1** (`ServiceCase`): número legível (`AS-0001`, sequencial), marca, modelo,
  número de série, em garantia (sim, não, por confirmar), problema reportado (obrigatório), diagnóstico e resolução.
  Passo, responsável, prazo, cliente e campos personalizados continuam na tarefa.
- **Toda a tarefa desse tipo tem os dados próprios**, venha de onde vier (ficha nova, diálogo da tarefa, automação,
  mudança de tipo). A migração faz o mesmo às que já existiam. **Uma assistência não muda de tipo.**
- **Passos por omissão** (Recebida → Diagnóstico → À espera de peças → Em reparação → Resolvida / Sem reparação),
  dados ao tipo só se ainda não tiver passos. Os do administrador nunca se pisam.
- Diagnóstico e resolução registam-se na timeline da assistência. **Em garantia** e **Marca** passam a campos das
  automações de tarefas (vazios nas que não são assistências), avisados no «campo alterado».
- **Interface:** menu «Assistências» (lista com pesquisa e filtros; o quadro é o da página do tipo), ficha
  `/assistencias/:id` e cartão nas fichas de empresa e contacto. Abrir uma assistência na lista de tarefas, no quadro
  ou na agenda leva à ficha.
- A ficha copia os dados para o formulário só ao abrir ou ao gravar: o tempo real atualiza o resto sem apagar o que se
  está a escrever.
- **Validação:** 9 e2e novos (478 e2e e 284 unitários no total), 16 mutações todas apanhadas, migração ensaiada com
  assistências antigas e revertida, e verificação no browser com a base de testes. A suite apanhou números saltados
  (corrigido). Detalhes no plano, em «Execução do 4a».

## Fase 4b: cronómetro e registo de tempo (2026-11-20)
Segundo pacote da [Fase 4](plano-fase-4-assistencias.md).
- **Registo de tempo em qualquer item de trabalho** (`TimeEntry`), no núcleo das tarefas, sem módulo próprio.
  **O servidor é a fonte de verdade:** «iniciar» grava o início e «parar» o fim. O contador no ecrã é só apresentação.
- **Um cronómetro a correr por pessoa, garantido pela base de dados:** coluna única preenchida só enquanto corre,
  mais restrições CHECK. Iniciar noutro item para o anterior e o ecrã avisa qual parou.
- **Fechar uma tarefa para os cronómetros dela**, e desativar um utilizador para o dele.
- **Registos manuais:** no passado, até 24 h, e os registos de uma pessoa não se sobrepõem (o que corre conta até
  agora).
- **Mudar horas ou apagar exige motivo.** Fica no registo (último acerto), na timeline do item e na auditoria. Nota
  e faturável mudam-se livremente. Cada pessoa altera os seus registos e o Administrador os de todos.
- **Gatilho de automação «Cronómetro parado»** nas tarefas: parar, mudar de cronómetro e fechar contam; os registos
  manuais não.
- **Interface:** indicador global na barra lateral (contador, item, «Parar», aviso a partir de 8 h) e cartão «Tempo»
  na ficha da assistência (iniciar ou parar, totais por pessoa, registos com editar e apagar, registo manual).
  Ficam para mais tarde o cronómetro nas tarefas comuns e o relatório de tempo por técnico (vai com os indicadores
  do 4c).
- **Validação:** 10 e2e e 5 unitários novos (488 e2e e 289 unitários no total), 22 mutações todas apanhadas,
  migração ensaiada (com as restrições testadas em SQL) e revertida, e verificação no browser com a base de testes.
  Detalhes no plano, em «Execução do 4b».

## Fase 4c: peças e indicadores das assistências (2026-11-23)
Último pacote da [Fase 4](plano-fase-4-assistencias.md).
- **Peças usadas** (`ServicePart`): descrição, referência opcional e quantidade decimal positiva (CHECK na base de
  dados), no máximo 100 por assistência e sem paginação. Ainda não têm preços nem ligação a produtos; quando houver
  produtos (Fase 5), basta acrescentar a coluna. Não há dono (quem tem escrita corrige) e cada mudança fica na
  timeline da assistência.
- **Hora de fecho dos itens de trabalho** (`WorkItem.closedAt`), mantida por um trigger da base de dados para cobrir
  todos os caminhos que mudam o estado. Fechar grava a hora, reabrir limpa-a, mudar entre concluída e cancelada
  mantém-na. As tarefas já fechadas foram preenchidas a partir da timeline. Serve qualquer tipo de tarefa.
- **Indicadores** (`GET /service-cases/indicators` e página «Indicadores das assistências»), por período e pessoa:
  - entradas, resolvidas, sem reparação;
  - em aberto por passo (estado atual);
  - tempo médio e mediana até resolver;
  - tempo por técnico (só em assistências), com faturável;
  - peças mais usadas.

  O filtro de pessoa é o responsável das assistências e, no tempo, quem o registou.
- **Validação:** 6 e2e novos (494 e2e e 289 unitários no total), 18 mutações no código todas apanhadas, e 3 no
  trigger (2 apanhadas, 1 equivalente). Migração ensaiada com tarefas fechadas e reabertas, e revertida. Verificação
  no browser com a base de testes. Detalhes no plano, em «Execução do 4c». **A Fase 4 fica concluída.**

## Fase 5a: catálogo de produtos e fornecedores (2026-11-23)
Primeiro pacote da [Fase 5](plano-fase-5-produtos-stock.md).
- **Módulo opcional «Produtos»**: referência única em maiúsculas, código de barras único, nome, preço sem IVA (vazio = sob consulta), IVA, unidade, categoria, ativo, controla stock (D6) e stock mínimo (para a 5b). Pesquisa sem acentos, por trigger.
- **Fornecedores são empresas** marcadas como fornecedor; cada produto tem os seus fornecedores (referência e custo) e **um só preferido**, garantido pela base de dados.
- **Área de escrita nova «Catálogo de produtos»** (Administrador, Backoffice, Financeiro). **Custos e margem só para quem a tem**: o servidor não os envia aos outros.
- Preços e custos na auditoria; campos personalizados do tipo «Produto»; categorias simples (em uso, desativam-se).
- Ficam para depois: reservas (Fase 6), armazéns, lotes e séries, preços por cliente, importação do catálogo.
- **Validação:** 8 e2e novos (502 e2e e 289 unitários), 20 mutações todas apanhadas, migração ensaiada e revertida, verificação no browser. Detalhes no plano, em «Execução do 5a».

## Fase 5b: stock como livro de movimentos (2026-11-23)
Segundo pacote da [Fase 5](plano-fase-5-produtos-stock.md).
- **Módulo opcional «Stock»**, que depende dos «Produtos» (a primeira dependência real entre módulos). Área de escrita nova **«Movimentos de stock»** (Administrador, Backoffice). Ver o stock é para todos.
- **Movimentos só de acrescentar** (trigger): stock inicial (uma vez, antes de tudo), entrada, saída, devolução, acerto de contagem (o servidor lança a diferença, com motivo obrigatório) e, na 5c, o consumo em assistências. O sinal de cada tipo é garantido por CHECK. Corrigir é lançar outro movimento.
- **Stock atual = soma**, guardado no produto por um trigger; «abaixo do mínimo» também por trigger, para filtrar e contar sem somar tudo. **Pode ficar negativo** (a faturação manda no stock, D3).
- **Movimentos do mesmo produto em fila**, com a linha bloqueada. A espera do Prisma foi alargada, e se mesmo assim se esgotar responde 409 em vez de 500.
- Um produto com movimentos não se apaga; deixar de controlar stock exige o stock a zero.
- **Validação:** 7 e2e novos (509 e2e e 289 unitários), 13 mutações todas apanhadas, migração ensaiada (triggers testados em SQL) e revertida, verificação no browser. Detalhes no plano, em «Execução do 5b».

## Fase 5c: peças das assistências ligadas a produtos (2026-11-24)
Terceiro e último pacote da [Fase 5](plano-fase-5-produtos-stock.md).
- **A peça pode vir do catálogo** (só ao adicionar, com os «Produtos» ligados e o produto ativo). A descrição e a referência vêm do produto, mas ficam como texto editável; as peças avulsas continuam. Trocar o produto é retirar e adicionar.
- **Com o «Stock» ligado e o produto a controlar stock, a peça gasta stock:** adicionar tira, mudar a quantidade tira ou devolve a diferença, retirar devolve. Os movimentos são «consumo em assistência», com a origem na assistência.
- **A peça guarda quanto tirou** (`stockTaken`) e nunca devolve mais do que isso. Assim, uma peça lançada com o stock desligado não devolve stock que nunca saiu. Com o stock desligado, as peças não mexem no stock; quem o religar acerta a contagem.
- **Quem:** quem escreve nas peças («Trabalho diário»). Os movimentos são lançados pelo sistema em nome dessa pessoa, sem pedir a área «Movimentos de stock».
- **Não se perde stock por apagar:** apagar a tarefa de uma assistência com peças que tiraram stock é recusado (409, «retira primeiro as peças»). Um produto usado em peças não se apaga (409 e chave estrangeira `Restrict`).
- **Peças mais usadas** agrupadas pelo produto, com o nome atual.
- **Validação:** 6 e2e e 4 unitários novos (515 e2e e 293 unitários), 15 mutações todas apanhadas, migração ensaiada e revertida, verificação no browser. Detalhes no plano, em «Execução do 5c».

## Fase 6a: encomendas de cliente (2026-11-24)
Primeiro pacote da [Fase 6](plano-fase-6-encomendas.md) (encomendas, compras e transporte).
- **Módulo opcional «Encomendas»**, que depende dos «Produtos». Área de escrita nova **«Encomendas»** (Administrador, Comercial, Backoffice). Ver é para todos.
- **Estados fixos em código** (rascunho → confirmada → enviada → entregue, ou cancelada com motivo), não passos configuráveis. É um desvio ao §3.7 da reorganização modular: a partir do 6b os estados mexem em stock, e essa lógica tem de ser código. O trabalho das pessoas continua nos itens de trabalho.
- **Valores indicativos:** preço sem IVA, desconto e IVA por linha; cada linha é arredondada a cêntimos com decimais exatos e os totais são a soma. O CRM não emite faturas (D2); a nota está na ficha.
- **Linhas só em rascunho**, com a encomenda bloqueada para os totais não se pisarem. O cliente só muda em rascunho; entregue ou cancelada já não se altera. Só se apagam rascunhos.
- **Cliente = empresa e/ou contacto** (CHECK). Empresas, contactos e produtos com encomendas não se apagam (409).
- **Timeline nova** para o tipo de registo «Encomenda»; na auditoria ficam confirmar, cancelar e apagar. Campos personalizados no tipo «Encomenda».
- A fila de espera das transações com linha bloqueada (5b) passou a utilitário comum (`common/locked-transaction.ts`).
- **Validação:** 7 e2e e 7 unitários novos (522 e2e e 300 unitários), 21 mutações todas apanhadas, migração ensaiada e revertida, verificação no browser, que apanhou um 500 numa linha sem referência, já corrigido e coberto. Detalhes no plano, em «Execução do 6a».

## Fase 6b: reservas e saída de stock (2026-11-24)
Segundo pacote da [Fase 6](plano-fase-6-encomendas.md).
- **A reserva é a quantidade reservada na própria linha** (`SalesOrderLine.reservedQuantity`), não uma tabela à parte: cada linha reserva no máximo um produto, uma vez. `Product.reserved` é a soma, por trigger; **disponível = em stock − reservado** (calculado, não guardado). O alerta de mínimo continua a olhar para o stock físico.
- **Só reservam** as encomendas confirmadas, com produto que controla stock e os módulos «Stock» e «Encomendas» ligados. Confirmar reserva o disponível; o resto aguarda.
- **Uma só regra de distribuição:** cada entrada de stock (manual ou peça devolvida) e cada reserva libertada dão o disponível às linhas à espera, das encomendas confirmadas há mais tempo para as mais recentes.
- **O stock pode descer abaixo do reservado** (as reservas não se desfazem; o disponível fica negativo). A faturação manda no stock (D3).
- **Enviar** lança uma saída `SALE_OUT` por linha (origem na encomenda) e liberta as reservas. Com linhas à espera, só com «enviar mesmo assim» (409 sem isso); fica na timeline e na auditoria. Com o stock desligado, não lança saídas.
- **Cancelar** liberta, e o que fica disponível passa para quem aguarda. As encomendas confirmadas antes do 6b não reservam na migração: «Reservar stock» na ficha.
- **Bloqueios pela mesma ordem** (encomenda → produtos por id → linhas) para não haver impasses.
- **Notas da timeline pela ordem em que são escritas:** as notas das encomendas levam a hora de um relógio monótono do processo (`common/monotonic-clock.ts`), porque várias notas da mesma ação caíam no mesmo milissegundo e o desempate por uuid baralhava-as.
- **Validação:** 8 e2e e 2 unitários novos (530 e2e e 302 unitários), 24 mutações todas apanhadas, migração ensaiada e revertida, verificação no browser. Detalhes no plano, em «Execução do 6b».

## Fase 6c: compras a fornecedor (2026-11-25)
Terceiro pacote da [Fase 6](plano-fase-6-encomendas.md).
- **Módulo «Compras a fornecedor»** (`compras`), que depende de «Produtos» e «Stock»; área de escrita nova «Compras a fornecedor» (Administrador e Backoffice). Ver é para todos; **custos e totais só com a área «Catálogo de produtos»** (a regra que já havia nos produtos). Sem ela, as linhas levam o custo do catálogo e o custo não se altera (403).
- **Compra = fornecedor + linhas de produto** (um produto uma vez por compra; custo com 4 casas, do fornecedor no catálogo, ou 0 se não houver). Estados fixos: rascunho → enviada → recebida (automático quando tudo chega); fechada com falta (com motivo, depois de alguma receção) ou cancelada (com motivo, sem receções). O CRM não envia nada ao fornecedor: marca que o pedido foi feito.
- **A compra é por produto, não presa a linhas de venda.** A receção lança `PURCHASE_IN` (origem na compra) e o que entra segue **a regra única do 6b** (das encomendas confirmadas há mais tempo para as mais recentes). Assim nunca há duas regras a decidir quem recebe. Desvio ao esboço, que ligava a compra às linhas de venda.
- **Receber a mais é recusado**: o excesso entra como movimento de stock manual.
- **Em compra** = o que falta receber nas compras em rascunho ou enviadas (calculado). Aparece na ficha do produto e nas linhas à espera das encomendas.
- **«O que comprar»** (com «Encomendas»): a aguardar + reservado acima do stock − em compra, por produto; fornecedor = o preferido, senão o único. «Criar compras» recalcula com os produtos bloqueados e junta ao rascunho mais recente do fornecedor; o que já está coberto não se repete.
- **Tarefa «Preparar encomenda»** (tipo de sistema novo `PREPARAR_ENCOMENDA`; `WorkItem.salesOrderId`): quando uma encomenda **que estava à espera** fica com tudo reservado, por qualquer entrada. Criada depois de gravar, para o responsável da encomenda (senão quem a criou), uma vez por encomenda (`SalesOrder.preparationTaskAt`, reclamado antes de criar). Ao confirmar com tudo em stock não há tarefa. Desativar o tipo desliga a funcionalidade. Fechar a tarefa escreve na timeline da encomenda. Não há um sistema de notificações: a tarefa é o aviso (agenda, «Hoje»).
- **Bloqueios** na ordem de sempre: compra → produtos (por id) → linhas; «Criar compras» bloqueia os rascunhos dos fornecedores antes dos produtos.
- **Validação:** 7 e2e novos (537 e2e e 302 unitários), 42 mutações (40 apanhadas, 2 equivalentes), migração ensaiada e revertida, verificação no browser. Detalhes no plano, em «Execução do 6c».

## Fase 6d: expedições (2026-11-25)
Quarto pacote da [Fase 6](plano-fase-6-encomendas.md).
- **Cada envio é uma expedição** (`Shipment` + `ShipmentLine`): transportadora (opcional), código de seguimento, volumes, peso, custo e notas. Sem módulo novo: faz parte de «Encomendas», com a área «Encomendas» (também para configurar as transportadoras). O custo da expedição é visível para todos (não é preço de fornecedor) e **não vai nos webhooks**.
- **Transportadoras** em Configurações (lista curta): nome único, link de seguimento com `{codigo}` (http/https, CHECK na base), desativar em vez de apagar quando têm expedições. Uma expedição antiga mantém a sua transportadora mesmo desativada.
- **Envio parcial** por linha e quantidade. **Primeiro sai o reservado**; mais do que o reservado pede «enviar mesmo assim» (stock negativo), como no 6b. A encomenda continua confirmada («parcialmente enviada») até sair tudo, e o resto continua a aguardar e a reservar pela ordem de sempre.
- **O que aguarda stock = por enviar − reservado** em todo o lado (distribuição das entradas, «Reservar stock», tarefa «Preparar encomenda», sugestões de compra, filtros). `SalesOrderLine.unshippedQuantity` é mantido por trigger para os filtros poderem comparar colunas; a reserva fica limitada ao que falta enviar (CHECK).
- **Com parte enviada já não se cancela:** «Dar por enviada sem o resto» (com motivo) passa a enviada e liberta as reservas do resto para quem aguarda.
- **As quantidades de uma expedição não se corrigem** (o stock já saiu; acerta-se com um movimento de stock); os dados do transporte, sim, em qualquer estado.
- **Migração:** as encomendas já enviadas ou entregues ganham uma expedição com tudo e ficam com as linhas enviadas por inteiro.
- **Webhooks novos:** `order.created`, `order.status_changed` (com `from`, `to` e o motivo), `order.shipped` (cada expedição, com `partial`) e `order.shipment_updated`.
- **Limpeza da base nos testes com `DELETE`, não `TRUNCATE`** (`test/helpers.ts`): o `TRUNCATE` reconstrói e grava em disco todos os índices e, com cada vez mais tabelas, passava às vezes dos 30 s do `beforeEach` (falhas intermitentes na bateria completa, também antes do 6d). Os `DELETE` correm com `session_replication_role = replica` (superutilizador da base de testes, local e CI), com o `TRUNCATE` como alternativa. A bateria passou de 16–17 para 7–8 min. Consequência: sem `ORDER BY` as linhas já não vêm pela ordem de escrita, por isso **um teste que compara uma lista tem de a ordenar** (um teste do 6a não o fazia e falhou no CI).
- **Validação:** 9 e2e e 3 unitários novos (546 e2e e 305 unitários), 36 mutações (35 apanhadas, 1 equivalente), migração ensaiada e revertida. Detalhes no plano, em «Execução do 6d».

## Fase 6e: API de encomendas (2026-11-26)
Último pacote da [Fase 6](plano-fase-6-encomendas.md): a loja online cria encomendas no CRM e sabe o que há de cada produto.
- **Âmbitos novos:** `products:read`, `orders:read`, `orders:write`. As rotas respeitam os módulos («Produtos», «Encomendas»: 404 desligados). Contrato em [api-publica.md](api-publica.md) e no OpenAPI.
- **Produtos para fora sem custos nem fornecedores**; o disponível (stock − reservado) só com o módulo «Stock».
- **Criar encomenda = o mesmo que na interface, numa transação:** cliente encontrado (empresa pelo NIF normalizado, contacto pelo email) ou criado; linhas por referência ou livres; tudo ou nada (uma linha impossível → 422 e nada fica criado). Idempotente (`Idempotency-Key` obrigatório) e sem duplicados por `external_id` da chave (409 com a encomenda existente).
- **Rascunho ou confirmada, pedido a pedido** (`confirm`), em vez de uma opção por chave: com `true` reserva stock como no 6b. Fica criada por quem criou a chave, sem responsável.
- **Sem NIF, a empresa do contacto conhecido** em vez de criar outra; contacto de outra empresa não entra na encomenda (a timeline diz porquê).
- **Clientes novos iguais em simultâneo** serializados por NIF e email (trinco da transação), para não nascerem duplicados.
- **Leitura de encomendas sem o custo das expedições nem notas internas**; o envio parcial e a correção de uma expedição passam a contar como alteração (sincronização por data).
- **Validação:** 10 e2e novos (556 e2e e 305 unitários), 44 mutações (todas apanhadas), sem migração. Detalhes no plano, em «Execução do 6e».

## Fase E1.1: manifesto das extensões (2026-11-26)
Primeiro pacote da [Fase E1](plano-fase-e1-extensoes.md) (base de extensões, antes da faturação).
- **Um só conceito de extensão:** os módulos passam a ser extensões **embutidas** com o manifesto do desenho (id, versão, intervalo do SDK, dependências por versão, contratos, permissões declaradas). `ModuleId`, `@RequireModule` e `ModuleSetting` ficam: são o interruptor de qualquer extensão.
- **Versão do contrato com as extensões:** `SDK_VERSION = 1.0.0`; as embutidas acompanham-na.
- **Permissões declaradas de um vocabulário fechado** (`data:<área>:write`, `net:egress:<domínio>` ou `configured`, `secrets:own`, `webhooks:emit`, `jobs:schedule`), mostradas em português. São **declaração e auditoria, não uma barreira** para código que corre no backend; a página di-lo.
- **Validação escrita à mão** (forma, *semver*, SDK compatível, dependências, ciclos), sem dependências novas; manifestos embutidos inválidos impedem o arranque.
- Configurações → «Módulos e extensões» mostra origem, versão e permissões de cada um.
- **Validação:** 557 e2e e 339 unitários, 27 mutações (todas apanhadas), sem migração. Detalhes no plano, em «Execução do E1.1».

## Fase E1.2: tarefas agendadas do núcleo (2026-11-26)
Segundo pacote da [Fase E1](plano-fase-e1-extensoes.md).
- **O agendador é do núcleo:** um catálogo de tarefas em código e um só sítio com `@Cron`, que passa cada tarefa ao registo; o trabalho é registado pelo serviço dono. Teste estrutural: um `@Cron` novo fora do agendador faz falhar o CI.
- **Cada passagem fica registada** (30 dias), com o que fez ou o erro, exceto as passagens sem trabalho da entrega de webhooks (de 30 em 30 s), que só atualizam o estado.
- **Limite de tempo** por tarefa (a passagem conta como falha; o trabalho não se interrompe e a seguinte espera por ele) e **disjuntor:** ao fim de N falhas seguidas a tarefa fica em pausa, com auditoria e um aviso a todos os Administradores. Retoma-se à mão (ou correndo-a bem à mão).
- **As tarefas passaram a falhar de verdade** (a Zadarma e a fila de webhooks escondiam o erro, que só ficava nos logs).
- **Uma tarefa de um módulo desligado não corre**; à mão é recusada com o motivo.
- **Validação:** 566 e2e e 345 unitários, 27 mutações (26 apanhadas, 1 equivalente), migração ensaiada e revertida. Detalhes no plano, em «Execução do E1.2».

## Fase E1.3: definições das extensões (2026-11-26)
Terceiro pacote da [Fase E1](plano-fase-e1-extensoes.md).
- **Definições declaradas no manifesto** (texto, segredo, lista, sim/não), com formulário gerado, validação e gravação do núcleo. Um campo segredo exige a permissão `secrets:own`.
- **Segredos das definições cifrados** com o contexto da extensão e do campo, nunca devolvidos pela API (só se estão preenchidos), incluídos no comando `secrets:encrypt` (cifrar e rodar). Auditoria só com os nomes dos campos alterados.
- **Primeiros consumidores:** o modo das leads e as credenciais da Zadarma (a página própria saiu). A conta da tabela antiga passa para as definições ao arrancar, uma vez; a tabela fica até a cópia ter corrido em produção (expandir → migrar → contrair).
- **Estado interno das extensões** (ex.: até quando a Zadarma sincronizou) numa coluna própria (`ModuleSetting.state`), separado das definições.
- **Desvio ao plano:** o contrato `TelephonyProvider` fica para quando houver uma segunda telefonia (regra de dois); o primeiro contrato entra com a faturação.
- **Validação:** 580 e2e e 355 unitários, 32 mutações (todas apanhadas), migração ensaiada e revertida. Detalhes no plano, em «Execução do E1.3».

## Fase E1.4: extensões instaladas da pasta (2026-11-26)
Último pacote da [Fase E1](plano-fase-e1-extensoes.md); guia em [extensoes.md](extensoes.md).
- **Código da equipa, dentro do backend, com confiança total** (forma B do desenho). As garantias são de processo: só a pasta do servidor (só de leitura no Docker), só com a **impressão digital aprovada** por um Administrador (SHA-256 de todos os ficheiros; mudou → não carrega até nova aprovação), tudo na auditoria, e a página a dizê-lo antes de aprovar.
- **Contexto mínimo** (`sdk.ts`): definições, estado, eventos (os dos webhooks, com o mesmo envelope) e registo. Limite de 10 s por `activate`, `deactivate` e evento; um evento nunca afeta quem o originou.
- **Disjuntor:** 5 falhas seguidas desligam a extensão, com aviso aos Administradores.
- **Sem pacote npm do SDK por agora** (tipos no backend e guia): um pacote novo obriga a mexer no *lockfile* e no Docker e ainda ninguém escreve extensões fora deste repositório.
- **Fora:** tarefas agendadas e tabelas próprias para instaladas, carregar pela interface com assinatura (E1b do desenho) e o *runner* isolado (E1c).
- **Validação:** 589 e2e e 361 unitários, 31 mutações (29 apanhadas, 2 equivalentes), migração ensaiada e revertida. Detalhes no plano, em «Execução do E1.4».

## Fase 7a: pedidos de fatura e fila de saída (2026-11-28)
Primeiro pacote da [Fase 7](plano-fase-7-faturacao.md) (faturação).
- **O CRM pede, o programa de faturação emite** (E7): contrato `BillingProvider` (enviar, confirmar, testar) e pedido canónico igual para qualquer programa (cliente com NIF e morada, linhas, totais), com a fotografia da encomenda no momento do pedido.
- **Fila de saída sem duplicados:** um pedido por encomenda, chave de idempotência, uma só passagem envia cada pedido; recusas repetem com recuo (1, 5, 30 min, 2 h) até à **quarentena** à 5.ª; **um resultado incerto é sempre confirmado antes de repetir**; um envio parado a meio também.
- **Programa simulado** como primeira implementação (testes, demonstração e referência dos casos difíceis); o por ficheiros vem no 7b.
- **Pedido à mão** («Pedir fatura» na encomenda confirmada, enviada ou entregue), não automático; módulo `faturacao` desligado por omissão; área de escrita nova «Faturação» (Administrador, Backoffice, Financeiro).
- **Validação:** 597 e2e e 368 unitários, 26 mutações (24 apanhadas, 2 equivalentes), migração ensaiada e revertida. Detalhes no plano, em «Execução do 7a».

## Fase 7b: adaptador por ficheiros (2026-11-30)
Segundo pacote da [Fase 7](plano-fase-7-faturacao.md); formato em [faturacao-ficheiros.md](faturacao-ficheiros.md).
- **Formato genérico** (JSON com o pedido canónico, ou CSV com uma linha por artigo, `;`, UTF-8 com BOM) enquanto não se sabe qual é o programa; um formato próprio de um programa é só mais uma forma de escrever o mesmo pedido.
- **Pastas presas:** a pasta da faturação vem do servidor (`BILLING_FILES_DIR`), nunca da interface; nas definições só subpastas relativas, verificadas ao gravar e, depois de criadas, pelo caminho real (atalhos para fora recusados).
- **O registo do adaptador vive em ficheiros** (`.opencrm/`, um por pedido), não na base de dados: nada cresce sem fim num só valor, duas escritas nunca se pisam, e a pasta mostra o que se passou. Escrita temporário → registo → nome final: em qualquer paragem a meio sabe-se o que aconteceu, e **nunca se volta a escrever um pedido que já saiu** (o programa pode já o ter levado).
- **Recusa vinda de uma confirmação:** o contrato ganhou `REJECTED` em `checkDocument`; o núcleo trata-a como uma recusa no envio (recuo, quarentena) e o pedido volta a sair **com a mesma chave**. Um «emitido» nunca é substituído.
- **Pasta mal configurada ao enviar conta como recusa** (nada foi escrito: é seguro repetir), com o motivo à vista; ao confirmar é um erro comum (o pedido fica como estava).
- **Fora:** registar à mão o número de um pedido à espera (cria-se o ficheiro de confirmação à mão, como documentado).
- **Validação:** 602 e2e e 387 unitários, 28 mutações (todas apanhadas), sem migração. Detalhes no plano, em «Execução do 7b».

## Fase 7c: comparação do stock com a faturação (2026-12-01)
Terceiro pacote da [Fase 7](plano-fase-7-faturacao.md); o formato do ficheiro do stock em [faturacao-ficheiros.md](faturacao-ficheiros.md).
- **Compara e mostra, nunca corrige** (D3): o relatório guarda só as diferenças; acertar é um acerto de contagem no produto, feito por uma pessoa. Uma diferença pode ser legítima e passageira (encomenda enviada no CRM e ainda não faturada).
- **Contrato:** `readStock()` **opcional** no `BillingProvider` — um programa que não dê o stock não tem o método (a tarefa não faz nada; «Comparar agora» diz porquê).
- **Nunca sobre um stock incompleto:** falha, mais de 60 s, lista vazia ou um só registo inválido → relatório **falhado**, com o motivo, sem linhas; a tarefa conta como falhada (registo e disjuntor das tarefas).
- **Pela referência**, sem maiúsculas nem espaços nas pontas; a mesma referência repetida no programa soma-se (o CRM tem um só stock por produto); contra o stock **físico** do CRM (não o disponível), com duas casas decimais (arredondadas como o Postgres).
- **Uma comparação de cada vez**, garantida pela base de dados (um trinco único preenchido só na que corre, com `CHECK`); uma «a correr» há mais de 15 minutos passa a falhada. Ficam os **60** relatórios mais recentes.
- **Simulado:** o stock do próprio CRM, por omissão com diferenças fixas, para se ver o relatório sem programa. **Ficheiros:** uma terceira subpasta (`stock`), o ficheiro mais recente, lido sem o mover (a pasta é do programa).
- **Interface:** Configurações → Comparação do stock (área «Faturação»): «Comparar agora», o resumo, as diferenças paginadas com pesquisa e filtro, o histórico.
- **Fora:** acertar a partir do relatório, a diferença na ficha do produto, aviso por webhook, stock por armazém.
- **Validação:** 609 e2e e 399 unitários, 35 mutações (todas apanhadas), ensaio da migração com reversão. Detalhes no plano, em «Execução do 7c».

## Dependências: alertas altos de dezembro (2026-12-02)
A auditoria do CI (`pnpm audit --prod --audit-level=high`) passou a falhar com alertas novos, sem relação com o código:
- **`engine.io` e `ws`** (vêm do socket.io, no backend): negação de serviço. Corrigidos com `overrides` em
  `pnpm-workspace.yaml` (`engine.io >=6.6.12 <7`, `ws >=8.23.0 <9`), dentro do mesmo major, como os do pacote A.
- **`react-router`** (frontend): só corrigido na v7. **Migrado o React Router 6→7** (`react-router-dom` ^7.18.7), que
  estava no backlog. A app usa o modo declarativo (`BrowserRouter`, `Routes`, `Link`, `useNavigate`…), sem rotas
  `*` com ligações relativas e sem as APIs de dados que a v7 mudou, por isso não foi preciso alterar código.
- **Resultado:** 0 críticas e 0 altas em produção. Restam 3 moderadas: `@nestjs/core` (só na v11) e 2× `file-type`
  (v21 é só ESM; o Nest usa-o na validação de ficheiros enviados, que esta app não usa). Migrar o NestJS 10→11 fica
  no backlog.
- **Teste instável corrigido:** o e2e do registo de tempo calculava o início e o fim a partir de «agora» em momentos
  diferentes; com a máquina lenta dava 1801 s em vez de 1800. Passa a calcular o fim a partir do início guardado.
- **Validação:** 609 e2e e 399 unitários; no browser, com o React Router 7: entrada, menu, lista e ficha, voltar
  atrás, separadores guardados no URL, endereço inexistente → dashboard, tempo real ligado, consola sem erros.

## Fase 8a: propostas internas (2026-12-02)
Primeiro pacote da [Fase 8](plano-fase-8-propostas.md). **O CRM não emite propostas** (D2): guarda a versão interna da
equipa e a referência do documento emitido noutro programa (o `globaltoner-orcamentos` ou o de faturação).
- **Modelo próprio** (`Proposal` + `ProposalLine`), como as encomendas, não um subtipo de item de trabalho; número
  interno `PI-0001`, sem valor comercial nem fiscal (a ficha di-lo numa faixa).
- **Estados fixos:** rascunho → preparada (com cliente e pelo menos uma linha) → enviada → aceite ou rejeitada (com
  motivo); «reabrir» volta de preparada a rascunho. As datas de cada estado são obrigadas por `CHECK`. Aceitar,
  rejeitar e apagar ficam na auditoria; cada mudança na timeline da proposta e na do negócio ligado.
- **Linhas únicas e mensais** (renting, contratos), com totais separados; com a duração do contrato (1–120 meses), o
  total do contrato = únicos + mensalidades × meses (sem IVA). O custo por página vai como nota da linha.
- **Contas no servidor**, com decimais exatos (cêntimos, metade para cima); a base de dados confere cada linha
  (`CHECK` do total e do custo). Custo unitário com 4 casas: o do fornecedor preferido do produto, senão o do único,
  senão 0 (editável).
- **Custos e margens só a quem tem a área «Propostas» ou «Catálogo de produtos»**; nas respostas, os campos nem vêm.
  Escrever exige «Propostas» (Administrador e Comercial por omissão).
- **Só rascunhos se apagam**; as linhas só mudam em rascunho; o cliente e o negócio também. Empresas, contactos e
  produtos com propostas não se apagam (409).
- **Fora (8b/8c):** importar e exportar o catálogo em Excel (8b; o catálogo do `globaltoner-orcamentos` não se importa,
  por decisão do utilizador de 2026-12-03), documento para o cliente, tarefas de seguimento.
- **Validação:** 617 e2e e 407 unitários, 58 mutações (todas apanhadas),
  ensaio da migração com reversão. Detalhes no plano,
  em «Execução do 8a».

## Fase 8b: importar e exportar o catálogo em Excel (2026-12-03)
Segundo pacote da [Fase 8](plano-fase-8-propostas.md). O catálogo do `globaltoner-orcamentos` **não se importa**
(decisão do utilizador); o que fica é importar e exportar **o catálogo do CRM** de forma fácil e completa, em Excel.
- **Ficheiro:** folhas «Produtos» (todos os campos, os personalizados e o stock só para consulta), «Fornecedores»
  (custos; só a quem os vê) e «Instruções». Exportar e voltar a importar o mesmo ficheiro não muda nada.
- **Importar pela referência:** cria ou atualiza, **nunca apaga**; coluna que falta não mexe, célula vazia apaga;
  coluna desconhecida é erro; categorias criadas se faltam; fornecedores pelo NIF ou pelo nome exato, **nunca cria
  empresas**. O stock não se importa (é a soma dos movimentos).
- **Pré-visualização e tudo ou nada:** primeiro o relatório (contagens, o que muda, erros com folha, linha e coluna);
  só se importa sem erros, numa transação. Importar e exportar ficam na auditoria.
- **Sem biblioteca de Excel:** o `exceljs` falhava o `pnpm audit` da CI; o `.xlsx` é lido e escrito por código próprio
  sobre o `fflate`, com limites contra ficheiros «bomba» (10 MB enviados, 64 MB por parte descomprimida).
- **Limites:** 20 000 produtos e 50 000 linhas de fornecedores por ficheiro.
- **Validação:** 624 e2e e 419 unitários, 38 mutações (todas apanhadas). Detalhes no plano, em «Execução do 8b».

## Fase 8c: acompanhamento das propostas (2026-12-03)
Terceiro pacote da [Fase 8](plano-fase-8-propostas.md): a proposta enviada não fica esquecida.
- **Tarefas ligadas à proposta** (`WorkItem.proposalId`, `SET NULL` ao apagar o rascunho): cartão «Tarefas» na ficha,
  «Nova tarefa» já ligada à proposta e ao cliente, «Proposta: PI-0001» na janela da tarefa; fechar a tarefa escreve
  na timeline da proposta.
- **Propostas nas automações** (com o módulo «Propostas» ligado): gatilhos «criada», «campo alterado» (estado,
  responsável), «fechada» (aceite ou rejeitada) e o agendado «validade a terminar» (0–90 dias, só enviadas); ações
  «criar tarefa», «atribuir» e «webhook»; condições sem custos nem margens.
- **Regra do sistema «Acompanhar proposta enviada»** (editável, desativável): ao enviar, tarefa para o responsável da
  proposta (senão quem a criou) a +2 dias úteis. É, sobre a proposta interna, o seguimento que o `CLAUDE.md` pedia ao n8n (Fase 5); o webhook dos negócios fica.
- **Agendados uma vez por ocasião:** cada gatilho agendado diz a ocasião (a entrada no passo; a data de validade) e o
  histórico guarda-a (`AutomationRun.occasion`); a regra corre uma vez por registo e ocasião, com sucesso ou falha.
  Corrige o «parado há X dias», que repetia de hora a hora com ações que não mudam o passo.
- **Webhooks** `proposal.created` e `proposal.status_changed` (de, para, motivo), sem custos nem margens.
- **Lista das propostas:** filtro «Validade» (enviadas com a validade passada, ou a terminar nos próximos 7 dias).
- **A validade passada não muda o estado** (continua «enviada»); não há regra do sistema para a validade.
- **Validação:** 638 e2e e 419 unitários; 45 mutações, todas apanhadas (antes de as correr, o teste «sem responsável» passou a enviar a proposta com outra pessoa: com a mesma, tirar o recurso a quem a criou passava despercebido). Detalhes no plano, em «Execução do 8c».

## Fase 9a: equipamentos e garantias (2026-12-07)
Primeiro pacote da [Fase 9](plano-fase-9-extras.md) (extras; o utilizador escolheu todos).
- **Ficha do equipamento do cliente** (`Equipment`, número EQ-0001): dono = empresa e/ou contacto (CHECK), produto do
  catálogo opcional, marca, modelo, **série única** sem distinguir maiúsculas nem espaços (índice único sobre a série
  normalizada, mantida por trigger), compra e **garantia até** (dias), local, notas, campos personalizados e timeline.
- **Garantia calculada pela data** no fuso da empresa: em garantia (até ao último dia, inclusive), fora, ou sem data.
- **Assistências ligadas ao equipamento** (`ServiceCase.equipmentId`, `RESTRICT`): ligar copia a marca, o modelo e a
  série (o registo do que entrou fica na assistência) e calcula a garantia se o pedido não a disser e houver data;
  sem cliente, a assistência fica com o do equipamento; com cliente, tem de ser o dono; retirado não se liga.
  «Criar ficha do equipamento» a partir de uma assistência (reaproveita a do mesmo cliente com a mesma série).
- **Retirar em vez de apagar:** só se apaga sem assistências; empresas, contactos e produtos com equipamentos não se
  apagam (409).
- **Módulo «Equipamentos»** (ligado por omissão, sem dependências) e **área «Equipamentos»** (Administrador,
  Comercial, Técnico, Backoffice); ver é para todos.
- **Fora (próximos pacotes):** contratos e contadores (9b), SLA e avisos de garantia a terminar (9c), mapa, stock de
  equipamentos.
- **Validação:** 646 e2e e 425 unitários; 68 mutações, todas apanhadas por testes que falham (seis só falhavam por não compilarem e foram reescritas para compilar; a corrida da série precisou de um teste que a simula, porque os pedidos simultâneos não a provocavam); ensaio da migração com reversão. Detalhes no plano, em
  «Execução do 9a».

## Fase 9b: contratos e contadores (2026-12-07)
Segundo pacote da [Fase 9](plano-fase-9-extras.md).
- **Contrato de impressão gerida** (`Contract`, CT-0001): cliente (empresa e/ou contacto), equipamentos cobertos,
  início/fim, periodicidade (mensal, trimestral, semestral, anual), renda e páginas incluídas por período, preço por
  página a mais (até 5 casas decimais). Sem IVA.
- **Páginas incluídas do contrato todo** (somam-se os equipamentos), não por equipamento.
- **Períodos contados a partir do início** (dia 31 → último dia dos meses curtos); o último acaba no fim do contrato,
  **sem proporcionalidade**.
- **Leituras dos contadores** (`MeterReading`): uma por equipamento e dia, os contadores nunca descem; cores opcionais.
  Registam-se com a área **«Equipamentos»** (os técnicos).
- **Páginas de um período:** a última leitura do período menos a inicial = a final do **período anterior fechado**
  (encadeado: nada se perde nem se conta duas vezes), senão a última antes; sem nenhuma, desde a primeira do período.
- **Fechar o período** guarda uma fotografia (condições, leituras, páginas, total); só depois de acabar, sem leituras
  em falta, **sempre para a frente** (os mais antigos podem ficar por fechar). As leituras usadas ficam **presas**;
  reabre-se só o último e só se não estiver faturado.
- **Faturado marca-se à mão** (n.º do documento opcional): a fila da faturação (Fase 7) é por encomenda; pedir a fatura
  do período por ela fica para um pacote próprio.
- **Um equipamento não está em dois contratos com datas sobrepostas**; o cliente só muda sem equipamentos; o início e
  a periodicidade não mudam depois de um fecho.
- **Automações:** contratos com «criado» e o gatilho agendado **«leitura em falta»** (1–60 dias depois do fim do
  período); regra do sistema **«Pedir leituras em falta»** ativa por omissão (2 dias, tarefa para o responsável).
- **Módulo «Contratos e contadores»** (ligado por omissão, depende de «Equipamentos») e **área «Contratos»**
  (Administrador, Comercial, Backoffice, Financeiro).
- **Validação:** 653 e2e e 432 unitários; 105 de 107 mutações apanhadas por falhas reais dos testes (as 2 restantes são equivalentes: a segunda guarda contra dois fechos ao mesmo tempo, inalcançável com o trinco do contrato, e o filtro «sem equipamentos» do gatilho, que só poupa trabalho); ensaio da migração com reversão. Detalhes no plano, em
  «Execução do 9b».
- **Correção à parte (Fase 7a), achada pelo CI deste pacote:** o programa simulado lia o contador, somava 1 e gravava;
  duas emissões ao mesmo tempo podiam ficar com o mesmo número («FT SIM/2» duas vezes). O estado interno das extensões
  muda-se agora de uma vez (`ModulesService.updateState`): numa transação com a linha trancada (`FOR UPDATE`, também
  entre processos) e, no mesmo processo, em fila por módulo (para muitas mudanças não ocuparem as ligações todas).
  `setState` usa o mesmo caminho, por isso duas chaves mudadas ao mesmo tempo também já não se apagam uma à outra.
  Teste novo com emissões e aceites simultâneos diretamente no simulado, e o trinco sozinho (sem a fila).

## Fase 9c: SLA das assistências (2026-12-07)
Terceiro pacote da [Fase 9](plano-fase-9-extras.md).
- **Políticas de SLA** (`SlaPolicy` + `SlaTarget`): por prioridade, minutos até **responder** e até **resolver**
  (1 minuto a 60 dias; responder ≤ resolver); **só o horário de trabalho** ou 24 horas; no máximo uma **geral**.
- **Que política:** decide-se **uma vez, ao criar a assistência**: a do contrato **ativo nesse dia** do equipamento (se
  a política estiver ativa), senão a geral ativa, senão sem SLA. Mudar depois o contrato, o equipamento ou a geral não
  mexe nas assistências já criadas (as políticas mudam sem reescrever o passado).
- **Prazos** contados desde a criação; **mudar a prioridade** de uma assistência em aberto recalcula-os com a mesma
  política (os objetivos de agora). Fechada, não.
- **Horário de trabalho** nas definições do módulo (dias, início, fim; por omissão segunda a sexta, 9h–18h, no fuso da
  empresa) e o **«em risco»** a uma percentagem do prazo (75 %). Feriados e horário por política ficam para depois.
- **Resposta** = a primeira vez que sai de «por fazer»; **resolução** = fechar (resolvida ou sem reparação). Ambas
  mantidas pela base (triggers), por qualquer caminho. O relógio **não para** à espera de peças (fica para depois).
- **Estados:** a cumprir, em risco, falhado (em aberto); cumprido (até ao prazo, inclusive) ou falhado (depois).
- **Avisos pelas automações:** gatilhos «SLA em risco» e «SLA falhado» (resposta ou resolução), uma vez por prazo
  (mudar a prioridade rearma), verificados **de 5 em 5 minutos** numa tarefa agendada própria; «falhado» só até 7 dias
  depois. Regra do sistema **«Avisar SLA falhado»** (resolução → tarefa urgente para o responsável), ativa por omissão.
- **Indicadores:** resposta e resolução no prazo (percentagem e contagens no período) e as em aberto em risco/falhadas.
- **Módulo «SLA das assistências»** (ligado por omissão, depende de «Assistências»; sem políticas, nada muda). As
  políticas são do **Administrador**; a do contrato muda-se com a área «Contratos».
- **Validação:** 664 e2e e 443 unitários; 82 de 83 mutações apanhadas por falhas reais dos testes (a que escapa é
  equivalente: o filtro do passo da regra na pesquisa dos prazos, que o motor volta a verificar); ensaio da migração
  com reversão. Detalhes no plano, em «Execução do 9c».

## Fase 9d: tarefas recorrentes (2026-12-09)
Quarto pacote da [Fase 9](plano-fase-9-extras.md).
- **Séries** (`TaskRecurrence`): diária, semanal, mensal ou anual, **a cada N** (1 a 99). A tarefa onde se configura
  passa a ser a **n.º 1**; cada tarefa da série tem o seu n.º, único na série (a base garante que cada uma nasce uma só
  vez, também com duas escritas ao mesmo tempo).
- **Só tarefas em aberto, com prazo, e não assistências** (os dados próprios da assistência não se copiam; as visitas
  de manutenção fazem-se como tarefas do tipo «Visita»).
- **A seguinte copia a última** que existe na série: título, descrição, tipo, prioridade, responsável, ligações, e o
  horário marcado e os lembretes deslocados como o prazo. Editar a última muda as seguintes.
- **Quando a anterior fecha** (concluída **ou cancelada** — para acabar, pára-se a série): prazo = **dia do fecho + N**,
  à hora do prazo da que fechou. Só a última da série faz nascer a seguinte; reabrir e fechar outra vez não duplica.
- **No calendário:** os prazos contam-se sempre da âncora (31 de janeiro, mensal → 28/29 de fevereiro → 31 de março),
  à mesma hora de parede no fuso da empresa. Cada uma nasce quando faltam **N dias de antecedência** ou menos, mesmo
  com a anterior em aberto. Uma tarefa agendada de **hora a hora** cria-as; as datas que já passaram **saltam-se** (não
  se criam tarefas atrasadas, p. ex. depois de o módulo estar desligado). No máximo 50 por série e passagem.
- **Fim:** numa data (o último prazo pode cair nesse dia) ou ao fim de N vezes (1 a 999), não os dois; chegada ao fim,
  a série fica **terminada**. **Parar** deixa as tarefas como estão; voltar a configurar numa tarefa da série muda-a e
  reativa-a, contando do prazo da última.
- Se a tarefa seguinte não se consegue criar (p. ex. a última passou a assistência), a série **pára** com a razão na
  timeline. As tarefas novas passam pelo caminho normal (ganchos, automações «criada»), «criadas» por quem configurou.
- **Vários dias da semana, «a primeira segunda-feira», dias úteis e feriados** ficam para depois.
- **Módulo «Tarefas recorrentes»** (sem dependências, ligado por omissão: sem séries, nada muda). Configurar e parar:
  quem escreve tarefas (área «Trabalho diário»).
- **Validação:** 671 e2e e 453 unitários; 62 de 64 mutações apanhadas por falhas reais dos testes (as duas que escapam são
  equivalentes); ensaio da migração com reversão. Detalhes no plano, em «Execução do 9d».

## Fase 9e: checklists (2026-12-09)
Quinto pacote da [Fase 9](plano-fase-9-extras.md).
- **Modelo por tipo de tarefa** (`ChecklistTemplate` + itens, até 50): configura-se no diálogo do tipo (Configurações ›
  Tipos de tarefa), só pelo Administrador. **Copia-se** para cada tarefa nova do tipo, venha de onde vier (diálogo,
  automações, repetição do 9d, encomendas, assistências). Mudar o modelo **não mexe** nas tarefas que já existem.
- **Na tarefa** (`TaskChecklistItem`, até 100): marcar e desmarcar guarda **quem e quando**; acrescentar, mudar o texto
  e apagar itens. Só com a tarefa **em aberto**: fechada, a checklist fica como registo (reabre-se para mexer).
- **Mudar o tipo** de uma tarefa em aberto: saem os itens do modelo antigo por marcar; os marcados e os acrescentados à
  mão ficam; entram os do modelo novo.
- **Portão opcional** («Não deixa concluir as tarefas sem a checklist completa»): a tarefa só fica **concluída** com
  **todos** os itens marcados (também os acrescentados à mão); **cancelar** passa sempre. Os itens que vieram do modelo
  não se apagam (marcam-se). Criar uma tarefa já concluída de um tipo com portão e itens no modelo é recusado. O portão
  vê a checklist como fica (concluir pelo estado, pelo passo do quadro ou mudando o tipo na mesma escrita).
- **Ao mesmo tempo:** concluir e mexer na checklist trancam a linha da tarefa (`FOR UPDATE`) e verificam sob o trinco
  (`TasksService.registerDoneGuard`, um portão genérico antes de concluir que outros módulos podem usar).
- **Sem timeline por item** (quem e quando ficam no item; a timeline já regista o fecho). A tarefa seguinte da
  repetição recebe o modelo do tipo, não os itens acrescentados à mão na anterior.
- **Fora:** itens obrigatórios um a um, «não aplicável», respostas (texto, número, foto), gatilho «checklist completa»,
  checklists noutras entidades, o portão ao apagar um passo de um tipo (o Administrador move as tarefas sem portão).
- **Módulo «Checklists»** (sem dependências, ligado por omissão: sem modelos, nada muda). Desligado: sem API, as tarefas
  novas não recebem checklist e o portão não se aplica; as checklists que existem ficam guardadas.
- **Validação:** 680 e2e e 457 unitários; 62 de 63 mutações apanhadas por falhas reais dos testes (a que escapa é
  equivalente); ensaio da migração com reversão. Detalhes no plano, em «Execução do 9e».

## Fase 9f: entrada por email (2026-12-09)
Sexto pacote da [Fase 9](plano-fase-9-extras.md).
- **Regras** (`EmailIntakeRule`, Configurações › Entrada por email, só o Administrador), por ordem: a **primeira ativa
  que serve** trata o email. Condições (todas as preenchidas; nenhuma = apanha tudo): a caixa, o endereço de destino (no
  «Para»), o assunto contém (sem maiúsculas nem acentos), só remetentes conhecidos. Ação: criar uma **assistência**,
  uma **lead** ou uma **tarefa** (de um tipo; nunca o «Assistência», que tem destino próprio), com um **responsável**
  obrigatório — fica com o que se cria, e é em nome dele que se cria.
- **O que se cria** passa pelos serviços de sempre (as automações do «criado», as checklists do 9e e o SLA do 9c
  correm), ligado ao contacto e à empresa do **remetente** (o email do contacto, sem maiúsculas). Assistência: título =
  assunto, problema = texto; lead: nome do remetente (no modo «só empresas», a empresa conhecida), origem «Email», notas
  = assunto e texto; tarefa: título = assunto (ou «Email de …»), descrição = texto. Mais uma nota na timeline.
- **Respostas:** se o `In-Reply-To` ou as `References` apontam para um email que criou (ou já se juntou a) uma ficha que
  ainda existe, a resposta **junta-se** a ela (nota na timeline), mesmo sem regras ativas; não se cria outra ficha.
- **Ignoradas** (sem registo): as respostas automáticas (o worker vê `Auto-Submitted`, `X-Autoreply`, `X-Autorespond`,
  `Precedence`) e os emails vindos das próprias caixas do CRM (evita ciclos). Sem regra que sirva, o email fica só na
  caixa.
- **Falhas** (o módulo do destino desligado, o responsável ou o tipo desativados, qualquer recusa ao criar) ficam no
  **registo das entradas** (`EmailIntake`, um por mensagem) com o motivo; a ingestão nunca falha por isto. O
  Administrador **tenta outra vez** (com a regra de hoje); passar de «falhou» a «a tratar» é uma escrita condicional:
  dois pedidos ao mesmo tempo, só um cria.
- **Anexos:** não se copiam; a ficha (assistência, tarefa, lead) mostra a secção «Emails» com o de origem e as
  respostas, e os anexos descarregam-se como na caixa de email.
- **Ingestão** (`POST /email/ingest`): aceita `inReplyTo`, `references` e `autoReply`, e tem um gancho genérico
  (`EmailService.registerIngestHook`) que corre depois de gravar uma mensagem recebida nova.
- **Fora:** Cc/Bcc nas condições, condições pelo domínio ou pelo texto, criar à mão a partir de um email da caixa,
  reabrir a ficha fechada quando chega uma resposta, o código da ficha no assunto para juntar respostas sem
  `In-Reply-To`, responder a partir da ficha, copiar os anexos para a ficha, várias caixas por worker.
- **Módulo «Entrada por email»** (`entrada-email`; depende de «Email»; ligado por omissão: sem regras, nada muda).
  Desligado: sem API, os emails entram na caixa sem criar nada. Para desligar o email, desliga-se primeiro este.
- **Validação:** 690 e2e e 464 unitários (9 e 7 novos); 69 de 69 mutações apanhadas; migração ensaiada numa cópia (com reversão) e
  aplicada à base de desenvolvimento depois de uma cópia de segurança; verificado no browser. Detalhe em
  [plano-fase-9-extras.md](plano-fase-9-extras.md) («Execução do 9f»).

## Fase F1: dicionário de campos e regras por tipo (2026-12-14)

- **Dicionário de campos** (`field-rules/field-dictionary.ts`): por tipo de registo (os mesmos dos campos
  personalizados), os campos de base que se podem configurar — coluna, tipo (texto, texto longo, número, valor, data,
  data e hora, email, telefone, URL), obrigatório de base, casas decimais e armazenamento. Ficam de fora as colunas de
  sistema, as chaves estrangeiras e os estados. Um teste estrutural confere o dicionário com o schema do Prisma (colunas,
  tipos, `@db.Date`, casas decimais, obrigatórios) e falha se faltar um tipo de registo. **Módulos novos declaram aqui os
  seus campos.**
- **Regras por tipo** (JSON validado no backend; desconhecidas recusam-se): texto — aparar, juntar espaços, tirar
  acentos, maiúsculas (iniciais, nome de empresa, MAIÚSCULAS, minúsculas, só a primeira, início das frases nos textos
  longos), formatos (NIF, código postal, IBAN, matrícula, máscara) e comprimentos; números — casas decimais, modo de
  arredondar, múltiplo, mínimo e máximo; datas — não no passado/futuro, até N dias, só dias úteis (dia de Lisboa) e, na
  data e hora, arredondar os minutos; email — minúsculas e domínios recusados; telefone — internacional ou só dígitos;
  URL — acrescentar `https://`; seleção múltipla — máximo de escolhas. Mais «obrigatório» (nos campos de base opcionais)
  e o valor por omissão (não nos obrigatórios de base nem nas datas, que esperam pelas fórmulas do F2).
- **Transformar nunca falha; validar recusa** com «Rótulo»: motivo (400). A validação só conta quando o valor **muda**:
  um registo antigo que não cumpre uma regra nova continua a poder gravar-se tal como está.
- **Onde se aplica:** num middleware do Prisma (`FieldRulesService`), em todas as escritas dos modelos do dicionário
  (create, createMany, update, updateMany, upsert) — vem de onde vier (fichas, importações, API pública, conversão da
  lead, entrada por email, automações). As regras ficam em memória (recarregadas ao gravar); a única leitura extra é o
  valor guardado, e só quando o novo é inválido (evita leituras dentro de transações). Nos campos personalizados, as
  regras ficam no próprio campo (`CustomField.rules`) e aplicam-se ao gravar os valores; «obrigatório» continua a ser
  uma propriedade do campo.
- **Aplicar aos registos existentes** (só as transformações): pré-visualizar (quantos mudam, quantos não cumprem as
  validações, até 10 exemplos) e aplicar em segundo plano (`FieldRuleRun`, com progresso). Cada registo é uma escrita
  condicional (o id e o valor antigo): o que mudou entretanto ou não cumpre as validações fica como está e conta como
  «ficou como estava». Uma de cada vez por campo (índice único parcial); as que estavam a correr quando o servidor
  reinicia ficam «interrompidas». Não dispara automações nem eventos.
- **Permissões e auditoria:** configurar e aplicar é do Administrador (`field_rule.updated`, `field_rule.applied`);
  «Experimentar» (`POST /field-rules/try`) não grava nada e é de quem trabalha nas fichas (a área «trabalho do dia a dia»;
  não o «Leitura apenas»). A pré-visualização é um
  GET.
- **Interface:** Configurações › **Campos** (antes «Campos personalizados»; o endereço mantém-se): os campos de base de
  cada tipo de registo com o resumo das regras, e o diálogo de cada um (editar, experimentar, gravar, aplicar); os campos
  personalizados ganham a secção «Regras do campo». Nas fichas, um campo personalizado sem valor aparece com o valor por
  omissão, assinalado, até se guardar.
- **Fora (F2–F4):** fórmulas e funções, campos calculados, regras condicionais, valores por omissão nas datas.
- **Validação:** 699 e2e e 484 unitários (9 e 20 novos); 35 de 35 mutações apanhadas; migração ensaiada numa cópia (com
  reversão) e aplicada à base de desenvolvimento depois de uma cópia de segurança; verificado no browser. Detalhe em
  [plano-fase-f-campos-formulas.md](plano-fase-f-campos-formulas.md) («Execução do F1»).

## Fase F2a: motor de fórmulas — transformar, valor por omissão e validar (2026-12-14)

- **Motor próprio, sem dependências** (`packages/formulas`, `@opencrm/formulas`): o mesmo código avalia no servidor (ao
  gravar) e verifica e completa no browser (editor). TypeScript puro; o backend usa o `dist/` (compilado no CI, no
  Docker e no `pnpm dev`), o frontend e os testes usam o código-fonte. Nenhuma avaliação de código arbitrário: um
  analisador próprio e um intérprete com limites (2000 caracteres, 64 níveis, 10 000 passos, textos até 10 000
  caracteres). O limite de passos não se esconde com `SE_ERRO`.
- **Linguagem à Excel em português:** vírgula decimal, `;` entre argumentos, textos entre aspas, `VERDADEIRO`/`FALSO`,
  os campos entre chavetas (`{nif}`) e `VALOR` para o próprio campo; operadores `+ - * / ^ & = <> < <= > >=`. Contas com
  15 algarismos significativos (0,1 + 0,2 = 0,3) e arredondamentos decimais exatos (ARREDONDAR(1,005; 2) = 1,01).
  Vazio vale 0 nas contas e "" no texto, e só é igual a vazio. Texto compara-se sem distinguir maiúsculas (os acentos
  contam).
- **Tipos verificados antes de gravar** (texto, número, data, sim/não, lista): os erros dizem o quê e onde (posição),
  e a fórmula tem de dar o tipo do campo (ou sim/não na validação).
- **Catálogo de funções** (texto, Portugal, números, datas, lógica, conversão), cada uma com descrição e exemplo — a
  ajuda do editor vem daqui e um teste confere os exemplos. **Funções novas** acrescentam-se ao catálogo
  (`functions.ts`): nome, parâmetros, tipo do resultado, descrição, exemplo e implementação.
- **Datas:** dias e horas de relógio de Lisboa (a mudança da hora não mexe na hora do relógio); feriados nacionais
  (incluindo Sexta-feira Santa, Páscoa e Corpo de Deus; não o Carnaval nem os municipais) nos dias úteis.
- **Três usos nas regras de qualquer campo** (de base ou personalizado):
  - **transformar** — substitui as transformações do modo fácil (uma ou outra; «Passar a fórmula» troca);
  - **valor por omissão** — substitui o fixo; é a única forma de dar valor por omissão às datas;
  - **validar** — VERDADEIRO aceita, FALSO recusa com a mensagem configurada; soma-se às validações do modo fácil.
  As regras continuam em JSON (sem migração).
- **Que campos lê:** um campo de base lê os campos de base da mesma tabela (na tarefa, a assistência é outra tabela);
  um personalizado lê os de base do registo e os outros personalizados que se aplicam. Os campos de base têm um nome
  fixo no dicionário (`ref`); um personalizado com o nome de um de base leva um sufixo (`email_2`) ou é recusado. Um
  personalizado lido por fórmulas não se apaga nem muda de tipo ou de nome.
- **Quando corre:** transformar quando o campo vem na gravação (os outros campos vêm da gravação ou do registo
  guardado); valor por omissão ao criar, se o campo não vier; validar ao criar sempre e, ao alterar, quando muda o campo
  ou um campo que a fórmula lê (um registo antigo continua a gravar-se tal como está). Uma fórmula que dá erro recusa a
  gravação com a mensagem. Um `updateMany` cujas fórmulas precisam de colunas que não vêm faz-se registo a registo
  (agrupados pelo resultado; dentro da mesma transação).
- **Aplicar aos registos existentes** com fórmulas: a escrita não volta a passar pelas regras (uma fórmula aplica-se
  uma só vez); um registo cuja fórmula dá erro fica como está.
- **Experimentar** ganha um registo à escolha (com pesquisa) para as fórmulas lerem os campos dele — só o
  Administrador, porque mostra dados do registo; sem registo, os outros campos estão vazios. As fichas pré-preenchem
  os valores por omissão calculados no servidor (`GET /custom-fields/defaults`).
- **Limitações conhecidas** (para o F2b/F3): a validação por fórmula de um personalizado não volta a correr quando se
  grava só um campo de base que ela lê; uma fórmula que lê outro campo que vem na mesma gravação vê o valor dele antes
  de transformado.
- **Validação:** 707 e2e e 524 unitários (8 e 40 novos, incluindo a equivalência entre «Ver como fórmula» e o modo
  fácil em centenas de combinações); 30 de 31 mutações apanhadas — a que escapou é equivalente (depois de passar o
  limite de passos, o contador não volta atrás); verificado no browser. Detalhe em
  [plano-fase-f-campos-formulas.md](plano-fase-f-campos-formulas.md) («Execução do F2a»).

## Correção: campos em branco nas fichas novas de empresa e contacto (2026-12-17)

- **O problema:** criar uma empresa ou um contacto pela ficha com o email em branco falhava sempre. A ficha mandava
  `email: ""`, e o `@IsOptional()` do class-validator só ignora `null`/`undefined`, por isso o `@IsEmail()` recusava o
  vazio (400). A ficha mostrava só «Não foi possível criar…», sem dizer porquê. As fichas de edição já mandavam os vazios
  como `null` (`blankToNull`).
- **Nas fichas:** as de criação mandam os campos em branco como `undefined` (`blankToUndefined` em
  `apps/frontend/src/lib/forms.ts`) e mostram a mensagem do servidor (`errorMessage`).
- **No servidor:** o email da empresa e do contacto aceita o vazio (ou só espaços) como «sem email»: passa a `null`, que
  ao criar fica vazio e ao alterar apaga, como já se fazia na entrada por email. A transformação fica em
  `src/common/dto-transforms.ts`. Assim, um pedido da API com `""` também funciona. Um email inválido continua recusado,
  agora com a mensagem em português («O email não é válido»), porque passa a aparecer na ficha.
- **Validação:** um e2e novo (`companies-contacts.e2e-spec.ts`): criar com email em branco ou só com espaços; apagar ao
  alterar; recusar um inválido. Verificado no browser: uma empresa e um contacto só com o nome gravam; com um email
  inválido, as duas fichas mostram a mensagem do servidor.

## Fase F2b: campos calculados (2026-12-17)

- **Só os campos personalizados** podem ser calculados (`computeFormula` nas regras), de qualquer tipo. Os de base
  não: cada módulo escreve os seus com regras próprias e as fichas não os sabem pôr só de leitura. Os campos de base
  que leem personalizados também ficaram de fora (passam para o F4, com os campos de registos ligados).
- **A regra:** a fórmula lê os campos de base e os outros personalizados (incluindo outros calculados), não tem `VALOR`
  e tem de dar o tipo do campo. Junta-se só às transformações do modo fácil (aplicadas ao resultado); não se junta à
  fórmula de transformar, aos valores por omissão, às validações nem ao «obrigatório». Ciclos recusam-se com o caminho
  («a → b → a»). Um campo lido por um calculado não se apaga (como no F2a).
- **Guardado, não calculado ao ler:** o valor fica em `CustomFieldValue`, por isso entra na pesquisa e nos filtros.
  Recalcula-se **na mesma transação** da gravação que o provoca (se ela for revertida, o valor também volta):
  - campos de base: no middleware do Prisma, a seguir à escrita, os calculados que leem uma coluna escrita (ao criar,
    todos); as leituras e escritas extra passam pelo `next` do middleware, para ficarem na transação. O `updateMany`
    lê antes os ids; o `createMany` passa a `createManyAndReturn` (devolve na mesma `{count}`);
  - campos personalizados: `POST /custom-fields/values` passa a uma transação interativa; a importação do catálogo
    recalcula os produtos importados dentro da transação dela;
  - mudar o tipo de uma tarefa recalcula os calculados dela (passam a aplicar-se outros);
  - pela ordem das dependências; só se escreve quando o valor (ou o erro) muda. Sem calculados, nada a mais.
- **Um erro nunca impede de gravar** (o calculado é derivado): o valor fica vazio e o erro fica em
  `CustomFieldValue.computeError`, que a ficha mostra no lugar do valor e a página do campo conta («Ver os erros»).
- **`HOJE()`/`AGORA()`:** o motor marca as funções que dependem do momento (`volatile`); os calculados que as usam
  (e os que dependem deles) recalculam-se todas as noites, na tarefa do núcleo `fields.recompute-today` (0:05).
- **Escrever um calculado:** igual ao guardado ignora-se (fichas antigas mandam tudo); diferente recusa-se (400). Na
  importação do catálogo a coluna ignora-se, para exportar e voltar a importar continuar a não mudar nada.
- **Registos que já existem:** gravar ou mudar a fórmula recalcula logo todos em segundo plano (um calculado com a
  fórmula antiga estaria errado); há também «Recalcular todos» (auditado: `field_rule.recomputed`). Usa o registo das
  aplicações (`FieldRuleRun.kind = RECOMPUTE`), contado por registo (os que mudaram e os que ficaram com erro). Não
  dispara automações.
- **Interface:** «Calcular» na secção das fórmulas dos campos personalizados (esconde as outras, o valor por omissão,
  as validações e o «obrigatório»); na ficha, só de leitura, marcado «calculado», sem ir no pedido de gravar; depois de
  qualquer gravação, a interface volta a pedir os valores personalizados à vista (podem ter mudado).
- **Migração:** `CustomFieldValue.computeError` e `FieldRuleRun.kind` (com o valor por omissão `APPLY`), só
  acrescenta. **Incidente:** durante o desenvolvimento, esta migração foi aplicada por engano à base de
  desenvolvimento local (`prisma migrate deploy` corrido na pasta do backend, cujo `.env` aponta para ela) sem o
  ensaio numa cópia. Como só acrescenta colunas com valores por omissão, ficou aplicada; a partir de agora as migrações
  só se correm através do script das cópias de ensaio.
- **Validação:** 714 e2e e 533 unitários (6 e 9 novos); 13 de 14 mutações apanhadas — a que escapou é equivalente
  (recalcular quando a escrita não toca no que os calculados leem dá os mesmos valores e não grava nada); verificado
  no browser; as imagens Docker constroem. Detalhe em [plano-fase-f-campos-formulas.md](plano-fase-f-campos-formulas.md)
  («Execução do F2b»).

## Fase F3a: funções do utilizador nas fórmulas (2026-12-18)

- **O F3 dividiu-se em dois:** F3a (funções do utilizador e catálogo) e F3b (funções em código, dos módulos e das
  extensões, com o SDK 1.1.0). São independentes e têm riscos diferentes.
- **Uma função do utilizador é uma fórmula com parâmetros** (`PRECO_COM_IVA(preco; taxa)` =
  `ARREDONDAR(preco * (1 + taxa); 2)`), como o `LAMBDA` do Excel:
  - os parâmetros escrevem-se pelo nome, sem chavetas, e têm tipo (texto, número, data, sim/não, lista ou qualquer),
    tal como o resultado;
  - o corpo **só lê os parâmetros**: não lê campos nem `VALOR`. Assim, a mesma função serve em qualquer campo de
    qualquer módulo;
  - chama as pré-definidas e outras funções do utilizador, sem recursão (os ciclos recusam-se com o caminho), até 8
    níveis;
  - até 10 parâmetros, todos obrigatórios; até 200 funções. A lista vem completa, como as outras listas de
    configuração, porque o editor precisa de todas para verificar e completar;
  - **o nome não muda** depois de criada, porque partiria as fórmulas que a usam.
- **Um só motor:** `buildUserFunctions` (em `@opencrm/formulas`) junta as funções do utilizador ao catálogo no
  servidor e no browser. O intérprete corre o corpo com os parâmetros, com os passos a contar para o mesmo limite da
  fórmula. Um erro dentro do corpo aparece na chamada, com o nome da função. Uma função é «volátil» se chamar
  `HOJE`/`AGORA`, mesmo através de outra, e os calculados que a usam recalculam-se de noite.
- **O catálogo em uso é um só por processo** (`formulaFunctions()`). Carrega-se no arranque antes das regras dos
  campos (o módulo das regras importa o das funções) e volta a carregar-se quando uma função muda, limpando a cache
  das fórmulas compiladas e relendo as regras de base e os calculados.
- **Mudar uma função** volta a verificar, com o catálogo novo, todas as fórmulas que a usam, direta ou
  indiretamente: as dos campos, cada uma com o seu contexto, e os corpos das outras funções. Se alguma deixar de
  servir, recusa e diz qual. Os campos calculados que a usam **não se recalculam sozinhos**: a interface oferece
  «Recalcular os campos que a usam» (`POST /formula-functions/:id/recompute`). Uma mudança pode ser só de
  arredondamento e o Administrador decide quando reescrever os valores.
- **Apagar** recusa-se enquanto alguma fórmula (de um campo ou de outra função) a usar.
- **«Experimentar»** avalia no servidor uma chamada (ex.: `PRECO_COM_IVA(100; 0,23)`) com a função tal como está no
  diálogo, ainda por gravar. No F3b as funções das extensões só correm no servidor, por isso o servidor é o caminho
  certo desde já. Como é um `POST` só do Administrador, fica na auditoria (`formula_function.tried`), tal como
  criar, mudar, apagar e recalcular.
- **Interface:** Configurações › Funções lista as cerca de 90 pré-definidas e as do utilizador, com pesquisa sem
  acentos, filtro por categoria, paginação na página e «Usada em» com as ligações para os campos. O editor de
  fórmulas dos campos completa, verifica e mostra na ajuda as funções do utilizador. No corpo de uma função completa
  os parâmetros.
- **Migração:** a tabela nova `FormulaFunction`, com CHECKs (nome em maiúsculas, até 10 parâmetros, tipos conhecidos,
  textos), ensaiada numa base sombra (`migrate diff` vazio).
- **Validação:** 720 e2e e 547 unitários (6 e 15 novos); 21 de 22 mutações apanhadas. A que escapou (reler as regras
  de base depois de mudar uma função) é equivalente no F3a e serve o F3b. Verificado no browser; as imagens Docker
  constroem. Detalhe em [plano-fase-f-campos-formulas.md](plano-fase-f-campos-formulas.md) («Execução do F3a»).

## Fase F3b: funções das extensões nas fórmulas (2026-12-18)

- **Uma extensão instalada regista funções para as fórmulas** no `activate`: `ctx.formulas.register({ name, params,
  returns, description, example, volatile, fn })`. O contrato passa à **1.1.0**; as extensões que pedem `^1.0.0`
  continuam a carregar, porque a mudança só acrescenta. Os módulos do CRM acompanham a versão (passam a 1.1.0).
- **O nome leva o id da extensão:** `OLA_MUNDO.SAUDAR` (id em maiúsculas, `_` em vez de `-`, um ponto). Não choca com
  as pré-definidas, com as do utilizador (que não podem ter ponto) nem com as de outras extensões.
- **Puras e síncronas**, porque o motor é síncrono e corre dentro das gravações:
  - os argumentos chegam no tipo declarado (um parâmetro de texto recebe o texto do valor) e copiados;
  - os opcionais em falta chegam como `null`;
  - não há limite de tempo, porque o código síncrono não se interrompe. É código da equipa, como o resto da extensão.
- **Até 50 funções por extensão**, e `register` só durante o `activate`. As funções de uma extensão são as do
  arranque dela e não mudam enquanto está ligada.
- **Correm só no servidor.** O browser recebe a assinatura e a documentação (`GET /formula-functions` → `code`), para
  completar, verificar e mostrar a ajuda. O «Experimentar» já corria no servidor (F3a).
- **Erros e disjuntor:**
  - `ctx.formulas.fail(mensagem)` é o erro de quem escreve a fórmula (como «NIF inválido» nas pré-definidas) e não conta
    para o disjuntor;
  - uma exceção, um resultado do tipo errado ou uma promessa contam, no mesmo disjuntor dos eventos: 5 falhas
    seguidas desligam a extensão, e um sucesso recomeça a contagem;
  - como o motor é síncrono, a falha conta-se em segundo plano.
- **Extensão desligada** (à mão, pelo disjuntor ou por faltar a pasta):
  - as funções saem do catálogo, e as fórmulas gravadas que as usam **continuam gravadas**;
  - **ao reler** o que está gravado (regras de base, regras dos campos personalizados, funções do utilizador), uma
    chamada a uma função com ponto que não existe aceita-se: dá «qualquer» e só falha ao correr, com «A função X não
    está disponível (a extensão que a dá está desligada ou já não a tem)». Antes, as regras de base com uma função
    desconhecida eram deitadas fora inteiras, e um calculado deixava de ser calculado;
  - **ao gravar** continua a recusar-se: uma fórmula ou uma função do utilizador nova não pode usar o que não está
    disponível;
  - **ao correr**, num calculado o erro fica no valor (F2b). Nas outras fórmulas (transformar, valor por omissão,
    validar), a gravação do registo recusa-se com essa mensagem, como qualquer erro numa fórmula (F2a). Deixar passar
    sem transformar ou sem validar seria pior: o Administrador vê o aviso e decide (ligar a extensão ou mudar a
    fórmula);
  - **avisos:** em Configurações › Funções, a secção «Funções indisponíveis» diz onde se usam. Em Configurações ›
    Campos, cada campo afetado fica marcado. As funções do utilizador que as chamam mostram o aviso;
  - **ao ligar de novo**, voltam. Os calculados acertam quando muda o que leem, ou com «Recalcular todos» no campo
    (como ao mudar uma função do utilizador, não se recalcula sozinho).
- **O catálogo em uso junta três fontes:** as pré-definidas, as das extensões ligadas e as do utilizador (construídas
  por cima das outras duas). Quando muda (uma função do utilizador, uma extensão ligada ou desligada), as regras de
  base e os calculados releem-se através do próprio registo (`onChanged`), e a cache das fórmulas compiladas limpa-se.
- **Módulos do CRM:** o registo aceita funções em código de qualquer fonte, mas nenhum módulo precisa de uma por
  agora. O plano previa-as, mas ficam para quando houver uma.
- **Interface:**
  - na página das funções, as das extensões aparecem na categoria «Extensões», com o nome da extensão, sem editar
    nem apagar;
  - «muda com o tempo» marca as voláteis, de qualquer origem;
  - na página das extensões, cada uma diz que funções dá;
  - ligar ou desligar uma extensão atualiza o catálogo do editor em todas as sessões.
- **Validação:** 554 unitários e 722 de 723 e2e (6 e 3 novos). A que falhou foi o teste de concorrência dos
  equipamentos, intermitente e anterior a este pacote. 25 de 25 mutações apanhadas; verificado no browser; as imagens Docker constroem.
  Detalhe em [plano-fase-f-campos-formulas.md](plano-fase-f-campos-formulas.md) («Execução do F3b»).

## Fase 9g: cobranças (2026-12-26)

- **As dívidas vêm do programa de faturação, que manda nos saldos.** É lá que se registam os recebimentos; o CRM não
  regista pagamentos. O contrato `BillingProvider` ganha `readReceivables?()` (opcional: um programa que não o tenha
  não dá as dívidas, e «Atualizar agora» explica isso). O simulado tira as dívidas das faturas que emitiu (vencimentos
  e valores variados, mais um documento antigo de um cliente que o CRM não tem; a definição «Dívidas no simulado»
  passa tudo a pago). O adaptador por ficheiros lê o ficheiro mais recente de uma 4.ª pasta, `dividas`, com as regras
  e limites do stock (formato em [faturacao-ficheiros.md](faturacao-ficheiros.md)).
- **A lista é completa:** o que deixa de vir fica pago (saldo 0, «pago em»), o que volta reabre, o saldo atualiza-se.
  Uma lista vazia é válida. Saldos 0 ou negativos (notas de crédito) ignoram-se e contam-se à parte. Por isso
  **nunca se aplica uma lista com erros**, pela metade nem depois do tempo limite (60 s): ficaria tudo o que faltasse
  como pago. Cada programa só mexe nos seus documentos (chave `provider` + `externalId`).
- **A atualização copia a comparação do stock (7c):** trinco único na base de dados, uma corrida parada há mais de
  15 minutos passa a falhada, ficam as 60 mais recentes, tarefa agendada às 6:30 em que uma falha conta como falha.
- **O cliente encontra-se sozinho**, por esta ordem: o pedido de fatura do CRM com o mesmo id externo; a encomenda da
  referência (`EN-0001`); a única empresa com aquele NIF (normalizado). Com dois ou mais, ou nenhum, fica «sem cliente
  no CRM» e liga-se à mão. Só se procura ao aparecer e enquanto não tiver cliente: uma ligação feita à mão não se
  desfaz. O responsável pela cobrança, ao aparecer, é o da empresa (ou do contacto).
- **A atualização salta as regras dos campos.** Os dados são do programa: uma regra «obrigatório» nas observações não
  pode parar a atualização. Os campos calculados dos documentos novos calculam-se a seguir.
- **No dicionário dos campos só entram as observações.** O registo da cobrança (contactos e promessas) é um histórico,
  como as notas da timeline, e fica fora: o motor dos campos assume o mesmo id em todos os modelos de um tipo de
  registo (o `CollectionEntry` tem o seu). Os campos personalizados ficam no documento (separador «Cobranças»).
- **Contactos e promessas:** o contacto exige o que se falou; a promessa exige o dia (não antes de hoje) e o valor
  (por omissão, tudo; nunca mais do que está em dívida). A promessa está **cumprida** se o documento ficou pago ou se
  desde ela se pagou pelo menos o prometido; **falhada** a partir do dia seguinte ao prometido; **pendente** até lá.
  Conta a mais recente de cada documento. Cada registo vai para a timeline da empresa (ou do contacto), com o tipo
  pelo canal. Apagar um registo fica na auditoria.
- **Automações:** gatilhos agendados «Fatura vencida» (0–365 dias depois do vencimento, uma vez por documento e
  vencimento) e «Promessa de pagamento falhada» (1–30 dias depois do dia prometido, uma vez por promessa), com a
  janela de 31 dias dos outros gatilhos agendados. Regras do sistema: «Cobrar fatura vencida» aos 7 dias e «Promessa
  de pagamento falhada» no dia seguinte, que criam uma tarefa do tipo Cobrança para o responsável da cobrança (sem
  ele, o do cliente).
- **Módulo «Cobranças» desligado por omissão**, dependente da faturação. **Área nova «Cobranças»**
  (Administrador, Backoffice, Financeiro); todos os utilizadores com sessão veem.

## Auditoria: mailparser 3.15 no email-worker (2026-12-26)

- A auditoria do CI (`pnpm audit --prod --audit-level=high`) passou a falhar com dois avisos altos no `domutils`
  (GHSA-42h4-gpjh-8xhf, GHSA-67qx-9g9r-35qr). Entravam por `email-worker › mailparser › html-to-text › htmlparser2`.
  O `domutils` corrigido (4.0.3+) não serve ao `htmlparser2` 10, por isso um override não resolve.
- O `mailparser` deixou de usar o `html-to-text` a partir da 3.15.11. Fica a **3.15.11**, e não a mais recente
  (3.15.14), porque a mais recente e o `nodemailer` de que depende tinham sido publicados há horas. O pnpm só instala
  versões com pelo menos um dia (`minimumReleaseAge`), e não se abre exceção a essa proteção.
- **Sem o `html-to-text`, um email só em HTML (por exemplo com anexos) deixa de trazer texto.** O worker passa a gerar
  o texto a partir do HTML (`src/html-text.mjs`, sem dependências): parágrafos e quebras viram linhas, os itens de
  lista ganham «- » e as entidades descodificam-se. A entrada por email (9f) usa esse texto na descrição do que cria.

## Fase 9h: aprovações (2026-12-26)

- **Uma regra por tipo (propostas, encomendas); qualquer condição preenchida chega.** Valor sem IVA acima de X (nas
  propostas, o do contrato: única + mensal × prazo, sem prazo uma mensalidade; nas encomendas, o subtotal), margem
  abaixo de Y % (só propostas, sobre esse valor; sem custos não dispara) e um campo personalizado sim/não a «sim».
  Comparações estritas: 1000 € com o limite 1000 € não pede.
- **O campo sim/não é a porta da configurabilidade.** Calculado por fórmula, faz qualquer condição (cliente, título,
  desconto) sem código. Tem de ser BOOLEAN e do mesmo tipo de registo; se o campo mudar de tipo ou for apagado, a
  regra deixa de o usar (`SetNull` e verificação na leitura).
- **A aprovação vale para o que foi aprovado (impressão digital).** SHA-256 do cliente, do prazo e das linhas
  (produto, referência, descrição, faturação, quantidade, preço, desconto, IVA, custo), com os números normalizados.
  Ao enviar ou confirmar procura-se uma aprovação com a impressão digital atual: mudar o prazo na proposta preparada
  anula-a, voltar ao que estava faz valer outra vez. Não é preciso apanhar cada edição. O valor do campo sim/não não
  entra: a aprovação é do conteúdo.
- **Um pendente por registo, na base de dados:** `pendingFor` único, preenchido com o id do registo só enquanto o
  pedido está pendente (CHECK). Mais CHECKs: exatamente um registo do tipo certo; pendente sem decisão e decidido com
  data; recusado com motivo; margem mínima só nas propostas.
- **Onde entra no fluxo:** dar a proposta como preparada pede sozinho (nota «automaticamente»); enviar e confirmar
  recusam (409) a explicar porquê e o que fazer; reabrir a proposta e cancelar a encomenda cancelam o pendente. Uma
  encomenda da API pública com «confirmar» que precisa de aprovação fica em rascunho com o pedido feito (a resposta
  diz `DRAFT`). Com a regra a deixar de pedir, enviar/confirmar cancela o pendente que sobrar.
- **Decidir com o registo mudado cancela o pedido** (fica gravado com o motivo) e responde 409: quem pediu tem de
  pedir outra vez. Decidir só enquanto o registo está antes de enviar/confirmar.
- **Quem faz o quê:** pedir é de quem escreve na área do registo (propostas ou encomendas: `@WriteRoles` largo na
  rota e a área verificada no serviço); aprovar, recusar e mudar as regras, da área nova **«Aprovações»** (por
  omissão só o Administrador); cancelar, de quem pediu ou de quem aprova. Quem pediu não decide o próprio pedido,
  salvo com a opção da regra.
- **Margens só a quem vê custos:** a quem não as vê, o motivo diz «Margem abaixo do mínimo» sem números e a margem não
  vem na resposta. A timeline e os webhooks levam sempre a versão sem números.
- **O pedido fica fora do dicionário dos campos:** é um histórico de decisões, sem campos que se editem.
- **Avisos:** timeline do registo (e do negócio da proposta), webhooks `approval.requested`/`approval.decided`
  publicados depois de gravar, tempo real (`approvals`), auditoria das decisões e das regras.
- **Módulo «Aprovações» desligado por omissão:** muda o fluxo das propostas e encomendas, liga-se quando se quiser.
  Sem dependências: cada tipo só pede aprovação com o seu módulo ligado.

## Fase 9i: listas de preços (2026-12-27)

- **O grupo de clientes é a própria lista.** Cada empresa tem no máximo uma lista (`Company.priceListId`); os clientes
  com a mesma lista formam o grupo («Revendedores», «Escolas»). Sem uma entidade «grupo» à parte. Sem empresa, usa-se a
  empresa do contacto.
- **Regras:** por produto, um preço fixo **ou** um desconto; por categoria, só um desconto. A regra do produto ganha à
  da categoria; sem regra (ou lista desativada, ou módulo desligado), o preço de venda. CHECKs na base de dados: um
  produto ou uma categoria; o valor certo para cada um; preço ≥ 0; desconto acima de 0 e até 100; uma regra por
  produto e uma por categoria em cada lista.
- **O desconto vai para o desconto da linha**, não para o preço: o cliente vê-o na proposta. O preço fixo entra com
  desconto 0. Um produto sob consulta com só um desconto continua sob consulta: é preciso escrever o preço.
- **O preço fica gravado na linha.** Mudar ou apagar a lista, ou o cliente da proposta, não muda as linhas que já
  existem (voltar a calcular fica para depois).
- **Quando a lista entra:** numa linha nova com produto, se o pedido não trouxer o preço. Se trouxer o preço, fica esse
  e o desconto do pedido (ou 0). Se trouxer só o desconto, o preço fixo da lista conta e o desconto é o do pedido.
  A interface pede o preço ao escolher o produto e mostra de onde vem; se não se mudar, manda a linha sem preço, e o
  servidor aplica a lista e escreve na timeline «(preço da lista «Revendedores»)». A API pública faz o mesmo nas
  linhas sem `unit_price`.
- **Área nova «Listas de preços»** (Administrador, Backoffice, Financeiro, como o catálogo): criar e alterar as
  listas e escolher a lista de cada cliente. Quem faz propostas não dá a si mesmo uma lista com descontos. Ver é para
  todos (o menu está em Configurações para todos).
- **Apagar uma lista** deixa os clientes sem lista (`SET NULL`), com confirmação a dizer quantos são; a mudança da lista
  de um cliente fica na timeline da empresa e na auditoria.
- **Fora do dicionário dos campos:** as listas são configuração (como as categorias e as transportadoras) e a lista do
  cliente é uma ligação. O preço que a lista dá passa a ser o da linha, que não está no dicionário.
- **Módulo «Listas de preços» desligado por omissão**, dependente dos produtos: muda os preços das linhas novas.

## Fase 9j1: devoluções de clientes (2026-12-27)

- **O 9j dividiu-se em dois:** a devolução de cliente com a nota de crédito (9j1) e a devolução ao fornecedor (9j2,
  RMA e «fora para reparação»), que fica para o pacote seguinte e parte do que não voltou ao stock.
- **A devolução é sobre o que saiu de uma encomenda** (confirmada, enviada ou entregue). Por linha, até ao enviado
  menos o já devolvido. O devolvido fica em `SalesOrderLine.returnedQuantity`, com um CHECK (entre 0 e o enviado): dois
  pedidos ao mesmo tempo nunca devolvem mais do que saiu. Cancelar liberta-o. Devolver sem encomenda fica de fora.
- **Estados:** pedida → recebida, ou cancelada (CHECK nas datas). Recebida, já não se cancela: corrige-se com
  movimentos de stock. O motivo e as observações mudam enquanto não estiver cancelada.
- **«Volta ao stock» decide-se na receção, por linha** (por omissão sim): quem recebe é que vê o estado da mercadoria.
  As que voltam, de produtos que controlam stock e com o módulo «Stock» ligado, dão entrada `RETURN` (origem: a
  devolução) e servem as encomendas à espera, como as receções das compras. A receção é de uma vez (toda a devolução).
- **A encomenda não muda de estado** com as devoluções: a ficha mostra o cartão «Devoluções» e o devolvido nas linhas.
- **A nota de crédito vai pela mesma fila das faturas** (`BillingRequest` com o tipo `CREDIT_NOTE`): a mesma chave, as
  repetições, a quarentena e as confirmações. A fatura continua ligada à encomenda (`orderId`, uma por encomenda); a
  nota de crédito liga-se à devolução (`returnId`, uma por devolução) e chega à encomenda por ela; um CHECK impede as
  misturas. Só de uma devolução recebida e com a fatura **emitida pelo CRM**; sem ela (faturada fora), pede-se no
  programa.
- **O conteúdo da nota de crédito:** o cliente tal como foi na fatura (da fotografia do pedido da fatura), o documento
  que corrige (número e id externo), todas as linhas devolvidas (voltem ou não ao stock) com o preço, o desconto e o
  IVA da linha da encomenda, valores positivos e os totais calculados como nas encomendas.
- **Programa por ficheiros:** só manda notas de crédito com a opção nova «O programa lê notas de crédito». Um programa
  preparado só para faturas, que ignorasse o tipo, emitiria uma fatura. A verificação é no pedido e no envio de um
  ficheiro novo (o que já saiu segue o seu caminho). O CSV ganha `kind` e `relatedDocument` no fim das colunas; o
  JSON ganha `relatedDocument`. O simulado emite «NC SIM/n», e as dívidas simuladas só partem das faturas.
- **As rotas da nota de crédito ficam com a faturação** (`/billing/returns/:id`, módulo e área «Faturação»); as da
  devolução em `/returns` (área nova «Devoluções de clientes»: Administrador e Backoffice, porque a receção mexe no
  stock). Webhooks `return.received` e `return.credited`.
- **Campos configuráveis:** a devolução entra no dicionário (`CUSTOMER_RETURN`: motivo e observações) e nos campos
  personalizados. As linhas e as quantidades vêm da encomenda e ficam fora.
- **Módulo «Devoluções de clientes» desligado por omissão**, dependente das encomendas.
- **Fora do 9j1:** automações sobre as devoluções, a API pública das devoluções, notas de crédito sem devolução e
  trocas ou reenvios automáticos.

## Fase 9j2: devoluções ao fornecedor (2026-12-27)

- **De onde vem cada linha:**
  - do **stock**: um produto do catálogo, uma vez por devolução;
  - de uma **devolução de cliente** recebida, de uma linha que não voltou ao stock: o que já seguiu fica em
    `CustomerReturnLine.supplierQty`, com um CHECK que não deixa mandar mais do que se devolveu nem das linhas que
    voltaram ao stock.
- **Estados:** aberta → enviada → fechada; cancelada só antes de enviar (depois fecha-se com «recusado e devolvido»).
  As linhas não mudam depois de criar: cancela-se e cria-se outra.
- **O envio tira do stock só as linhas do stock**, e só até ao disponível: o reservado para as encomendas não sai.
  As linhas das devoluções de clientes não estavam no stock e não saem.
- **Ao fechar,** escolhe-se um resultado por linha, todas de uma vez:
  - **trocado**, **reparado** e **recusado e devolvido** voltam: dão entrada nos produtos que controlam stock (também
    o que veio de um cliente) e servem as encomendas à espera;
  - **creditado** e **abatido** não mexem no stock.
  Para voltar a mandar ao cliente o que veio reparado, faz-se uma encomenda: sai do stock como as outras.
- **Tipo de movimento novo `SUPPLIER_RETURN`:** negativo no envio, positivo no que volta. O CHECK do sinal passou a
  dizer o que é proibido (entradas negativas, saídas positivas), para não nomear o valor novo do enum na migração que
  o cria. Não se lança à mão.
- **Sem valores:** o crédito do fornecedor fica na contabilidade; o CRM guarda o número do documento dele.
- **Área «Compras a fornecedor»** (sem área nova): é de quem trata com os fornecedores e lança as entradas. Módulo
  «Devoluções ao fornecedor», desligado por omissão, dependente das compras.
- **Campos configuráveis:** `SUPPLIER_RETURN` no dicionário (motivo, n.º RMA com a referência `rma`, observações,
  documento do fornecedor) e nos campos personalizados.
- **Notas:** na timeline da devolução ao fornecedor e, quando a linha vem de um cliente, na devolução de cliente
  (segue, enviada, resultado, cancelada). A ficha do produto passa a ligar os movimentos às devoluções (as dos clientes
  também, que faltavam no 9j1).
- **Fora:** ligação à compra de origem, valores do crédito, fechos parciais, automações e API pública.

## Fase 9k1: importar CSV (2026-12-27)

- **O 9k divide-se:**
  - **9k1:** importar empresas, contactos e leads de CSV;
  - **9k2:** encontrar e juntar duplicados. A junção mexe em todas as tabelas que apontam para empresas e contactos,
    por isso fica num pacote próprio.
- **CSV sem biblioteca:**
  - separador (`;`, `,`, tabulação, `|`) e codificação (UTF-8 com ou sem BOM, senão Windows-1252) detetados;
  - aspas à maneira do Excel;
  - limites de 10 MB, 20 000 linhas e 200 colunas.
- **Mapeamento:**
  - o CRM sugere-o pelos nomes das colunas (os rótulos do CRM, os nomes habituais do Bitrix24, os personalizados pelo
    rótulo ou pelo nome); quem importa muda-o;
  - o nome e as observações podem vir de várias colunas.
- **Já existe?**
  - empresa: o NIF; sem NIF, o nome;
  - contacto: o email; sem email, o nome na mesma empresa;
  - lead: o email; sem email, o telefone.

  **O que fazer:**
  - «saltar» (por omissão) ou «atualizar». Atualizar mexe só nas colunas com valor: **uma célula vazia nunca apaga**
    (ao contrário do catálogo, onde a exportação e a importação são o mesmo ficheiro);
  - o NIF, o email e os telefones comparam-se normalizados, como nas chaves: «509 999 990» não substitui «509999990»;
  - a mesma chave duas vezes no ficheiro é erro;
  - várias correspondências ao atualizar também são erro.
- **Pré-visualização = importação desfeita:**
  - corre a gravação a sério numa transação, com um `SAVEPOINT` por linha ou por lote, e desfaz no fim;
  - as regras e fórmulas dos campos, as validações dos personalizados e os CHECKs dão o mesmo resultado na
    pré-visualização e na importação;
  - um lote que falha repete-se linha a linha, para dizer quais linhas falham.
- **Velocidade (20 000 linhas, máquina de desenvolvimento):**

  | Operação | Tempo |
  |---|---|
  | Criar (pré-visualizar ou importar) | ~6 s |
  | Sem alterações | ~2 s |
  | Atualizar, com as mesmas alterações | ~5 s |
  | Atualizar, todas diferentes | ~45 s |

  Faz-se no pedido; não há trabalho em segundo plano.
- **Empresas dos contactos:**
  - pelo NIF ou pelo nome;
  - as que faltam criam-se (opção ligada por omissão), com a origem «Importação». Pede também a escrita das
    empresas.
- **Leads:**
  - não se importam «convertidas»;
  - o tipo segue o modo do módulo;
  - **não correm as automações nem os webhooks de «lead criada»**: uma importação de milhares de leads não cria milhares
    de tarefas de primeiro contacto;
  - as leads convertidas que já existem nunca se atualizam.
- **Valores por omissão:**
  - o responsável escolhido vale para as linhas novas sem responsável;
  - as empresas novas sem origem ficam com a origem «Importação»;
  - os campos personalizados não mapeados ficam vazios.
- **Registo:**
  - uma nota na timeline por registo criado ou atualizado;
  - uma entrada na auditoria por importação (`company.imported`, `contact.imported`, `lead.imported`).
- **Rotas:** `POST /imports/companies|contacts|leads`, com a área de escrita de cada tipo (as leads pedem o módulo).
  O corpo é o ficheiro; o mapeamento e as opções vão em `config` (JSON na query).
- **Fora:**
  - negócios e tarefas;
  - `.xlsx` diretamente;
  - mapeamentos guardados;
  - segundo plano;
  - duplicados (9k2).

## Fase 9k2: duplicados (2026-12-27)

- **Encontrar:**
  - **as chaves:**
    - empresas: NIF, nome (sem acentos, pontuação nem a forma jurídica no fim: «Lda», «S.A.», «Unipessoal»), email
      e telefone;
    - contactos: email, telefone e telemóvel (um com o outro), e o nome dentro da mesma empresa;
    - leads: email, telefone e NIF;
  - os registos ligados por qualquer chave formam um grupo, que diz o motivo;
  - **as leads convertidas ficam de fora** e não se juntam: já são empresa, contacto e negócio;
  - uma chave partilhada por mais de 25 registos não conta (a central telefónica, o «geral@» de um grupo);
  - **calcula-se a pedido, em memória:** 20 000 empresas em cerca de 1,2 s. Não há tabela de duplicados a manter em
    dia;
  - não há procura aproximada (erros de escrita, nomes parecidos).
- **«Não são duplicados»:**
  - guarda todos os pares do grupo, que deixam de aparecer juntos;
  - é a única tabela nova (`DuplicateDismissal`, sem chaves estrangeiras, par ordenado por CHECK);
  - por agora não há página para os ver ou retirar.
- **Juntar:**
  - **a escolha:**
    - até 10 registos do mesmo tipo de cada vez;
    - quem junta escolhe o que fica e, em cada campo, de qual vem o valor;
  - **sem escolha:**
    - fica o valor do registo que fica ou, se estiver vazio, o primeiro preenchido;
    - as observações juntam-se;
    - **«Fornecedor» fica ligado se algum o for**, porque as compras e as devoluções passam para o que fica;
  - **o que passa:**
    - as 26 chaves estrangeiras e as 4 referências polimórficas (timeline, valores personalizados, ligações
      externas, execuções das automações) passam para o que fica, numa transação, com os registos bloqueados;
    - **um teste compara a lista com o modelo do Prisma:** uma tabela nova que aponte para empresas, contactos ou leads
      parte o teste até ser acrescentada; o mesmo para cada coluna nova;
  - **os repetidos únicos:**
    - o mesmo produto nos dois fornecedores: fica a linha do que fica, completada com o código e o custo da outra
      e com a marca de preferido;
    - a mesma ligação externa (mesma chave): fica a do que fica;
    - o mesmo campo personalizado: o escolhido;
  - **o registo que fica:**
    - grava-se pelas regras dos campos (como na ficha);
    - os calculados recalculam-se;
  - **a auditoria não se reescreve:** os eventos antigos dos que desapareceram continuam com os ids deles, e a
    entrada da junção guarda esses ids;
  - **nada se perde de vista:** a timeline do que fica diz quem se juntou, o que passou e os valores diferentes que
    não ficaram (o email antigo, o outro telefone). Num sim/não, só o «Sim» que não ficou. O NIF, o email e os
    telefones comparam-se normalizados: «PT 509 999 990» não é um valor diferente de «509999990»;
  - **não se desfaz:** a interface pede confirmação.
- **Permissões:** juntar e «não são duplicados» pedem a área de escrita do tipo, como apagar. Ver e comparar pedem
  só sessão. As leads pedem o módulo.
- **Webhooks:**
  - `company.merged`, `contact.merged`, `lead.merged`, com o id que fica e os que desapareceram;
  - os sistemas ligados (n8n, a loja) trocam os ids que guardam. Os ids que desaparecem dão 404 na API.
- **Fora:**
  - avisar do duplicado ao criar na ficha;
  - juntar tipos diferentes (lead com contacto);
  - desfazer;
  - a página dos pares ignorados.

## Fase 10a: notificações (2026-12-28)

Plano em [plano-fase-10-modulos-adicionais.md](plano-fase-10-modulos-adicionais.md). A Fase 10 põe em prática o
[plano dos módulos adicionais](plano-modulos-adicionais.md): primeiro as peças de plataforma, depois os módulos.

- **Núcleo, não módulo:** as notificações servem todos os módulos (tarefas, aprovações, automações e, mais tarde,
  férias, ponto e chat).
- **Tipos num catálogo no código**, guardados como texto: um tipo novo não pede migração.
- **Quem recebe e quando:**
  - **tarefas atribuídas:** só quando é outra pessoa a atribuir. A exceção é a entrada por email: o responsável da
    regra é quem «cria», mas a assistência ou tarefa é novidade para ele;
  - **tarefas de uma série recorrente:** não avisam, porque a série já é da pessoa;
  - **aprovações pedidas:** vão a quem pode decidir (a área «Aprovações»), menos quem pediu;
  - **aprovações decididas:** vão a quem pediu, quando foi outra pessoa a decidir;
  - **automações:** a ação «Notificar». A ação «Atribuir» numa tarefa também avisa quem a recebe.
- **Lembretes:**
  - eram gravados mas nunca entregues. Uma tarefa agendada de minuto a minuto entrega-os;
  - cada lembrete marca-se antes de notificar, por isso nunca chega duas vezes;
  - os de tarefas fechadas marcam-se sem avisar;
  - **a migração marca como tratados os que já passaram:** sem isso, chegavam todos de uma vez.
- **Preferências:**
  - por pessoa e tipo, «na aplicação» e «por email»;
  - sem escolha vale a omissão: só na aplicação;
  - **a preferência aplica-se ao criar:** mudá-la não esconde nem envia as que já existem;
  - com as duas desligadas não se grava nada.
- **Email:**
  - pela conta de email do CRM (a mesma da recuperação da password), na tarefa agendada, em lotes;
  - sem conta ou com erro, o erro fica na notificação e não se repete (não há fila de repetição).
- **Tempo real:** o aviso vai só à sala do utilizador (`user:<id>`) e, como o resto, não leva dados: o browser volta a
  pedir a contagem.
- **Depois de gravar:** as notificações criam-se depois de a tarefa ou o pedido de aprovação ficarem gravados. Um
  aviso que falhe não muda a resposta (fica no registo do servidor). Na ação «Notificar», o erro fica no histórico da
  regra, como nas outras ações.
- **Privacidade:**
  - cada pessoa só vê e marca as suas, mesmo o Administrador. Uma de outra pessoa dá 404;
  - sem auditoria nem webhooks: são avisos pessoais, não dados do negócio.
- **Leitura apenas e `@OwnDataWrite`:**
  - Leitura apenas pode marcar as suas como lidas e mudar as preferências;
  - é a única exceção a «Leitura apenas nunca escreve» fora de `/auth`. Faz-se com o decorador `@OwnDataWrite`, que o
    `JwtAuthGuard` respeita;
  - um teste estrutural fecha a lista dos controllers que o podem usar (só `NotificationsController`).
- **Conservação:** as lidas apagam-se ao fim de 90 dias e todas ao fim de um ano, numa tarefa agendada diária.
- **Ligações:**
  - as tarefas abrem na lista com `?abrir=<id>`; as assistências na ficha;
  - negócios e leads levam à lista, porque não têm ficha própria.
- **Duplicados:** juntar leads (9k2) move também as notificações sobre elas.
- **Fora:** push no browser, resumo diário por email, menções, e outros tipos (negócio ou lead atribuídos, SLA,
  cobranças). Hoje fazem-se com a ação «Notificar» nas automações.

## Fase 10b1: hierarquia e âmbitos nas leads e negócios (2026-12-28)
- **Partido em dois:** o 10b1 constrói a peça inteira (responsável direto, avaliador, configuração) e aplica-a às leads e
  aos negócios. O 10b2 aplica-a às tarefas e assistências. Ver o plano da Fase 10.
- **Responsável direto:**
  - `User.managerId`, definido pelo Administrador na gestão de utilizadores;
  - recusa o próprio, um desativado, ou alguém que está abaixo (seria um ciclo).
- **A equipa** de alguém são todos os que estão abaixo dele, diretos e indiretos:
  - inclui os desativados, porque os registos deles continuam a existir;
  - calcula-se em cada pedido a partir da tabela dos utilizadores (dezenas de linhas), sem cache.
- **Âmbitos:**
  - `OWN` (os seus), `TEAM` (os seus e os da equipa) e `ALL`, por área e por papel;
  - **por omissão `ALL`:** nada mudou para quem não configurar;
  - o Administrador vê sempre tudo (não configurável, como nas escritas);
  - voltar a `ALL` apaga a linha da configuração.
- **Leads sem responsável** veem-se sempre: estão por atribuir. Decisão a rever.
- **Um só avaliador** (`ScopesService`):
  - as listas juntam o filtro à pergunta à base de dados;
  - as fichas, as escritas e os registos ligados (timeline, campos personalizados, emails da entrada por email,
    duplicados) dão `404` fora do âmbito, como se o registo não existisse;
  - o que não se vê também não se altera.
- **Código do sistema vê tudo:** automações, tarefas agendadas, importações e entrada por email não têm utilizador. Os
  serviços só recebem o utilizador (`viewer`) a partir dos controllers.
  - Esquecer de o passar abriria o âmbito sem erro. Por isso um teste estrutural exige que as rotas das leads e dos
    negócios (e as dos registos ligados) recebam o utilizador.
- **Quadro dos negócios com âmbito:** a posição de um negócio movido conta entre os negócios que a pessoa vê. Entra
  antes do visível que estava nessa posição, ou depois do último visível; os outros mantêm a ordem entre si.
- **Passar uma lead ou negócio a outra pessoa** é permitido mesmo que deixe de se ver (é a regra).
- **Ligações:**
  - uma tarefa ou proposta só se liga a um negócio que se vê;
  - uma proposta já ligada a um negócio que a pessoa deixou de ver continua a poder ser alterada.
- **Fora do âmbito:**
  - nomes de leads ou negócios mostrados dentro de outros registos (uma proposta mostra o título do negócio);
  - a API pública (as chaves não são utilizadores);
  - os eventos em tempo real (não levam dados).
- **Mudar a configuração ou um responsável direto** atualiza em tempo real as listas, o dashboard, a agenda e os
  duplicados de quem está ligado.
- **Empresas e contactos ficam visíveis a todos:** são a base comum de propostas, encomendas, contratos e cobranças.
  Decisão a rever.
- **Permissões restritas** (que o Administrador não tem por omissão) entram com o primeiro módulo que as usa (ponto,
  chat).

## Fase 10b2: âmbitos nas tarefas e assistências (2026-12-28)
- **Uma área só, «Tarefas e assistências»** (`workItems`), pelo responsável. As assistências são tarefas com dados
  próprios (a mesma tabela) e aparecem também na lista das tarefas; uma área só evita que a mesma linha se veja numa
  lista e não na outra. Se um papel tiver de ver todas as assistências mas só as suas tarefas, parte-se em duas.
  Decisão a rever.
- **Onde se aplica:** lista, calendário e quadro das tarefas; fichas e escritas das tarefas e assistências; checklist e
  repetição de uma tarefa (e a lista das séries: as que têm alguma tarefa visível); peças e «Criar ficha do
  equipamento»; timeline, campos personalizados e emails de uma tarefa; tarefas de hoje e atrasadas no dashboard;
  tarefas na agenda; indicadores das assistências (abertas, criadas, concluídas, tempos, horas, peças e SLA).
- **Registo de tempo:** ler ou lançar tempo numa tarefa pede vê-la; a lista geral mostra os registos das tarefas
  visíveis e sempre os do próprio. Alterar e apagar um registo seguem as regras de antes (do próprio, ou do
  Administrador): o registo é de quem o fez, mesmo que a tarefa tenha passado a outra pessoa.
- **«As minhas» / «Da minha equipa»** (`assignedTo=ME|TEAM`) nas tarefas, assistências e agenda: um filtro, não uma
  permissão. Junta-se ao âmbito (um chefe que vê tudo usa-o para ver só a equipa); com o seletor do responsável,
  aplicam-se os dois. Na agenda, também filtra as leads (só as que têm responsável na equipa).
- `GET /me/permissions` diz se a pessoa tem equipa (`hasTeam`); a opção «Da minha equipa» só aparece a quem a tem.
- **SQL:** as perguntas em SQL (calendário, agenda, indicadores) recebem a lista de responsáveis; uma lista vazia (o
  âmbito e o filtro não se cruzam) dá nenhuma linha.
- **Teste estrutural:** passa a exigir o utilizador em todas as rotas das tarefas, assistências, checklists das tarefas
  e repetições, e nas do registo de tempo que leem ou lançam numa tarefa.

## Fase 10c1: dados pessoais dos colaboradores (2026-12-28)
- **O 10c ficou em dois:** primeiro os colaboradores (10c1), depois os clientes e os prazos de conservação (10c2).
- **Cada referência a um utilizador tem um tratamento declarado** (`personal-data/user-references.ts`): responsável
  (passa na saída), autor (fica como rasto) ou da pessoa (entra na exportação). Um teste lê o modelo do Prisma e falha
  se faltar uma coluna: um módulo novo (ponto, férias, chat) tem de decidir o que acontece aos seus dados.
- **Saída do colaborador:** passa para uma pessoa só **o que está em curso** (leads e negócios por fechar, tarefas e
  assistências abertas, encomendas por entregar, propostas por decidir, contratos em vigor, cobranças em aberto) e o
  que é seu por natureza (empresas, contactos, regras da entrada por email, chaves de API ativas, webhooks). O que já
  fechou fica em nome de quem o tratou. Quem estava abaixo passa para o responsável direto de quem sai.
  - As chaves de API e os webhooks **passam** (não se revogam): as integrações (p. ex. o n8n) continuam a funcionar e
    as tarefas criadas por uma chave vão para a pessoa nova. Decisão a rever.
  - **Sem notificações nem timeline por registo** (seriam centenas): a auditoria guarda o resumo. As gravações em massa
    não passam pelas regras dos campos: só muda o responsável. Decisões a rever.
  - As regras de automação e as definições dos módulos guardam utilizadores em JSON: a saída **avisa** quais referem a
    pessoa, mas não as altera.
  - Também serve para uma conta já desativada (o trabalho que ficou em nome de quem saiu antes do 10c1).
- **Exportação:** um JSON com o perfil, o que está em seu nome (também o fechado), quantos registos fez por tipo, as
  notificações e preferências, os registos de tempo e a auditoria (o que fez e o que lhe fizeram). Fica registada.
- **Anonimização:** só de uma conta desativada e sem trabalho em curso; nome «Antigo colaborador N», email
  `anonimo-<id>@anonimizado.invalid`, password impossível, sem sessões nem pedidos de recuperação, sem responsável
  direto; notificações e preferências apagadas. Irreversível (CHECK na base: anonimizado ⇒ desativado; a API recusa
  alterar). O rasto fica a apontar para a mesma conta, que mostra o nome anónimo.
  - **Fica de fora:** o nome guardado na auditoria no momento de cada ação (`actorName`) e os textos já escritos na
    timeline que incluem o nome (p. ex. «Tempo acertado (Nome)»). A auditoria só se acrescenta; o prazo de
    conservação dela entra no 10c2. Decisão a rever.
- **Sem apagamento** de colaboradores: a anonimização cumpre o mesmo fim sem partir o rasto (as referências de autor
  não se podem apagar sem perder o histórico).

## Fase 10c2: dados pessoais dos clientes e conservação (2026-12-29)
- **Titulares:** contactos e leads (pessoas). As empresas ficam de fora (pessoas coletivas); um empresário em nome
  individual trata-se pelo contacto.
- **Exportar** (só Administrador): um JSON com a ficha, os campos personalizados (também os calculados), os emails
  (com o texto e os nomes dos anexos), as chamadas, a timeline e o que está ligado (id e título), para se reverem à mão
  os textos livres desses registos. Fica na auditoria.
- **Anonimizar** (só Administrador, irreversível):
  - a ficha fica «Contacto anonimizado N» / «Lead anonimizada N», sem email, telefones, cargo, notas nem valores
    personalizados; os calculados recalculam-se. CHECK na base: um anonimizado não tem email nem telefones;
  - **o contacto leva as suas leads** (têm os mesmos dados). Uma lead convertida recusa-se sozinha: anonimiza-se pelo
    contacto;
  - **os emails não se apagam, limpam-se:** fica a linha (data, direção, caixa, ligação e o `messageId`, para a
    sincronização não os trazer de volta), sem remetente, destinatários, assunto, corpo nem anexos (os ficheiros
    apagam-se do MinIO depois da transação; se o MinIO falhar, conta-se e fica no resumo). `EmailMessage.redactedAt`;
  - as chamadas perdem os números e o link da gravação (a gravação em si está na Zadarma, fora do alcance do CRM);
  - a timeline do registo e as notificações que apontam para ele apagam-se;
  - os registos do negócio (negócios, tarefas, encomendas, propostas, contratos, cobranças, equipamentos) ficam
    ligados ao registo anónimo. **Fica de fora:** os textos livres desses registos e os dados fiscais das cobranças
    (vêm do programa de faturação e têm prazo legal próprio). Decisão a rever;
  - depois, a ficha é só de leitura (alterar, campos personalizados, converter, notas novas na timeline) e sai dos
    duplicados.
- **Cada ligação a um contacto ou lead está declarada** (`personal-data/client-references.ts`): um teste lê o modelo do
  Prisma e falha se aparecer uma coluna nova sem decisão.
- **Prazos de conservação** (Configurações › Conservação de dados; por omissão nada se apaga): auditoria (mínimo 365
  dias), conteúdo dos emails (90), links das gravações (30) e leads perdidas sem alterações (30, anonimizadas). A
  tarefa agendada `privacy.retention` corre às 4:00, por lotes, também com os módulos desligados (é uma obrigação, não
  uma funcionalidade). Cada passagem com trabalho fica na auditoria com as contagens.
- **A auditoria deixa de ser estritamente só de acrescentar:** o trigger da E0b continua a recusar UPDATE e DELETE,
  menos o DELETE da conservação, que declara o limite na transação (`set_config` local) e nunca apaga linhas com menos
  de 365 dias (o mínimo está no próprio trigger, não só na aplicação). Sem esta exceção não havia prazo para a
  auditoria, que guarda nomes. Decisão a rever.

## Fase 10d1: férias e ausências — pedidos, aprovação e saldos (2026-12-29)
- **Módulo `ferias`, desligado por omissão.** A página «Férias» é de todos; a configuração e os saldos de todos são da
  nova área **«Férias: gestão»** (`leave`; por omissão Administrador e Backoffice). Decisão a rever: ligar por omissão.
- **Tipos de ausência numa tabela** (as definições dos módulos só têm texto, segredo, lista e sim/não). Cada tipo diz
  se conta dias úteis ou seguidos, se precisa de aprovação, se desconta das férias e se é **reservado** (doença: quem
  vê pela equipa sabe só que a pessoa está ausente). A migração cria cinco (Férias, Falta justificada, Doença,
  Formação, Outra ausência); não se apagam, desativam-se.
- **Os dias contam-se ao pedir e ficam fixos.** Dias úteis = sem sábados, domingos e feriados; meio dia no primeiro
  (só a tarde) ou no último (só a manhã). Mudar um feriado depois não recalcula pedidos já feitos. Decisão a rever.
- **Um pedido não atravessa o ano** (o saldo é por ano): passa-se o ano com dois pedidos. CHECK na base.
- **Um só calendário de feriados** para todos: os nacionais (calculados, com a Páscoa) acrescentam-se por ano com um
  botão; os da empresa (o municipal) à mão. Decisão a rever se houver lojas em concelhos diferentes.
- **Quem decide:** quem está acima na hierarquia (o responsável, o responsável dele...) e o Administrador; nunca o
  próprio. O aviso vai para o responsável direto (ou, sem ele, para os Administradores). **Sem ninguém que decida**
  (o único Administrador), fica logo aprovado. Decisão a rever.
- **A gestão regista por outra pessoa já aprovado** (ex.: uma falta comunicada por telefone), e a pessoa é avisada.
- **O saldo é um livro de movimentos que não se altera** (trigger): o direito do ano (uma vez por pessoa e ano, índice
  único), os acertos (sempre com nota), o gozo ao aprovar e a devolução ao cancelar um aprovado. O saldo é a soma; o
  disponível tira os pendentes que descontam. Pedir e aprovar verificam o disponível (a não ser que a política
  permita ficar negativo); a aprovação volta a ver o saldo, porque entretanto pode ter mudado.
- **Concorrência:** cada escrita fecha a linha da pessoa (`SELECT ... FOR UPDATE`): dois pedidos ao mesmo tempo não
  passam por cima do saldo nem das sobreposições.
- **Cancelar:** quem pediu, enquanto a ausência não começou; a gestão a qualquer altura.
- **Quem vê:** a própria pessoa, quem está acima dela (a mesma equipa dos âmbitos da 10b1) e a gestão; os outros
  recebem 404. Os campos personalizados seguem a mesma regra; escreve-os quem pediu (enquanto está pendente) e a
  gestão — o registo das entidades passou a aceitar uma regra de escrita própria (`canWrite`). A rota dos valores
  continua a pedir a área «Trabalho diário», por isso quem é Leitura apenas pede ausências mas não preenche os campos
  personalizados delas. Decisão a rever.
- **Leitura apenas pede as suas ausências** (é um dado da própria pessoa, como as notificações): o controller está na
  lista dos que escrevem dados próprios.
- **Dados pessoais:** os pedidos e os movimentos entram na exportação do colaborador. Na anonimização ficam (registos
  laborais com prazo legal próprio), ligados ao nome anónimo.
- **Fica para o 10d2:** o calendário da equipa e o limite de ausências em simultâneo, as ausências na agenda e o aviso
  nas assistências, o mapa anual exportável, o transporte dos dias não gozados, os pendentes na saída do colaborador e
  os feriados por local de trabalho.

## Fase 10d2: férias — calendário da equipa, limite, agenda e mapa (2026-12-29)

O 10d2 do quadro inicial dividiu-se em dois: este (calendário e mapa) e o **10d3** (o fecho do ano: transporte e
caducidade dos dias, o primeiro ano de trabalho, os pedidos pendentes na saída do colaborador). **Os feriados por
local de trabalho ficam fora dos dois**: pedem uma entidade «local de trabalho» que ainda não existe. Decisão a rever.

- **Quem vê é a mesma regra do 10d1 em todo o lado** (calendário, agenda, detalhe, mapa): a própria pessoa, quem está
  acima dela e a gestão. Os colegas do mesmo nível não se veem uns aos outros. Decisão a rever: há equipas que
  querem ver as férias dos colegas para combinar. Os tipos reservados (doença) aparecem como «Ausência».
- **Calendário da equipa** (separador «Calendário»): uma linha por pessoa ativa, um mês de cada vez (a API aceita até
  62 dias). As aprovadas a cheio, as pendentes tracejadas, os meios dias em meia célula; fins de semana e feriados
  sombreados. «Eu e a minha equipa» inclui quem lê; «Todos» é da gestão.
- **Limite de ausências em simultâneo** (política, vazio = sem limite): a equipa é quem tem o mesmo responsável
  direto; contam as ausências aprovadas de qualquer tipo, nos dias úteis, das pessoas ativas; meio dia conta como
  ausente. **Verifica-se só ao aprovar um pedido pendente** e impede (400, com o dia e quem já lá está). A doença
  (sem aprovação) e o que a gestão regista por outra pessoa não são travados: são factos, não pedidos — mas contam
  para os pedidos seguintes. As aprovações da mesma equipa esperam em fila (um bloqueio por equipa), para duas
  aprovações ao mesmo tempo não passarem as duas. Decisão a rever: avisar em vez de impedir.
- **O calendário marca os dias acima do limite** (também os que a gestão registou), só entre as pessoas que quem lê vê.
- **No detalhe de um pedido**, os colegas da mesma equipa ausentes (ou com pedido) no mesmo período, que quem lê vê,
  e o limite: quem decide vê o que vai acontecer antes de aprovar.
- **Agenda:** fonte nova «Ausências» (módulo das férias): as aprovadas, uma entrada de dia inteiro por dia do
  período (os fins de semana incluídos), com o nome da pessoa. Filtros por pessoa e «As minhas» / «Da minha equipa»
  aplicam-se; um filtro por tipo de tarefa tira a fonte (como nas leads).
- **Aviso ao marcar trabalho:** no diálogo da tarefa (e das visitas das assistências), se o responsável tem uma
  ausência aprovada no dia da marcação (ou do prazo), aparece um aviso; não impede de gravar. A API que o serve
  (`GET /leave/absent`) responde a qualquer utilizador, mas só com as datas (sem o tipo nem as observações): quem
  marca trabalho tem de saber se a pessoa está ausente, não porquê. Decisão a rever.
- **Mapa anual** (CSV, botão na página): uma linha por ausência aprovada do ano e do separador (as minhas, a minha
  equipa, todas). `;`, UTF-8 com BOM, CRLF, dias com vírgula decimal e datas DD/MM/AAAA, para abrir bem no Excel
  português. Os textos que começam por `=`, `+`, `-` ou `@` levam um apóstrofo (não correm como fórmulas). É o mapa de
  todas as ausências; para o mapa legal das férias filtra-se o tipo no Excel. Decisão a rever.
- **Migração:** `LeavePolicy.maxAbsentPerTeam` (inteiro opcional, CHECK ≥ 1). Sem campos configuráveis novos: o 10d2
  não cria registos novos com campos.

## Fase 10d3: férias — fecho do ano (2026-12-29)
O saldo continua a ser por ano, num livro de movimentos que não se altera (10d1); o fecho do ano só acrescenta
movimentos. Plano em `docs/plano-fase-10-modulos-adicionais.md` (Pacote 10d3).

- **As regras legais ficam na política, não no código.** As fontes discordam do prazo dos dias não gozados (até 30 de
  abril do ano seguinte, ou caducam a 1 de janeiro). Campos novos, com valores por omissão a rever contra o Código do
  Trabalho e o contrato coletivo:
  - máximo de dias transportados (vazio = todos, por omissão; 0 = nenhum);
  - até quando se gozam no ano seguinte (dia e mês; 30 de abril por omissão; vazio = não caducam). O 29 de fevereiro
    não se aceita (não existe em todos os anos);
  - primeiro ano: 2 dias por mês completo, até 20.
- **Fechar o ano** (gestão das férias, separador dos saldos), só para um ano que já acabou em Lisboa:
  - mostra primeiro, por pessoa, o saldo, o que passa, o que caduca e quem fica por fechar;
  - por pessoa, numa transação com a pessoa fechada: «Transporte para AAAA+1» e, acima do máximo, «Caducidade» no ano
    fechado; «Transporte de AAAA» no ano seguinte, com o prazo no próprio movimento (mudar a política depois não muda
    os prazos já lançados);
  - quem tem pedidos pendentes que descontam nesse ano fica por fechar (primeiro decide-se o pedido);
  - fechar outra vez não duplica (o saldo ficou a 0); um acerto feito depois volta a poder passar, sem passar o máximo
    (conta o que já passou);
  - um saldo negativo não se transporta nem se desconta no ano seguinte: fica à vista no ano. Decisão a rever.
  - Fica registado na auditoria («Fecho do ano das férias», com os totais).
- **Os dias transportados gastam-se primeiro:** um gozo que começa até ao prazo (inclusive) come-os antes dos dias do
  ano; os de prazo mais curto primeiro. Não há movimentos de «consumo»: a conta faz-se dos pedidos aprovados.
- **Tarefa agendada nova `leave.expire`** (todos os dias às 4:30, módulo das férias): cada transporte com o prazo
  passado caduca no que ficou por gozar, sem deixar o saldo abaixo de 0. A caducidade aponta para o transporte (índice
  único: nunca caduca duas vezes). Um transporte todo gozado não lança nada e volta a ver-se no dia seguinte (é barato).
- **Ao pedir e ao aprovar**, um pedido que começa depois do prazo não conta com os transportados que caducam antes
  dele (contam os aprovados e os pendentes, pela mesma ordem). A mensagem diz quantos dias caducam e quando; a
  pré-visualização do pedido também.
- **Primeiro ano de trabalho:** data de admissão na pessoa (`User.hiredOn`), preenchida no diálogo «Atribuir os dias»
  (guarda-se mesmo para quem já tinha o direito do ano). O diálogo propõe os dias por mês completo desde a admissão
  até ao fim do ano (o mês da admissão conta se entrar no dia 1), sem passar o máximo; quem entrou depois desse ano,
  0; os outros, os da política. Os dias continuam editáveis. Ficam fora a regra de só gozar ao fim de 6 meses e o
  limite de 30 dias no ano seguinte. Decisão a rever.
- **Saída do colaborador (10c1):** cancela os pedidos pendentes e os aprovados que ainda não começaram (estes
  devolvem os dias), na mesma transação; os que já começaram ficam. A pré-visualização mostra quantos; a auditoria
  guarda a contagem. Sem notificações (a pessoa está a sair).
- **Dados pessoais:** a exportação do colaborador leva a data de admissão; a anonimização mantém-na (registo laboral,
  como os movimentos). A ligação nova entre movimentos não é uma referência a utilizadores.
- **Campos configuráveis:** o 10d3 não cria registos novos com campos; a data de admissão é dos utilizadores, que não
  têm campos configuráveis.
- **Migração:** tipos de movimento `CARRY_OUT`, `CARRY_IN` e `EXPIRE`; colunas `expiresOn` e `sourceId` (índice
  único) nos movimentos; quatro campos na política; `User.hiredOn`. Os CHECKs dos movimentos passam a cobrir os tipos
  novos (sinais, `expiresOn` só nos transportes que entram, `sourceId` só nas caducidades). Como os valores novos de um
  enum não se podem usar na mesma migração, os CHECKs comparam `"kind"::text`.

## Fase 10e1: ponto — registos e correções (2026-12-29)

Plano em `docs/plano-fase-10-modulos-adicionais.md` (pacote 10e1). Segue a decisão M3: sem biometria, localização,
fotografias nem monitorização; a hora é a do servidor; nada se apaga. O prazo de conservação e o desenho final validam-se
com um jurista antes de produção.

- **Módulo `ponto` («Marcação de ponto»), desligado por omissão:** guarda dados pessoais dos colaboradores.
- **Primeira área restrita (`restricted`):** `timeclock` «Ponto: gestão» (ver os registos de todos, decidir e corrigir
  qualquer correção, configurar). Por omissão só o Backoffice. **O Administrador não a tem por omissão** e não entra
  por regra; a sua caixa na matriz das permissões desbloqueia-se e pode dar-se a área (fica na auditoria). Decisão a
  rever. As outras áreas continuam a exigir o Administrador.
- **Registar e pedir correções é de todos os papéis** (incluindo Leitura apenas): são dados da própria pessoa.
- **Os registos nunca se alteram nem se apagam** (trigger na base de dados). Uma correção aprovada cria um registo novo
  (origem «correção») e marca o antigo como substituído; contam só os que nenhuma correção aprovada substituiu.
- **A sequência:** fora → entrada → (pausa ↔ regresso) → saída; nada de dois registos no mesmo minuto; um turno com
  saída não passa da duração máxima (16 h por omissão). O dia de um turno é o dia da entrada em Lisboa.
- **Turno esquecido:** passada a duração máxima, a entrada seguinte (ou a tarefa `timeclock.close-forgotten`, de hora a
  hora) marca uma **saída por registar**, no fim do tempo máximo ou logo a seguir ao último registo. É só uma marca:
  **nunca se inventa uma hora de saída** e o troço não conta tempo até alguém indicar a saída. As pausas e saídas
  recusam-se até lá.
- **Correções:** acrescentar, mudar (ou indicar a saída) e tirar; motivo obrigatório; a hora escreve-se em Lisboa (a
  que não existe na mudança da hora recusa-se; a repetida é a de verão); a sequência que ficaria tem de ser válida, e
  volta a validar-se ao aprovar. A própria pessoa pede até 31 dias para trás (configurável; conta o dia novo e o do
  registo corrigido), nunca para o futuro.
- **Quem decide:** quem está acima na hierarquia e quem tem a área; nunca o próprio. **Não se aprova sozinha** quando
  não há quem decida (ao contrário das férias): fica pendente e a página avisa. Decisão a rever.
- **Corrigir em nome de outra pessoa** (quem decide as correções dela) fica logo aprovado e avisa a pessoa.
- **Quem vê:** cada pessoa o seu; quem tem pessoas abaixo, a equipa; a área, todos. O Administrador vê como qualquer
  outra pessoa. Ver o ponto de outra pessoa fica na auditoria (`timeclock.viewed`), no máximo uma vez por dia por quem
  vê e por pessoa vista.
- **Auditoria:** `timeclock.correction_applied` sempre que uma correção passa a contar (aprovada ou direta).
- **Notificações:** correção pedida (ao responsável direto ativo, senão a quem tem a área), correção decidida ou feita
  em nome da pessoa, saída por registar.
- **Campos configuráveis:** as correções estão no dicionário (motivo e nota da decisão) e têm campos personalizados;
  escreve quem pediu (enquanto pendente) e quem tem a área.
- **Dados pessoais:** a exportação leva os registos e as correções; na anonimização ficam (registo laboral com prazo
  legal próprio), por isso também ficam fora dos prazos de conservação.

## Fase 10e2: ponto — horários e mapa mensal (2026-12-29)

Plano em `docs/plano-fase-10-modulos-adicionais.md` (pacote 10e2).

- **O saldo de horas é uma conta, nunca guardada:** sai dos registos do 10e1 (o registo legal), do horário e das
  ausências. Mudar uma regra muda a conta; os registos ficam.
- **Horários** (área restrita «Ponto: gestão»): fixo (entrada, saída e pausa por dia da semana), flexível (só as horas
  previstas) e isenção de horário (sem previsto nem saldo). A tolerância (0 a 60 minutos, 5 por omissão) faz contar 0
  os desvios pequenos de cada dia, para mais ou para menos, e não marca atraso.
- **Os dias de um horário fixam-se quando é atribuído pela primeira vez:** mudá-los mudaria o saldo passado de todas
  as pessoas. Para mudar, cria-se outro e atribui-se a partir de uma data. O nome, a tolerância e o estado mudam
  sempre. Decisão a rever.
- **Cada pessoa tem um horário a partir de uma data** (o histórico fica). Antes da primeira atribuição não há previsto
  nem saldo. Tirar uma atribuição é possível (enganos) e fica na auditoria, como atribuir.
- **O previsto do dia:** o do horário; 0 num feriado ou numa ausência aprovada de qualquer tipo; metade num meio dia.
  Uma formação fora conta como ausência, não como trabalho (a rever). Os feriados e as ausências só entram com o
  módulo das férias ligado.
- **O saldo** conta só nos dias que já acabaram em Lisboa. Um dia com a saída por registar não tem saldo até ser
  corrigido. Um dia de trabalho sem registos fica «sem registo», com o saldo negativo do previsto. Trabalhar num
  feriado ou num dia de descanso dá saldo positivo.
- **Atraso e saída antecipada** só no horário fixo, num dia inteiro de trabalho; são avisos, não mexem no saldo.
- **Sem banco de horas acumulado** entre meses nem regras de horas extraordinárias: o regime legal pede acordo e regras
  próprias.
- **Ausências reservadas** (como a doença) aparecem como «Ausência» a quem não é a própria pessoa nem tem a gestão das
  férias, como no calendário das férias.
- **Resumo do mês e mapas em CSV:** quem vê o ponto de outras pessoas (a equipa, ou todas com a área) vê o resumo e
  exporta-o. Ler o resumo fica na auditoria uma vez por dia e por mês; cada exportação de dados de outras pessoas fica
  sempre. No CSV o saldo vai em minutos (um número que a folha de cálculo soma).
- **Os horários são configuração** (como os tipos de ausência): fora do dicionário dos campos.
- **Dados pessoais:** as atribuições entram na exportação do colaborador e ficam na anonimização, como os registos.

## Fase 10e3: ponto — quiosque com PIN (2026-12-30)

Plano em `docs/plano-fase-10-modulos-adicionais.md` (pacote 10e3).

- **O que é:** um computador ou tablet partilhado (na loja) onde as suas pessoas registam o ponto com o seu PIN, sem
  iniciar sessão. Segue a decisão M3:
  - sem biometria, sem localização e sem fotografias;
  - a hora é a do servidor;
  - os registos do quiosque são registos como os outros (origem «Quiosque», com o quiosque), que nunca se alteram nem
    se apagam.
- **O dispositivo identifica-se com um código:**
  - são 32 bytes aleatórios, mostrados uma única vez numa ligação de ativação (`/quiosque#codigo=…`);
  - o código vai no fragmento, que o navegador não envia ao servidor;
  - guarda-se só o resumo (SHA-256), sem hash lento: o código tem entropia que chegue;
  - um código novo desliga logo o antigo, e um quiosque desativado deixa de funcionar;
  - o quiosque nunca se apaga, porque os registos apontam para ele.
- **Cada quiosque tem as suas pessoas:** o ecrã partilhado só mostra o nome delas (das que estão ativas e têm PIN), e
  não a lista de todos os colaboradores.
- **Só a própria pessoa define o PIN,** com a password da conta. A gestão do ponto vê o estado, desbloqueia e tira, mas
  nunca define nem vê o PIN: se o soubesse, podia registar por essa pessoa.
- **O formato do PIN:** de 4 a 8 algarismos, sem serem todos iguais nem uma sequência.
- **As tentativas erradas:**
  - à 5.ª seguida, o PIN fica bloqueado 15 minutos;
  - à 10.ª, fica bloqueado até a pessoa definir outro ou a gestão o desbloquear;
  - um PIN certo põe as tentativas a zero;
  - os números ficam no código e não na política. Decisão a rever.
- **As tentativas contam-se uma de cada vez:** a linha do PIN fecha-se antes de comparar. Doze tentativas ao mesmo tempo
  param nas 5.
- **Também há um limite por endereço:** 30 pedidos por minuto a identificar e a registar.
- **Os avisos e a auditoria:**
  - cada bloqueio fica na auditoria (sem autor, com o quiosque e o endereço) e avisa a pessoa;
  - o bloqueio até desbloquear também avisa a gestão do ponto.
  - A notificação nova segue a regra da 10a: chega na aplicação, e por email só se a pessoa o ligar.
- **O ecrã mostra só o mínimo:** o estado de hoje e os botões do que se pode registar a seguir, com as mesmas regras do
  10e1 (incluindo o turno esquecido).
  - O PIN não se guarda: vai em cada pedido.
  - Sem nada a acontecer, o ecrã volta à lista ao fim de 30 segundos.
- **Os quiosques e os PIN são configuração:** ficam fora do dicionário dos campos.
- **Dados pessoais:**
  - a exportação do colaborador leva o estado do PIN (nunca o resumo), os quiosques onde está e o quiosque de cada
    registo;
  - a anonimização apaga o PIN e tira a pessoa dos quiosques.

## Fase 10f1: chat — conversas e mensagens (2026-12-30)

Plano em `docs/plano-fase-10-modulos-adicionais.md` (pacote 10f1).

- **O que é:** o chat interno (módulo `chat`, desligado por omissão), com três tipos de conversa:
  - canais públicos, que qualquer pessoa encontra e onde entra;
  - canais privados, onde só se entra a convite;
  - mensagens diretas, entre 2 e 8 pessoas.
- **Ninguém lê uma conversa de que não é membro, nem o Administrador (decisão M5).**
  - Nos canais públicos, a área «Chat: moderação» (o Administrador por omissão; não é restrita) edita o canal, arquiva-o e
    apaga mensagens, ficando na auditoria.
  - Os canais privados e as mensagens diretas não têm moderação: só os membros os veem.
- **Todos os papéis conversam,** incluindo «Leitura apenas»: escrever no chat não altera dados do CRM.
- **As mensagens diretas:**
  - identificam-se pelas pessoas (os ids por ordem), por isso as mesmas pessoas abrem sempre a mesma conversa;
  - não têm nome, gestão, saída nem arquivo.
- **Os canais:**
  - quem cria um canal gere-o; ao sair a última pessoa que o gere, passa a gerir o membro mais antigo;
  - sem ninguém, o canal arquiva-se;
  - um canal arquivado fica só de leitura e não se apaga (os nomes são únicos, também entre os arquivados).
- **As mensagens:**
  - até 4000 caracteres, com o texto tal como foi escrito (só se tiram os espaços das pontas);
  - quem escreveu edita e apaga as suas; apagar deixa «Mensagem apagada» no lugar (o texto deixa de se guardar);
  - cada envio tem um identificador escolhido por quem envia, e repeti-lo não duplica a mensagem.
- **A ordem e as não lidas:**
  - cada mensagem tem um número sequencial;
  - enviar fecha a linha da conversa, para os números de uma conversa nunca saírem fora de ordem;
  - cada membro guarda a última que leu: as não lidas são as dos outros depois dessa;
  - enviar marca como lido até à própria mensagem;
  - a marca nunca anda para trás.
- **O tempo real:**
  - o servidor avisa só os membros de cada conversa (na sala de cada pessoa), sem o conteúdo, e o navegador pede-o;
  - o chat fica fora do aviso geral das alterações, que ia para toda a gente.
- **Os canais entram no dicionário dos campos** (nome e descrição) e aceitam campos personalizados.
  - Leem-nos os que veem o canal; escrevem-nos quem o gere e, nos públicos, a moderação.
  - As mensagens não entram, porque são texto livre de cada pessoa.
- **Sem notificações no 10f1:** as menções e os avisos ficam para o 10f2. Decisão a rever.
- **Dados pessoais:**
  - a exportação leva as conversas da pessoa e as suas mensagens;
  - a anonimização tira a pessoa das conversas (com a passagem da gestão);
  - as mensagens ficam, com o nome anónimo, porque fazem parte das conversas dos outros.
- **A moldura da aplicação passa a ter a altura do ecrã** (mudança fora do chat, feita por causa dele):
  - o menu lateral desloca-se por dentro e fica sempre à vista;
  - cada página desloca-se na área principal, e não na janela;
  - o chat ocupa o ecrã inteiro, com a caixa de escrever sempre à vista;
  - as duas páginas que voltavam ao topo pela janela (duplicados e importação) passam a usar `scrollToTop()`.

## Fase 10f2: chat — anexos, menções e ligação ao CRM (2026-12-30)

Plano em `docs/plano-fase-10-modulos-adicionais.md` (pacote 10f2).

- **Os anexos carregam-se antes de enviar** (um pedido por ficheiro) e entram na mensagem pelos ids.
  - O envio repetido (o mesmo identificador) não volta a carregar nada.
  - Um anexo só entra numa mensagem de quem o carregou, na mesma conversa, e uma vez (verificado com a conversa
    fechada, como o resto do envio).
  - Até 25 MB por ficheiro e 10 por mensagem; uma mensagem com anexos pode não ter texto.
  - Os que ficam por enviar apagam-se ao fim de 24 horas (tarefa agendada «Limpeza dos anexos do chat», de hora a hora).
- **Descarregar é só para os membros da conversa,** como ler (decisão M5: nem o Administrador nem a moderação).
  - O link é assinado pelo MinIO, vale 5 minutos e força a descarga (o ficheiro nunca abre como página).
  - As imagens PNG, JPEG, GIF e WebP têm miniatura; o SVG não (pode levar código).
- **Os ficheiros ficam no bucket do MinIO que já existe,** com o prefixo `chat/<conversa>/`. Apagar a mensagem (também
  pela moderação) apaga os anexos, da base e do MinIO.
- **As menções escolhem-se com `@`** entre os membros da conversa. O servidor só guarda as das pessoas que:
  - estão na conversa;
  - não são quem escreve;
  - têm `@Nome` no texto.
  - **Mencionar quem não está na conversa não avisa ninguém,** mesmo num canal público. Decisão a rever.
- **Duas notificações novas,** na aplicação por omissão e sem email: «Menções no chat» e «Mensagens diretas».
  - A da direta só avisa a primeira por ler; enquanto houver por ler, as seguintes não avisam outra vez.
  - Nenhuma leva o texto da mensagem: o conteúdo fica no chat, não sai por email e o prazo de conservação (10f3) não
    tem cópias para apagar.
  - Ler a conversa até ao fim marca-as como lidas.
- **Um canal pode ficar ligado a uma empresa ou a um negócio** (um só registo; as diretas não se ligam).
  - Liga quem cria ou gere o canal, e tem de ver o registo (os negócios seguem o âmbito de leitura).
  - Quem está no canal e não vê o negócio só sabe que há um negócio ligado.
  - O cartão «Conversas» nas fichas da empresa e do negócio mostra os canais ligados que a pessoa encontra: os públicos
    e os privados onde está.
  - Apagar o registo desliga os canais.
  - **No diálogo do canal escolhe-se a empresa;** o negócio liga-se a partir do cartão na sua ficha (não há uma
    pesquisa geral de negócios). Decisão a rever.
- **Juntar empresas duplicadas leva os canais ligados** para a empresa que fica, e o resumo conta-os (também os
  privados, só pelo número).
- **O tempo real do chat continua só para os membros:** juntar duplicados não avisa o chat (iria para toda a gente).
- **Dados pessoais:**
  - a exportação leva os anexos enviados (nome, tipo, tamanho e data);
  - a anonimização apaga as menções da pessoa;
  - os anexos ficam, como as mensagens, e o `@Nome` escrito pelos outros fica no texto deles.

## Fase 10f3: chat — presença, «a escrever…» e conservação (2026-12-30)

- **Um espaço de nomes próprio, `/rt`, para os eventos com dados** (§3.6). O canal atual continua sem levar dados
  (só «mudou alguma coisa»). No `/rt` o browser pede para entrar numa sala e o dono da sala decide: o chat regista
  `chat:<id>` (só membros) e `presence`. A autenticação é a mesma (token, origem, utilizador ativo), num só sítio
  (`socket-auth.ts`), partilhado pelos dois canais.
- **A autorização acompanha as mudanças sem cache nenhuma:** sair ou ser tirado de um canal tira logo as ligações da
  pessoa da sala; desativar um utilizador fecha também as ligações do `/rt`; com o módulo desligado as salas do chat
  recusam entradas e o servidor não envia nada para lá (a verificação faz-se em cada envio, sem ter de expulsar
  ninguém).
- **Presença em memória, sem «visto pela última vez»:** ligado (algum separador em uso nos últimos 5 min), ausente
  (todos parados ou escondidos há 5 min) ou desligado. Nada vai para a base de dados, por isso não entra nos dados
  pessoais. Um só backend; mais de um exige o adaptador Redis.
- **A presença de todos os colaboradores chega a quem usa o chat.** Não há opção para a esconder (decisão a rever:
  algumas equipas preferem poder aparecer como desligadas).
- **A ligação ao `/rt` abre-se em qualquer página, não só no chat:** senão «ligado» quereria dizer «com o chat
  aberto». Para isso os módulos do frontend ganharam uma contribuição «em segundo plano» (um componente sem nada à
  vista, montado com o módulo ativo).
- **«A escrever…» leva o nome de quem escreve** (lido ao ligar), para o browser não ter de procurar a pessoa na lista
  dos membros. O servidor só aceita o aviso de quem entrou na sala, no máximo um «estou a escrever» por segundo; o
  browser manda um a cada 3 s e quem recebe esconde-o 6 s depois do último.
- **Conservação das mensagens do chat:** categoria nova «Mensagens do chat» (mínimo 30 dias, vazia por omissão). Apaga
  as mensagens de vez, com os anexos (também no MinIO) e as menções; as conversas ficam. A categoria só aparece na
  página com o módulo ligado, mas um prazo já definido aplica-se sempre (as mensagens continuam guardadas com o módulo
  desligado).

## Fase 10g1: mapas — moradas no mapa (2026-12-31)

- **Módulo `mapas`, desligado por omissão, e «Só à mão» como fornecedor por omissão:** ligar o módulo não faz sair
  nenhuma morada da rede. O Nominatim público é para testes (a descrição diz que as moradas vão para a OSM
  Foundation); em produção, o próprio (M4). Com «Só à mão», as posições põem-se arrastando um marcador.
- **O ritmo do Nominatim público segue a política da OSM Foundation** (lida a 2026-12-31):
  - 4 pedidos por passagem de minuto a minuto, porque os pedidos periódicos contam como geocodificação em massa;
  - 1 s entre quaisquer dois pedidos, num só caminho partilhado pela fila e pelo «Localizar agora»;
  - uma identificação própria no `User-Agent`;
  - um 429 ou 403 para a passagem.
- **A mesma pesquisa nunca vai duas vezes ao fornecedor:**
  - o resultado fica guardado por empresa, com a chave da morada (`maps_address_key`: a morada, o código postal, a
    localidade e o país, sem maiúsculas nem espaços a mais);
  - outra empresa com a mesma chave copia-o, «não encontrada» incluída;
  - uma «não encontrada» só volta a ser pedida se a morada mudar ou alguém pedir «Localizar outra vez».
- **Só vai a morada:** nunca o nome da empresa. Sem resultado com a morada completa, tenta só com o código postal e a
  localidade; a precisão diz qual foi («Porta», «Rua», «Código postal», «Localidade», «Região»).
- **Uma tabela do módulo (`MapLocation`), não colunas na empresa:** o módulo não altera as tabelas do núcleo, e as
  posições apagam-se com a empresa.
- **A fila descobre as moradas mudadas por SQL**, comparando a chave guardada com a da empresa, em vez de o serviço
  das empresas avisar o módulo. O núcleo não sabe nada dos mapas, e uma morada mudada por qualquer caminho
  (importação, API, junção) é apanhada no minuto seguinte.
- **Uma morada mudada tira a posição, mesmo a posta à mão:** era a posição da morada antiga. Decisão a rever:
  - uma gralha corrigida na morada obriga a voltar a posicionar à mão;
  - só espaços e maiúsculas não contam como mudança.
- **Juntar empresas duplicadas:** a que fica guarda a sua posição; as das outras apagam-se com elas (não passam,
  porque só há uma por empresa). Se a morada escolhida for a de outra, a fila volta a localizá-la.
- **Agrupamento no servidor, por quadrículas de uns 64 píxeis** do zoom pedido:
  - a resposta tem limite (1000 quadrículas), seja qual for o número de empresas;
  - não é preciso o plug-in de agrupamento do Leaflet;
  - acima do zoom 17, cada empresa é um ponto.
- **A posição não entra no dicionário dos campos:** não é escrita num formulário (vem do fornecedor ou do arrastar),
  como a coluna de pesquisa. A morada, de onde vem, já tem as suas regras. Decisão a rever.
- **Permissões:**
  - ver o mapa é de todos os papéis (as empresas não têm âmbitos);
  - corrigir e pedir a localização é da área «Empresas».
- **Os mosaicos são do navegador:**
  - o servidor não lhes toca;
  - a atribuição «© OpenStreetMap» é fixa, porque os mosaicos auto-alojados também vêm dos dados da OSM;
  - o texto das definições junta-se a ela como texto, nunca como HTML.
- **O Leaflet só se carrega com o mapa** (a página e o cartão da ficha): o resto da aplicação não fica mais pesado.
- **«Perto de mim»** usa a posição do navegador só para centrar o mapa. Não vai ao servidor, e só aparece onde o
  navegador a dá (HTTPS ou localhost).
- **O mapa junta os marcadores que se sobrepõem** (a menos de 40 píxeis), por cima do agrupamento do servidor: as
  quadrículas são fixas e duas vizinhas podiam ficar quase no mesmo sítio, com o número à vista errado.
- **«Localizar outra vez» pede confirmação** quando a posição foi posta à mão.
- **Fica para o 10g2:** a rota do dia (as visitas por ordem, a distância e a duração, a ligação para a navegação).

## Auditoria: ws 8.23.4 pelo override (2026-12-31)

- A auditoria (`pnpm audit --prod --audit-level=high`) passou a dar quatro avisos altos no `ws` 8.23.1, todos de
  negação de serviço (memória retida, erro ao ler uma trama, descompressão sem limite, ciclo de eventos bloqueado),
  corrigidos na 8.23.2 e na 8.23.4. Entra pelo Socket.io do backend (`@nestjs/platform-socket.io › socket.io ›
  engine.io`) e pelo `socket.io-client` (`engine.io-client`).
- O `pnpm-workspace.yaml` já forçava o `ws` (`>=8.23.0 <9`, do endurecimento): o mínimo sobe para **8.23.4**, sem
  mexer nas versões do Socket.io nem do NestJS. A 8.23.4 tem 13 dias, por isso passa pela regra do
  `minimumReleaseAge`.
- Ficam as 5 moderadas que já havia.

## Fase 10g2: mapas — rota do dia (2027-01-01)

- **A rota são as tarefas do dia de uma pessoa, juntas por empresa:**
  - por omissão as visitas e as assistências (as assistências só com o módulo delas ligado), no fuso do browser;
  - a paragem é a posição da empresa que o 10g1 guardou; as tarefas sem empresa ou de empresas sem posição ficam
    listadas à parte;
  - as concluídas entram, marcadas «Feita», porque a rota é o dia inteiro e não só o que falta. Decisão a rever.
- **No máximo 25 paragens:** as seguintes, pela hora, ficam de fora com um aviso. O cálculo da ordem mais curta fica
  instantâneo e as ligações do Google Maps ficam em poucas partes.
- **A ordem mais curta calcula-se do nosso lado:** vizinho mais próximo e 2-opt sobre a matriz de durações do OSRM
  (`table`), ou sobre as distâncias em linha reta sem fornecedor. O serviço `trip` do OSRM não serve, porque numa rota
  aberta obriga a fixar o fim.
- **O OSRM recebe só coordenadas**, nunca moradas nem nomes.
  - O público fica ao ritmo da política (1 pedido por segundo), com o `User-Agent` do OpenCRM.
  - As respostas ficam 10 minutos em memória, para não repetir a mesma pergunta.
  - Se o OSRM falhar, a rota fica em linha reta, com aviso. A linha reta não mostra duração, para não inventar uma
    velocidade.
- **A partida:**
  - a sede nas definições (`latitude, longitude`), por omissão quando existe;
  - a posição do browser, que vai no pedido e não se guarda;
  - ou a primeira paragem.
- **Permissões:** ver a rota de outra pessoa segue o âmbito das tarefas, porque a rota mostra as tarefas dela.
- **O aviso de ausência** segue as regras das férias: só o vê quem vê as ausências dessa pessoa, e o tipo sensível
  esconde-se a quem não é a própria nem a gestão.
- **Navegação:** ligações do Google Maps sem chave, partidas em troços de 9 paragens intermédias. Nos browsers dos
  telemóveis o Google aceita só 3; a aplicação do Google Maps, que é o que normalmente abre, aceita as 9. O Waze fica de
  fora porque só aceita um destino.
- **Sem migração:** as definições novas (o fornecedor das rotas, o OSRM próprio e a sede) ficam nas do módulo.

## Fase 10h1: atendimento — pedidos por email (2027-01-01)

- **Um pedido é um item de trabalho do tipo de sistema `PEDIDO`**, com a conversa numa tabela à parte
  (`ServiceRequest` e `ServiceRequestMessage`).
  - Herda das tarefas o responsável, a prioridade, o estado, o contacto e a empresa, o âmbito de leitura (10b2), as
    regras dos campos, os campos personalizados, as automações, a agenda e as notificações.
  - Por isso o estado, o responsável, a prioridade e o cliente mudam-se pela API das tarefas, e não por rotas novas.
  - O tipo é fechado: só o atendimento o cria, não muda de tipo nem uma tarefa passa a ele, não tem passos e não se
    repete. Um pedido sem canal nem cliente não faria sentido.
- **O texto dos emails não se copia para a conversa:** a mensagem aponta para o email. A conservação e a anonimização
  dos emails (10c2) valem assim também para o atendimento, sem uma segunda cópia a esquecer.
- **As respostas do cliente juntam-se antes das regras:**
  - pelos cabeçalhos (`In-Reply-To`/`References` a apontar para qualquer email da conversa, nosso ou dele);
  - ou pela marca `[AT-0001]` no assunto, mas só quando o remetente é o cliente do pedido. Sem esta condição,
    qualquer pessoa que soubesse o número entrava na conversa de outra;
  - uma resposta a um pedido resolvido reabre-o; num pedido fechado só se junta (o fechado é lixo).
  - Com o módulo desligado, as respostas seguem o caminho da entrada por email (nota na timeline do pedido).
- **Responder envia primeiro e grava depois.** Se o SMTP falhar, responde `502` «O email não saiu: …» e nada fica
  gravado, para a conversa nunca mostrar uma resposta que o cliente não recebeu. Se o envio correu bem mas o estado não
  pode mudar (por exemplo, uma checklist obrigatória em «Enviar e resolver»), a resposta fica e volta um aviso; o
  pedido passa pelo menos a «Em curso», como numa resposta simples.
- **A resposta sai da caixa por onde o pedido entrou** (ou da primeira, se essa já não existir), com `Re: <assunto>
  [AT-0001]` e os cabeçalhos da conversa, para o cliente a ver no mesmo fio.
- **Converter em assistência** cria-a pelo serviço das assistências (com as regras e o SLA de sempre), com o texto do
  primeiro email como problema reportado, e só uma vez por pedido. Dois cliques ao mesmo tempo param num bloqueio em
  memória (`409`): chega com um só backend, como hoje. **Decisão a rever** se o backend passar a ter várias instâncias.
- **Ainda não há pedidos «por atribuir»:** o item de trabalho exige responsável, por isso o pedido fica com o da regra.
  A fila por atribuir e a atribuição rotativa ficam para o 10h3.
- **Permissões:** ver um pedido é ver a tarefa; responder, anotar e converter são da área «Trabalho diário»
  (`dailyWork`), a mesma das tarefas. A leitura apenas lê.
- **Notificação nova «Respostas nos meus pedidos de atendimento»** (só na aplicação, por omissão), com o número e o
  remetente, sem o texto do email.
- **Anonimizar um contacto** apaga o nome e o endereço do cliente nos pedidos dele e limpa os emails da conversa,
  também os que chegaram antes de o pedido estar ligado ao contacto. Sem endereço, o pedido já não se responde.
- **O módulo depende da entrada por email** (as regras são a porta de entrada) e fica desligado por omissão.

## Fase 10h2: atendimento — outros canais (2027-01-01)

- **O contrato `ChannelProvider` fixa-se agora, pela regra de dois (email e WhatsApp).**
  - Cada canal sabe enviar (`send`) e o que fazer depois de gravada a resposta (`afterSave`); o serviço do atendimento
    só fala com o contrato.
  - O email é o código do 10h1, sem mudar o comportamento.
  - Uma suite de conformidade corre os dois contra serviços falsos. A regra é a da base de dados: cada mensagem tem um
    email ou um texto.
- **O canal por onde o pedido entrou não é o canal por onde se responde.**
  - Um pedido de WhatsApp responde-se por WhatsApp; os outros, por email, se se souber o email do cliente.
  - Sem nenhum dos dois (uma chamada perdida, um pedido ao balcão sem email), o pedido só tem notas: liga-se ao cliente
    e deixa-se nota. Responder dá `400` com a razão.
  - `customerAddress` é o endereço do canal de resposta; a coluna nova `customerPhone` guarda o telefone e entra na
    pesquisa.
- **O CRM não fala com o WAHA: o n8n passa as mensagens nos dois sentidos, pela API pública.**
  - Entrar: `POST /api/v1/whatsapp/messages`, idempotente pelo id da mensagem.
  - Sair: responder põe a mensagem na fila e dispara o webhook `service_request.whatsapp_reply`, só com os ids (o texto
    lê-se na API com a chave, como manda a E0). O n8n envia e confirma o resultado.
  - Há também uma lista das que estão por enviar, para quem prefira ir buscá-las.
  - Assim o CRM não guarda credenciais do WAHA e a ligação ao WhatsApp continua onde já está.
- **Ao contrário do email, a falha do WhatsApp chega depois.** A resposta fica gravada «a enviar», e um «não saiu»
  chega mais tarde, com a razão e «Tentar outra vez».
  - Não se pode fazer como no email (`502` e nada gravado) porque o envio não é feito pelo CRM.
  - O pedido passa a «à espera do cliente» logo ao responder.
  - Os resultados: um repetido não muda nada, «enviada» depois de «não saiu» conta (o envio atrasado), e nada volta
    atrás de «enviada».
- **Uma mensagem de WhatsApp junta-se ao pedido mais recente do número** se estiver em aberto, ou resolvido há menos de
  7 dias (e então reabre). Senão abre um pedido novo.
  - O WhatsApp não tem fios de conversa como o email: sem este corte, uma mensagem de meses depois reabria um assunto
    antigo.
  - O fechado (lixo) nunca recebe mensagens novas.
- **Dois âmbitos novos e separados:** `service-requests:write` (o formulário) e `whatsapp:relay` (o n8n). A chave do
  formulário do site não entra nas conversas nem lê as respostas a enviar.
- **Os pedidos que entram pela API ficam para quem criou a chave**, como as leads («uma chave não é uma pessoa»). As
  chamadas perdidas ficam para o responsável escolhido nas definições do atendimento. A fila por atribuir continua
  para o 10h3.
- **As definições das extensões ganham o tipo `user`:** um seletor de utilizadores, validado contra os utilizadores
  ativos ao gravar. Um responsável desativado depois disso não recebe pedidos: a sincronização conta-os como «sem
  pedido».
- **A chamada perdida** é uma chamada recebida que não foi atendida, com número.
  - Só cria pedidos com a opção ligada e um responsável ativo.
  - Junta-se ao pedido de telefone em aberto do mesmo número; um resolvido não reabre, abre-se outro.
  - Falhar um pedido nunca para a sincronização das chamadas.
- **As mensagens sem email guardam o texto na conversa** (não há email de onde o ler).
  - Para isso: o id externo (único por canal), o estado de envio e a data em que o texto se apagou.
  - Anonimizar o contacto apaga-o, com o telefone e o endereço do cliente. Uma resposta por enviar passa a «não saiu».
  - A exportação do contacto inclui-as.
  - Há um prazo de conservação próprio, «Mensagens do atendimento» (mínimo 90 dias, só com o módulo ligado). Os
    emails seguem o prazo dos emails, e as notas internas ficam, como no 10h1.
- **O pedido à mão** (telefone, balcão) é registado por quem atende, com o que o cliente pediu como primeira mensagem
  (marcada com quem a registou). Sem contacto nem empresa escolhidos, o CRM procura-os pelo email ou pelo telefone, como
  nas entradas pela API.
- **Fora, de propósito:** anexos e fotografias do WhatsApp, juntar pedidos de canais diferentes do mesmo cliente, e o
  CRM a falar diretamente com o WAHA.

## Fase 10h3: atendimento — fila e prazos (2027-01-02)

- **O 10h3 previsto divide-se em dois:** a fila e os prazos (este pacote) e as métricas com as conversões (10h4). Cada
  metade já é um pacote inteiro.
- **«Por atribuir» é uma marca no pedido (`queuedAt`), não um responsável vazio.**
  - O item de trabalho tem sempre responsável. Enquanto ninguém pega, fica com quem o recebeu, como no 10h2.
  - Assim as tarefas, o calendário, as automações e os âmbitos continuam a funcionar sem casos especiais.
- **Sai da fila por qualquer caminho que atribua ou feche o pedido:**
  - «Ficar com ele», mudar o responsável por qualquer via (mesmo para a mesma pessoa), responder ao cliente, fechar;
  - as notas internas e as outras mudanças de estado não contam;
  - trata-se num gancho de escrita das tarefas, para valer também nas tarefas e nas automações.
- **Responder a um pedido por atribuir fica com ele**, mas a resposta sai sempre primeiro. Se outra pessoa pegou entretanto,
  ou a atribuição falhar, a resposta já saiu e o aviso diz com quem ficou o pedido (não há erro depois de enviar).
- **Os pedidos por atribuir veem-se sempre**, seja qual for o âmbito das tarefas (como as leads por atribuir). Quem os vê
  pode abri-los, responder, deixar notas e ficar com eles.
- **A rotativa dá o pedido a quem está há mais tempo sem receber um.**
  - Quem nunca recebeu vem primeiro; depois o nome.
  - Salta quem está desativado e quem tem uma ausência aprovada para hoje (só com o módulo das férias ligado).
  - Um trinco na base de dados impede que dois pedidos ao mesmo tempo vão para a mesma pessoa por engano.
  - Sem ninguém disponível, fica para quem o recebe.
  - Só os pedidos que entram sozinhos contam: o pedido à mão tem o responsável do diálogo, e uma mensagem que se junta a
    um pedido que já existe não muda nada.
- **Os prazos reutilizam as políticas de SLA do 9c** (regra de dois: assistências e pedidos).
  - `SlaPolicy.forRequests` marca a política dos pedidos: no máximo uma, ativa, como a geral.
  - Resposta = sair de «Novo»; resolução = fechar. Reabrir volta a contar com o mesmo prazo.
  - O módulo «SLA» continua a depender das assistências: não se separa para um caso que ainda ninguém pediu.
- **Os gatilhos «SLA em risco» e «SLA falhado» valem para os pedidos, mas a regra do sistema «Avisar SLA falhado» fica
  só nas assistências.**
  - Ganha a condição do tipo, para quem já usa o atendimento não começar a receber tarefas novas sem o pedir.
  - A migração só mexe na regra se ainda estiver como veio (sem condições): uma regra já editada fica como está.
- **O número no menu soma os meus à espera de nós e os por atribuir**, sem contar duas vezes: um pedido meu por atribuir
  conta só nos por atribuir.
- **As cores das etiquetas são as dos tipos de tarefa:** a mesma lista fechada no backend e no frontend, sem CSS na base de
  dados.
- **Fora, de propósito:** parar o relógio à espera do cliente, políticas por canal, várias equipas ou filas, regras de
  atribuição por canal ou por etiqueta, e etiquetas postas pelas regras ou pelas automações.

## Fase 10h4: atendimento — métricas e conversões (2027-01-02)

- **Os indicadores contam o que quem lê vê na caixa:** os pedidos dos responsáveis do seu âmbito e os por atribuir. O
  filtro da pessoa escolhe dentro disso (pelo responsável atual, não por quem respondeu).
- **A primeira resposta é a primeira resposta escrita ao cliente** (`firstResponseAt`), nos pedidos respondidos no
  período. Os prazos de resposta continuam a medir a saída de «Novo» (`respondedAt`, como no 10h3): são duas coisas
  diferentes e mostram-se separadas.
- **Os números «agora»** (em aberto, à espera, por atribuir, em risco e em atraso) não dependem do período; os restantes
  contam pela data em que aconteceram (entrada, resolução, primeira resposta, criação do que se converteu).
- **A média e a mediana vêm lado a lado:** um pedido esquecido durante semanas estraga a média; a mediana diz o normal.
- **As peças comuns das páginas de indicadores** (o período, os números, as barras) passam a um componente partilhado,
  usado pelas assistências e pelo atendimento.
- **Converter em lead e em encomenda são endpoints próprios**, como a assistência: cada um com a sua permissão (quem
  escreve nas leads, nas encomendas) além da escrita no trabalho do dia, que o pedido também muda (a nota, resolver).
- **A lead e a encomenda criam-se pelos serviços de sempre:** as regras dos campos, as automações («Primeiro contacto da
  lead») e os webhooks (`lead.created`, `order.created`) valem sem nada de especial. Uma regra que recuse o valor recusa a
  conversão, sem deixar nada a meio.
- **Os dados da lead:** o tipo segue o modo das leads (em «os dois», empresa se o pedido tem empresa); o email é o do
  pedido quando se responde por email, senão o do contacto; o telefone é o do pedido, senão o do contacto; a origem é
  «Atendimento»; as observações levam o código, o título e o que o cliente escreveu primeiro.
- **A encomenda precisa de cliente:** um pedido sem empresa nem contacto não se converte (a razão diz o que falta). Fica
  um rascunho sem linhas; as linhas põem-se na encomenda.
- **O responsável do que se cria:** o escolhido (um utilizador ativo); sem escolha, o do pedido se ainda está ativo,
  senão quem converte.
- **Uma de cada por pedido, e apagar desliga:** um pedido pode ter uma assistência, uma lead e uma encomenda. Apagar a
  lead ou o rascunho deixa o pedido converter-se outra vez.
- **Uma lead pode vir de vários pedidos:** juntar leads duplicadas passa os pedidos para a lead que fica (a ligação é do
  pedido, por isso continua a haver no máximo uma lead por pedido). A encomenda e a assistência continuam únicas.
- **Dados pessoais:** a exportação dos dados de uma lead lista os pedidos de onde veio, para se reverem à mão, como as
  tarefas; anonimizar a lead não mexe nos pedidos (o cliente do pedido segue o contacto e o prazo de conservação, como
  no 10h1).
- **As leads não têm página própria:** a ligação do pedido leva à lista das leads, com o nome da lead.
- **Fora, de propósito:** gráficos ao longo do tempo, exportar os indicadores, e converter em proposta ou em negócio.
