# Fase F — Campos configuráveis, fórmulas e funções

**Estado:** em curso (F1 e F2a feitos a 2026-12-14, F2b a 2026-12-17, F3a e F3b a 2026-12-18; segue-se o 9g). Planeada a 2026-12-11. Faz-se **antes do pacote 9g**; cada pacote detalha-se quando chegar a vez dele, como
nas fases anteriores.

## Pedido do utilizador (2026-12-11)
O CRM tem de ser bastante configurável:
- Em todos os módulos, cada campo tem configurações fáceis de editar conforme o seu tipo. Por exemplo, um número
  arredondado, ou um texto com as iniciais em maiúsculas.
- Qualquer campo aceita ser calculado ou transformado por uma fórmula ou por funções pré-definidas.
- Podem acrescentar-se funções novas.

## O que já existe
- **Campos personalizados** (Fases 2.5 e 0b):
  - 11 tipos: texto curto, texto longo, número, monetário, data, sim/não, lista, seleção múltipla, email, telefone e
    URL;
  - existem em 10 tipos de registo, declarados em `entity-registry.ts`: empresas, contactos, leads, negócios, tarefas
    (também por tipo de tarefa), produtos, encomendas, propostas, equipamentos e contratos;
  - cada campo pode ser obrigatório, visível, pesquisável, filtrável ou «nas automações»;
  - os valores são tipados em `CustomFieldValue`.
- **Campos de base** (nome, NIF, telefone, valor…): ficam em colunas de cada módulo, e cada serviço valida-os e
  limpa-os à sua maneira. Não existe um sítio onde se configure o comportamento de um campo de base.
- **Extensões instaladas** (E1.4): código da equipa que corre dentro do backend. O contrato do SDK está na 1.0.0
  (`ctx.events`, `ctx.settings`, `ctx.state`, `ctx.log`).
- Já existem também as tarefas agendadas (E1.2), a auditoria e o tempo real.

## Ideia central
São três camadas sobre a mesma maquinaria:
1. **Dicionário de campos.** Cada tipo de registo descreve todos os seus campos, de base e personalizados:
   - a chave, o rótulo e o tipo;
   - o que cada campo aceita (regras, fórmula, nada).

   Um módulo só fica completo com o seu dicionário, e há um teste estrutural que o garante. Assim, os módulos novos
   (9g–9k e os seguintes) já nascem configuráveis.
2. **Regras por tipo (o modo fácil).** São interruptores e listas que mudam conforme o tipo do campo. Por baixo, cada
   regra é uma fórmula pré-definida: o modo fácil escreve a fórmula, e o modo avançado mostra-a e deixa editá-la.
3. **Fórmulas e funções (o modo avançado).** Uma linguagem própria, ao estilo do Excel em português.
   - O servidor avalia-a sempre que se grava, venha a gravação de onde vier: interface, API pública, importações,
     entrada por email, automações ou extensões.
   - O browser usa o mesmo motor para pré-visualizar.

## Regras por tipo (o que se configura)
| Tipo | Configurações |
|---|---|
| **Texto curto** | Aparar os espaços (e juntar os seguidos).<br>Maiúsculas: como escrito / Iniciais Maiúsculas (com «de, da, do, dos, das, e» em minúsculas) / MAIÚSCULAS / minúsculas / só a primeira.<br>Tirar os acentos.<br>Comprimento mínimo e máximo.<br>Formato: livre / NIF / código postal (0000-000) / IBAN / matrícula / máscara própria (`9` dígito, `A` letra, `#` qualquer). |
| **Texto longo** | Aparar.<br>Comprimento máximo.<br>Primeira letra de cada frase em maiúscula. |
| **Número** | Casas decimais.<br>Arredondar: ao mais próximo / para cima / para baixo / ao múltiplo (ex.: 5, 100).<br>Só inteiros.<br>Mínimo e máximo. |
| **Monetário** | Como o número (2 casas por omissão; múltiplo, ex.: 0,05).<br>Moeda mostrada. |
| **Data** | Só data / data e hora.<br>Arredondar a hora (ex.: ao quarto de hora).<br>Limites: não no passado, até N dias.<br>Só dias úteis. |
| **Sim/não** | Valor por omissão. |
| **Lista / seleção múltipla** | Valor por omissão.<br>Máximo de escolhas. |
| **Email** | Minúsculas.<br>Aparar.<br>Domínios recusados. |
| **Telefone** | Formato internacional com o indicativo por omissão (+351 912 345 678) / só dígitos. |
| **URL** | Acrescentar `https://` se faltar. |
| **Todos** | Valor por omissão (fixo ou fórmula).<br>Obrigatório.<br>Texto de ajuda.<br>Validação por fórmula, com a mensagem a mostrar. |

Os **nomes de empresa** têm uma predefinição própria: iniciais maiúsculas, mas «Lda.», «S.A.» e «Unipessoal»
escrevem-se sempre assim.

## Fórmulas

### Quatro usos por campo
- **Transformar o que se escreve.** Exemplo: `INICIAIS(APARAR(VALOR))`, onde `VALOR` é o que chegou.
- **Calcular.** O campo fica só de leitura. Exemplo: `{valor} - {custo}`.
  - O resultado **guarda-se**, por isso dá para pesquisar, filtrar, usar nos relatórios e nas automações.
  - Recalcula-se quando muda um campo de que depende.
- **Valor por omissão** ao criar. Exemplo: `SOMAR_DIAS_UTEIS(HOJE(); 2)`.
- **Validar.** Exemplo: `NIF_VALIDO({nif})`, com a mensagem a mostrar quando falha.

### Ordem ao gravar
1. transformar;
2. valor por omissão;
3. calcular;
4. validar;
5. as validações que cada módulo já tem (ex.: série única);
6. gravar.

### Linguagem
- **Sintaxe:**
  - referências a campos: `{chave}`, a chave do dicionário;
  - operadores: `+ - * / ^`, `&` para juntar texto, e `= <> < <= > >=` para comparar;
  - texto entre aspas;
  - **vírgula decimal e `;` a separar os argumentos**, como no Excel em português.
- **Tipos:** texto, número, data, sim/não, lista e vazio.
- **Verificação ao gravar a fórmula:** os campos e as funções existem, o tipo do resultado é o do campo e não há
  ciclos entre campos calculados. Um erro mostra a posição na fórmula.
- **Segurança:**
  - o analisador e o intérprete são nossos: sem `eval` e sem JavaScript escrito na interface;
  - a fórmula só lê o próprio registo;
  - há limites ao tamanho da fórmula, à profundidade, aos passos e ao tamanho dos textos;
  - não há expressões regulares livres, porque podem bloquear o servidor; usam-se os formatos e as máscaras.
- **Erro ao avaliar:**
  - ao transformar ou validar, a gravação é recusada com a mensagem;
  - ao calcular, o campo fica vazio e o erro fica marcado, visível na ficha e na página do campo.

### Funções pré-definidas (catálogo inicial)
- **Texto:** `MAIUSCULAS`, `MINUSCULAS`, `INICIAIS`, `APARAR`, `SEM_ACENTOS`, `ESQUERDA`, `DIREITA`, `SEG_TEXTO`,
  `TAMANHO`, `SUBSTITUIR`, `CONTEM`, `COMECA_POR`, `JUNTAR`, `MASCARA`.
- **Números:** `ARREDONDAR`, `ARRED_CIMA`, `ARRED_BAIXO`, `ARRED_MULTIPLO`, `ABS`, `MIN`, `MAX`, `SOMA`, `MEDIA`,
  `RESTO`, `POTENCIA`.
- **Datas:** `HOJE`, `AGORA`, `ANO`, `MES`, `DIA`, `DIA_SEMANA`, `SOMAR_DIAS`, `SOMAR_MESES`, `SOMAR_DIAS_UTEIS`,
  `DIAS_ENTRE`, `DIAS_UTEIS_ENTRE` e `FIM_DO_MES`. Os dias úteis contam com os feriados nacionais de Portugal.
- **Lógica:** `SE`, `E`, `OU`, `NAO`, `VAZIO`, `SE_VAZIO`, `ESCOLHER`.
- **Conversão:** `TEXTO(valor; "0,00")`, `NUMERO`, `DATA`.
- **Portugal:** `NIF_VALIDO`, `CODIGO_POSTAL`, `TELEFONE_PT`, `IBAN_VALIDO`.

### Onde vive o motor
Num pacote partilhado, `packages/formulas`, usado pelo backend e pelo frontend: o mesmo motor avalia no servidor e
pré-visualiza no browser.

## Funções novas
- **Funções do utilizador**, em Configurações › Funções (só o Administrador):
  - cada uma tem nome, parâmetros com tipo, descrição, exemplo e corpo (uma fórmula);
  - exemplo: `PRECO_COM_IVA(preco; taxa)` = `ARREDONDAR(preco * (1 + taxa); 2)`;
  - não pode haver recursão;
  - uma função em uso não se apaga;
  - mudar uma função volta a verificar as fórmulas que a usam e oferece recalcular.
- **Funções em código**, para o que a linguagem não faz (um cálculo fiscal, uma tabela da empresa):
  - os módulos do CRM e as extensões instaladas registam funções **puras e síncronas** com nome, parâmetros, tipo do
    resultado e documentação;
  - nas extensões, isto acrescenta ao SDK `ctx.formulas.register(...)`, e o contrato passa à 1.1.0;
  - o nome leva o id da extensão (`minha-extensao.NOME`), para não chocar com outras;
  - correm só no servidor (o browser pré-visualiza através do servidor);
  - têm o mesmo disjuntor das extensões;
  - se uma extensão for desligada, as fórmulas que usam as funções dela passam a dar erro, e a lista dos campos
    avisa.
- **Catálogo de funções:** lista com pesquisa e paginação, a documentação de cada função, exemplos e onde é usada.

## Onde se aplica
- **Sempre no servidor, ao gravar, em todos os caminhos:** um serviço central (`FieldRulesService`) é chamado na
  criação e na alteração de cada módulo. Os campos personalizados passam pelo mesmo caminho.
- **Registos que já existem:** mudar uma regra ou uma fórmula não reescreve nada sozinho. Há uma opção «Aplicar aos
  registos existentes»:
  - mostra quantos registos mudam, com exemplos de antes e depois;
  - corre em segundo plano, com progresso e auditoria.
- **Campos que não aceitam regras nem fórmulas:**
  - ids e números sequenciais (EQ-0001…);
  - estados com fluxo próprio;
  - ligações (empresa, responsável);
  - datas de sistema.

  O dicionário diz o que cada campo aceita.
- **Sem configuração, nada muda:** as regras por omissão dos campos de base são o comportamento de hoje.

## Pacotes
| Pacote | Entrega | Risco |
|---|---|---|
| **F1 — Dicionário de campos e regras por tipo** | Dicionário dos campos de base de todos os módulos (com teste estrutural); regras por tipo (tabela acima) aplicadas ao gravar, nos campos de base e personalizados; Configurações › Campos (por tipo de registo: de base e personalizados), com o separador «Formatação»; «Aplicar aos registos existentes» | Alto: toca na gravação de todos os módulos |
| **F2 — Motor de fórmulas** | `packages/formulas` (analisador, verificação dos tipos, intérprete, catálogo inicial); os quatro usos por campo; editor com autocompletar dos campos e das funções e pré-visualização com um registo escolhido; campos calculados guardados e recalculados; as regras do F1 passam a ser fórmulas pré-definidas | Alto |
| **F3 — Funções novas** | Funções do utilizador; funções dos módulos e das extensões (SDK 1.1.0); catálogo das funções com a documentação e os sítios onde se usam | Médio |
| **F4 — Fórmulas com registos ligados** (proposta, para depois) | Referências a registos ligados (`{empresa.nif}`), recalculadas quando o registo ligado muda; condições das automações por fórmula; fórmulas nas variáveis dos templates de email | Médio |

## Regra para os módulos novos (a partir do F1)
Cada módulo novo:
- declara os seus campos no dicionário;
- passa as gravações pelo serviço das regras;
- aceita campos personalizados.

Os testes estruturais falham se faltar alguma destas coisas. Faz parte do «feito» de cada pacote, a começar no 9g.

## Ordem
**F1 → F2 → F3**, e depois volta-se à Fase 9 (9g → 9k). O F4 fica para depois do 9k, ou para quando fizer falta.

## Decisões propostas (a confirmar no plano detalhado de cada pacote)
- A linguagem é em português, ao estilo do Excel (`;` e vírgula decimal). A alternativa seria usar os nomes em inglês
  do Excel original.
- As regras e as fórmulas aplicam-se ao gravar. Os registos antigos só mudam com «Aplicar aos registos existentes».
- Os campos calculados guardam-se, em vez de se calcularem ao ler.
- Só o Administrador configura, e tudo fica na auditoria.
- Funções em código só através de módulos e extensões instaladas: não se escreve JavaScript na interface.
- Não há expressões regulares livres na primeira versão.

---

## Pacote F1 — Dicionário de campos e regras por tipo (plano, 2026-12-14)
**Objetivo:** cada campo de cada tipo de registo, de base ou personalizado, passa a ter regras configuráveis conforme
o tipo. Aplicam-se no servidor sempre que se grava. Os registos que já existem só mudam quando se pede.

### O que já existe (e conta para o F1)
- **Campos personalizados:** valida-os um só sítio (`toValueColumns`), chamado pelo serviço dos campos e pela importação
  do catálogo.
- **Campos de base:** gravam-se por muitos caminhos:
  - os serviços de cada módulo;
  - a conversão das leads;
  - as encomendas pela API (cria empresas e contactos);
  - a importação do catálogo;
  - as ações das automações e dos fluxos;
  - as recorrências.

  Nenhum usa escritas aninhadas destes modelos (verificado).
- **Configuração em memória:** os módulos e as permissões já a guardam em memória, com `reload()` quando muda, e os
  testes recarregam-na.
- **Dias úteis:** `addBusinessDays` conta de segunda a sexta (os feriados ficaram para depois).

### Dicionário (código: `src/field-rules/field-dictionary.ts`)
Cada tipo de registo do registo dos campos personalizados (`entity-registry.ts`) tem a lista dos seus **campos de
base configuráveis**:
- chave e rótulo;
- tipo: texto curto, texto longo, número, monetário, data, data e hora, email, telefone ou URL;
- o modelo e a coluna do Prisma;
- obrigatório de base, comprimento máximo e casas decimais da coluna.

Ficam de fora:
- ids e números sequenciais;
- estados, ligações e listas fixas (enums);
- totais calculados;
- datas de sistema (fechado, enviado, prazos do SLA).

| Tipo de registo | Campos de base configuráveis |
|---|---|
| Empresas | nome*, nome fiscal, NIF, telefone, email, website, morada, código postal, localidade, país, observações |
| Contactos | nome*, cargo, departamento, telefone, telemóvel, email, observações |
| Leads | nome*, empresa, NIF, cargo, telefone, email, próxima ação (data e hora), observações |
| Oportunidades | título*, valor, margem estimada, motivo da perda |
| Tarefas | título*, descrição, resultado, prazo, início e fim marcados (data e hora); da assistência: marca, modelo, n.º de série, problema*, diagnóstico, resolução |
| Produtos | referência (SKU)*, código de barras, nome*, descrição, preço de venda, stock mínimo |
| Encomendas | referência do cliente, morada de entrega, observações |
| Propostas | título*, referência externa, válida até, observações |
| Equipamentos | nome, marca, modelo, n.º de série, localização, data de compra, garantia até, observações |
| Contratos | título*, mensalidade, páginas incluídas (P/B e cor), preço por página (P/B e cor), início*, fim, observações |

(* obrigatório de base: a regra «obrigatório» está sempre ligada.)

**Testes estruturais:**
- cada campo do dicionário existe no modelo do Prisma, com um tipo de coluna compatível;
- cada tipo de registo do registo tem dicionário;
- cada tipo de registo tem um caso no e2e genérico (ver Validação).

Um módulo novo que se esqueça disto faz falhar os testes.

### Regras (JSON validado por tipo)
| Tipo | Transformar (sempre que o campo se grava) | Validar (só quando o valor muda) |
|---|---|---|
| Texto curto | aparar; juntar os espaços seguidos; tirar os acentos; maiúsculas: Iniciais (com «de, da, do, das, dos, e» em minúsculas) / Nome de empresa (como Iniciais, mais «Lda.», «S.A.», «Unipessoal» e as siglas até 4 letras escritas em maiúsculas) / MAIÚSCULAS / minúsculas / só a primeira; formato: NIF (só os dígitos), código postal (`0000-000`), IBAN (maiúsculas, em grupos de 4), matrícula (`AA-00-00`), máscara (`9` dígito, `A` letra, `#` letra ou dígito, o resto literal) | comprimento mínimo e máximo; o formato (NIF com o dígito de controlo, IBAN com o mod 97, matrícula com pares só de letras ou só de dígitos, máscara) |
| Texto longo | aparar; maiúscula no início de cada frase | comprimento mínimo e máximo |
| Número, monetário | casas decimais (até às da coluna) e arredondamento: ao mais próximo / para cima / para baixo; ao múltiplo (ex.: 0,05, 5, 100) | mínimo e máximo |
| Data | — | não no passado; não no futuro; até N dias à frente; só dias úteis (segunda a sexta), contados no dia de Lisboa |
| Data e hora | arredondar aos 5, 10, 15, 30 ou 60 minutos | as mesmas da data |
| Email | aparar; minúsculas | domínios recusados |
| Telefone | internacional (`+351 912 345 678`; nove dígitos sem indicativo levam o +351; `00` passa a `+`) / só os dígitos | só dígitos (com `+` no início) e entre 6 e 15 dígitos |
| URL | aparar; acrescentar `https://` se faltar | — |
| Sim/não, lista, seleção múltipla (só nos personalizados) | — | seleção múltipla: máximo de escolhas |
| Todos | valor por omissão (fixo; nos de base, só nos que não são obrigatórios de base) | obrigatório |

**Princípios:**
- **Transformar nunca falha.** Um valor que não cabe no formato (um NIF errado) fica como veio, e é a validação que o
  recusa.
- **A validação só corre quando o valor muda.** Uma regra nova não impede que se edite um registo antigo que não a
  cumpra, enquanto não se mexer nesse campo. Na prática:
  - um valor inválido leva a uma leitura do valor guardado: se é igual, passa;
  - só esse caso faz uma leitura extra, e fora da transação.
- **Valor por omissão:** só ao criar, quando o campo vem vazio. Nos personalizados (que se gravam num pedido à parte da
  ficha), o formulário da ficha nova pré-preenche-o.
- **Ao gravar as regras:** são validadas pelo tipo (mínimo ≤ máximo, máscara até 50 caracteres, domínios válidos,
  casas decimais até às da coluna). O valor por omissão passa pelas próprias regras.
- **Os mesmos erros de hoje:** um 400 «Rótulo»: motivo.

### Onde se aplica
- **Campos de base:** um *middleware* do Prisma (`FieldRulesService`) nas escritas (`create`, `createMany`, `update`,
  `updateMany`, `upsert`) dos modelos do dicionário. Apanha todos os caminhos sem mexer em cada serviço; dentro de
  transações também.
  - As regras ficam em memória e recarregam-se quando mudam, como os módulos e as permissões.
  - Não há leituras na transação: só a validação de um valor inválido lê o valor guardado (ver acima).
- **Campos personalizados:** em `toValueColumns`, com o valor guardado para «só quando muda».
- **As verificações de valores únicos** que alguns serviços fazem (SKU, série) comparam o valor como veio. O índice
  único da base continua a proteger, e esses serviços já devolvem 409.

### Aplicar aos registos existentes
- **Pré-visualização:** quantos mudam, até 10 exemplos de antes e depois, e quantos não servem o formato (ficam como
  estão).
- **Aplicar:** corre em segundo plano, um registo de cada vez, com uma escrita condicional (só se o valor ainda for o
  lido).
  - Só transformações: não valida nem dispara automações.
  - Guarda o progresso em `FieldRuleRun`; há uma de cada vez por campo.
  - Fica na auditoria.
  - Se o servidor reiniciar a meio, a execução fica «interrompida» e pode correr-se outra vez.

### Modelo
- **`FieldSetting`** (campos de base): tipo de registo, campo, regras (JSON), quem mudou e quando. Único por tipo de
  registo e campo.
- **`CustomField.rules`** (JSON) nos personalizados.
- **`FieldRuleRun`**: tipo de registo e campo (ou o campo personalizado, com cascata), estado (a correr / feito /
  falhou / interrompido), total, mudados, ignorados, quem e quando. Só uma «a correr» por campo (índice único
  parcial).

### Permissões e auditoria
- Só o Administrador vê e muda as regras e aplica-as aos registos existentes.
- Fica na auditoria: `field_rule.updated` e `field_rule.applied`, e os campos personalizados como hoje.
- Não é um módulo opcional: faz parte do núcleo. Os tipos de registo de módulos desligados não aparecem (404, como nos
  campos personalizados).

### API
- `GET /field-rules/:entityType`: os campos de base (do dicionário) com as regras, e os personalizados.
- `PUT /field-rules/:entityType/:field`: grava as regras de um campo de base. As dos personalizados vão no diálogo do
  campo (`rules`).
- `POST /field-rules/try`: experimenta regras num valor, devolve o resultado ou o erro (para o diálogo).
- `POST /field-rules/:entityType/:field/preview` e `/apply`, e `GET /field-rules/runs/:id` (progresso). Para um campo
  personalizado, o campo é `custom:<id>`.

### Interface
- **Configurações › Campos** (a página dos «Campos Personalizados» passa a ter este nome):
  - os mesmos separadores por tipo de registo;
  - em cima, os **campos de base**, com o tipo e o resumo das regras;
  - em baixo, os **personalizados**, como hoje.
- **Diálogo «Regras»** (o mesmo nos campos de base e no separador novo do diálogo do campo personalizado):
  - as opções do tipo do campo;
  - uma caixa «Experimentar» que mostra o resultado ou o erro enquanto se escreve;
  - depois de gravar, «Aplicar aos registos existentes», que pré-visualiza, confirma e mostra o progresso.
- As fichas mostram o valor gravado, já transformado, e os erros do servidor como hoje.

### Fora do F1
- Fórmulas e valores por omissão calculados (F2).
- Funções novas (F3).
- Os feriados nos dias úteis.
- Texto de ajuda e asterisco de obrigatório nos formulários dos campos de base: o servidor recusa com a mensagem.
- Valor por omissão dos personalizados gravado pelo servidor quando a ficha se cria pela API ou pela entrada por email.
- Regras nos campos das linhas (linhas de propostas e encomendas) e nos utilizadores.
- Aplicar aos registos existentes nas regras de validação (só transformações).

### Migração
- Só acrescenta: a tabela `FieldSetting`, a coluna `CustomField.rules`, a tabela `FieldRuleRun` com o enum do estado,
  CHECKs (textos não vazios, contadores ≥ 0, uma só origem) e o índice parcial.
- Ensaio numa cópia da base de desenvolvimento, com reversão.

### Validação prevista
- **Unitários:**
  - cada transformação e validação, com casos portugueses: nomes com partículas, Lda./S.A., NIF, código postal, IBAN,
    matrícula, máscara, telefones, arredondamentos com Decimal, datas em Lisboa;
  - validação das regras;
  - idempotência: transformar duas vezes dá o mesmo.
- **E2E:**
  - regras por API (só Administrador, validação, auditoria);
  - **um caso por tipo de registo**, que cria pela API com uma regra «MAIÚSCULAS» e confere o valor gravado (o teste
    falha se faltar um tipo de registo);
  - os caminhos indiretos (conversão da lead, encomenda pela API, ação da automação, importação do catálogo);
  - validação só quando muda;
  - valor por omissão e obrigatório;
  - personalizados;
  - pré-visualizar e aplicar (escrita condicional, uma de cada vez, interrompida).
- **Prova por mutação**, **ensaio da migração** e **browser** (regras, experimentar, aplicar com progresso).

### Execução do F1 (2026-12-14)
**Implementado como planeado**, com estes pormenores:
- **Pré-visualização** é `GET /field-rules/:entityType/:field/preview` (não grava nada; os POST de Administrador têm
  de ter auditoria). Lista das execuções: `GET /field-rules/runs?entityType=&field=` (as últimas 5).
- **«Experimentar»** é da área «trabalho do dia a dia» (o «Leitura apenas» não), e não do Administrador só: o mesmo
  endpoint serve, mais tarde, para mostrar nas fichas como fica um valor. O controlador é do núcleo (lista da cobertura
  dos módulos); o módulo de cada tipo de registo verifica-se no serviço.
- **Pré-visualização e aplicação contam o mesmo:** um valor que muda mas não cumpre as validações (um NIF com o dígito
  de controlo errado) não conta como «muda» e fica como está («ficaram como estavam» na execução).
- **Escrita condicional** com `equals` nas colunas JSON. Os números saem da transformação já no tipo da coluna
  (Decimal só nas colunas Decimal), sem conversão no middleware.
- **Campos personalizados:** as regras são uma secção recolhível do diálogo do campo (não um separador), com
  «Experimentar» depois de o campo existir e «Aplicar» depois de gravar; mudar o tipo de um campo novo recomeça-as. Na
  ficha, o valor por omissão aparece pré-preenchido e assinalado até se guardar.
- **Menu e página:** «Campos» (o endereço `/configuracoes/campos-personalizados` mantém-se); a auditoria tem o grupo
  «Regras dos campos».

**Validação:**
- 9 e2e novos (`field-rules.e2e-spec.ts`: um caso por tipo de registo, criado pela API, que falha se faltar um tipo; a
  conversão da lead, a lead pela API pública, os campos da assistência; `createMany`/`updateMany`; validar só quando muda,
  obrigatório, omissão, números Float e Decimal, datas; personalizados; aplicar, escrita condicional, uma de cada vez,
  interrompidas) e 20 unitários (`field-rules.spec.ts`, `field-dictionary.spec.ts`). Bateria completa: 699 e2e e 484
  unitários.
- **Prova por mutação:** 35 de 35 apanhadas. Na primeira passagem escaparam cinco (o `createMany`, a conversão para
  Decimal, os inválidos na contagem, a escrita condicional e a validação ao aplicar nos personalizados); os testes
  ganharam esses casos e a conversão para Decimal saiu (o Prisma aceita números nas colunas Decimal), com duas
  mutações novas no seu lugar.
- **Migração:** escrita à mão e conferida com o Prisma (sem diferenças); ensaiada numa cópia da base de desenvolvimento
  (CHECKs das regras como objeto, dos textos, dos contadores, do fim e do motivo, do campo personalizado; uma regra
  por campo; uma execução a correr por campo; o que se apaga com o campo e com o utilizador; sem desvio; reverte para
  um estado igual ao original). Aplicada à base de desenvolvimento depois de uma cópia de segurança.
- **Browser** (base de testes): página «Campos» com os campos de base e o resumo das regras; regras do «Nome» (nome de
  empresa, aparar) com «Experimentar»; ver o que muda e aplicar («Acme Lda» → «Acme Lda.»); campo personalizado com
  múltiplo de 100 e omissão 500 (pré-preenchido na ficha; 1234 grava 1200); NIF inválido na ficha recusado com a
  mensagem do servidor.
- **Docker:** o Desktop não arrancava (sockets antigos de 9/12 numa cópia privada do `%LOCALAPPDATA%` da app, por ter
  sido lançado de dentro dela); arrancado pelo terminal, ficou bom.

---

## Pacote F2 — dividido em F2a e F2b (plano, 2026-12-14)
O F2 tal como estava (motor, quatro usos, editor, campos calculados guardados e recalculados) é o maior pacote da
fase e toca outra vez na gravação de todos os módulos. Divide-se em dois, como os pacotes da Fase 9:
- **F2a — Motor de fórmulas e três usos:** transformar, valor por omissão e validar. Nenhum destes usos grava nada
  noutro sítio: corre dentro da gravação que já existe.
- **F2b — Campos calculados:** o quarto uso. Campos só de leitura, guardados, recalculados quando muda um campo de que
  dependem (também entre os de base e os personalizados), sem ciclos, com o erro marcado na ficha e na página do campo,
  e «Recalcular os registos existentes».

## Pacote F2a — Motor de fórmulas: transformar, valor por omissão e validar (plano, 2026-12-14)

### O motor (`packages/formulas`, `@opencrm/formulas`)
- **TypeScript puro, sem dependências.** Compila para `dist` (CommonJS) para o backend; o frontend usa o código-fonte
  (alias do Vite e do `tsc`), como faz com os tipos partilhados. Os Dockerfiles e o CI passam a construí-lo antes do
  backend (`pnpm -r build` já segue a ordem das dependências).
- **Analisador:** devolve a árvore com a posição de cada pedaço; um erro diz a posição e o que se esperava («falta um
  `)`», «`.` não é decimal: usa a vírgula»).
- **Linguagem:**
  - números com vírgula decimal (`1,5`);
  - texto entre aspas (`""` para uma aspa);
  - `VERDADEIRO` e `FALSO`;
  - `VALOR`, o valor que chegou;
  - campos `{nif}`;
  - operadores `+ - * / ^ & = <> < <= > >=` e o `-` à frente;
  - funções `NOME(a; b)`; os nomes não distinguem maiúsculas.
- **Tipos:**
  - texto, número, data, sim/não, lista e vazio;
  - nas funções que aceitam vários, «qualquer».
- **Verificação ao gravar a fórmula:**
  - os campos e as funções existem e o número de argumentos está certo;
  - os tipos encaixam;
  - o resultado é do tipo do uso: o do campo ao transformar e na omissão, sim/não ao validar.
- **Intérprete:**
  - **números:** com 15 algarismos significativos depois de cada conta, como o Excel (`0,1 + 0,2 = 0,3`);
  - **vazio:**
    - nas contas, um vazio vale 0;
    - ao juntar texto, vale `""`;
    - ao comparar, só é igual a vazio ou a `""`;
  - **datas:**
    - contam-se no relógio de Lisboa;
    - um campo «data» é o dia;
    - um campo «data e hora» passa para a hora de Lisboa e volta ao gravar;
  - **erros:** divisão por zero, conversões impossíveis, argumentos fora do domínio. Cada erro traz a mensagem e a
    posição da função.
- **Limites:**
  - fórmula com até 2 000 caracteres e 64 níveis;
  - até 10 000 passos por avaliação;
  - textos até 10 000 caracteres;
  - sem expressões regulares livres.
- **Catálogo inicial:** o da secção «Funções pré-definidas», cada função com a categoria, a assinatura, a descrição e
  um exemplo. Servem o autocompletar e a ajuda do editor; a página do catálogo chega no F3. Acrescentos:
  - para as regras do F1 caberem em fórmulas: `APARAR_PONTAS`, `JUNTAR_ESPACOS`, `NOME_EMPRESA`, `PRIMEIRA_MAIUSCULA`,
    `FRASES`, `NIF`, `IBAN`, `MATRICULA`, `MASCARA_VALIDA`, `CODIGO_POSTAL_VALIDO`, `MATRICULA_VALIDA`,
    `TELEFONE_DIGITOS`, `EMAIL_VALIDO`, `URL`, `MULTIPLO_CIMA`, `MULTIPLO_BAIXO`, `ARRED_HORA`;
  - também `DIA_UTIL`, `FERIADO`, `SE_ERRO` e `DATA(ano; mês; dia)`.
- **Feriados:** os nacionais de Portugal, incluindo a Sexta-feira Santa, a Páscoa e o Corpo de Deus, que se calculam a
  partir da Páscoa. O Carnaval e os feriados municipais ficam de fora.
- **Uma só implementação das transformações:** as funções portuguesas do F1 (iniciais, nome de empresa, NIF, código
  postal, IBAN, matrícula, máscara, telefone) passam para o pacote, e as regras do F1 usam-nas daí. O
  comportamento é o mesmo, e há testes que o garantem.

### Os três usos
As regras de cada campo (`FieldSetting.rules` nos campos de base e `CustomField.rules` nos personalizados) ganham
quatro chaves, para todos os tipos de campo:
- `transformFormula`: transformar. É **em alternativa** às transformações do modo fácil.
- `defaultFormula`: valor por omissão. É em alternativa ao valor fixo. As datas passam a ter valor por omissão, mas só
  por fórmula (`HOJE()`, `SOMAR_DIAS_UTEIS(HOJE(); 2)`).
- `validateFormula` e `validateMessage`: validar. Juntam-se às validações do modo fácil; a mensagem é obrigatória.

Não é precisa uma migração nova: as regras já são JSON com CHECK de objeto.

**Ordem ao gravar:** transformar (o modo fácil ou a fórmula); depois o valor por omissão, só ao criar e se o campo não
vier; depois validar (o modo fácil, depois a fórmula); depois o que cada módulo já valida.

**Erros:**
- uma fórmula que dá erro ao transformar ou ao validar recusa a gravação com «Campo: erro na fórmula — …»;
- uma validação que dá FALSO recusa-a com a mensagem.

**«Validar só quando muda», como no F1:** a fórmula de validação corre quando a escrita traz o campo ou um dos
campos que ela lê. Se falhar mas nada disso tiver mudado em relação ao que está guardado, deixa gravar.

### Que campos uma fórmula lê
- **Campos de base:** os outros campos de base do mesmo registo (da mesma tabela).
  - Ao criar: o que vem na escrita.
  - Ao alterar: o que vem, completado com o que está guardado. O guardado só se lê quando a fórmula precisa de campos
    que não vêm.
  - Numa alteração em massa (`updateMany`) cujas fórmulas leem campos que não vêm: avalia-se registo a registo, e os
    registos que dão o mesmo resultado gravam-se juntos (o mesmo `next` do middleware, com o filtro restringido aos
    ids, dentro da transação).
- **Campos personalizados:** os campos de base do registo (na tarefa, também os da assistência) e os outros
  personalizados que se aplicam a ele, com os valores que vêm na mesma gravação por cima dos guardados.
- Um campo de base **não lê personalizados** no F2a, porque estes gravam-se depois da ficha (fica para o F2b, com o
  recálculo).
- **Nomes dos campos nas fórmulas:**
  - campos de base: uma referência portuguesa fixa por campo (`{nome}`, `{nif}`, `{nome_fiscal}`,
    `{codigo_postal}`…), no dicionário, com um teste que a fixa;
  - campos personalizados: o seu `fieldName` (`{volume_mensal}`).
  - Um campo personalizado novo cujo nome coincida com um de base leva um sufixo (`email_2`). Se o nome vier escrito,
    recusa-se.
- **Campos em uso:**
  - um campo personalizado que uma fórmula lê não se apaga, nem muda de tipo, e a mensagem diz onde é usado;
  - a lista dos campos de base é fixa no código.

### Servidor
- **Validação:** as regras validam-se com o contexto (os campos que o campo pode ler e os seus tipos) ao gravar as
  regras. A cada gravação só se analisa a sintaxe, porque a árvore fica em cache.
- **Aplicação:**
  - campos de base: o middleware do F1;
  - campos personalizados: `toValueColumns`, que passa a receber os valores do registo.
- **«Experimentar»:**
  - passa a aplicar as fórmulas, e o valor por omissão quando o valor vem vazio;
  - pode receber um registo (`entityId`) para as fórmulas lerem os campos dele. Com registo, é só para o
    Administrador.
- **Escolher o registo:** `GET /field-rules/:entityType/records?search=` (Administrador). Devolve os primeiros 20 que
  correspondem, pela designação de cada tipo (nome, título, referência ou número).
- **Valores por omissão dos personalizados na ficha:** `GET /custom-fields/defaults?entityType=&entityId=`, com a
  mesma permissão de ler os valores. Calcula no servidor o valor fixo ou a fórmula dos campos sem valor guardado. A
  ficha pré-preenche com isso, em vez de ler as regras.
- **Pré-visualizar e aplicar aos registos existentes:**
  - contam com a fórmula de transformar;
  - nos campos de base, leem também as colunas de que a fórmula precisa;
  - nos personalizados, leem os valores do registo, aos lotes.

### Interface
- **Editor de fórmulas** (`FormulaInput`):
  - à medida que se escreve, o motor do browser verifica a fórmula e mostra o erro com o sítio assinalado;
  - autocompletar dos campos (ao escrever `{`) e das funções (ao escrever letras), com a assinatura e a descrição;
  - Tab ou Enter escolhem a sugestão.
- **Regras do campo:** ganham a secção «Fórmulas (avançado)», com transformar, valor por omissão, validar e a
  mensagem.
  - «Ver como fórmula» mostra a fórmula equivalente às transformações do modo fácil.
  - «Passar a fórmula» copia essa fórmula para a fórmula de transformar e limpa o modo fácil.
- **«Experimentar»** ganha um seletor com pesquisa de um registo, para as fórmulas lerem os campos dele.
- **Ajuda das funções:** uma lista com pesquisa, dentro do editor.

### Fora do F2a
- Campos calculados e o recálculo (F2b).
- Campos de base que leem personalizados (F2b).
- Funções do utilizador e das extensões, e a página do catálogo (F3).
- Campos de registos ligados (F4).
- Fórmulas nas linhas das propostas e das encomendas.

### Validação prevista
- **Unitários do motor:**
  - analisador: posições e mensagens;
  - tipos;
  - cada função do catálogo, com casos portugueses;
  - feriados de vários anos e dias úteis;
  - datas em Lisboa na mudança da hora;
  - limites (passos, profundidade, tamanho);
  - os 15 algarismos.
- **Equivalência:** para cada combinação de regras do modo fácil, a fórmula de «Ver como fórmula» dá o mesmo que as
  regras, numa bateria de valores.
- **Regras:** validação das fórmulas com o contexto (campo inexistente, tipo errado, resultado errado) e a
  exclusividade entre o modo fácil e a fórmula.
- **E2E:**
  - fórmula de transformar, de omissão e de validar num campo de base;
  - o mesmo num personalizado que lê um campo de base e outro personalizado;
  - erro ao avaliar recusa a gravação;
  - validar só quando muda (incluindo quando muda só o campo lido);
  - `updateMany` com fórmulas que leem outros campos (resultados diferentes por registo);
  - experimentar com um registo (Administrador sim, os outros não);
  - pesquisa de registos;
  - valores por omissão na ficha;
  - campo personalizado em uso não se apaga;
  - aplicar com fórmula;
  - nomes dos personalizados sem colisão com os de base.
- **Prova por mutação.** O motor também é coberto pelos unitários.
- **Browser:**
  - escrever uma fórmula com erro (vê-se a posição);
  - autocompletar;
  - «Ver como fórmula» e «Passar a fórmula»;
  - experimentar com um registo;
  - gravar uma ficha com transformação, omissão e validação.
- **Docker:** as três imagens constroem com o pacote novo.

### Execução do F2a (2026-12-14)
**Implementado como planeado**, com estes pormenores:
- **Pacote:** `packages/formulas` compila para CommonJS (`dist/`, fora do git). O backend usa o `dist/` (compilado no
  CI com `pnpm -r build`, no Docker antes do backend e no `pnpm dev` pelo `dev-setup`); o frontend usa o código-fonte
  (alias do Vite e `paths` do TypeScript) e os testes também (`moduleNameMapper` do Jest). Os testes do motor correm no
  backend (`src/formulas/formulas.spec.ts`).
- **As fórmulas leem o registo ao gravar:** no middleware, uma alteração lê do registo guardado as colunas de que as
  fórmulas precisam e não vêm na escrita. Num `updateMany` que precise delas, a escrita faz-se registo a registo,
  agrupada pelo resultado (uma escrita por grupo, com o `where` restrito aos ids).
- **Validar por fórmula ao criar:** corre sempre (não há valor «que já estava»); ao alterar, só quando muda o campo ou
  um campo que ela lê. Também corre com o campo vazio (para «obrigatório se…»): quem quer deixar passar o vazio
  escreve `OU(VAZIO(VALOR); …)`.
- **«Experimentar» com um registo:** `entityId` no `POST /field-rules/try`, só para o Administrador (404 se o registo
  não existir); a resposta diz se o valor veio do valor por omissão (`defaulted`). Pesquisa dos registos:
  `GET /field-rules/:entityType/records?search=` (até 20, pelo nome ou pelo número). Campos que as fórmulas podem
  ler: `GET /field-rules/:entityType/context?field=&scopeId=`.
- **Ficha:** os valores por omissão dos personalizados vêm do servidor (`GET /custom-fields/defaults`), fixos ou por
  fórmula; uma fórmula que dá erro deixa o campo sem pré-preenchimento.
- **Aplicar aos existentes:** a escrita condicional corre fora do middleware (contexto `AsyncLocalStorage`), para a
  fórmula não se aplicar duas vezes — o e2e com uma fórmula que não é idempotente apanhou que o pedido do Prisma
  (preguiçoso) saía do contexto; agora é esperado dentro dele.
- **Limitações** (para o F2b/F3): a validação de um personalizado não volta a correr quando se grava só um campo de
  base que ela lê; uma fórmula que lê outro campo que vem na mesma gravação vê-o antes de transformado; no seletor de
  «Experimentar», dois registos com o mesmo nome só se distinguem pela ordem.

**Validação:**
- 8 e2e novos (`field-formulas.e2e-spec.ts`) e 40 unitários (`formulas.spec.ts`, `field-formulas.spec.ts` — com a
  equivalência de «Ver como fórmula» com o modo fácil em todas as combinações de texto, números, telefone, URL, email
  e data e hora —, e as referências do dicionário). Bateria completa: 707 e2e e 524 unitários.
- **Prova por mutação:** 30 de 31 apanhadas (motor, analisador, feriados, arredondamentos, conversões, regras,
  middleware, personalizados). A que escapou («`SE_ERRO` esconde o limite de passos») é equivalente: depois de passar
  o limite, o contador não volta atrás e o segundo argumento volta a falhar; a verificação explícita fica como defesa.
- **Browser** (base de testes): validação por fórmula do código postal (erro do campo mal escrito com a posição,
  autocompletar das funções e da assinatura, «Experimentar» com um registo de Portugal recusado com a mensagem);
  «Ver como fórmula» e «Passar a fórmula» no nome fiscal; ficha nova com o nome fiscal transformado e o código postal
  recusado pela fórmula; personalizado de data com valor por omissão por fórmula que lê o país (21/12/2026 em
  Portugal, 14/01/2027 em Espanha), pré-preenchido na ficha. O autocompletar deixava o cursor depois do «)» (posto com
  `requestAnimationFrame`); passou a `useLayoutEffect`.
- **Docker:** as quatro imagens constroem; a do backend carrega o motor (`ARREDONDAR(1,005; 2)` = 1,01).
- **Fora do F2a, encontrado no browser:** criar uma empresa na ficha com o email vazio falha («email must be an
  email») e a ficha mostra uma mensagem genérica — já acontecia antes; fica para uma correção à parte.

## Pacote F2b — Campos calculados (plano, 2026-12-17)
O quarto uso das fórmulas: um campo **calculado** não se escreve. O servidor calcula-o a partir de outros campos do
registo, guarda o resultado e volta a calculá-lo quando muda um campo de que depende. Por estar guardado, entra na
pesquisa e nos filtros como qualquer outro campo personalizado.

### Que campos podem ser calculados
- **Só os personalizados**, de qualquer tipo. A fórmula lê os campos de base do registo e os outros personalizados,
  incluindo outros calculados (como as fórmulas do F2a).
- **Os de base não.** Cada módulo escreve os seus campos com regras próprias (o valor do negócio, as datas do SLA, os
  totais da encomenda), e as fichas dos módulos não sabem pôr um campo de base só de leitura. Para um valor calculado
  cria-se um personalizado. Os campos de base continuam com transformar, valor por omissão e validar.
- **Campos de base que leem personalizados** (previsto para o F2b em «Fora do F2a») também ficam de fora: obrigava o
  middleware de cada tabela a ler os valores personalizados em todas as escritas. Passa para o F4, com os campos de
  registos ligados, que tem o mesmo problema.

### A regra
- `computeFormula` nas regras do campo. O resultado tem de ser do tipo do campo (verificado ao gravar a fórmula, como
  no F2a). Uma lista de opções tem de dar uma das opções; uma seleção múltipla, uma lista de opções.
- **Junta-se só ao modo fácil de transformar** (arredondar, maiúsculas…), aplicado ao resultado: «calcular e
  arredondar a 2 casas». Não se junta à fórmula de transformar, ao valor por omissão (fixo ou por fórmula), às
  validações nem ao «obrigatório» (o campo não se escreve, não há o que validar). Recusa-se com a razão.
- **Ciclos:** recusa-se uma fórmula que, direta ou indiretamente, se leia a si própria («Lucro lê Margem, que lê
  Lucro»), com o caminho na mensagem.
- `VALOR` não existe numa fórmula de calcular (não há valor escrito).

### Quando se calcula
Sempre na **mesma transação** da gravação que o provoca, para o valor calculado nunca ficar diferente do que lê (e
desaparecer com ela, se ela for revertida):
- **Campos de base** (middleware do Prisma, a seguir à escrita): ao criar um registo, todos os calculados dele; ao
  alterar, os que leem uma coluna escrita (e os que leem esses). As leituras e as escritas extra passam pelo mesmo `next`
  do middleware, para correrem dentro da transação, se houver. No `updateMany`, os ids leem-se antes da escrita; o
  `createMany` passa a `createManyAndReturn` (só os ids) para se saber que registos nasceram.
- **Campos personalizados** (`POST /custom-fields/values` e a importação do catálogo): os calculados que leem um campo
  que mudou entram na mesma transação das escritas.
- **Âmbito** (tipo de tarefa): mudar o tipo de uma tarefa recalcula todos os calculados dela (passam a aplicar-se outros).
- **Ordem:** pela ordem das dependências (um calculado que lê outro calcula-se depois dele).
- **Cache:** os calculados de cada tipo de registo ficam em memória (como as regras dos campos de base) e relêem-se
  quando um campo personalizado muda. Sem calculados, as escritas não fazem nada a mais.

### Erros
Um calculado nunca impede de gravar o registo (é derivado: uma divisão por zero num campo «margem» não pode impedir de
gravar o negócio). Se a fórmula dá erro, ou o resultado não serve para o tipo do campo, o valor fica vazio e o erro
fica guardado no valor (`CustomFieldValue.computeError`):
- na ficha, o campo mostra o erro no lugar do valor;
- na página do campo, quantos registos têm erro e alguns exemplos.

### Datas que mudam sozinhas
Uma fórmula com `HOJE()` ou `AGORA()` («dias em atraso») muda sem que nada se grave. Esses calculados recalculam-se
**todas as noites** (tarefa agendada do núcleo «Recalcular os campos calculados com a data de hoje», todos os dias às 0:05) e a página
do campo avisa disso. O motor passa a marcar as funções que dependem do momento (`volatile`).

### Escrever um calculado
- `POST /custom-fields/values` com um calculado: aceita-se só se for igual ao guardado (a ficha antiga manda tudo) e
  ignora-se; diferente, recusa-se (400 «é calculado»). A ficha deixa de os mandar.
- Importação do catálogo: a coluna de um calculado ignora-se (a exportação inclui-os, e exportar e voltar a importar
  tem de continuar a não mudar nada).

### Registos que já existem
Gravar ou mudar a fórmula de um calculado **recalcula logo todos os registos** em segundo plano (com progresso), ao
contrário das regras do F1/F2a: um calculado com valores da fórmula antiga estaria simplesmente errado. Há também o
botão «Recalcular os registos existentes» (ex.: depois de um erro corrigido noutro sítio). Usa o mesmo registo das
aplicações (`FieldRuleRun`, com um tipo `RECOMPUTE`; conta registos: os que mudaram e os que ficaram com erro) e a
mesma regra de uma de cada vez por campo. As escritas não
disparam automações (como no F1).

### Interface
- No diálogo do campo personalizado, a secção «Fórmulas (avançado)» ganha «Calcular». Com ela, as outras fórmulas,
  o valor por omissão, as validações e o «obrigatório» escondem-se; ficam as transformações fáceis.
- «Experimentar» com um registo mostra o valor calculado.
- Na ficha, os calculados aparecem só de leitura, marcados «calculado», com o erro se houver. Depois de gravar
  qualquer coisa, a ficha relê os valores personalizados (os calculados podem ter mudado).
- Na lista dos campos, os calculados marcados; no diálogo, o estado do último recálculo e quantos registos com erro.

### Permissões e auditoria
Configurar continua a ser do Administrador. O recálculo pedido fica na auditoria (`field_rule.recomputed`); o
automático, ao gravar a fórmula, faz parte da alteração do campo (já auditada).

### Migração
- `CustomFieldValue.computeError` (texto, opcional).
- `FieldRuleRun.kind` (`APPLY` | `RECOMPUTE`, por omissão `APPLY`).
- Nenhuma alteração aos dados.

### Fora do F2b
- Campos de base calculados e campos de base que leem personalizados (ver acima).
- Campos de registos ligados (`{empresa.nif}`) e recálculo quando o registo ligado muda (F4).
- Funções do utilizador e das extensões (F3).
- Calculados nos relatórios e nas listagens como colunas (os relatórios ainda não mostram personalizados).

### Validação prevista
- Unitários: ordem das dependências e ciclos (com o caminho); regras (exclusividades, `VALOR` recusado, tipo do
  resultado); `volatile` no motor.
- e2e:
  - calcular ao criar e ao alterar um campo de base (só quando muda o que lê), em cadeia (calculado que lê calculado),
    e dentro de uma transação revertida (o valor também volta);
  - `updateMany` e `createMany`, com os valores por registo;
  - ao gravar personalizados; escrever um calculado (igual passa, diferente recusa);
  - erro guardado sem impedir a gravação; o erro desaparece quando a fórmula volta a dar;
  - mudar o tipo da tarefa;
  - recálculo dos existentes ao gravar a fórmula e pelo botão; a tarefa noturna só recalcula os com `HOJE()`;
  - ciclos recusados; um campo lido por um calculado não se apaga;
  - importação do catálogo (coluna ignorada; produtos novos e alterados calculados).
- Prova por mutação no cálculo, na ordem, nos ciclos e no middleware.
- Browser: um calculado «Margem» num negócio, na ficha e com um erro; o recálculo dos existentes.

### Execução do F2b (2026-12-17)
**Implementado como planeado**, com estes pormenores:
- **Na transação, pelo `next`:** dentro do middleware do Prisma, `next({ ...params, model, action, args })` corre a
  operação noutro modelo na mesma transação interativa (vê o registo ainda por confirmar, e a reversão leva as
  escritas). Confirmado numa experiência antes de implementar; os e2e provam-no (transação revertida).
- **Um `create` com `select` sem o id:** o id junta-se ao `select` (é preciso para recalcular), por isso quem chamou
  recebe também o id.
- **O `createMany`** passa a `createManyAndReturn` só com os ids e devolve a mesma `{ count }`.
- **`POST /custom-fields/values`** passou a transação interativa: os valores e os calculados que os leem gravam-se
  juntos.
- **Contagem do recálculo por registo** (o `FieldRuleRun` exige `changed + skipped <= processed`): mudou = algum valor
  mudou sem erro; com erro = algum ficou com erro.
- **Fórmula de calcular num campo de base:** recusa-se no servidor («Os campos de base não são calculados»); a
  interface só a mostra nos personalizados.
- **«Experimentar»** num calculado não pede valor: calcula com o registo escolhido (ou com os campos vazios).
- **Interface:** depois de qualquer gravação (cache de mutações do React Query), os valores personalizados à vista
  voltam a pedir-se — o valor calculado aparece sem recarregar a página.
- **Os calculados ficam em memória** e relêem-se quando um personalizado muda. Nos e2e, a suite que apaga a base sem
  passar pela API tem de os reler (o catálogo passou a fazê-lo; a suite dos calculados limpa a base no fim).

**Validação:**
- 5 e2e novos (`computed-fields.e2e-spec.ts`) e 1 no catálogo; 9 unitários (`computed-fields.spec.ts`: regras,
  ciclos com o caminho, `volatile`, ordem). Bateria completa: 714 e2e e 533 unitários.
- **Prova por mutação:** 13 de 14 apanhadas (cadeia, ordem das dependências, só gravar o que muda, erro sem
  bloquear, âmbito, calculado que lê um com erro, contagens, tarefa noturna, recálculo de um campo e dos dependentes,
  e no middleware: âmbito, `createMany`, ids do `updateMany` lidos antes, leituras na transação). A que escapou
  («recalcular mesmo quando a escrita não toca em nada que os calculados leem») é equivalente: os valores dão o mesmo
  e não se grava nada; só custa tempo. Duas sobreviventes da primeira ronda (gravar um valor igual; ler um calculado
  com erro) levaram a testes novos.
- **Browser** (base de testes): personalizado «Por volume» = `100 / {volume}` com 2 casas — «Calcular» esconde as
  outras fórmulas, o valor por omissão e as validações e desliga o «obrigatório»; gravar a fórmula recalculou as duas
  empresas (com o erro «divisão por zero»); na ficha, o campo só de leitura com o erro, e depois de gravar o volume 8,
  «12,50 €» sem recarregar; «Ver os erros», «Recalcular todos» e «Experimentar» com um registo (12,5); a lista marca
  «Calculado»; um campo de base não oferece «Calcular».
- **Docker:** as imagens do backend e do frontend constroem.

## Pacote F3 — dividido em F3a e F3b (plano, 2026-12-18)
O F3 tem duas partes independentes, com riscos diferentes. Divide-se como o F2:
- **F3a — Funções do utilizador e catálogo:** Configurações › Funções, com as funções pré-definidas e as do
  utilizador, a documentação e onde cada uma se usa. Não mexe nas extensões.
- **F3b — Funções em código:** funções registadas pelos módulos do CRM e pelas extensões instaladas
  (`ctx.formulas.register`, SDK 1.1.0), com o disjuntor e o aviso quando uma extensão se desliga.

## Pacote F3a — Funções do utilizador e catálogo (plano, 2026-12-18)

### A função
Cada função do utilizador tem:
- **Nome:**
  - letras sem acentos, algarismos e `_`, a começar por uma letra, até 40 caracteres;
  - guarda-se em maiúsculas, porque os nomes das funções não distinguem maiúsculas;
  - não pode ser o de uma função pré-definida, nem `VERDADEIRO`, `FALSO` ou `VALOR`;
  - **não muda depois de criada**: mudar o nome partiria as fórmulas que a usam. Para outro nome, cria-se outra
    função.
  - O ponto fica reservado para as funções das extensões (F3b).
- **Parâmetros:**
  - de 0 a 10, cada um com nome e tipo (texto, número, data, sim/não, lista ou qualquer);
  - todos obrigatórios;
  - os nomes seguem as regras dos nomes das funções e não se repetem.
- **Tipo do resultado**, que pode ser «qualquer».
- **Descrição e exemplo** (o exemplo é opcional), mostrados no autocompletar, na ajuda do editor e no catálogo.
- **Corpo:** uma fórmula. Exemplo: `PRECO_COM_IVA(preco; taxa)` = `ARREDONDAR(preco * (1 + taxa); 2)`.
  - Os parâmetros escrevem-se pelo nome, sem chavetas, como no `LAMBDA` do Excel.
  - O corpo **só lê os parâmetros**: não lê campos (`{…}`) nem `VALOR`. Assim, a função é igual em qualquer campo de
    qualquer módulo.
  - Pode chamar as pré-definidas e outras funções do utilizador, mas **sem recursão**, nem direta nem através de
    outra função.
  - Uma função chama outras até 8 níveis de profundidade.
  - Verifica-se como as fórmulas dos campos: sintaxe, funções, número de argumentos e tipos. O resultado tem de
    servir para o tipo declarado.
- **Limite:** até 200 funções do utilizador. É uma lista de configuração, como os funis e os tipos de tarefa, por
  isso vem completa: o editor precisa de todas para verificar e completar as fórmulas.

### No motor (`@opencrm/formulas`)
- `parse(fonte, { params })`: com os nomes dos parâmetros, um nome solto que seja um parâmetro dá um nó `param`. Sem
  `params`, nada muda.
- **Verificação:** `check` recebe os tipos dos parâmetros. Dentro de uma função, `{campo}` e `VALOR` dão um erro que
  explica que a função só lê os seus parâmetros.
- **Função do utilizador** (`FunctionDef` com `body`):
  - o intérprete avalia os argumentos e corre o corpo com os parâmetros ligados aos argumentos;
  - os passos contam para o mesmo limite de 10 000 da fórmula;
  - um erro dentro do corpo aparece na chamada, com o nome da função (ex.: «PRECO_COM_IVA: divisão por zero»);
  - um resultado de outro tipo que não o declarado é erro.
- **`buildUserFunctions(fontes, base)`:** junta as funções do utilizador às pré-definidas. Faz o mesmo no servidor e
  no browser:
  - analisa os corpos;
  - recusa os ciclos, mostrando o caminho;
  - verifica pela ordem das dependências;
  - marca como «volátil» a função que chama `HOJE`/`AGORA`, mesmo através de outra;
  - devolve o catálogo e os erros de cada função.
- A categoria nova «Do utilizador» junta-se às seis que já existem.

### Servidor
- **Modelo `FormulaFunction`:**
  - campos: `name` (único), `params` (JSON), `returns`, `description`, `example`, `body`, `createdById`,
    `updatedById` e as datas;
  - migração nova, com CHECKs: nome em maiúsculas, `params` em lista JSON e `returns` dos tipos conhecidos.
- **O catálogo em uso** é um só para todo o processo (`formulaFunctions()`):
  - carrega-se no arranque, antes das regras dos campos. O módulo das regras importa o das funções, por isso as regras
    gravadas que usam funções do utilizador leem-se bem;
  - volta a carregar-se quando uma função muda;
  - todas as compilações e avaliações das regras o usam: gravar, «Experimentar», pré-visualizar, aplicar, calcular e
    recalcular;
  - quando muda, limpa a cache das fórmulas compiladas e relê as regras de base e os calculados (o «volátil» pode ter
    mudado).
- **API** (`/formula-functions`, só o Administrador):
  - `GET`: as funções do utilizador e as funções em código (estas já vazias no F3a), para o editor e o catálogo;
  - `GET /usage`: onde se usa cada função, pré-definida ou do utilizador:
    - nas fórmulas dos campos de base e dos personalizados, com o uso (transformar, valor por omissão, calcular,
      validar);
    - no corpo das outras funções do utilizador;
  - `POST`: criar;
  - `PATCH /:id`: muda tudo menos o nome;
  - `DELETE /:id`;
  - `POST /try`: avalia uma fórmula sem campos (ex.: `PRECO_COM_IVA(100; 0,23)`) com as funções gravadas e a função
    em edição, ainda por gravar;
  - `POST /:id/recompute`: recalcula os campos calculados que usam a função.
- **Mudar uma função:**
  - volta a verificar, com o catálogo novo, todas as fórmulas que a usam, direta ou indiretamente: as dos campos (com
    o contexto de cada campo) e os corpos das outras funções;
  - se alguma deixar de servir, recusa a mudança e diz qual fórmula e porquê (ex.: «a fórmula de calcular de Empresas
    › Por volume passava a dar texto»);
  - responde com os campos calculados que a usam. A interface oferece «Recalcular os campos que a usam»: os campos
    calculados não se recalculam sozinhos, como nas regras.
- **Apagar:** recusa-se se alguma fórmula, de um campo ou de outra função, a usar, e a mensagem diz onde.
- **Auditoria:** `formula_function.created`, `.updated` e `.deleted`.
- **Tempo real:** um sinal novo, `formula-functions`, faz o browser reler as funções.

### Interface
- **Configurações › Funções** (só o Administrador), uma entrada nova no menu das configurações:
  - lista de todas as funções, com pesquisa sem acentos, filtro por categoria e paginação na página (as pré-definidas
    são cerca de 90);
  - cada linha mostra a assinatura, a categoria, a descrição e o exemplo, e abre «Usada em» com as ligações para a
    página dos campos;
  - nas funções do utilizador há «Editar» e «Apagar»; apagar só fica disponível quando a função não está em uso.
- **Diálogo da função:**
  - nome (só ao criar);
  - parâmetros: linhas com o nome e o tipo, para acrescentar, tirar e mudar de ordem;
  - tipo do resultado;
  - corpo, com o editor de fórmulas (que completa os parâmetros, além das funções);
  - descrição e exemplo;
  - «Experimentar»: uma fórmula de chamada (pré-preenchida com `NOME(` e os parâmetros) avaliada no servidor;
  - depois de gravar, se a função for usada por calculados: «Recalcular os campos que a usam».
- **Editor de fórmulas dos campos:**
  - passa a usar o catálogo com as funções do utilizador, no autocompletar, na verificação e na ajuda;
  - a ajuda ganha uma ligação para a página das funções.

### Fora do F3a
- Funções dos módulos e das extensões, SDK 1.1.0 e o disjuntor (F3b).
- Parâmetros opcionais e repetidos nas funções do utilizador.
- Funções do utilizador que leem campos do registo.

### Validação prevista
- **Unitários do motor:**
  - parâmetros: nó `param`, tipos e erros de `{campo}`/`VALOR` dentro do corpo;
  - avaliação de uma função do utilizador, de uma que chama outra, e dos erros dentro do corpo;
  - os passos partilhados;
  - o tipo do resultado verificado ao avaliar;
  - `buildUserFunctions`: ciclos com o caminho, a ordem, o «volátil» transitivo, a profundidade e os nomes
    recusados.
- **E2E:**
  - CRUD e permissões: só o Administrador;
  - validações: nome, parâmetros, corpo com erro e ciclos;
  - uma fórmula de um campo de base e uma de um personalizado (transformar e calcular) que usam a função;
  - mudar uma função usada: com a mesma assinatura passa; quando partiria uma fórmula, recusa;
  - apagar em uso recusa;
  - `usage`;
  - `try`;
  - `recompute`;
  - «volátil» através da função (tarefa noturna);
  - a auditoria;
  - o catálogo relido depois do arranque.
- **Prova por mutação:** no motor (parâmetros, passos, tipo do resultado, ciclos, «volátil») e no serviço
  (verificação dos dependentes, bloqueio ao apagar).
- **Browser:**
  - criar `PRECO_COM_IVA` e experimentar;
  - usá-la num calculado e ver o valor na ficha;
  - mudá-la e recalcular;
  - tentar apagá-la em uso;
  - pesquisa e filtro do catálogo;
  - autocompletar dos parâmetros.
- **Docker:** as imagens constroem.

### Execução do F3a (2026-12-18)
**Implementado como planeado**, com estes pormenores:
- **Parâmetros no motor:** `parse(fonte, { params })` e `check`/`compile` com `params` (nomes → tipos). Uma função do
  utilizador é um `FunctionDef` com `body` (a árvore) e `uses` (as funções que chama, também indiretamente). O
  intérprete corre o corpo no mesmo `run`, com os parâmetros num âmbito próprio: os passos são os mesmos, e as
  funções preguiçosas (`SE`, `SE_ERRO`…) dentro do corpo também leem os parâmetros.
- **Erros com posição:** um erro de passos dentro do corpo passa à posição da chamada na fórmula. Os erros do corpo
  ao gravar dizem a posição no corpo («Fórmula da função: … (na posição 9)»); os de ciclos não têm posição.
- **O nome não muda:** o `PATCH` aceita `name` só se for o mesmo, sem distinguir maiúsculas. Sem isto, o nome seria
  ignorado em silêncio, porque a validação tira os campos desconhecidos.
- **Mudar parte outras funções:** além das fórmulas dos campos, recusa-se uma mudança que faça outra função do
  utilizador passar a ter erro (ex.: B passa a dar texto e A soma-lhe 1).
- **Os campos calculados que a usam** contam-se também através de outras funções (um calculado que usa
  `COM_IVA_NORMAL`, que chama `PRECO_COM_IVA`).
- **«Onde se usa»** lê só a sintaxe das fórmulas gravadas e dos corpos, por isso também conta as que chamam uma
  função com erro.
- **Controlador do núcleo:** `FormulaFunctionsController` serve os campos de todos os módulos e entrou na lista dos
  controladores do núcleo do teste estrutural dos módulos.

**Validação:**
- **Testes novos:** 15 unitários (`user-functions.spec.ts`) e 6 e2e (`formula-functions.e2e-spec.ts`). Bateria
  completa: 720 e2e e 547 unitários.
- **Prova por mutação:** 21 de 22 apanhadas, no motor (parâmetros, passos e posição, erros com o nome, tipo do
  resultado, âmbito nas funções preguiçosas e no `SE_ERRO`, ciclos, `uses` transitivo, volátil, profundidade, funções
  com erro, tipo declarado) e no serviço (verificação dos dependentes, dependentes transitivos, apagar em uso, outras
  funções partidas, reler os calculados, cache das fórmulas, catálogo ao avaliar e ao verificar).
  - A que escapou foi tirar o «reler as regras de base» depois de mudar uma função. No F3a é equivalente: uma regra
    gravada nunca chama uma função que não exista. Fica, porque no F3b uma extensão que volte a ligar-se devolve
    funções a regras que tinham ficado de fora.
- **Browser** (base de testes):
  - criar `PRECO_COM_IVA` com parâmetros, com o autocompletar dos parâmetros e o erro de `{taxa}` no corpo;
  - «Experimentar» deu 123;
  - a função no autocompletar da fórmula de calcular de um campo, e o campo «Com IVA» com 12,30 € na ficha;
  - «Usada em», com a ligação para o campo, e «Apagar» desligado;
  - mudar o arredondamento ofereceu recalcular, e a ficha passou a 12,00 €;
  - uma mudança que partia a fórmula foi recusada com a mensagem.
- **Docker:** as imagens do backend e do frontend constroem.

## Pacote F3b — Funções das extensões (plano, 2026-12-18)
Para o que a linguagem das fórmulas não faz (um cálculo fiscal, uma tabela da empresa), uma extensão instalada
regista funções escritas em JavaScript.

### O contrato (SDK 1.1.0)
- No `activate`, a extensão chama `ctx.formulas.register({ name, params, returns, description, example, volatile, fn })`:
  - `name`: letras sem acentos, algarismos e `_`, a começar por uma letra, até 40 caracteres;
  - `params`: até 10, cada um com `name`, `type` (`text`, `number`, `date`, `boolean`, `list` ou `any`) e
    `optional` (só no fim);
  - `returns`: o tipo do resultado;
  - `description` (obrigatória) e `example`;
  - `volatile`: o resultado depende do momento (como `HOJE`);
  - `fn(...args)`: **pura e síncrona**. Recebe os argumentos já no tipo declarado (cópias) e devolve o valor ou
    `null`.
- **Nome completo:** o id da extensão em maiúsculas, com `_` em vez de `-`, um ponto e o nome:
  `OLA_MUNDO.SAUDAR`. Assim não choca com as pré-definidas, com as do utilizador (que não levam ponto) nem com as de
  outras extensões.
- **Só no `activate`:** depois disso, `register` recusa. As funções de uma extensão são as que registou ao ligar.
- **Até 50 funções** por extensão.
- **Um erro para quem escreve a fórmula:** `ctx.formulas.fail("mensagem")` lança um erro da fórmula, como as
  pré-definidas fazem (ex.: «NIF inválido»). Não conta para o disjuntor.
- O contrato passa à **1.1.0**. As extensões que pedem `^1.0.0` continuam a carregar (só acrescenta).

### Quando corre
- **Só no servidor.** O browser recebe a assinatura e a documentação, para completar, verificar e mostrar a ajuda.
  O «Experimentar» já corre no servidor.
- **Disjuntor (o das extensões):** conta como falha:
  - uma exceção que não seja `fail`;
  - um resultado do tipo errado;
  - uma promessa (a função tem de ser síncrona).

  A fórmula dá erro («OLA_MUNDO.SAUDAR falhou: …»). Cinco falhas seguidas, entre eventos e funções, desligam a
  extensão com aviso; um sucesso recomeça a contagem.
- **Sem limite de tempo:** o código síncrono não se interrompe. É código da equipa, como o resto da extensão.

### Quando a extensão se desliga (à mão, pelo disjuntor ou por faltar a pasta)
- As funções saem do catálogo. As fórmulas gravadas que as usam **continuam gravadas** e, ao correr, dão o erro «A
  função OLA_MUNDO.SAUDAR não está disponível (a extensão que a dá está desligada ou já não a tem)»:
  - num calculado, o erro fica no valor, como qualquer erro (F2b);
  - nas outras fórmulas (transformar, valor por omissão, validar), a gravação do registo recusa-se com essa
    mensagem, como qualquer erro numa fórmula (F2a). Deixar passar sem validar seria pior.
- Para isto, ao **carregar** as regras e as funções do utilizador, uma chamada a uma função com ponto que não existe
  aceita-se (dá «qualquer» e só falha ao correr). Ao **gravar** uma fórmula ou uma função do utilizador, continua a
  recusar-se. Uma função do utilizador que a chame mostra o aviso na página das funções.
- **Avisos:**
  - na página das funções, uma secção «Funções indisponíveis» com os nomes em uso que já não existem e onde se usam;
  - na lista dos campos (Configurações › Campos personalizados), cada campo com uma fórmula que as usa fica marcado;
  - na página das extensões, cada extensão diz que funções dá.
- Ao ligar de novo, as funções voltam e as fórmulas voltam a dar o resultado. Os calculados não se recalculam
  sozinhos (como ao mudar uma função do utilizador): acertam quando muda o que leem, ou com «Recalcular todos» em
  cada campo.

### No servidor
- O registo das funções em uso (F3a) passa a juntar três fontes: as pré-definidas, as das extensões ligadas e as do
  utilizador (construídas por cima das outras duas).
- Quando muda, avisa quem depende: as regras dos campos de base e os calculados releem-se, e a cache das fórmulas
  compiladas limpa-se.
- `GET /formula-functions` devolve em `code` as funções das extensões ligadas (assinatura, documentação, extensão).
- **Módulos do CRM:** o registo aceita funções em código de qualquer fonte, mas nenhum módulo do CRM precisa de
  uma por agora. Ficam as das extensões.

### Interface
- **Página das funções:** as das extensões aparecem na categoria «Extensões», com o nome da extensão e «Usada em»,
  sem editar nem apagar. A secção «Funções indisponíveis» fica no topo quando há.
- **Editor:** completa, verifica e mostra na ajuda as funções das extensões.
- **Extensões instaladas:** as funções que cada uma dá.
- **Guia das extensões** (`docs/extensoes.md`): a secção das funções, com um exemplo.

### Fora do F3b
- Funções dos módulos do CRM (nenhuma precisa).
- Funções assíncronas ou que leem dados do CRM (as fórmulas são puras).
- Limite de tempo das funções.

### Validação prevista
- **Unitários:** o modo «aceitar funções com ponto que não existem» no motor (verifica com «qualquer», falha ao
  correr); a validação do que se regista.
- **E2e com uma extensão de exemplo** que regista funções:
  - usá-las numa fórmula de transformar de base e num calculado;
  - `fail` sem disjuntor; exceções e tipos errados contam, e 5 desligam;
  - desligar: o calculado fica com o erro, a gravação com a transformação recusa-se, os avisos aparecem;
  - ligar de novo: voltam;
  - `register` fora do `activate` recusa;
  - a lista com `code`.
- Prova por mutação, verificação no browser e imagens Docker.

### Execução do F3b (2026-12-18)
**Implementado como planeado**, com estes pormenores:
- **O motor ganhou `allowMissing`** (verificar o que está gravado). Numa chamada a uma função com ponto que não
  existe, os argumentos verificam-se na mesma; dá «qualquer», não é volátil e só falha ao correr, com «não está
  disponível». Ao gravar, a mensagem também diz «não está disponível» em vez de «não existe».
- **Um problema que já existia e ficou resolvido:** reler regras gravadas com uma função desconhecida deitava fora
  todas as regras do campo. Nos campos de base era com aviso no registo; nos personalizados, em silêncio, e um
  calculado deixava de ser calculado e passava a escrever-se. Agora:
  - sem contexto (reler o que está gravado), as regras dos campos personalizados aceitam funções em falta;
  - as de base também;
  - e a verificação das fórmulas ao mudar uma função do utilizador também.
- **O registo avisa quem depende (`onChanged`):** as regras dos campos releem as regras de base e os calculados. O
  serviço das funções do utilizador deixou de as reler à mão.
- **As funções do utilizador** constroem-se por cima das das extensões. Uma função do utilizador nova não pode chamar
  o que não está disponível; as gravadas ficam e mostram o aviso.
- **A extensão de exemplo dos testes** fica numa pasta à parte (`test/fixtures/extensions-formulas`), para não mudar
  a lista das extensões dos testes do E1.4.
- **Os módulos do CRM passam à versão 1.1.0**, porque acompanham a versão do contrato.

**Validação:**
- **Testes novos:** 6 unitários (`code-functions.spec.ts`) e 3 e2e (`extension-formulas.e2e-spec.ts`). Bateria
  completa: 554 unitários; nos e2e, 722 de 723 passam.
  - A que falhou foi o teste de concorrência dos equipamentos («Unable to start a transaction in the given time»: o
    pool do Prisma esgotado com seis pedidos ao mesmo tempo). É a falha intermitente já registada no plano da Fase 9;
    sozinho, passou numa das duas corridas.
- **Prova por mutação:** 25 de 25 apanhadas:
  - no motor: aceitar só funções com ponto, verificar os argumentos, a mensagem, `allowMissing` nas funções do
    utilizador e a lista do que falta;
  - nas funções em código: os opcionais no fim, o prefixo e o volátil;
  - nas extensões: `register` só no `activate`, publicar e tirar as funções, `fail` não conta, promessa, tipo do
    resultado, recomeçar a contagem, contar a falha e converter o texto;
  - no registo: avisar quem depende, a base com as das extensões e `allowMissing`;
  - nas regras: a cache, sem contexto e ao reler as de base;
  - no serviço: recusar uma função nova que use uma em falta, e o aviso.
- **Browser** (base de testes, extensão de exemplo numa pasta à parte):
  - aprovar e ligar mostra as funções que a extensão dá;
  - a página das funções lista-as na categoria «Extensões», com o nome da extensão e «muda com o tempo»;
  - o editor completa-as;
  - um calculado `FORMULAS_EXEMPLO.IVA({preco})` deu 123,00 €, e uma transformação da Localidade deu «GT-LISBOA»;
  - depois de desligar a extensão:
    - aparece «Funções indisponíveis», com onde se usam, e os dois campos ficam marcados em Configurações › Campos;
    - o calculado mostra o erro sem impedir de gravar o preço;
    - gravar a ficha recusa-se com a razão;
  - ligada de novo, a ficha grava-se e o calculado volta a dar o valor quando o preço muda (369,00 €).
- **Docker:** as imagens do backend e do frontend constroem.
