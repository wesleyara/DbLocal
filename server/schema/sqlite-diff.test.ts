import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Kysely } from 'kysely'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { diffSchemas, diffScript } from '#shared/schema-diff'
import { assessScript } from '#shared/sql-risk'
import { createConnection } from '../connections/repository'
import { getPoolManager } from '../drivers'
import { runRawQuery } from '../query/raw-query-service'
import { migrateStore, openStore, type StoreSchema } from '../store/db'
import { setSecretKey } from '../utils/secrets'
import { readSchema } from './service'

/** Schema diff between two SQLite files: the script, run on the target, leaves nothing to diff. */
let dir: string
let db: Kysely<StoreSchema>
const ids = { source: '', target: '' }

const SOURCE = `
  create table users (id integer primary key, email text not null unique, name text not null default 'anon', active boolean);
  create table orders (id integer primary key, user_id integer not null references users(id), total real not null default 0, note text);
  create index orders_user_idx on orders (user_id);
  create table tags (id integer primary key, label text not null);
  create view active_users as select * from users where active;
`
const TARGET = `
  create table users (id integer primary key, email text not null, name text, legacy text);
  insert into users values (1, 'a@x.test', 'Ana', 'x');
  create table orders (id integer primary key, user_id integer, total integer, note text);
  insert into orders values (1, 1, 10, 'first');
  create table old_stuff (id integer primary key);
`

beforeAll(async () => {
  setSecretKey(Buffer.alloc(32, 7))
  dir = mkdtempSync(join(tmpdir(), 'dbl-diff-'))
  db = openStore(dir)
  await migrateStore(db)
  for (const [side, sql] of [['source', SOURCE], ['target', TARGET]] as const) {
    const file = join(dir, `${side}.sqlite`)
    const seed = new Database(file)
    seed.exec(sql)
    seed.close()
    ids[side] = (
      await createConnection(db, { name: side, dialect: 'sqlite', filePath: file, ssl: { mode: 'disable' }, environment: 'local', readonly: false })
    ).id
  }
})

afterAll(async () => {
  await getPoolManager().closeAll()
  await db.destroy()
  rmSync(dir, { recursive: true, force: true })
})

const snap = async (side: 'source' | 'target') => (await readSchema(db, ids[side], 'main', { refresh: true })).snapshot

describe('schema diff on SQLite', () => {
  it('lists added, removed and changed tables with their risks', async () => {
    const diff = diffSchemas({ snapshot: await snap('source') }, { snapshot: await snap('target') })
    const status = Object.fromEntries(diff.tables.map((t) => [t.name, t.status]))
    expect(status).toEqual({ old_stuff: 'removed', orders: 'changed', tags: 'added', users: 'changed' })
    const users = diff.tables.find((t) => t.name === 'users')!
    expect(users.changes.find((c) => c.name === 'legacy')).toMatchObject({ status: 'removed' })
    expect(users.changes.find((c) => c.name === 'active')).toMatchObject({ status: 'added' })
    expect(users.changes.find((c) => c.name === 'name')).toMatchObject({ status: 'changed', fields: ['nullable', 'default'] })
    expect(users.changes.some((c) => c.kind === 'index' && c.status === 'added')).toBe(true)
    expect(users.risky).toBe(true)
    expect(diff.tables.find((t) => t.name === 'old_stuff')!.risky).toBe(true)
    expect(diff.tables.find((t) => t.name === 'orders')!.rebuild).toBe(true)
    expect(diff.others).toEqual([{ kind: 'view', name: 'active_users', status: 'added' }])

    const script = diffScript(diff, 'main', new Set(diff.tables.map((t) => t.name)))
    // The drop is flagged like any destructive statement when it runs.
    expect(assessScript(script, 'sqlite').some((r) => r.level === 'danger')).toBe(true)
  })

  it('brings the target to the source, keeping its rows', async () => {
    const before = diffSchemas({ snapshot: await snap('source') }, { snapshot: await snap('target') })
    const script = diffScript(before, 'main', new Set(before.tables.map((t) => t.name)))
    const res = await runRawQuery(db, ids.target, { sql: script, schema: 'main', confirmWrites: true })
    const failed = res.statements.find((s) => s.status !== 'ok')
    expect(failed?.error?.message ?? null).toBeNull()

    const after = diffSchemas({ snapshot: await snap('source') }, { snapshot: await snap('target') })
    expect(after.tables).toEqual([])
    const raw = new Database(join(dir, 'target.sqlite'), { readonly: true })
    expect(raw.prepare('select id, email, name from users').all()).toEqual([{ id: 1, email: 'a@x.test', name: 'Ana' }])
    expect(raw.prepare('select user_id, total from orders').all()).toEqual([{ user_id: 1, total: 10 }])
    raw.close()
  })
})
