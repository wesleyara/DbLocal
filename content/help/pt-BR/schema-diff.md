---
title: Comparando schemas
description: Compare dois schemas do mesmo dialeto e receba o SQL que leva um ao estado do outro.
category: Dados
order: 10
related: [schema-browser, sql-editor, backup]
---

# Comparando schemas

**Comparar schemas** mostra o que difere entre dois schemas (por exemplo dev e prod) e escreve o SQL que leva o **destino** ao estado da **origem**. Abra pelo menu **Mais** da barra superior, pelo menu de backup do card da conexão na tela inicial, ou pelo ⌘K ("Comparar schemas"). Abre como uma aba; origem, destino e seus schemas ficam no endereço, então uma comparação pode ser compartilhada como link.

## Escolhendo os dois lados {#compare}

A origem começa com a conexão e o schema em que você está. O destino lista só conexões do mesmo dialeto (Postgres com Postgres, MySQL com MySQL, SQLite com SQLite); a página diz quantas ficaram de fora. Os dois podem ser a mesma conexão com dois schemas (ou duas databases no MySQL). A comparação roda assim que os dois lados são escolhidos, sempre sobre a estrutura atual; **Comparar** roda de novo. As setas trocam origem e destino.

## O que é comparado {#what}

- **Tabelas** que existem só de um lado: as novas são criadas (com índices e chaves estrangeiras), as que faltam são removidas.
- **Colunas**: adicionadas, removidas, e mudança de tipo, NULL ou default.
- **Índices** e **chaves estrangeiras**, casados pelas colunas e pelo alvo, então só um nome diferente não é diferença.
- **Views, funções, procedures e triggers** aparecem listados quando diferem, sem SQL: copie as definições em Funções e triggers.

> [!WARNING]
> Renomes não são detectados: uma coluna ou tabela renomeada aparece como remoção mais adição, e a remoção perde os dados. Edite o script, ou renomeie à mão antes.

Uma chave primária diferente é listada, mas não entra no script.

## O script {#script}

Cada tabela tem uma caixa de seleção: só as marcadas entram no script. **Detalhes** mostra as colunas lado a lado (verde adicionada, vermelho removida, âmbar alterada); **Script** mostra o SQL. Tabelas com risco (remoção, coluna removida, mudança de tipo) têm um ícone de alerta.

Nada roda nesta página. **Abrir no editor SQL** abre o script numa aba nova da conexão de destino, onde ele roda como qualquer script: remoções e outros comandos destrutivos pedem confirmação, assim como escritas em `prod`.

- Postgres: uma transação.
- MySQL: cada comando DDL faz commit sozinho.
- SQLite: mudanças que o `ALTER TABLE` não consegue fazer reconstroem a tabela (tabela nova, cópia, troca), como no editor de estrutura.
