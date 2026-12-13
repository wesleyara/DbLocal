---
title: Editing data
description: Change cells, add and delete rows, review the SQL and save everything in one transaction.
category: Data
order: 4
related: [data-grid, relationships]
---

# Editing data

Edits are never written one by one. Every change waits as a *pending change* until you press **Save**, and then all of them are applied in a single transaction: if one statement fails, nothing is written.

## What can be edited

Tables that have a primary key, or a unique index whose columns are all `NOT NULL`, are editable. Views and tables without such a key are read-only, and the grid says why. A connection marked read-only (or a DbLocal started with `DBLOCAL_READONLY=1`) hides every editing control, and the server refuses writes with `403`. Generated and auto-increment columns cannot be typed into.

## Editing a cell

Double-click a cell, or select it and press **Enter** or **F2**. The editor follows the column type: text, number, date and time pickers, a select for enums, a toggle for booleans (click through *true*, *false* and *NULL*). JSON and array values open in a dialog that checks the syntax as you type. **Enter** confirms and moves down, **Tab** confirms and moves right, **Esc** cancels. Invalid input, such as text in a number column, is refused with a message and nothing is changed.

Right-click a cell for its menu, grouped as copy and filter, open and edit (**Set NULL**, **Set DEFAULT**, undo that cell or the whole row), **Generate ▸** (the value functions the column accepts: `uuid()`, `cuid()`, `ulid()`, `nanoid()`, `now()`, ...) and the row (duplicate, delete). Each item shows its shortcut, when it has one. A foreign key cell opens a picker that searches the related table by its display column, with a preview of the record.

A changed cell is tinted, and hovering it shows the value it had before. Setting a cell back to its original value removes the change.

## JSON values {#json}

JSON and array columns open in a large dialog: double-click the cell, press **Enter**, pick **Open viewer** in the cell menu, or click the expand icon that shows when you hover the cell (or the field in the record panel). Drag the bottom-right corner to resize it, or use the full-screen icon.

- **Text** is a code editor: folding, bracket matching and validation as you type. When the JSON is not valid, the error says where (click it to jump there) and **Apply** stays off.
- **Tree** shows the document as you are writing it, with types in colour. Hover a node to copy its value or its path (`$.items[0].name`). Large arrays and objects list their children 200 at a time.
- **Format** (⇧⌥F) and **Copy** / **Copy minified** are in the **⋯** menu.

On read-only tables, views, read-only connections and SQL results the same dialog opens without **Apply**: you can read, format and copy.

## Adding and deleting rows

**Add record** puts a new row at the top of the grid. Columns you leave alone take their database default, shown as `DEFAULT`. From a record panel, **Create** on a *Has many* relation opens the child table with a new row whose foreign key already points at the record.

The checkbox in the left column ticks a row; the one in the header ticks every loaded row. A bar shows how many are ticked, with **Delete selected** (same impact check as above) and **Clear**. The row number still opens the record.

Pressing **Delete** (or *Delete row*) on selected rows first shows what depends on them: the one-to-many relations that point at the rows, how many records each has, and what the foreign key does (`CASCADE` removes them too, `RESTRICT` blocks the delete). The rows are then struck through until you save.

## Saving {#saving}

The bar at the bottom of the grid shows **N pending changes**. **Preview SQL** shows the statements that will run; values go to the database as parameters and are shown inline only so you can read them. **Save** (or **Ctrl/⌘+S**) applies the batch. When the batch deletes rows (on any connection), or on a `prod` connection, a dialog says how many rows go away and asks you to type the connection's name first. For deletes this follows **Settings → Safety → Double check heavy actions**.

If the database rejects something, such as a duplicate key, the row that caused it is outlined in red with the database's message, and every pending change is kept so you can fix it and save again. **Discard** drops all pending changes. Closing a tab that has pending changes asks first.

## Importing a file {#import}

**Import** (in the **More** menu `⋯` on the right of the toolbar, above the exports) reads a CSV or JSON file into the table. CSV needs a header row; the delimiter (comma, semicolon, tab or pipe) is detected and can be changed. JSON is an array of objects, or one object per line, as DbLocal exports it.

File columns are matched to table columns by name (case, spaces, `_` and `-` ignored); change any match or set it to *Do not import*. Computed and binary columns cannot be filled; identity and auto-increment columns can, so the file keeps its ids. Every cell is checked like a value typed in the grid: numbers, dates (`YYYY-MM-DD`), booleans (`true`/`false`, `1`/`0`, `yes`/`no`), JSON and UUIDs. Text such as `now()` is stored as written. With **Empty cells are NULL**, an empty cell is NULL, or the column default when the column is NOT NULL and has one.

- **Insert new rows** adds every record. A key that already exists fails.
- **Insert or update** uses the table's key (the primary key, or a unique NOT NULL index): a record whose key exists updates that row, the others are inserted. The key columns must be mapped. On MySQL any unique index that matches also counts as an existing row. Since it overwrites rows, upsert shows a warning and asks for the connection's name before it runs.

Invalid records are listed before anything runs; fix the file, or tick **Skip invalid records**. Then the records are sent in batches of 1000: all batches are checked by the server first, and nothing is written if one fails. Each batch is then written in its own transaction, so a failure while writing (a duplicate key, a foreign key) keeps the batches already written and says how many. On a `prod` connection you type the connection's name first; a read-only connection offers no import.

> [!NOTE]
> On Postgres, importing ids into a `serial` or identity column does not move its sequence. Run `SELECT setval(pg_get_serial_sequence('table', 'id'), max(id)) FROM table` afterwards, or new rows will collide with the imported ones.

## Generating fake data {#fake-data}

**Generate data…** (in the **More** menu `⋯` of the toolbar, next to Import; also in a table's right-click menu in the sidebar and in ⌘K) fills an editable table with realistic rows. It is not offered on `prod` or read-only connections.

- The dialog opens with the number of rows (up to 10 000) and a preview of the first 5. **New sample** draws another one.
- Each column gets a generator guessed from its name and type: `email`, names, `phone`, `url`, cities, `created_at` and other dates, enum values, numbers, booleans, UUIDs, simple JSON. Identity, auto-increment and computed columns are left to the database.
- Foreign keys only take keys that exist in the parent table (up to 5000 of them are read). A required foreign key whose parent table is empty blocks the run and says so; a one-to-one key uses each parent once.
- Unique columns stay unique: a repeated value gets a suffix (`-2`) or a step.
- **Customize columns** changes the generator of a column, the share of NULLs, a fixed value, or **Skip** to let the column default fill it.
- The rows go in batches of 1000, every batch checked by the server first (nothing is written if one fails), each then written in its own transaction, like Import.
