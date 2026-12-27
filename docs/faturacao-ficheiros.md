# Faturação por ficheiros (guia para quem configura o programa)

O CRM **não emite faturas**: pede-as ao programa de faturação. Com o programa **por ficheiros** (Fase 7b), o pedido
sai como um ficheiro numa pasta partilhada e o programa — ou alguém, à mão — deixa a **confirmação** (o número do
documento, ou o motivo da recusa) noutro ficheiro. Para a comparação do stock (Fase 7c), o programa deixa o seu
stock num ficheiro numa terceira pasta. Plano e decisões em [plano-fase-7-faturacao.md](plano-fase-7-faturacao.md)
(pacotes 7b e 7c).

## Instalar

1. **A pasta da faturação** é a variável `BILLING_FILES_DIR` do backend. No Docker é a pasta `./faturacao` do
   servidor, montada em `/app/faturacao`; pode ser uma partilha de rede a que o programa de faturação também chegue.
   Sem a variável, o programa por ficheiros diz que não está configurado (e nada sai).
2. Em **Configurações → Faturação** (Administrador): programa «Ficheiros (pasta partilhada)», o formato (JSON ou CSV)
   e as subpastas de **saída** (por omissão `saida`), de **entrada** (por omissão `entrada`) e do **stock** (por
   omissão `stock`). As subpastas são sempre **dentro** da pasta da faturação: nada de caminhos completos, `..` ou
   pastas a começar por `.`; diferentes e nenhuma dentro de outra.
3. **Testar ligação** cria as pastas que faltem, confirma que se consegue escrever e diz quantos pedidos estão por
   levar, quantas confirmações por ler, quantas com erro e qual é o último ficheiro do stock.

## As pastas

| Pasta | Quem escreve | O quê |
|---|---|---|
| `<saida>/` | CRM | um ficheiro por pedido: `EN-0001_crm-<id>.json` (ou `.csv`) |
| `<entrada>/` | programa | as confirmações: `.json` ou `.csv`, com qualquer nome |
| `<entrada>/processados/` | CRM | as confirmações já lidas |
| `<entrada>/com-erro/` | CRM | as que não se perceberam, com um `<nome>.motivo.txt` ao lado |
| `<stock>/` | programa | o stock do programa (o CRM lê o ficheiro mais recente e nunca o move nem apaga) |
| `<dividas>/` | programa | as faturas em dívida, para as cobranças (o CRM lê o ficheiro mais recente e nunca o move nem apaga) |
| `.opencrm/` | CRM | o registo do CRM (o que foi enviado e o que foi confirmado, um ficheiro por pedido): **não mexer** |

O programa pode **apagar ou mover** os ficheiros da saída depois de os importar: o CRM nunca os volta a escrever
(exceto depois de uma recusa, ver abaixo).

## A regra mais importante: a chave

Cada pedido tem uma **chave** (`key`, `crm-<id>`). **O programa nunca deve emitir dois documentos para a mesma
chave.** Um pedido recusado volta a sair **com a mesma chave**; se por engano o mesmo pedido for importado duas vezes,
é a chave que o denuncia.

## Pedidos (saída)

### JSON

Um documento por ficheiro, em UTF-8:

```json
{
  "formatVersion": 1,
  "createdAt": "2026-11-30T10:00:00.000Z",
  "kind": "INVOICE",
  "idempotencyKey": "crm-6f1c…",
  "reference": "EN-0001",
  "customerReference": "PO-1001",
  "customer": {
    "name": "Gráfica São João, Lda.",
    "taxId": "509999990",
    "email": "geral@grafica.pt",
    "address": "Rua do Almada, 120",
    "postalCode": "4050-031",
    "city": "Porto",
    "country": null
  },
  "lines": [
    { "sku": "TN-1", "description": "Toner preto", "quantity": 4, "unitPrice": 45.9, "discountPct": 0, "vatRate": 23, "lineTotal": 183.6 }
  ],
  "totals": { "subtotal": 183.6, "vatTotal": 42.23, "total": 225.83 },
  "notes": "Morada de entrega: …"
}
```

- `idempotencyKey` é a **chave**; `reference` é o código da encomenda no CRM.
- Preços **sem IVA**; `lineTotal` é sem IVA e já com o desconto (`discountPct`, em %).
- `customer.taxId` pode vir vazio (`null`): cliente sem NIF — o programa decide (p. ex. consumidor final).
- `notes` leva a morada de entrega, se houver; as notas internas da encomenda não saem.

### CSV

Uma linha por artigo, com os dados do documento repetidos em cada linha. Separador `;`, ponto como separador decimal,
UTF-8 com BOM, fim de linha CRLF; campos com `;`, aspas ou quebras de linha vão entre aspas (`""` para uma aspa).

```
key;reference;customerReference;customerName;customerTaxId;customerEmail;customerAddress;customerPostalCode;customerCity;customerCountry;lineNumber;sku;description;quantity;unitPrice;discountPct;vatRate;lineTotal;subtotal;vatTotal;total;notes;kind;relatedDocument
```

`key` é a chave; os restantes têm o mesmo significado que no JSON. As duas últimas colunas (`kind` e
`relatedDocument`, desde a Fase 9j1) ficaram no fim para não mudar a posição das outras.

### Notas de crédito (Fase 9j1)

Com o módulo «Devoluções de clientes», uma devolução recebida pode pedir a **nota de crédito** da fatura da
encomenda. Sai pela mesma pasta, com a mesma chave e as mesmas confirmações, mas:

- `kind` é `CREDIT_NOTE` (nas faturas, `INVOICE`);
- `reference` é o código da devolução («DV-0001»), e o nome do ficheiro começa por ele;
- `relatedDocument` é a fatura que corrige: no JSON, `{ "number": "FT 2026/12", "externalId": "…" }`; no CSV, só o
  número;
- o cliente é o mesmo da fatura; as linhas são as devolvidas, com os preços da encomenda e **valores positivos** (o
  tipo é que diz que é um crédito);
- `notes` diz a devolução, a encomenda, a fatura e o motivo.

**Importante:** um programa preparado só para faturas, que ignore `kind`, emitiria uma **fatura** em vez de uma nota
de crédito. Por isso, as notas de crédito só saem com a opção **«O programa lê notas de crédito»** ligada em
Configurações → Faturação; desligada, o CRM recusa o pedido e diz para a pedir no programa.

## Confirmações (entrada)

O programa (ou alguém, à mão) deixa um ficheiro na pasta de entrada. Para não ser lido a meio, **escreve-o com outro
nome e muda-o no fim** (o CRM ignora ficheiros a começar por `.`, terminados em `.tmp`, e os alterados há menos de 5
segundos). Um ficheiro pode confirmar vários pedidos.

### JSON

Um objeto ou uma lista:

```json
[
  { "key": "crm-6f1c…", "number": "FT A/2026/15", "externalId": "15", "issuedAt": "2026-11-30T12:00:00Z" },
  { "key": "crm-9a2b…", "error": "Artigo sem código no programa" }
]
```

### CSV

Com cabeçalho; separador `;` (ou `,`); as colunas por nome, por qualquer ordem:

```
key;number;externalId;issuedAt;error
crm-6f1c…;FT A/2026/15;15;2026-11-30T12:00:00Z;
crm-9a2b…;;;;Artigo sem código no programa
```

### Campos

| Campo | Obrigatório | O quê |
|---|---|---|
| `key` | sim | a chave do pedido |
| `number` | para emitido | o número do documento (até 100 caracteres) |
| `externalId` | não | o id do documento no programa (por omissão, o número) |
| `issuedAt` | não | a data de emissão (ISO 8601; por omissão, quando o CRM a lê) |
| `error` | para recusado | o motivo da recusa (aparece no CRM) |

- **Emitido:** o pedido fica «Emitida» com o número, que aparece na encomenda.
- **Recusado:** conta como recusa — o CRM volta a exportar o pedido (com a mesma chave) passado 1, 5, 30 minutos e 2
  horas; à 5.ª recusa fica em quarentena, à espera de «Tentar de novo».
- **Emitido ganha sempre:** depois de um número registado, nem uma recusa nem outro número o substituem.
- Um registo mau não estraga os outros do mesmo ficheiro, mas o ficheiro vai para `com-erro/` com o motivo.

## Stock (para a comparação)

O programa de faturação **manda no stock**. O CRM lê o stock do programa, compara-o com o seu e mostra as diferenças
em **Configurações → Comparação do stock** — **nunca corrige** nada sozinho. A comparação corre todos os dias às 6:00
e quando alguém carrega em «Comparar agora».

- O programa deixa o stock na pasta do stock, como `.csv` ou `.json`, com **todos** os artigos (o que não vier no
  ficheiro conta como «não está no programa»). O CRM lê o **mais recente** (pela hora a que foi alterado) e ignora os
  escondidos, os `.tmp` e os alterados há menos de 5 segundos. Pode-se substituir sempre o mesmo ficheiro.
- Até 20 MB e 100 000 linhas. Um ficheiro com **um só registo inválido não se compara** (o relatório fica falhado, com
  o motivo): um stock pela metade mostraria diferenças falsas em tudo o que faltasse. Um ficheiro sem artigos também
  não.
- A referência (`sku`) é a do produto no CRM; maiúsculas e espaços nas pontas não contam. A mesma referência em várias
  linhas (um armazém por linha, por exemplo) **soma-se**. As quantidades comparam-se com duas casas decimais.

### CSV

Cabeçalho com `sku` e `quantity` (e `description`, opcional — aparece no relatório nos artigos que o CRM não tem);
outras colunas ignoram-se. Separador `;` ou `,`. Com `;`, a quantidade pode ter vírgula decimal (`12,5`), como o Excel
português a escreve; com `,`, só ponto decimal. Sem separador de milhares.

```
sku;quantity;description
TN-1;12;Toner preto
TN-2;4,5;Toner azul
```

### JSON

Uma lista, ou um objeto com `items` e, opcional, `asOf` (a hora a que o stock se refere; sem ela, conta a hora do
ficheiro):

```json
{
  "asOf": "2026-12-01T06:00:00Z",
  "items": [
    { "sku": "TN-1", "quantity": 12, "description": "Toner preto" },
    { "sku": "TN-2", "quantity": 4.5 }
  ]
}
```

### O que aparece no relatório

| Tipo | Quando |
|---|---|
| Diferente | o produto existe nos dois, com quantidades diferentes |
| Só no CRM | o produto tem stock no CRM (≠ 0) e não vem no ficheiro |
| Só no programa | a referência não está no catálogo do CRM e tem stock (≠ 0) no ficheiro |
| Não controla stock no CRM | o produto existe mas não controla stock (serviço, revenda direta) e tem stock no ficheiro |

A diferença é **programa − CRM**. Para acertar o CRM, faz-se um acerto de contagem no produto.

## Dívidas (para as cobranças)

Com o módulo **Cobranças** ligado, o CRM lê do programa as faturas que estão por pagar. O programa **manda nos
saldos** (é lá que se registam os recebimentos): o CRM só acrescenta o cliente, o responsável, os contactos e as
promessas. A atualização corre todos os dias às 6:30 e quando alguém carrega em «Atualizar agora» na página
**Cobranças**.

- O programa deixa na pasta das dívidas (por omissão `dividas`, em Configurações → Faturação) um `.csv` ou `.json`
  com **todos** os documentos em dívida. O que não vier no ficheiro **conta como pago**; se voltar a vir, reabre. Uma
  lista vazia é válida (não se deve nada a ninguém). As mesmas regras do stock: o **mais recente**, sem escondidos,
  `.tmp` nem alterados há menos de 5 segundos; até 20 MB e 100 000 linhas.
- Um ficheiro com **um só registo inválido não se aplica** (a atualização fica falhada, com o motivo, e as dívidas
  ficam como estavam): uma lista pela metade daria como pagos os documentos que faltassem. O mesmo id externo duas
  vezes também é erro.
- Um documento com saldo 0 ou negativo (notas de crédito, por exemplo) ignora-se e conta-se à parte.

| Campo | Obrigatório | O quê |
|---|---|---|
| `externalId` | sim | o id do documento no programa (até 100 caracteres), o mesmo das confirmações da faturação quando foi o CRM a pedir a fatura |
| `number` | sim | o número do documento (`FT A/123`) |
| `dueDate` | sim | o vencimento, `AAAA-MM-DD` ou `DD/MM/AAAA` |
| `openAmount` | sim | o valor ainda por pagar |
| `total` | não | o total do documento (sem ele, o valor em dívida) |
| `issueDate` | não | a data de emissão |
| `customerTaxId` | não | o NIF do cliente (espaços, pontos e o prefixo `PT` não contam) |
| `customerName` | não | o nome do cliente no programa (aparece quando o CRM não o encontra) |
| `reference` | não | o número da encomenda do CRM (`EN-0001`), se o programa o guardar |

O CRM procura o cliente por esta ordem: o pedido de fatura que deu o documento (mesmo `externalId`); a encomenda da
`reference`; a **única** empresa do CRM com aquele NIF (com duas ou mais, fica sem cliente e liga-se à mão na ficha
do documento). O responsável pela cobrança, ao aparecer, é o responsável da empresa (ou do contacto).

### CSV

Cabeçalho com os nomes acima (maiúsculas não contam); separador `;` ou `,`; com `;`, valores com vírgula decimal.

```
externalId;number;issueDate;dueDate;total;openAmount;customerTaxId;customerName
FT-A-123;FT A/123;01/11/2026;30/11/2026;123,00;123,00;509999990;Gráfica Exemplo
FT-A-130;FT A/130;2026-11-15;2026-12-15;250;100,5;PT 501 111 111;Papelaria Central
```

### JSON

Uma lista, ou um objeto com `items` e, opcional, `asOf`:

```json
{
  "asOf": "2026-12-26T06:00:00Z",
  "items": [
    { "externalId": "FT-A-123", "number": "FT A/123", "dueDate": "2026-11-30", "openAmount": 123, "customerTaxId": "509999990" }
  ]
}
```

## Quando alguma coisa corre mal

- **A confirmação nunca chega:** o pedido fica «À espera do número». Se o documento foi emitido, cria-se à mão uma
  confirmação com a chave e o número (a chave está no ficheiro do pedido ou no nome dele).
- **Ficheiros em `com-erro/`:** lê o `.motivo.txt`, corrige o ficheiro e volta a pô-lo na pasta de entrada.
- **Pasta mal configurada:** nada sai; o pedido conta como recusado, com o motivo à vista na fila, e sai assim que a
  configuração estiver certa.
- **A comparação do stock falhou:** o motivo está no relatório (e na página das tarefas agendadas): sem ficheiro na
  pasta do stock, um registo inválido (a linha vem no motivo) ou um ficheiro sem artigos. Corrige-se o ficheiro e
  carrega-se em «Comparar agora».
- **A atualização das dívidas falhou:** o motivo está na página Cobranças (e nas tarefas agendadas); as dívidas
  mostradas continuam as da última atualização boa. Corrige-se o ficheiro e carrega-se em «Atualizar agora».
