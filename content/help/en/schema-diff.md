---
title: Comparing schemas
description: Compare two schemas of the same dialect and get the SQL that brings one to the state of the other.
category: Data
order: 10
related: [schema-browser, sql-editor, backup]
---

# Comparing schemas

**Compare schemas** shows what differs between two schemas (for example dev and prod) and writes the SQL that brings the **target** to the state of the **source**. Open it from the top bar's **More** menu, from a connection card's backup menu on the home page, or with ⌘K ("Compare schemas"). It opens as a tab; the source, target and their schemas are in its address, so a comparison can be shared as a link.

## Picking the two sides {#compare}

The source starts as the connection and schema you are in. The target lists only connections of the same dialect (Postgres with Postgres, MySQL with MySQL, SQLite with SQLite); the page says how many were left out. Both can be the same connection with two schemas (or two databases on MySQL). The comparison runs as soon as both sides are picked, always on the live structure; **Compare** runs it again. The arrows swap source and target.

## What is compared {#what}

- **Tables** that exist on one side only: new ones are created (with their indexes and foreign keys), missing ones are dropped.
- **Columns**: added, removed, and changed type, NULL or default.
- **Indexes** and **foreign keys**, matched by their columns and target, so a different name alone is not a difference.
- **Views, functions, procedures and triggers** are listed when they differ, without SQL: copy their definitions from Functions & triggers.

> [!WARNING]
> Renames are not detected: a renamed column or table shows as a drop plus an add, and the drop loses its data. Edit the script, or rename by hand first.

A changed primary key is listed but not scripted.

## The script {#script}

Each table has a checkbox: only the ticked ones go into the script. **Details** shows the table's columns side by side (green added, red removed, amber changed); **Script** shows the SQL. Tables at risk (a drop, a removed column, a type change) carry a warning icon.

Nothing runs from this page. **Open in the SQL editor** opens the script in a new tab of the target connection, where it runs like any script: drops and other destructive statements ask for confirmation, and so do writes on `prod`.

- Postgres: one transaction.
- MySQL: each DDL statement commits on its own.
- SQLite: changes that `ALTER TABLE` cannot make rebuild the table (new table, copy, swap), as in the structure editor.
