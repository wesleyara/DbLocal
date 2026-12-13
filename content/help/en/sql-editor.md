---
title: SQL editor
description: Write and run queries, keep the ones you reuse, read the history, explain plans and export results.
category: Data
order: 5
related: [data-grid, editing]
---

# SQL editor

**New query** in the top bar opens an editor tab bound to the current connection and schema. The text is kept as you type, so a reload loses nothing, and so are the results of the last run: leave the tab and come back and they are still there (they are kept in memory, so a reload clears them).

![The SQL editor with a result](/help/shots/sql-editor-{theme}.png)

## Running {#running}

- **⌘/Ctrl+Enter** runs the selection, or the statement under the cursor.
- **⌘/Ctrl+Shift+Enter** runs the whole script. Each statement gets its own result tab; a failing statement stops the script and the rest are shown as skipped.
- **Run** runs like ⌘/Ctrl+Enter. The arrow next to it holds **Run all**, **Explain** (and **Explain analyze** on Postgres and MySQL), **Format** and **Alert before run**.
- **Cancel** stops the statement on the server (`pg_cancel_backend`, `KILL QUERY`; on SQLite it stops between rows).
- Results show at most the **row limit** (1000 by default) and say *Result truncated* when there was more. The limit and the 30 s timeout are in the settings button.

### Parameters {#parameters}

Write `:name` in the SQL (`where id = :id and created_at > :since`) and a strip of fields appears between the editor and the results, one per parameter, with a small type selector (text, number, date, boolean, null). The first type is guessed from the name (`id` and `*_id` are numbers, `*_at` and `*date*` are dates, `is_*` booleans).

- Values are sent to the database as real parameters (`$1` on Postgres, `?` on MySQL and SQLite), never written into the SQL, so quotes in a value are safe.
- If a field is empty when you run, the cursor goes to it and nothing runs. An empty text field is an empty string; pick **null** to send NULL.
- Values are kept with the tab, and the history stores the values each run used: **Run again** fills the fields back.
- `::type` casts, `:=` assignments and `:name` inside strings or comments are not parameters.
- The same strip appears in the grid's **Show SQL** bar, and Explain and Export use the values too.

## Autocomplete and format

Tables, columns (after `alias.`), functions and keywords are suggested for your dialect. After `JOIN` the editor offers the joins your relations describe, virtual ones included. **Format** (⇧⌥F) tidies the script.

### Snippets {#snippets}

Type the start of a statement (`create`, `alter table`, `insert`, …) and pick a snippet: create table, table with a foreign key, junction table for N:N, index, unique index, view, add column, add foreign key, rename or drop a column, insert, update, delete, upsert, CTE, transaction (and `create type … as enum` on Postgres). Tab moves through the fields; table fields offer the tables of the schema and `ON DELETE` offers its actions. The SQL follows your dialect (identity on Postgres, `AUTO_INCREMENT` on MySQL, `AUTOINCREMENT` on SQLite; SQLite adds a foreign key as a new column with `REFERENCES`).

After `alter table users ` the snippets fill in the table, and inside `create table … (` you get `id`, `timestamps`, `references` and one `fk → table` per table, typed like that table's key.

### History suggestions {#history-suggestions}

While you type, the rest of the newest query of this connection that starts the same way (from the history of successful runs and the saved queries) shows in grey, like zsh-autosuggestions. <kbd>→</kbd> accepts it, <kbd>⌥→</kbd> takes one word, keep typing to ignore it. <kbd>Tab</kbd> never accepts it: it indents, as usual. It only shows at the end of the statement, never with more of it on the lines below, so it cannot mix with the text that follows. Turn it off in the query settings.

## Safety {#safety}

- On a read-only connection only reads run; the database enforces it as well.
- On a `prod` connection a statement that writes or changes the schema asks for confirmation first.
- After DDL the schema in the sidebar refreshes by itself.

### Destructive statements {#destructive}

`DROP`, `TRUNCATE`, `DELETE` or `UPDATE` without `WHERE`, and `ALTER TABLE ... DROP` (a column, key or constraint) always open the confirmation, whatever the **Alert before run** setting, on every connection. It says what each one destroys, and **Run** stays off until you type the connection's name (**Settings → Safety → Double check heavy actions**; turned off, the warning alone is shown, except for writes on `prod`). The same check covers the structure editor (drop table, drop column), deleting a function or trigger, and the table's **Show SQL** bar. The server refuses these statements unless the confirmation was given, so a script sent by other means cannot skip it.

> [!WARNING]
> The check reads the statements, it does not know your data: a `DELETE` with a `WHERE` that matches every row is not flagged. Back up before large changes.

### Alert before run {#alert-before-run}

Tick **Alert before run** (in the menu of the **Run** arrow, in the editor or in the table's **Show SQL** bar, or in **Settings → Safety**; one setting for all) and every run first lists the statements about to execute, each marked *read*, *write*, *schema* or *unknown* with what it does. Nothing runs until you confirm. On a `prod` connection this confirmation also counts as the production one.

The SQL of a table view (**Show SQL**) is written with keywords in upper case, like the editor's autocomplete.

## Editing results {#editing-results}

A result can be edited in place, like the table view, when it reads a single table: a plain `SELECT ... FROM table` (no joins, grouping, subqueries or CTEs) whose result includes the table's key (the primary key, or a unique NOT NULL index). Double-click a cell to change it, pick foreign keys from the related table, and delete rows with <kbd>Delete</kbd>. Changes stay pending until you **Save** them in the bar at the bottom, with the same checks as the table view. Once they are saved, the query runs again so the result shows the stored values. Columns that are aliases or expressions stay read-only. New rows are added from the table view, not from a result.

Columns of any result can be resized by dragging the edge of their header. The width lasts until the query is run with different SQL.

The header menu (right-click) also sorts, pins, hides and reorders columns of a result; hidden columns can be brought back with **Show all** in the bar above the grid. Sorting applies to the rows already loaded and does not change the SQL.

## Charts {#charts}

When a result has a numeric column, the status bar under it shows **Grid | Chart**. The chart is drawn by DbLocal itself (no external library) and follows the theme.

- **Type**: bars, lines or pie. The first choices are automatic: the first non-numeric column on X, the numeric columns as series, lines when X holds dates.
- **X** is one column (or the row number). Dates are sorted by time; text keeps the order of the query. Repeated X values are summed, so `select status, count(*) ... group by status` and a raw list both work.
- **Series**: one or more numeric columns (a pie uses one). Values that are not numbers are left out and the chart says how many.
- Hover shows the values of a category. The `⋯` of the chart row exports **PNG** or **SVG**, or goes back to the automatic choices.
- Saving the query keeps the chart: opening the saved query again shows it as a chart after it runs.

## Saved queries and history

⌘/Ctrl+S saves the query (it asks for a name the first time). A saved query lives in one tab: opening or running it from the side panel goes to the tab that already holds it, or fills the current tab when it is empty, or opens a new tab; saving there updates that query instead of creating another. The side panel opens with the panel icon at the right of the toolbar (it starts closed and remembers how you left it). It has **Saved** (open, view in full, rename, delete, copy, run) and **History**: every execution with duration, rows and status, searchable and filterable. Clear it any time or choose how many entries to keep. The same history is available from any table: the **History** button next to **Structure** lists it, filtered to that table by default, and can run an entry again in the editor.

## Explain and export

**Explain** draws the plan as a tree with cost, rows and, with **Explain analyze**, the time of each node; the heaviest nodes are highlighted. *Analyze runs the statement* (reads only, not on SQLite).

**Export** saves the current result as CSV or JSON, or re-runs the query without the limit and streams it to a file. The table grid has the same export, respecting its filters, in the **More** menu `⋯` on the right of its toolbar.
