---
title: Editor SQL
description: Escreva e execute queries, guarde as que reutiliza, consulte o histórico, veja planos e exporte resultados.
category: Dados
order: 5
related: [data-grid, editing]
---

# Editor SQL

**Nova query** na barra superior abre uma aba de editor ligada à conexão e ao schema atuais. O texto é guardado enquanto você digita, então recarregar a página não perde nada, e os resultados da última execução também: saia da aba e volte e eles continuam lá (ficam na memória, então recarregar a página os limpa).

![O editor SQL com um resultado](/help/shots/sql-editor-{theme}.png)

## Executando {#running}

- **⌘/Ctrl+Enter** executa a seleção, ou o statement sob o cursor.
- **⌘/Ctrl+Shift+Enter** executa o script inteiro. Cada statement ganha uma aba de resultado; se um falha, o script para e os demais aparecem como ignorados.
- **Executar** roda como ⌘/Ctrl+Enter. A seta ao lado guarda **Executar tudo**, **Explain** (e **Explain analyze** no Postgres e no MySQL), **Formatar** e **Alertar antes de executar**.
- **Cancelar** interrompe o statement no servidor (`pg_cancel_backend`, `KILL QUERY`; no SQLite para entre as linhas).
- O resultado mostra no máximo o **limite de linhas** (1000 por padrão) e avisa *Resultado truncado* quando havia mais. O limite e o timeout de 30 s ficam no botão de configurações.

### Parâmetros {#parameters}

Escreva `:nome` no SQL (`where id = :id and created_at > :since`) e uma faixa de campos aparece entre o editor e o resultado, um por parâmetro, com um seletor pequeno de tipo (texto, número, data, booleano, nulo). O primeiro tipo é deduzido do nome (`id` e `*_id` são números, `*_at` e `*date*` são datas, `is_*` booleanos).

- Os valores vão ao banco como parâmetros de verdade (`$1` no Postgres, `?` no MySQL e no SQLite), nunca escritos no SQL, então aspas num valor são seguras.
- Se um campo estiver vazio ao executar, o cursor vai para ele e nada roda. Um campo de texto vazio é uma string vazia; escolha **nulo** para enviar NULL.
- Os valores ficam com a aba, e o histórico guarda os valores de cada execução: **Executar de novo** preenche os campos outra vez.
- Casts `::tipo`, atribuições `:=` e `:nome` dentro de strings ou comentários não são parâmetros.
- A mesma faixa aparece na barra **Ver SQL** da grade, e Explain e Exportar também usam os valores.

## Autocomplete e formatação

Tabelas, colunas (depois de `alias.`), funções e palavras-chave são sugeridas para o seu dialeto. Depois de `JOIN`, o editor oferece os joins que suas relações descrevem, inclusive as virtuais. **Formatar** (⇧⌥F) organiza o script.

### Snippets {#snippets}

Digite o começo de um comando (`create`, `alter table`, `insert`, …) e escolha um snippet: criar tabela, tabela com chave estrangeira, tabela de junção para N:N, índice, índice único, view, adicionar coluna, adicionar chave estrangeira, renomear ou remover coluna, insert, update, delete, upsert, CTE, transação (e `create type … as enum` no Postgres). Tab passa pelos campos; campos de tabela oferecem as tabelas do schema e `ON DELETE` oferece as ações. O SQL segue o dialeto (identity no Postgres, `AUTO_INCREMENT` no MySQL, `AUTOINCREMENT` no SQLite; no SQLite a chave estrangeira é adicionada como nova coluna com `REFERENCES`).

Depois de `alter table users ` os snippets já vêm com a tabela, e dentro de `create table … (` aparecem `id`, `timestamps`, `references` e um `fk → tabela` por tabela, com o tipo da chave dela.

### Sugestões do histórico {#history-suggestions}

Enquanto você digita, o resto da query mais recente desta conexão que começa igual (do histórico de execuções bem-sucedidas e das queries salvas) aparece em cinza, como no zsh-autosuggestions. <kbd>→</kbd> aceita, <kbd>⌥→</kbd> pega uma palavra, continuar digitando ignora. <kbd>Tab</kbd> nunca aceita: continua indentando. Só aparece no fim do statement, nunca com mais dele nas linhas de baixo, então não se mistura com o texto que vem depois. Desligue nas configurações da query.

## Segurança {#safety}

- Em conexão somente leitura só leituras rodam; o banco também garante isso.
- Em conexão `prod`, um statement que escreve ou altera o schema pede confirmação antes.
- Depois de DDL, o schema da barra lateral é atualizado sozinho.

### Comandos destrutivos {#destructive}

`DROP`, `TRUNCATE`, `DELETE` ou `UPDATE` sem `WHERE` e `ALTER TABLE ... DROP` (coluna, chave ou constraint) sempre abrem a confirmação, qualquer que seja o **Alertar antes de rodar**, em qualquer conexão. Ela diz o que cada um destrói, e **Rodar** fica desligado até você digitar o nome da conexão (**Configurações → Segurança → Verificação dupla em ações pesadas**; desligada, fica só o aviso, exceto em escritas em `prod`). A mesma checagem vale para o editor de estrutura (remover tabela, remover coluna), para apagar uma função ou trigger e para a barra **Mostrar SQL** da tabela. O servidor recusa esses comandos sem a confirmação, então um script enviado por outro caminho não pula a checagem.

> [!WARNING]
> A checagem lê os comandos, não conhece seus dados: um `DELETE` com um `WHERE` que pega todas as linhas não é marcado. Faça backup antes de mudanças grandes.

### Alertar antes de executar {#alert-before-run}

Marque **Alertar antes de executar** (no menu da seta de **Executar**, no editor ou na barra **Ver SQL** da tabela, ou em **Configurações → Segurança**; é uma configuração só para todos) e toda execução lista antes os statements que vão rodar, cada um marcado como *leitura*, *escrita*, *schema* ou *desconhecido*, com o que ele faz. Nada roda até você confirmar. Em conexão `prod`, essa confirmação vale também como a de produção.

O SQL de uma visão de tabela (**Ver SQL**) é escrito com as palavras-chave em maiúsculas, como o autocomplete do editor.

## Editando resultados {#editing-results}

Um resultado pode ser editado ali mesmo, como na visão da tabela, quando lê uma única tabela: um `SELECT ... FROM tabela` simples (sem joins, agrupamentos, subqueries ou CTEs) cujo resultado inclui a chave da tabela (a chave primária ou um índice único NOT NULL). Dê duplo clique numa célula para alterá-la, escolha as chaves estrangeiras na tabela relacionada e exclua linhas com <kbd>Delete</kbd>. As alterações ficam pendentes até você **Salvar** na barra inferior, com as mesmas verificações da visão da tabela. Depois de salvas, a query é executada de novo para o resultado mostrar os valores gravados. Colunas que são aliases ou expressões continuam somente leitura. Registros novos são criados na visão da tabela, não a partir de um resultado.

As colunas de qualquer resultado podem ser redimensionadas arrastando a borda do cabeçalho. A largura vale até a query ser executada com outro SQL.

O menu do cabeçalho (botão direito) também ordena, fixa, oculta e reordena as colunas de um resultado; as ocultas voltam com **Mostrar todas** na barra acima do grid. A ordenação vale para as linhas já carregadas e não altera o SQL.

## Gráficos {#charts}

Quando o resultado tem uma coluna numérica, a barra de status abaixo dele mostra **Grade | Gráfico**. O gráfico é desenhado pelo próprio DbLocal (sem biblioteca externa) e segue o tema.

- **Tipo**: barras, linhas ou pizza. As primeiras escolhas são automáticas: a primeira coluna não numérica no X, as colunas numéricas como séries, linhas quando o X tem datas.
- **X** é uma coluna (ou o número da linha). Datas são ordenadas pelo tempo; texto mantém a ordem da query. Valores repetidos de X são somados, então `select status, count(*) ... group by status` e uma lista crua funcionam.
- **Séries**: uma ou mais colunas numéricas (a pizza usa uma). Valores que não são números ficam de fora e o gráfico diz quantos.
- O hover mostra os valores de uma categoria. O `⋯` da linha do gráfico exporta **PNG** ou **SVG**, ou volta às escolhas automáticas.
- Salvar a query guarda o gráfico: abrir a query salva de novo mostra o gráfico depois de executar.

## Queries salvas e histórico

⌘/Ctrl+S salva a query (pede um nome na primeira vez). Uma query salva vive numa só aba: abrir ou executar pelo painel lateral leva à aba que já a contém, ou preenche a aba atual se estiver vazia, ou abre uma aba nova; salvar ali atualiza essa query em vez de criar outra. O painel lateral abre pelo ícone de painel à direita da barra (começa fechado e lembra como você o deixou). Ele tem **Salvas** (abrir, ver completo, renomear, excluir, copiar, executar) e **Histórico**: cada execução com duração, linhas e status, com busca e filtro. Limpe quando quiser ou escolha quantas entradas manter. O mesmo histórico está em qualquer tabela: o botão **Histórico** ao lado de **Estrutura** o lista, filtrado pela tabela por padrão, e permite executar uma entrada de novo no editor.

## Explain e exportação

**Explain** desenha o plano como árvore com custo, linhas e, com **Explain analyze**, o tempo de cada nó; os nós mais pesados ficam destacados. *O analyze executa o statement* (só leituras, e não no SQLite).

**Exportar** salva o resultado atual em CSV ou JSON, ou reexecuta a query sem o limite e grava em arquivo por streaming. O grid de tabela tem a mesma exportação, respeitando os filtros, no menu **Mais** `⋯` à direita da barra.
