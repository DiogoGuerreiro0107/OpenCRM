# OpenCRM

CRM interno inspirado no Bitrix24, para uso na rede local da Globaltoner. Ver [CLAUDE.md](./CLAUDE.md) para a visão geral do projeto, stack, roadmap e decisões de arquitetura.

> **Nota:** este projeto foi desenvolvido em regime de *vibe coding* com o [Claude Code](https://claude.com/claude-code) (modelo Claude Sonnet 5).

## Arranque rápido (desenvolvimento)

Pré-requisitos: Node.js 20+, pnpm, Docker + Docker Compose.

```bash
pnpm install
pnpm dev
```

O comando `pnpm dev`:
1. Cria os ficheiros `.env` (raiz, `apps/backend`, `apps/frontend`, `apps/email-worker`) a partir dos `.env.example` correspondentes, se ainda não existirem
2. Arranca o PostgreSQL e o MinIO via Docker Compose e espera que fiquem saudáveis (`docker compose up -d --wait postgres minio`)
3. Aplica migrações Prisma pendentes (`prisma migrate deploy`)
4. Arranca o backend (`http://localhost:3000`), o frontend (`http://localhost:5173`) e o `email-worker` em paralelo, com logs prefixados `[backend]`/`[frontend]`/`[email-worker]`

Outros comandos úteis:

```bash
pnpm dev:setup        # só os passos 1-3 acima, sem arrancar os servidores
pnpm dev:backend      # só o backend
pnpm dev:frontend     # só o frontend
pnpm dev:email-worker # só o email-worker
pnpm stop             # pára os containers do PostgreSQL e do MinIO
```

Para criar uma nova migração depois de alterar `apps/backend/prisma/schema.prisma`, corre `npx prisma migrate dev --name <nome>` dentro de `apps/backend` (o `pnpm dev` só aplica migrações já criadas, não gera novas).

Há quatro ficheiros `.env`: o da raiz alimenta o `docker-compose.yml`; os de `apps/backend`, `apps/frontend` e `apps/email-worker` são usados quando esses serviços correm localmente via `pnpm` (o Prisma, o Vite e o worker carregam automaticamente o `.env` da própria pasta). **Nota:** valores com `#`, espaços ou aspas devem ser postos entre aspas no `.env` (ex.: `EMAIL_PASSWORD="a#b"`) — sem aspas, o `dotenv` trata `#` como início de comentário e trunca o valor.

O `email-worker` precisa de uma conta de email configurada (`EMAIL_ADDRESS`, `EMAIL_PASSWORD`, `IMAP_HOST`, etc., em `apps/backend/.env` e `apps/email-worker/.env`) para sincronizar mensagens — sem isso, o `pnpm --filter backend prisma:seed` não cria nenhum `EmailAccount` e a caixa de entrada fica vazia.

Utilizador inicial criado pelo seed: `admin@globaltoner.local` / `admin123` (papel `ADMINISTRADOR`). Corre `pnpm --filter backend prisma:seed` depois do primeiro `pnpm dev` para o criar. Os restantes utilizadores criam-se na própria aplicação, em **Configurações > Utilizadores** (só o Administrador): criar, mudar o papel, desativar e definir uma nova password. Cada utilizador pode alterar a sua password no botão "Alterar password" do menu lateral.

## Estrutura

```
apps/
  backend/         NestJS API (auth JWT+refresh, RBAC por papel, Prisma, Socket.io)
                    módulos: users, companies, contacts, timeline, pipelines, deals, tasks, email, email-templates, leads, custom-fields, webhooks, automations, dashboard, zadarma, realtime, integrations (só contratos)
                    testes: unitários em src/**/*.spec.ts, e2e (Postgres real) em test/
  frontend/        React + Vite + Tailwind + shadcn/ui
                    páginas: login, dashboard, leads, empresas, contactos, funis (kanban), tarefas (lista + calendário), email, configurações (incl. utilizadores)
  email-worker/    Sincronização IMAP (imapflow + mailparser), fala com o backend por HTTP
packages/
  shared-types/    Tipos TypeScript partilhados
scripts/
  dev-setup.mjs    Usado por 'pnpm dev' — ver secção de arranque rápido
  backup/          Cópias de segurança e restauro (serviço 'backup' do docker-compose) — ver secção própria
```

## API pública para integrações

O CRM tem uma API pública estável em `/api/v1` (leitura de empresas, contactos, produtos e encomendas; criação de leads a partir de formulários e de encomendas a partir de uma loja online) para lojas online, o n8n e outros sistemas. Cada integração usa uma **chave de API** própria, criada em **Configurações > Chaves de API** (só Administrador), com os âmbitos mínimos e revogável a qualquer momento. Contrato, erros, idempotência e política de versões: [docs/api-publica.md](docs/api-publica.md). **Usa estas chaves só em redes de confiança enquanto o CRM não tiver HTTPS.**

No sentido contrário, o CRM avisa outros sistemas com **webhooks** (Configurações > Webhooks): cada aviso vai assinado, é repetido se o destino estiver em baixo e fica num registo de entregas. A variável `N8N_WEBHOOK_URL` continua a funcionar como antes, mas é um modo legado (sem assinatura nem repetição).

## Cópias de segurança e restauro

O `docker compose up -d` arranca também o serviço `backup`: faz uma cópia ao arrancar e depois a cada 24 h, para a pasta `./backups/` do servidor — `db/opencrm-AAAAMMDD-HHMMSS.dump` (base de dados) e `files/minio-AAAAMMDD-HHMMSS.tar.gz` (anexos dos emails). Mantém 14 dias e verifica cada cópia depois de a fazer (uma cópia ilegível é descartada e o erro fica nos logs). Configurável no `.env`: `BACKUP_DIR`, `BACKUP_INTERVAL_HOURS`, `BACKUP_KEEP_DAYS`.

```bash
docker compose run --rm backup list                      # cópias existentes
docker compose run --rm backup once                      # fazer uma cópia agora
```

**Restaurar** (substitui os dados atuais — o comando recusa-se a avançar sem `--yes`):

```bash
docker compose stop backend email-worker
docker compose run --rm backup restore opencrm-20261106-120000.dump --yes
docker compose up -d
```

Para restaurar também os anexos, pára o MinIO (`docker compose stop minio`) e junta `--files minio-20261106-120000.tar.gz` (usa o ficheiro do mesmo carimbo). Um ficheiro corrompido é recusado **antes** de tocar em qualquer dado, e se o restauro falhar a meio a base de dados atual fica como estava.

Três coisas que tens de saber:
- **Uma cópia no mesmo disco não protege de uma avaria desse disco.** Aponta `BACKUP_DIR` a outro disco ou a uma partilha de rede.
- As cópias **não são cifradas** e contêm dados pessoais e hashes de passwords: protege a pasta. Também **não incluem o `.env`** (tem os segredos) — guarda-o à parte, por exemplo num gestor de passwords; sem ele não consegues pôr a aplicação a funcionar a partir das cópias. Em particular, **sem a `SECRETS_KEY` as credenciais cifradas (email, Zadarma) não se recuperam** de uma cópia da base de dados.
- Uma cópia que nunca foi restaurada é uma esperança, não uma cópia: experimenta o restauro de vez em quando num servidor de teste.

## Testes

```bash
pnpm test        # unitários (Jest, sem base de dados) — guards, permissões, segurança HTTP, assinatura Zadarma
pnpm test:e2e    # e2e (Jest + supertest) contra um Postgres real; precisa do PostgreSQL a correr (pnpm dev:setup)
```

Os testes e2e usam uma base de dados **separada**, `opencrm_test`, que criam e migram sozinhos no mesmo servidor Postgres (podes mudar com `TEST_DATABASE_URL`). **Apagam todos os dados dessa base entre cenários, por isso recusam correr contra qualquer base cujo nome não contenha "test"** — os teus dados reais nunca são tocados. Cobrem: login e limite anti força-bruta, cabeçalhos/CORS, a matriz de permissões por papel (6 papéis × todas as rotas de escrita), conversão de leads, motor de automações e proteção dos eventos de sistema na timeline.

O CI (GitHub Actions, `.github/workflows/ci.yml`) corre build + unitários + e2e + auditoria de dependências em cada PR.

## Arranque em produção (Docker)

Corre tudo (Postgres, MinIO, migrações, backend, email-worker e frontend) em contentores, sem `pnpm` instalado no servidor:

```bash
cp .env.example .env     # e edita-o (ver abaixo)
docker compose up -d --build
docker compose run --rm -e SEED_ADMIN_PASSWORD="<uma password forte>" migrate pnpm --filter backend prisma:seed   # só na 1.ª vez
```

No `.env` tens de definir, antes de arrancar:

- **Segredos novos** (`JWT_SECRET`, `JWT_REFRESH_SECRET`, `INTERNAL_API_KEY`, `SECRETS_KEY`, `MINIO_SECRET_KEY`, `POSTGRES_PASSWORD`). O backend corre com `NODE_ENV=production` e **recusa arrancar** se ainda tiverem o valor `changeme_*` de exemplo.
- **O endereço do servidor visto pelos browsers**, nunca `localhost` se outros computadores acedem: `VITE_API_URL` (ex.: `http://192.168.50.10:3000`), `MINIO_PUBLIC_URL` (`http://192.168.50.10:9000`, usado nos links de download de anexos) e `FRONTEND_URL` (links do email de recuperação de password). **`VITE_API_URL` é embutido no frontend na compilação**: se o mudares, volta a correr `docker compose up -d --build`.
- As credenciais de email (`EMAIL_*`, `IMAP_*`, `SMTP_*`) se quiseres a caixa de email.
- **`SECRETS_KEY`** (mínimo 32 caracteres; `openssl rand -base64 32`) cifra na base de dados a password do email e o segredo da Zadarma. **Guarda-a à parte, junto do `.env`**: uma cópia de segurança da base de dados sem esta chave não recupera essas credenciais (têm de ser reintroduzidas). Ao atualizar uma instalação que já tinha credenciais guardadas, corre uma vez `docker compose exec backend node dist/cli/encrypt-secrets.js` (o backend avisa nos logs enquanto houver segredos em claro). Para trocar a chave: põe a antiga em `SECRETS_KEY_PREVIOUS`, a nova em `SECRETS_KEY` e corre o mesmo comando.

O `migrate` corre sozinho em cada arranque e aplica as migrações pendentes antes do backend subir. Depois de atualizar o código: `git pull && docker compose up -d --build`. Antes de uma atualização que mexa em dados (as notas do PR/versão dizem-no), confirma que existe uma cópia recente: `docker compose run --rm backup list`. A base de dados (`127.0.0.1:5432`) e a consola do MinIO (`127.0.0.1:9001`) só são acessíveis a partir do próprio servidor; o frontend (5173), a API (3000) e o MinIO (9000) ficam na rede local.

## Roadmap

Ver secção 7 de [CLAUDE.md](./CLAUDE.md) para a descrição original de cada fase, e "Roadmap consolidado" no mesmo ficheiro para a versão revista (mais papéis, mais campos, Leads, Campos Personalizados, timeline genérica, etc.).

Estado atual: **todas as fases do roadmap consolidado e a revisão final concluídas**.

- [x] Fase 0 — Setup do monorepo, Docker Compose, autenticação JWT + RBAC
- [x] Fase 1 — Contactos/Empresas + histórico de atividades
- [x] Fase 1.5 — Leads (CRUD + conversão para Empresa/Contacto/Oportunidade)
- [x] Fase 2 — Funis de vendas / Kanban (Pipelines, Stages, Deals, drag-and-drop)
- [x] Fase 2.5 — Campos Personalizados (transversal a Empresas/Contactos/Leads/Oportunidades)
- [x] Fase 3 — Tarefas e Calendário (lista, filtros por estado, vista mensal, lembretes)
- [x] Fase 4 — Integração de Email (IMAP/SMTP, anexos via MinIO, associação automática a contactos/empresas)
- [x] Fase 5 — Automações (webhooks para n8n em eventos-chave + eventos locais na timeline)
- [x] Fase 6 — Dashboard e KPIs (empresas/contactos/leads/oportunidades, valor em aberto, tarefas hoje/atrasadas, negócios parados, gráfico por funil)
- [x] Fase 7 — Estrutura de Integrações Futuras (contratos TypeScript: Bitrix24, Zadarma, Gmail, MS Graph, Mail providers, WhatsApp)
- [x] **Revisão final** — revisões pendentes às Fases 0-4
  - [x] 6 papéis (roles) + restrição de escrita para `LEITURA_APENAS`
  - [x] Campos completos em Empresa/Contacto/Negócio/Tarefa
  - [x] `TimelineEvent` genérico a substituir o `ActivityLog`
  - [x] Templates de email
  - [x] Recuperação de password
- [x] **Pós-revisão** — pedidos adicionais fora do `CLAUDE.md`
  - [x] Gestão de funis/fases (editar/eliminar funil; adicionar/editar/eliminar/reordenar fases)
  - [x] Motor de automações (mover negócios entre fases/funis por tempo parado, tarefas concluídas ou campo alterado; disparo de webhook n8n)
  - [x] Integração Zadarma (click-to-call, histórico de chamadas/gravações por polling periódico — estrutura pronta, por validar com credenciais reais quando existirem)
  - [x] Gestão de utilizadores pela UI (criar, papel, desativar, passwords) — ver [docs/plano-gestao-utilizadores.md](docs/plano-gestao-utilizadores.md)
  - [x] Endurecimento: dependências sem vulnerabilidades altas/críticas, helmet + rate limiting + CORS restrito à rede local, permissões de escrita por papel, testes automáticos (unitários + e2e) e CI — ver [docs/plano-endurecimento.md](docs/plano-endurecimento.md)
  - [x] Imagens Docker construíveis e arranque de produção validado de ponta a ponta — ver [docs/plano-docker-producao.md](docs/plano-docker-producao.md)
  - [x] Cópias de segurança automáticas e restauro validado — ver [docs/plano-backups.md](docs/plano-backups.md)
  - [x] Interface por papel: fichas só de consulta e botões escondidos conforme o papel — ver [docs/plano-ux-permissoes.md](docs/plano-ux-permissoes.md)
  - [x] Atualizações em tempo real (Socket.io): Kanban, tarefas, leads, dashboard, timeline e email atualizam sem recarregar — ver [docs/plano-tempo-real.md](docs/plano-tempo-real.md)
  - [x] Fase 0 da reorganização concluída: campos personalizados genéricos com validação (0b), funis sobre fluxos genéricos (0c) e permissões de escrita configuráveis em Configurações > Permissões (0d) — ver [docs/plano-fase-0-fundacoes.md](docs/plano-fase-0-fundacoes.md)
  - [x] Módulos opcionais (Fase 0a da [reorganização modular](docs/plano-reorganizacao-modular.md)): leads, funis/negócios, email, telefonia e automações podem ser ligados/desligados em Configurações > Módulos, sem apagar dados — ver [docs/plano-fase-0-fundacoes.md](docs/plano-fase-0-fundacoes.md)
  - [x] Tipos de tarefa configuráveis em Configurações > Tipos de tarefa (nome, ícone, cor, ordem, ativo) e estado «cancelada»; as tarefas passam a ser o item de trabalho da agenda (Fase 2a) — ver [docs/plano-fase-2-itens-de-trabalho.md](docs/plano-fase-2-itens-de-trabalho.md)
  - [x] Passos por tipo de tarefa (o estado vem do passo), quadro por passos na página de cada tipo e campos personalizados por tipo (Fase 2b)
  - [x] Menu configurável em Configurações > Menu (ordem, nomes, grupos, ocultar; tipos de tarefa com item próprio) e registo de contribuições dos módulos no frontend, com as páginas carregadas à parte (Fase 2c)
  - [x] Agenda (mês, semana e dia) com tarefas e próxima ação das leads, e horário marcado nas tarefas além do prazo (Fase 2d)
  - [x] Motor de automações genérico: regras por tipo de registo, condições validadas, proteção contra ciclos e histórico de execuções (Fase 3a) — ver [docs/plano-fase-3-automacoes.md](docs/plano-fase-3-automacoes.md)
  - [x] Automações em tarefas e leads: gatilhos «criado», «entrou no passo» e «fechado», ações «criar tarefa» (prazo em dias úteis) e «atribuir», condições sobre campos personalizados; a tarefa da lead nova passa a regra do sistema (Fase 3b)
  - [x] Editor de regras de automação genérico (lê o catálogo do servidor, frase «Quando… então…») e histórico de execuções em Configurações > Automações (Fase 3c)
  - [x] Módulo «Assistências»: equipamento, problema, diagnóstico e resolução numa ficha própria (AS-0001), passos por omissão, cartão nas fichas de empresa e contacto, e garantia e marca nas automações (Fase 4a) — ver [docs/plano-fase-4-assistencias.md](docs/plano-fase-4-assistencias.md)
  - [x] Cronómetro e registo de tempo nos itens de trabalho: um cronómetro por pessoa, indicador global, registos manuais, acertos com motivo (timeline e auditoria), totais por técnico e gatilho «cronómetro parado» (Fase 4b)
  - [x] Peças usadas nas assistências e indicadores do módulo (entradas, resolvidas, tempo até resolver, em aberto por passo, tempo por técnico, peças mais usadas); hora de fecho em todas as tarefas (Fase 4c)
  - [x] Catálogo de produtos: referência, preço e IVA, categorias, fornecedores com referência e custo (custos só para quem gere o catálogo) e campos personalizados (Fase 5a) — ver [docs/plano-fase-5-produtos-stock.md](docs/plano-fase-5-produtos-stock.md)
  - [x] Stock como livro de movimentos (entradas, saídas, devoluções, acertos de contagem com motivo, stock inicial), stock mínimo com alertas e stock negativo permitido (Fase 5b)
  - [x] Peças das assistências escolhidas do catálogo, a gastar stock (e a devolvê-lo ao retirar), com o histórico ligado à assistência; peças mais usadas agrupadas pelo produto (Fase 5c)
  - [x] Encomendas de cliente: linhas do catálogo ou avulsas com desconto e IVA, totais indicativos, estados (rascunho, confirmada, enviada, entregue, cancelada com motivo), cartão nas fichas de empresa e contacto (Fase 6a) — ver [docs/plano-fase-6-encomendas.md](docs/plano-fase-6-encomendas.md)
  - [x] Reservas de stock para as encomendas: confirmar reserva o disponível, linhas «a aguardar stock» servidas pela ordem da confirmação a cada entrada, enviar lança as saídas, cancelar liberta; reservado e disponível nos produtos (Fase 6b)
  - [x] Compras a fornecedor: rascunho com o custo do catálogo, enviada, receção (também em parte) que dá entrada no stock e serve as encomendas à espera, fechar com falta; «O que comprar» a partir das encomendas; tarefa «Preparar encomenda» quando uma encomenda à espera fica completa (Fase 6c)
  - [x] Expedições: transportadoras com link de seguimento, cada envio com transportadora, código, volumes, peso e custo; envio parcial por linha (o resto continua a aguardar stock); «dar por enviada sem o resto»; webhooks `order.created`, `order.status_changed`, `order.shipped` e `order.shipment_updated` (Fase 6d)
  - [x] API de encomendas para a loja online: `POST /api/v1/orders` (cliente por NIF/email, encontrado ou criado; linhas por referência; rascunho ou confirmada com reserva de stock; idempotente e sem duplicados por `external_id`), `GET /api/v1/orders` e `GET /api/v1/products` com o disponível (Fase 6e)
  - [x] Módulos como extensões embutidas: manifesto validado (versões, dependências, permissões declaradas) e página «Módulos e extensões» com o que cada um declara fazer (Fase E1.1)
  - [x] Tarefas agendadas do núcleo: cada passagem registada, limite de tempo, pausa automática depois de falhas seguidas (com aviso aos Administradores) e a página «Tarefas agendadas» para correr, desligar e retomar (Fase E1.2)
  - [x] Definições das extensões: formulário gerado a partir do manifesto, segredos cifrados e nunca devolvidos; o modo das leads e as credenciais da Zadarma passam a usá-lo (Fase E1.3)
  - [x] Extensões instaladas da pasta `extensions/` (código da equipa): só carregam com a impressão digital aprovada por um Administrador; recebem os eventos do CRM, têm definições e estado; disjuntor e aviso. Guia em [docs/extensoes.md](docs/extensoes.md) (Fase E1.4)
  - [x] Pedidos de fatura ao programa de faturação (o CRM não emite documentos): fila de saída sem duplicados, recusas com recuo e quarentena, resultado incerto confirmado antes de repetir, número do documento na encomenda; programa simulado para experimentar (Fase 7a)
  - [x] Faturação por ficheiros: o pedido sai como ficheiro (JSON ou CSV) numa pasta partilhada e a confirmação (número ou recusa) entra por outro; pastas presas à pasta da faturação. Formato em [docs/faturacao-ficheiros.md](docs/faturacao-ficheiros.md) (Fase 7b)
  - [x] Comparação do stock com o programa de faturação (que manda no stock): todos os dias e «Comparar agora», relatório das diferenças (diferente, só no CRM, só no programa, não controla stock) com pesquisa e histórico; nunca corrige (Fase 7c)
  - [x] Propostas internas (o CRM não emite a proposta): linhas do catálogo ou livres, de pagamento único ou mensais, com custo, margem e total do contrato (só a quem pode ver custos); estados rascunho → preparada → enviada → aceite/rejeitada; referência do documento emitido noutro programa; cartão na empresa, no contacto e no negócio (Fase 8a)
  - [x] Catálogo em Excel: exportar tudo (produtos, campos personalizados, fornecedores com custos só a quem os vê) e importar pela referência, com pré-visualização dos erros (folha, linha e coluna) e tudo ou nada; nunca apaga nem cria empresas (Fase 8b)
  - [x] Acompanhamento das propostas: tarefa de acompanhamento ao enviar (regra do sistema, +2 dias úteis), tarefas ligadas à proposta, propostas nas automações (incluindo «validade a terminar»), webhooks da proposta e filtro da validade na lista (Fase 8c)
  - [x] Equipamentos dos clientes: ficha com marca, modelo, série única, compra e garantia (calculada pela data); assistências ligadas ao equipamento (copiam os dados e a garantia), «Criar ficha do equipamento» a partir de uma assistência; retirar em vez de apagar; cartão na empresa e no contacto (Fase 9a)
  - [x] Contratos de impressão gerida e leituras dos contadores: equipamentos cobertos, renda e páginas incluídas por período, preço das páginas a mais; períodos calculados pelas leituras, fechados (fotografia) e marcados como faturados; separador «Por faturar»; gatilho «leitura em falta» com a regra «Pedir leituras em falta» (Fase 9b)
  - [x] SLA das assistências: políticas com prazos de resposta e de resolução por prioridade (horário de trabalho ou 24 horas; a geral ou a do contrato), estado a cumprir / em risco / falhado na ficha e na lista (com filtro), gatilhos «SLA em risco» e «SLA falhado» de 5 em 5 minutos com a regra «Avisar SLA falhado», cumprimento nos indicadores (Fase 9c)
  - [x] Tarefas recorrentes: diárias, semanais, mensais ou anuais (a cada N), a seguinte copia a última quando ela fecha ou no calendário com antecedência (as datas perdidas saltam-se); fim numa data ou ao fim de N vezes; parar e reativar; página das séries (Fase 9d)
  - [x] Checklists: modelo por tipo de tarefa copiado para cada tarefa nova; itens marcados com quem e quando, acrescentados e apagados na tarefa e na assistência; portão opcional «não conclui sem a checklist completa» (cancelar passa); progresso na lista das tarefas (Fase 9e)
  - [x] Entrada por email: regras (caixa, destino, assunto, só conhecidos) que criam uma assistência, uma lead ou uma tarefa ligada ao contacto do remetente, com o email e os anexos na ficha; as respostas juntam-se à mesma ficha; registo das entradas com «tentar outra vez» (Fase 9f)
  - [x] Cobranças: faturas em dívida lidas do programa de faturação (simulado ou ficheiros) todos os dias e com «Atualizar agora» — o que deixa de vir fica pago, o que volta reabre —, ligadas ao cliente pelo pedido de fatura, pela encomenda ou pelo NIF; lista com totais (em dívida, vencido, a vencer, promessas falhadas), ficha com contactos e promessas de pagamento (que vão para a timeline), cartão nas fichas da empresa e do contacto; tarefas de cobrança automáticas aos 7 dias de atraso e no dia seguinte a uma promessa falhada (Fase 9g)
  - [x] Aprovações: regra para as propostas e para as encomendas (valor acima de, margem abaixo de, ou um campo sim/não — que pode ser calculado por fórmula); a proposta pede a aprovação ao ser preparada e só se envia aprovada, a encomenda só se confirma aprovada (as da API ficam em rascunho com o pedido); a aprovação vale para o que foi aprovado (se mudar, pede-se outra vez); página «Aprovações», cartão nas fichas, Configurações › Aprovações, timeline, webhooks e área de permissões própria (Fase 9h)
  - [x] Listas de preços: preço fixo ou desconto por produto e desconto por categoria, por cliente ou grupo de clientes (os clientes com a mesma lista); ao escolher o produto numa proposta ou encomenda (e nas linhas da API sem preço), o preço e o desconto vêm da lista do cliente, com a indicação de onde vêm, e ficam gravados na linha; Configurações › Listas de preços, cartão na ficha da empresa e área de permissões própria (Fase 9i)
  - [x] Devoluções de clientes: sobre o que saiu de uma encomenda (linhas e quantidades, nunca mais do que saiu), o motivo, a receção (o que volta ao stock dá entrada e serve as encomendas à espera; o resto fica registado) e, com a fatura emitida, o pedido da nota de crédito ao programa de faturação pela mesma fila das faturas; cartão na encomenda, lista e ficha próprias, área de permissões própria (Fase 9j1)
  - [x] Devoluções ao fornecedor (RMA e reparações): do stock ou do que os clientes devolveram e não voltou ao stock; o envio tira do stock (só o disponível) e, ao fechar, o que o fornecedor trocou, reparou ou recusou volta ao stock e serve as encomendas à espera; o creditado e o abatido ficam registados, com o n.º RMA e o documento do fornecedor; lista, ficha e cartão no fornecedor (Fase 9j2)
  - [x] Importar empresas, contactos e leads de CSV (ex.: exportação do Bitrix24): separador e codificação detetados, colunas ligadas aos campos (sugeridas pelo nome, incluindo os personalizados), «saltar» ou «atualizar» o que já existe (NIF, email, telefone, nome), empresas dos contactos criadas se faltarem; pré-visualização que faz e desfaz a importação (mesmas regras da ficha) e importação tudo ou nada (Fase 9k1)
  - [x] Duplicados de empresas, contactos e leads: grupos pelo NIF, nome (sem «Lda», «S.A.»), email e telefone, com o motivo; comparar lado a lado e escolher o valor de cada campo; juntar passa tudo o que estava ligado (contactos, negócios, tarefas, encomendas, compras, propostas, equipamentos, contratos, cobranças, timeline, campos personalizados) para o registo que fica; «não são duplicados»; webhooks `*.merged` (Fase 9k2)
  - [x] Notificações: sino com as não lidas e página «Notificações»; tarefas atribuídas por outra pessoa (ou pela entrada por email ou por uma automação), lembretes das tarefas (passam a ser entregues), aprovações pedidas e decididas, ação «Notificar» nas automações; cada pessoa escolhe por tipo «na aplicação» e «por email» (Fase 10a)
  - [x] Hierarquia e âmbitos: responsável direto de cada utilizador; o Administrador escolhe por papel o que cada um vê nas leads e nos negócios («os seus», «da equipa» ou «todos»; por omissão, todos); aplica-se às listas, fichas, quadro, dashboard, agenda, timeline, campos personalizados e duplicados (Fase 10b1)
  - [x] Âmbitos nas tarefas e assistências: a mesma configuração passa a valer para as tarefas e assistências (listas, calendário, quadro, fichas, checklists, repetições, tempo, indicadores, dashboard e agenda); filtro «As minhas» / «Da minha equipa» nas tarefas, assistências e agenda (Fase 10b2)
  - [x] Dados pessoais dos colaboradores: saída de um colaborador (o trabalho em curso passa para outra pessoa e a conta fica desativada), exportação dos dados (JSON) e anonimização irreversível; cada referência a um utilizador tem um tratamento declarado e testado (Fase 10c1)
  - [x] Dados pessoais dos clientes: exportar e anonimizar um contacto ou uma lead (com os emails, as chamadas e a timeline); prazos de conservação configuráveis para a auditoria, os emails, as gravações e as leads perdidas, aplicados por uma tarefa agendada (Fase 10c2)
  - [x] Férias e ausências (módulo `ferias`): pedir ausências com os dias contados (sem fins de semana nem feriados, meios dias) e o saldo à vista; aprovação por quem está acima na hierarquia ou pelo Administrador, com notificações; cancelar; tipos configuráveis (os reservados, como a doença, mostram à equipa só «Ausência»); saldos por ano num livro de movimentos que não se altera (direito do ano, acertos, gozos e devoluções); feriados nacionais calculados e os da empresa; campos personalizados nos pedidos; área de permissões «Férias: gestão» (Fase 10d1)
  - [x] Férias — calendário da equipa (um mês, com as pendentes e os meios dias), limite de ausências em simultâneo por equipa verificado ao aprovar, colegas ausentes no detalhe do pedido, ausências na agenda, aviso ao marcar trabalho a quem está ausente e mapa anual em CSV para o Excel (Fase 10d2)
  - [x] Férias — fecho do ano: transporte dos dias para o ano seguinte (com máximo e prazo configuráveis), caducidade automática dos transportados, dias do primeiro ano pela data de admissão e cancelamento dos pedidos na saída do colaborador (Fase 10d3)
  - [x] Ponto (módulo `ponto`, desligado por omissão): registar entrada, pausa, regresso e saída com a hora do servidor; os dias do mês com o trabalhado e as pausas; saídas esquecidas marcadas «por registar» (nunca se inventa a hora); correções pedidas e decididas pela hierarquia, sem apagar nada; ver o ponto de outra pessoa fica na auditoria; primeira área restrita «Ponto: gestão» (o Administrador não a tem por omissão) (Fase 10e1)
  - [x] Ponto — horários (fixo, flexível, isenção) atribuídos a cada pessoa a partir de uma data, previsto e saldo de horas por dia, semana e mês (com tolerância, feriados e ausências), atrasos e dias sem registo, resumo mensal da equipa e mapas exportáveis em CSV (Fase 10e2)
  - [x] Ponto — quiosque partilhado com PIN individual: cada quiosque com as suas pessoas e um código de dispositivo mostrado uma vez, PIN definido pela própria pessoa com a password, bloqueio por tentativas erradas (15 minutos à 5.ª, até desbloquear à 10.ª) com avisos e auditoria, registos com a origem «Quiosque» (Fase 10e3)
  - [x] Chat (módulo `chat`, desligado por omissão): canais públicos e privados e mensagens diretas até 8 pessoas, em tempo real; editar e apagar as próprias mensagens, não lidas por conversa e no menu; ninguém lê uma conversa de que não é membro, nem o Administrador; a moderação («Chat: moderação») só nos canais públicos, com auditoria (Fase 10f1)
  - [x] Chat: anexos (MinIO, só os membros descarregam), menções com `@` e notificações (menções e a primeira mensagem direta por ler, sem o texto), canais ligados a uma empresa ou a um negócio com o cartão «Conversas» nas fichas (Fase 10f2)
  - [x] Chat: presença (ligado, ausente, desligado) e «a escrever…» pelo espaço de nomes `/rt` com salas autorizadas pelo servidor (em memória), e prazo de conservação das mensagens (Fase 10f3)
  - [x] Mapas (módulo `mapas`, desligado por omissão): as empresas no mapa pela morada (Nominatim público só para testes, ao ritmo da política da OSM, ou o próprio; ou só à mão), agrupadas pelo servidor, com filtros por estado, responsável e assistências em aberto; a precisão de cada posição, a correção arrastando o marcador, a lista «Por localizar» e o cartão «Mapa» na ficha (Fase 10g1)
  - [x] Rota do dia (módulo `mapas`): as visitas e as assistências de uma pessoa num dia, juntas por empresa, pela hora ou pela ordem mais curta (da sede, da posição do browser ou da primeira paragem, com ou sem regresso), com a distância e a duração do OSRM (público só para testes, ou o próprio; ou em linha reta), o aviso de ausência e as ligações para o Google Maps (Fase 10g2)
  - [x] Atendimento (módulo `atendimento`, desligado por omissão): os pedidos dos clientes por email pelas regras da entrada por email, com a conversa (emails, respostas e notas internas), as respostas do cliente juntas pelos cabeçalhos ou pela marca `[AT-0001]` do próprio cliente, responder da caixa do pedido com modelos e «Enviar e resolver», os separadores «À espera de nós» e «À espera do cliente», a pesquisa, o âmbito das tarefas e a conversão em assistência (Fase 10h1)
  - [x] Atendimento, outros canais: o WhatsApp a entrar e a sair pelo n8n com o WAHA (API pública, âmbito `whatsapp:relay`, webhook `service_request.whatsapp_reply` e a fila das respostas com o resultado do envio), o formulário do site (`POST /api/v1/service-requests`), as chamadas perdidas da Zadarma e o pedido registado à mão (telefone, balcão); responde-se por email ou por WhatsApp, e o prazo de conservação «Mensagens do atendimento» (Fase 10h2)
  - [x] Atendimento, fila e prazos: a equipa, a atribuição dos pedidos novos (a quem os recebe, rotativa pela equipa ou por atribuir), a fila dos por atribuir com «Ficar com ele», as etiquetas e os prazos de resposta e de resolução pela política de SLA dos pedidos, com o separador «Em atraso» (Fase 10h3)
  - [x] Atendimento, métricas e conversões: os indicadores (recebidos, resolvidos, primeira resposta, resolução, prazos, conversões, por canal e por pessoa) e converter um pedido em lead ou em encomenda (Fase 10h4)
  - [x] Regras dos campos: em todos os módulos, cada campo (de base ou personalizado) com regras pelo tipo — maiúsculas, formatos (NIF, código postal, IBAN, matrícula, máscara), arredondamentos, limites, datas em dias úteis, obrigatório e valor por omissão — aplicadas em qualquer gravação, com «experimentar» e «aplicar aos registos existentes» (Fase F1)
  - [x] Fórmulas nos campos: qualquer campo pode ser transformado, ter o valor por omissão ou ser validado por uma fórmula à Excel (em português), com funções pré-definidas (texto, Portugal, números, datas com feriados, lógica) e editor com verificação, autocompletar e ajuda; novas funções acrescentam-se ao catálogo (Fase F2a)
  - [x] Campos calculados: um campo personalizado pode ser calculado por fórmula a partir dos outros campos do registo; o valor fica guardado (entra na pesquisa e nos filtros) e recalcula-se na mesma gravação quando muda o que lê, todas as noites se usar a data de hoje, e em todos os registos ao mudar a fórmula; um erro fica à vista sem impedir de gravar (Fase F2b)
  - [x] Funções do utilizador: em Configurações › Funções, o Administrador cria funções novas escritas como fórmulas com parâmetros (ex.: `PRECO_COM_IVA(preco; taxa)`), que ficam disponíveis nas fórmulas de todos os campos; catálogo de todas as funções com pesquisa, documentação e onde cada uma se usa; mudar uma função em uso volta a verificar as fórmulas que a usam e oferece recalcular os campos calculados (Fase F3a)
  - [x] Funções das extensões: uma extensão instalada pode dar funções às fórmulas (`ctx.formulas.register`, SDK 1.1.0), com o nome da extensão à frente; correm no servidor, com o disjuntor das extensões; se a extensão se desligar, as fórmulas que as usam ficam gravadas, dão erro ao correr e as páginas das funções e dos campos avisam (Fase F3b)

### Por fazer (backlog)

Decisões e limitações de cada ponto em [docs/decisoes.md](docs/decisoes.md):

- HTTPS / Nginx / domínio interno (o acesso é por `http://IP:porta`)
- Cópias de segurança fora do servidor e aviso quando uma cópia falha (hoje só se vê nos logs)
- Reorganização modular — **em curso**, por fases ([desenho](docs/plano-reorganizacao-modular.md)): fluxos genéricos, campos personalizados genéricos, leads por empresa/pessoa, itens de trabalho e agenda, produtos/stock, encomendas, assistências e propostas internas (o CRM não substitui o projeto `globaltoner-orcamentos`; [plano da Fase 8](docs/plano-fase-8-propostas.md))
- Migração de dados do Bitrix24 (precisa de uma exportação)
- Validar a integração Zadarma com credenciais reais
- Migrar NestJS 10→11 (as 3 vulnerabilidades moderadas que restam exigem este salto de versão)
- Tempo real nas fichas de empresa/contacto; várias instâncias do backend (exigiria Redis)


Decisões de arquitetura de cada fase em [docs/decisoes.md](docs/decisoes.md).
