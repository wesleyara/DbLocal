---
name: clicklocal-task
description: Executa uma task rastreada no board ClickLocal "DbLocal mcp" (tools clicklocal_*). Use sempre que pedirem para implementar, continuar, checar ou fechar "a task N" ou "o card N". Garante que o card é lido antes de codar, que o timer mede o tempo gasto e que, ao encerrar, o card fica na coluna certa, comentado e com o timer parado.
---

# Executar uma task via ClickLocal

Neste projeto, "task" sem mais contexto se refere a um **card do ClickLocal**. Os
cards são o registro oficial das tasks: o trabalho só está concluído quando o card
reflete o estado real.

## 0. Localizar o board

O board de trabalho é **"DbLocal mcp"**. Não assuma o ID: chame
`clicklocal_list_boards` e confirme pelo nome. Depois use
`clicklocal_get_board({ boardId, cardMode: "columns" })` para conferir os IDs das
colunas (só colunas, sem cards), que podem mudar.

| Coluna        | Categoria | Uso                                       |
| ------------- | --------- | ----------------------------------------- |
| `TO-DO`       | todo      | ainda não iniciado                        |
| `Bugs`        | todo      | defeitos reportados (sintoma, causa raiz) |
| `In-progress` | doing     | em andamento: mover para cá ao começar    |
| `Testing`     | doing     | implementado, falta validar               |
| `Done`        | done      | concluído e verificado                    |

Para achar um card por texto, tag, prioridade ou prazo, use
`clicklocal_search_cards` em vez de listar o board inteiro.

## 1. Ler o card

`clicklocal_get_card({ cardId })` com o ID citado. Se o pedido não trouxer ID,
procure (`clicklocal_search_cards` / `clicklocal_list_cards`) e confirme com o
usuário qual card.

Leia tudo: título, descrição, subtarefas, cards filhos, dependências
(`clicklocal_list_dependencies`) e comentários (`clicklocal_list_comments`). Se o
escopo estiver solto, defina-o a partir da descrição e do código atual e registre a
decisão no comentário final, não em silêncio.

## 2. Começar (antes de tocar em código)

1. Mova o card para **In-progress**:
   `clicklocal_update_card({ cardId, columnId: <id de In-progress> })`.
2. Inicie o timer: `clicklocal_start_timer({ cardId })`.

## 3. Implementar

Fique dentro do que o card pede e siga as convenções do projeto (`CLAUDE.md`). Em
card de bug, investigue a causa raiz antes de corrigir. Marque subtarefas
concluídas com `clicklocal_update_subtask`.

Em trabalho longo, registre marcos com `clicklocal_add_comment` (o que já está
pronto, decisão tomada, próximo passo).

**Pausar = parar o timer.** Ao fazer uma pergunta ao usuário ou ficar bloqueado
esperando algo, chame `clicklocal_stop_timer`; ao voltar ao trabalho, chame
`clicklocal_start_timer` de novo. Cada trecho vira um registro de tempo.

## 4. Validar

Rode lint, typecheck e testes do projeto. Depois confira o que o card pede, item
por item, extraindo critérios verificáveis da descrição.

## 5. Fechar (em todo encerramento: concluído, validação, bloqueio ou falha)

1. **Sempre** mova o card para a coluna que corresponde ao resultado. Nunca deixe
   em In-progress:
   - tudo verificado de fato: **Done**;
   - implementado, mas com verificação pendente que este ambiente não consegue
     fazer: **Testing**. Não force Done.
   - bloqueado ou falhou: a coluna em que faz sentido (de volta a `TO-DO`, ou
     `Bugs`), nunca In-progress.
2. **Sempre** comente no card (`clicklocal_add_comment`), inclusive quando a task
   para no meio. O comentário cobre:
   - o que mudou e por quê (bug: sintoma, causa raiz, correção);
   - arquivos-chave tocados;
   - como foi validado;
   - decisões de escopo tomadas por conta própria;
   - pendências explícitas. Nunca finja que algo foi verificado sem ter sido.

   Comentários seguem a regra de autoria do projeto: nenhuma menção a Claude, IA
   ou coautoria.
3. **Sempre** pare o timer: `clicklocal_stop_timer({ cardId })`. Nunca termine o
   turno com um timer rodando.
4. Confira com `clicklocal_get_card` (coluna, comentário, timer parado) e só então
   diga ao usuário que terminou.
5. Se surgir algo fora do escopo, mencione ao relatar ou crie um card novo
   (`clicklocal_create_card`) em `TO-DO` ou `Bugs`.

## Card bloqueado

Se o card depende de algo ainda não pronto, pare e diga qual é o bloqueio antes de
implementar pela metade. Pare o timer, registre o bloqueio num comentário (e, se
for outro card, `clicklocal_add_dependency`) e deixe o card na coluna em que faz
sentido, não em In-progress.

## Criar e organizar cards

- Épico com partes: `clicklocal_create_card` para o épico e
  `clicklocal_create_child_card` para cada parte; passos pequenos dentro de um card
  são subtarefas (`clicklocal_create_subtask`).
- Vários cards de uma vez: `clicklocal_batch_create_cards` /
  `clicklocal_batch_update_cards`.
- **Nunca exclua** board, coluna ou card sem um pedido explícito do usuário para
  aquela exclusão. Para tirar um card do caminho, arquive.
