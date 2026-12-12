import { faker } from '@faker-js/faker'
import { beforeEach, describe, expect, it } from 'vitest'
import type { SchemaColumn, SchemaTable } from './types/db'
import { blockedForeignKeys, defaultPlans, fakeColumns, fixedValue, generateRows, generatorsFor, guessGenerator, type ParentPool } from './fake-data'

const col = (name: string, kind: SchemaColumn['kind'], extra: Partial<SchemaColumn> = {}): SchemaColumn => ({
  name,
  nativeType: kind === 'number' ? 'integer' : kind === 'string' ? 'varchar(255)' : kind,
  kind,
  nullable: false,
  default: null,
  isGenerated: false,
  isPrimaryKey: false,
  comment: null,
  enumValues: null,
  ...extra,
})

const orders: SchemaTable = {
  name: 'orders',
  kind: 'table',
  columns: [
    col('id', 'number', { isGenerated: true, identity: true, isPrimaryKey: true }),
    col('user_id', 'number'),
    col('coupon_id', 'number', { nullable: true }),
    col('code', 'string', { nativeType: 'varchar(6)' }),
    col('email', 'string'),
    col('status', 'enum', { enumValues: ['new', 'paid'] }),
    col('total', 'number', { nativeType: 'numeric(10,2)' }),
    col('created_at', 'datetime', { default: 'now()' }),
    col('note', 'string', { nullable: true }),
    col('payload', 'binary', { nullable: true }),
  ],
  primaryKey: ['id'],
  foreignKeys: [
    { name: 'fk_user', columns: ['user_id'], refSchema: null, refTable: 'users', refColumns: ['id'], onDelete: 'cascade', onUpdate: 'no action' },
    { name: 'fk_coupon', columns: ['coupon_id'], refSchema: null, refTable: 'coupons', refColumns: ['id'], onDelete: 'set null', onUpdate: 'no action' },
  ],
  indexes: [{ name: 'ux_code', columns: ['code'], unique: true, primary: false }],
  implicitRowid: false,
  rowEstimate: null,
  comment: null,
}
const users: ParentPool = { fk: orders.foreignKeys[0]!, keys: [[1], [2], [3]] }

beforeEach(() => faker.seed(42))

describe('columns and generators', () => {
  it('leaves identity, computed and binary columns out', () => {
    expect(fakeColumns(orders).map((c) => c.name)).toEqual(['user_id', 'coupon_id', 'code', 'email', 'status', 'total', 'created_at', 'note'])
  })

  it('guesses from the name and the kind', () => {
    expect(guessGenerator(col('email', 'string'))).toBe('email')
    expect(guessGenerator(col('first_name', 'string'))).toBe('firstName')
    expect(guessGenerator(col('phone_number', 'string'))).toBe('phone')
    expect(guessGenerator(col('total', 'number', { nativeType: 'numeric' }))).toBe('price')
    expect(guessGenerator(col('qty', 'number'))).toBe('integer')
    expect(guessGenerator(col('status', 'enum', { enumValues: ['a'] }))).toBe('enum')
    expect(guessGenerator(col('published_at', 'string'))).toBe('datetime')
    expect(guessGenerator(col('user_id', 'number'), true)).toBe('foreignKey')
    expect(generatorsFor(col('note', 'string', { nullable: true }), false)).toContain('null')
    expect(generatorsFor(col('code', 'string'), false)).not.toContain('skip')
  })

  it('leaves an INTEGER primary key (SQLite rowid alias) to the database', () => {
    const t: SchemaTable = { ...orders, columns: [col('id', 'number', { isPrimaryKey: true }), col('name', 'string')], foreignKeys: [], indexes: [] }
    expect(defaultPlans(t).find((p) => p.column === 'id')?.generator).toBe('skip')
    expect(generateRows(faker, t, defaultPlans(t), 3, []).rows.every((r) => !('id' in r))).toBe(true)
  })

  it('reads fixed values by kind', () => {
    expect(fixedValue(col('n', 'number'), '7')).toBe(7)
    expect(fixedValue(col('b', 'boolean'), 'true')).toBe(true)
    expect(fixedValue(col('s', 'string'), 'null')).toBeNull()
    expect(fixedValue(col('j', 'json'), '{"a":1}')).toEqual({ a: 1 })
  })
})

describe('generateRows', () => {
  it('fills FKs only with existing parents, keeps unique columns unique and respects lengths', () => {
    const plans = defaultPlans(orders)
    const { rows, exhausted } = generateRows(faker, orders, plans, 1000, [users])
    expect(exhausted).toBeNull()
    expect(rows).toHaveLength(1000)
    expect(new Set(rows.map((r) => r.user_id))).toEqual(new Set([1, 2, 3]))
    // No coupons exist: the nullable FK stays NULL.
    expect(rows.every((r) => r.coupon_id === null)).toBe(true)
    expect(new Set(rows.map((r) => r.code)).size).toBe(1000)
    expect(rows.every((r) => typeof r.email === 'string' && r.email.includes('@'))).toBe(true)
    expect(rows.every((r) => r.status === 'new' || r.status === 'paid')).toBe(true)
    expect(rows.every((r) => !('id' in r) && !('payload' in r))).toBe(true)
  })

  it('honours skip, fixed and NULL share', () => {
    const plans = defaultPlans(orders).map((p) =>
      p.column === 'created_at' ? { ...p, generator: 'skip' as const }
      : p.column === 'status' ? { ...p, generator: 'fixed' as const, fixed: 'paid' }
      : p.column === 'note' ? { ...p, nullPercent: 100 }
      : p,
    )
    const { rows } = generateRows(faker, orders, plans, 20, [users])
    expect(rows.every((r) => !('created_at' in r) && r.status === 'paid' && r.note === null)).toBe(true)
  })

  it('blocks a required FK without parents and deals each parent once for a unique FK', () => {
    expect(blockedForeignKeys(orders, defaultPlans(orders), []).map((fk) => fk.name)).toEqual(['fk_user'])
    expect(blockedForeignKeys(orders, defaultPlans(orders), [users])).toEqual([])
    const profile: SchemaTable = {
      ...orders,
      name: 'profiles',
      columns: [col('user_id', 'number'), col('bio', 'string', { nullable: true })],
      primaryKey: ['user_id'],
      foreignKeys: [orders.foreignKeys[0]!],
      indexes: [],
    }
    const { rows, exhausted } = generateRows(faker, profile, defaultPlans(profile), 5, [users])
    expect(rows).toHaveLength(3)
    expect(new Set(rows.map((r) => r.user_id)).size).toBe(3)
    expect(exhausted).toBe('fk_user')
  })
})
