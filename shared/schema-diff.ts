import {
  alterTableSql,
  draftFromTable,
  dropTableSql,
  indexName,
  type DdlDialect,
  type ForeignKeyDraft,
  type IndexDraft,
  type TableDraft,
} from './ddl'
import { tableDdl, tableOrder } from './dump-sql'
import type { DbRoutine, DbTrigger } from './types/routines'
import type { SchemaColumn, SchemaForeignKey, SchemaIndex, SchemaSnapshot, SchemaTable } from './types/db'

/**
 * Compares two schemas of one dialect and builds the DDL that brings the target to the state of
 * the source. Pure: the page reads both snapshots and sends the script to the SQL editor, so the
 * usual guards apply when it runs. Tables, columns (type, NULL, default), indexes and foreign keys
 * are scripted through `shared/ddl.ts`; views, routines and triggers are only listed. Renames are
 * not detected: they show as a drop plus an add.
 */

export type DiffStatus = 'added' | 'removed' | 'changed'

export interface DiffChange {
  kind: 'column' | 'index' | 'foreignKey' | 'primaryKey'
  name: string
  status: DiffStatus
  /** What differs on a changed column: `type`, `nullable`, `default`. */
  fields?: ('type' | 'nullable' | 'default')[]
  source?: string
  target?: string
}

export interface TableDiff {
  name: string
  status: DiffStatus
  changes: DiffChange[]
  /** Drops a table or a column, or changes a type: data can be lost. */
  risky: boolean
  /** SQLite: the change rebuilds the table. */
  rebuild: boolean
  /** A difference the script cannot make (a primary key change). */
  unscripted: string[]
  source: SchemaTable | null
  target: SchemaTable | null
}

export interface OtherDiff {
  kind: 'view' | 'routine' | 'trigger'
  name: string
  status: DiffStatus
}

export interface SchemaDiff {
  dialect: DdlDialect
  tables: TableDiff[]
  others: OtherDiff[]
  /** The snapshots compared (the script reads foreign key targets from them). */
  source: SchemaSnapshot
  target: SchemaSnapshot
}

export interface DiffSide {
  snapshot: SchemaSnapshot
  routines?: DbRoutine[]
  triggers?: DbTrigger[]
}

const isTable = (t: SchemaTable) => t.kind === 'table'
const norm = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ').toLowerCase()

/** Defaults compared as the database writes them; any `nextval(...)` is the same serial default. */
function sameDefault(a: string | null, b: string | null): boolean {
  if (/^nextval\(/i.test(a ?? '') && /^nextval\(/i.test(b ?? '')) return true
  return norm(a) === norm(b)
}

function sameType(a: SchemaColumn, b: SchemaColumn): boolean {
  return norm(a.nativeType) === norm(b.nativeType)
}

/** A foreign key's target columns: SQLite may leave them out (the parent's primary key). */
function refColumns(fk: SchemaForeignKey, snapshot: SchemaSnapshot): string[] {
  if (fk.refColumns.length > 0) return fk.refColumns
  return snapshot.tables.find((t) => t.name === fk.refTable)?.primaryKey ?? []
}

const indexSig = (i: Pick<SchemaIndex, 'columns' | 'unique'>) => `${i.unique ? 'u' : 'i'}:${i.columns.join(',')}`
const fkSig = (f: SchemaForeignKey, snapshot: SchemaSnapshot) =>
  `${f.columns.join(',')}>${f.refTable}(${refColumns(f, snapshot).join(',')}) ${f.onDelete}/${f.onUpdate}`

interface Pairing<T> {
  kept: [T, T][]
  added: T[]
  removed: T[]
}

/** Matches source items to target items by signature (names may differ between schemas). */
function pair<T>(source: T[], target: T[], sig: (x: T, side: 's' | 't') => string): Pairing<T> {
  const left = new Map<string, T[]>()
  for (const t of target) {
    const k = sig(t, 't')
    left.set(k, [...(left.get(k) ?? []), t])
  }
  const kept: [T, T][] = []
  const added: T[] = []
  for (const s of source) {
    const bucket = left.get(sig(s, 's'))
    const match = bucket?.shift()
    if (match) kept.push([s, match])
    else added.push(s)
  }
  return { kept, added, removed: [...left.values()].flat() }
}

/** Differences of one table present on both sides, and the draft of the target that removes them. */
function compareTable(source: SchemaTable, target: SchemaTable, sourceSnap: SchemaSnapshot, targetSnap: SchemaSnapshot, dialect: DdlDialect) {
  const changes: DiffChange[] = []
  const draft: TableDraft = draftFromTable(target)
  const targetColumns = new Map(target.columns.map((c) => [c.name, c]))
  const draftColumns = new Map(draft.columns.map((c) => [c.from!, c]))
  const columns: TableDraft['columns'] = []
  for (const s of source.columns) {
    const t = targetColumns.get(s.name)
    if (!t) {
      changes.push({ kind: 'column', name: s.name, status: 'added', source: s.nativeType })
      const serial = dialect === 'postgres' && /^nextval\(/i.test(s.default ?? '')
      columns.push({
        from: null,
        name: s.name,
        type: s.nativeType,
        nullable: s.nullable,
        default: serial ? null : s.default,
        identity: serial || !!s.identity,
        computed: false,
        comment: s.comment,
        onUpdate: s.onUpdate ?? null,
      })
      continue
    }
    const d = { ...draftColumns.get(s.name)! }
    const computed = (s.isGenerated && !s.identity) || (t.isGenerated && !t.identity)
    const fields: DiffChange['fields'] = []
    if (!computed) {
      if (!sameType(s, t)) fields.push('type')
      if (s.nullable !== t.nullable) fields.push('nullable')
      // A serial (`nextval` default) and an identity number rows the same way: no default change.
      const auto = (c: SchemaColumn) => !!c.identity || /^nextval\(/i.test(c.default ?? '')
      if (!(auto(s) && auto(t)) && !sameDefault(s.default, t.default)) fields.push('default')
    }
    if (fields.length > 0) {
      changes.push({ kind: 'column', name: s.name, status: 'changed', fields, source: describeColumn(s), target: describeColumn(t) })
      if (fields.includes('type')) d.type = s.nativeType
      if (fields.includes('nullable')) d.nullable = s.nullable
      if (fields.includes('default')) d.default = s.default
    }
    columns.push(d)
  }
  const sourceNames = new Set(source.columns.map((c) => c.name))
  for (const t of target.columns) if (!sourceNames.has(t.name)) changes.push({ kind: 'column', name: t.name, status: 'removed', target: t.nativeType })
  draft.columns = columns

  const unscripted: string[] = []
  const pkS = source.implicitRowid ? [] : source.primaryKey
  const pkT = target.implicitRowid ? [] : target.primaryKey
  if (pkS.join(',') !== pkT.join(',')) {
    changes.push({ kind: 'primaryKey', name: 'PRIMARY KEY', status: 'changed', source: pkS.join(', ') || '—', target: pkT.join(', ') || '—' })
    unscripted.push('primaryKey')
  }

  const ixS = source.indexes.filter((i) => !i.primary)
  const ixT = target.indexes.filter((i) => !i.primary)
  const ix = pair(ixS, ixT, (i) => indexSig(i))
  const keptIndexes: IndexDraft[] = ix.kept.map(([, t]) => draft.indexes.find((d) => d.from === t.name)!).filter(Boolean)
  for (const s of ix.added) {
    changes.push({ kind: 'index', name: s.name, status: 'added', source: indexText(s) })
    const name = s.name.startsWith('sqlite_autoindex_') ? indexName(source.name, s.columns, s.unique) : s.name
    keptIndexes.push({ from: null, name, columns: [...s.columns], unique: s.unique })
  }
  for (const t of ix.removed) changes.push({ kind: 'index', name: t.name, status: 'removed', target: indexText(t) })
  draft.indexes = keptIndexes

  const fk = pair(source.foreignKeys, target.foreignKeys, (f, side) => fkSig(f, side === 's' ? sourceSnap : targetSnap))
  const keptFks: ForeignKeyDraft[] = fk.kept.map(([, t]) => draft.foreignKeys.find((d) => d.from === t.name)!).filter(Boolean)
  for (const s of fk.added) {
    changes.push({ kind: 'foreignKey', name: s.name, status: 'added', source: fkText(s, sourceSnap) })
    keptFks.push({
      from: null,
      name: s.name,
      columns: [...s.columns],
      refTable: s.refTable,
      refColumns: refColumns(s, sourceSnap),
      onDelete: s.onDelete,
      onUpdate: s.onUpdate,
    })
  }
  for (const t of fk.removed) changes.push({ kind: 'foreignKey', name: t.name, status: 'removed', target: fkText(t, targetSnap) })
  draft.foreignKeys = keptFks

  return { changes, draft, unscripted }
}

const describeColumn = (c: SchemaColumn) => `${c.nativeType}${c.nullable ? '' : ' NOT NULL'}${c.default !== null ? ` DEFAULT ${c.default}` : ''}`
const indexText = (i: SchemaIndex) => `${i.unique ? 'UNIQUE ' : ''}(${i.columns.join(', ')})`
const fkText = (f: SchemaForeignKey, snap: SchemaSnapshot) => `(${f.columns.join(', ')}) → ${f.refTable}(${refColumns(f, snap).join(', ')})`

/** Routine and trigger definitions compared without the schema they were read from. */
function sameDefinition(a: string, b: string, schemas: string[]): boolean {
  const strip = (s: string) => {
    let out = s
    for (const name of schemas) out = out.split(`"${name}".`).join('').split(`\`${name}\`.`).join('').split(`${name}.`).join('')
    return norm(out)
  }
  return strip(a) === strip(b)
}

function compareNamed<T extends { definition: string }>(
  kind: OtherDiff['kind'],
  source: T[] | undefined,
  target: T[] | undefined,
  key: (x: T) => string,
  schemas: string[],
): OtherDiff[] {
  if (!source || !target) return []
  const out: OtherDiff[] = []
  const t = new Map(target.map((x) => [key(x), x]))
  const s = new Map(source.map((x) => [key(x), x]))
  for (const [name, x] of s) {
    const other = t.get(name)
    if (!other) out.push({ kind, name, status: 'added' })
    else if (!sameDefinition(x.definition, other.definition, schemas)) out.push({ kind, name, status: 'changed' })
  }
  for (const name of t.keys()) if (!s.has(name)) out.push({ kind, name, status: 'removed' })
  return out
}

/** Everything that differs between `source` and `target` (the target is what the script changes). */
export function diffSchemas(source: DiffSide, target: DiffSide): SchemaDiff {
  const dialect = source.snapshot.dialect
  if (target.snapshot.dialect !== dialect) throw new Error('Both schemas must use the same dialect')
  const s = new Map(source.snapshot.tables.filter(isTable).map((t) => [t.name, t]))
  const t = new Map(target.snapshot.tables.filter(isTable).map((x) => [x.name, x]))
  const tables: TableDiff[] = []
  for (const [name, st] of s) {
    const tt = t.get(name)
    if (!tt) {
      tables.push({ name, status: 'added', changes: [], risky: false, rebuild: false, unscripted: [], source: st, target: null })
      continue
    }
    const { changes, draft, unscripted } = compareTable(st, tt, source.snapshot, target.snapshot, dialect)
    if (changes.length === 0) continue
    const rebuild = dialect === 'sqlite' && alterTableSql(dialect, target.snapshot.schema, tt, draft).rebuild
    const risky = changes.some((c) => (c.kind === 'column' && (c.status === 'removed' || c.fields?.includes('type'))))
    tables.push({ name, status: 'changed', changes, risky, rebuild, unscripted, source: st, target: tt })
  }
  for (const [name, tt] of t) {
    if (!s.has(name)) tables.push({ name, status: 'removed', changes: [], risky: true, rebuild: false, unscripted: [], source: null, target: tt })
  }
  tables.sort((a, b) => a.name.localeCompare(b.name))

  const views = (snap: SchemaSnapshot) => snap.tables.filter((x) => !isTable(x)).map((x) => x.name)
  const sv = new Set(views(source.snapshot))
  const tv = new Set(views(target.snapshot))
  const schemas = [source.snapshot.schema, target.snapshot.schema]
  const others: OtherDiff[] = [
    ...[...sv].filter((v) => !tv.has(v)).map((name): OtherDiff => ({ kind: 'view', name, status: 'added' })),
    ...[...tv].filter((v) => !sv.has(v)).map((name): OtherDiff => ({ kind: 'view', name, status: 'removed' })),
    ...compareNamed('routine', source.routines, target.routines, (r) => r.signature, schemas),
    ...compareNamed('trigger', source.triggers, target.triggers, (r) => `${r.table}.${r.name}`, schemas),
  ]
  return { dialect, tables, others, source: source.snapshot, target: target.snapshot }
}

/**
 * The script for the selected tables, in an order that works: new tables (parents first, their
 * foreign keys after all of them on Postgres / MySQL), then changed tables, then dropped tables
 * (children first). Statements are run in the target schema (the SQL editor's session schema);
 * Postgres gets one transaction, a SQLite rebuild brings its own.
 */
export function diffScript(diff: SchemaDiff, targetSchema: string, selected: ReadonlySet<string>, triggersOf: (table: string) => string[] = () => []): string {
  const dialect = diff.dialect
  const pick = diff.tables.filter((t) => selected.has(t.name))
  const added = tableOrder(pick.filter((t) => t.status === 'added').map((t) => t.source!))
  const changed = pick.filter((t) => t.status === 'changed')
  const removed = tableOrder(pick.filter((t) => t.status === 'removed').map((t) => t.target!)).reverse()

  const statements: string[] = []
  const later: string[] = []
  for (const table of added) {
    const ddl = tableDdl(dialect, table)
    statements.push(...ddl.create)
    later.push(...ddl.foreignKeys)
  }
  statements.push(...later)

  const rebuilds: string[][] = []
  for (const d of changed) {
    const { draft } = compareTable(d.source!, d.target!, diff.source, diff.target, dialect)
    const script = alterTableSql(dialect, targetSchema, d.target!, draft, triggersOf(d.name))
    if (script.rebuild) rebuilds.push(script.statements)
    else statements.push(...script.statements)
  }
  for (const table of removed) statements.push(dropTableSql(dialect, targetSchema, table.name))

  const parts: string[] = []
  if (statements.length > 0) {
    if (dialect === 'postgres') parts.push(['BEGIN;', ...statements, 'COMMIT;'].join('\n'))
    else if (dialect === 'sqlite' && removed.length > 0) parts.push(['PRAGMA foreign_keys = OFF;', ...statements, 'PRAGMA foreign_keys = ON;'].join('\n'))
    else parts.push(statements.join('\n'))
  }
  for (const r of rebuilds) parts.push(r.join('\n'))
  return parts.join('\n\n')
}
