# Fase F — Campos configuráveis, fórmulas e funções

**Estado:** planeada a 2026-12-11. Faz-se **antes do pacote 9g**; cada pacote detalha-se quando chegar a vez dele, como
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
