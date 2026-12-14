# Fase F — Campos configuráveis, fórmulas e funções

**Estado:** em curso (F1 feito a 2026-12-14; segue-se o F2). Planeada a 2026-12-11. Faz-se **antes do pacote 9g**; cada pacote detalha-se quando chegar a vez dele, como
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
