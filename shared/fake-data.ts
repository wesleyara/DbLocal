import type { Faker } from '@faker-js/faker'
import type { SchemaColumn, SchemaForeignKey, SchemaTable } from './types/db'
import type { MutationOp, MutationValue } from './types/mutations'

/**
 * Fake rows for a table, pure: which columns get a value, a generator guessed per column from its
 * name and kind, foreign keys drawn from the parent keys that exist, unique columns kept unique.
 * The faker instance is passed in (the client loads it on demand), so the same code runs in tests.
 */

export const MAX_FAKE_ROWS = 10_000
export const FAKE_PREVIEW = 5
/** Parent keys read per foreign key at most. */
export const MAX_PARENT_KEYS = 5000

export const FAKE_GENERATORS = [
  'auto',
  'skip',
  'null',
  'fixed',
  'foreignKey',
  'uuid',
  'email',
  'firstName',
  'lastName',
  'fullName',
  'username',
  'phone',
  'url',
  'city',
  'country',
  'street',
  'zip',
  'company',
  'word',
  'title',
  'sentence',
  'paragraph',
  'integer',
  'decimal',
  'price',
  'boolean',
  'date',
  'datetime',
  'time',
  'enum',
  'json',
  'color',
  'ip',
] as const
export type FakeGenerator = (typeof FAKE_GENERATORS)[number]

export interface ColumnPlan {
  column: string
  generator: FakeGenerator
  /** Share of NULLs, 0..100 (nullable columns only). */
  nullPercent: number
  /** Value of the `fixed` generator, as typed. */
  fixed: string
}

/** Existing keys of the parent of one foreign key: one tuple per parent row, in `fk.columns` order. */
export interface ParentPool {
  fk: SchemaForeignKey
  keys: (string | number)[][]
}

/** Columns that get a value: identity and computed columns are the database's, bytes are left out. */
export function fakeColumns(table: SchemaTable): SchemaColumn[] {
  return table.columns.filter((c) => !c.isGenerated && c.kind !== 'binary')
}

/** Foreign keys whose columns are all fakeable (a key the database fills is not drawn). */
export function fakeForeignKeys(table: SchemaTable): SchemaForeignKey[] {
  const names = new Set(fakeColumns(table).map((c) => c.name))
  return table.foreignKeys.filter((fk) => fk.columns.every((c) => names.has(c)))
}

const has = (name: string, ...words: string[]) => words.some((w) => name.includes(w))

/** The generator a column gets by default, from its name first and then its kind. */
export function guessGenerator(column: SchemaColumn, isForeignKey = false): FakeGenerator {
  if (isForeignKey) return 'foreignKey'
  const n = column.name.toLowerCase()
  switch (column.kind) {
    case 'uuid':
      return 'uuid'
    case 'boolean':
      return 'boolean'
    case 'enum':
      return column.enumValues?.length ? 'enum' : 'word'
    case 'date':
      return 'date'
    case 'datetime':
      return 'datetime'
    case 'time':
      return 'time'
    case 'json':
    case 'array':
      return 'json'
    case 'number':
      if (has(n, 'price', 'amount', 'total', 'cost', 'balance', 'fee', 'salary')) return 'price'
      return /int|serial/i.test(column.nativeType) ? 'integer' : 'decimal'
    default:
      break
  }
  if (has(n, 'email', 'e_mail')) return 'email'
  if (n === 'first_name' || n === 'firstname' || n === 'given_name') return 'firstName'
  if (n === 'last_name' || n === 'lastname' || n === 'surname' || n === 'family_name') return 'lastName'
  if (has(n, 'username', 'user_name', 'login', 'handle', 'nick')) return 'username'
  if (has(n, 'phone', 'mobile', 'tel')) return 'phone'
  if (has(n, 'url', 'website', 'link', 'avatar', 'image', 'photo')) return 'url'
  if (has(n, 'city', 'town')) return 'city'
  if (has(n, 'country')) return 'country'
  if (has(n, 'street', 'address', 'line1', 'line_1')) return 'street'
  if (has(n, 'zip', 'postal', 'postcode', 'cep')) return 'zip'
  if (has(n, 'company', 'organization', 'organisation', 'employer', 'brand')) return 'company'
  if (has(n, 'color', 'colour')) return 'color'
  if (n === 'ip' || has(n, 'ip_address', 'ipaddr')) return 'ip'
  if (n === 'uuid' || n.endsWith('_uuid') || n === 'guid') return 'uuid'
  if (has(n, 'title', 'subject', 'headline')) return 'title'
  if (has(n, 'description', 'body', 'content', 'bio', 'note', 'comment', 'text', 'summary')) return 'paragraph'
  if (has(n, 'name', 'label')) return n === 'name' || n === 'full_name' || n === 'fullname' || n === 'display_name' ? 'fullName' : 'word'
  if (has(n, 'slug', 'code', 'sku', 'key', 'token')) return 'word'
  if (/_at$|_on$/.test(n) || has(n, 'date', 'time')) return 'datetime'
  if (n === 'id' && column.isPrimaryKey) return 'uuid'
  return 'word'
}

/** Generators that make sense for a column (the per-column picker). */
export function generatorsFor(column: SchemaColumn, isForeignKey: boolean): FakeGenerator[] {
  const base: FakeGenerator[] = ['auto', ...(column.default !== null || column.nullable || (column.isPrimaryKey && /^integer$/i.test(column.nativeType.trim())) ? (['skip'] as const) : []), ...(column.nullable ? (['null'] as const) : []), 'fixed']
  if (isForeignKey) return [...base, 'foreignKey']
  const byKind: Partial<Record<SchemaColumn['kind'], FakeGenerator[]>> = {
    number: ['integer', 'decimal', 'price'],
    boolean: ['boolean'],
    date: ['date'],
    datetime: ['datetime', 'date'],
    time: ['time'],
    uuid: ['uuid'],
    json: ['json'],
    array: ['json'],
    enum: column.enumValues?.length ? ['enum'] : ['word'],
  }
  const text: FakeGenerator[] = [
    'word', 'title', 'sentence', 'paragraph', 'fullName', 'firstName', 'lastName', 'username', 'email', 'phone', 'url',
    'city', 'country', 'street', 'zip', 'company', 'color', 'ip', 'uuid', 'integer', 'date', 'datetime',
  ]
  return [...base, ...(byKind[column.kind] ?? text)]
}

/**
 * A single `INTEGER` primary key the database numbers by itself (SQLite's rowid alias, which the
 * catalogue does not mark as generated): left to the database by default.
 */
export function isAutoKey(table: SchemaTable, column: SchemaColumn): boolean {
  return table.primaryKey.length === 1 && table.primaryKey[0] === column.name && /^integer$/i.test(column.nativeType.trim())
}

/** One plan per fakeable column: guessed generator, no NULLs; an auto-numbered key is skipped. */
export function defaultPlans(table: SchemaTable): ColumnPlan[] {
  const fkColumns = new Set(fakeForeignKeys(table).flatMap((fk) => fk.columns))
  return fakeColumns(table).map((c): ColumnPlan => ({
    column: c.name,
    generator: fkColumns.has(c.name) ? 'foreignKey' : isAutoKey(table, c) ? 'skip' : 'auto',
    nullPercent: 0,
    fixed: '',
  }))
}

/** Columns that must hold a distinct value: single-column unique indexes and a single-column key. */
export function uniqueColumns(table: SchemaTable): Set<string> {
  const out = new Set<string>()
  for (const ix of table.indexes) if (ix.unique && ix.columns.length === 1) out.add(ix.columns[0]!)
  if (table.primaryKey.length === 1 && !table.implicitRowid) out.add(table.primaryKey[0]!)
  return out
}

/**
 * Required foreign keys that cannot be filled: a NOT NULL FK column whose parent table has no row
 * (and that is not skipped or fixed). Generating would only fail at the database.
 */
export function blockedForeignKeys(table: SchemaTable, plans: readonly ColumnPlan[], pools: readonly ParentPool[]): SchemaForeignKey[] {
  const plan = new Map(plans.map((p) => [p.column, p]))
  const columns = new Map(table.columns.map((c) => [c.name, c]))
  return fakeForeignKeys(table).filter((fk) => {
    const drawn = fk.columns.some((c) => plan.get(c)?.generator === 'foreignKey' || plan.get(c)?.generator === 'auto')
    const required = fk.columns.some((c) => !columns.get(c)?.nullable)
    const pool = pools.find((p) => p.fk.name === fk.name && p.fk.columns.join() === fk.columns.join())
    return drawn && required && (!pool || pool.keys.length === 0)
  })
}

/** Max length of a `varchar(n)` / `char(n)` type, if any. */
function maxLength(column: SchemaColumn): number | null {
  if (column.kind !== 'string') return null
  const m = /(?:char|text|varchar|string)\s*\(\s*(\d+)\s*\)/i.exec(column.nativeType)
  return m ? Number(m[1]) : null
}

const pad = (n: number) => String(n).padStart(2, '0')
const isoDate = (d: Date) => d.toISOString().slice(0, 10)

function valueOf(faker: Faker, generator: FakeGenerator, column: SchemaColumn): MutationValue {
  switch (generator) {
    case 'uuid':
      return faker.string.uuid()
    case 'email':
      return faker.internet.email().toLowerCase()
    case 'firstName':
      return faker.person.firstName()
    case 'lastName':
      return faker.person.lastName()
    case 'fullName':
      return faker.person.fullName()
    case 'username':
      return faker.internet.username().toLowerCase()
    case 'phone':
      return faker.phone.number()
    case 'url':
      return faker.internet.url()
    case 'city':
      return faker.location.city()
    case 'country':
      return faker.location.country()
    case 'street':
      return faker.location.streetAddress()
    case 'zip':
      return faker.location.zipCode()
    case 'company':
      return faker.company.name()
    case 'title':
      return faker.lorem.sentence({ min: 2, max: 6 }).replace(/\.$/, '')
    case 'sentence':
      return faker.lorem.sentence()
    case 'paragraph':
      return faker.lorem.paragraph()
    case 'integer':
      return column.kind === 'string' ? String(faker.number.int({ min: 1, max: 100_000 })) : faker.number.int({ min: 1, max: 1000 })
    case 'decimal':
      return faker.number.float({ min: 0, max: 1000, fractionDigits: 2 })
    case 'price':
      return faker.number.float({ min: 1, max: 999, fractionDigits: 2 })
    case 'boolean':
      return faker.datatype.boolean()
    case 'date':
      return isoDate(faker.date.past({ years: 3 }))
    case 'datetime': {
      const d = faker.date.past({ years: 2 })
      d.setUTCMilliseconds(0)
      return d.toISOString()
    }
    case 'time': {
      const d = faker.date.anytime()
      return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
    }
    case 'enum':
      return column.enumValues?.length ? faker.helpers.arrayElement(column.enumValues) : faker.lorem.word()
    case 'json':
      return column.kind === 'array' ? [faker.lorem.word(), faker.lorem.word()] : { key: faker.lorem.word(), value: faker.number.int({ max: 100 }) }
    case 'color':
      return faker.color.rgb()
    case 'ip':
      return faker.internet.ipv4()
    default:
      return faker.lorem.word()
  }
}

/** A typed fixed value as the column takes it: numbers and booleans by kind, `null` as NULL, the rest as text. */
export function fixedValue(column: SchemaColumn, raw: string): MutationValue {
  const t = raw.trim()
  if (t.toLowerCase() === 'null') return null
  if (column.kind === 'number' && t !== '' && !Number.isNaN(Number(t))) return Number(t)
  if (column.kind === 'boolean') return /^(true|1|t|yes)$/i.test(t)
  if ((column.kind === 'json' || column.kind === 'array') && t !== '') {
    try {
      return JSON.parse(t) as MutationValue
    } catch {
      return raw
    }
  }
  return raw
}

function makeUnique(value: MutationValue, seen: Set<string>, n: number): MutationValue {
  if (value === null || typeof value === 'object' || typeof value === 'boolean') return value
  let v = value
  let i = n
  while (seen.has(String(v))) {
    v = typeof value === 'number' ? Number.isInteger(value) ? value + i : value + i / 100 : `${value}-${i}`
    i++
  }
  return v
}

export interface FakeResult {
  rows: Record<string, MutationValue>[]
  /** A one-to-one foreign key ran out of parents: fewer rows than asked for. */
  exhausted: string | null
}

/**
 * `count` rows for the table. Columns with `skip` are left out (the database default fills them);
 * FK columns take a parent key tuple (each parent once when the FK is unique); unique columns get a
 * suffix or a step when a value repeats; a varchar(n) is cut to n.
 */
export function generateRows(
  faker: Faker,
  table: SchemaTable,
  plans: readonly ColumnPlan[],
  count: number,
  pools: readonly ParentPool[],
): FakeResult {
  const columns = new Map(table.columns.map((c) => [c.name, c]))
  const unique = uniqueColumns(table)
  const seen = new Map([...unique].map((c) => [c, new Set<string>()]))
  const fks = fakeForeignKeys(table)
  const fkOf = new Map<string, SchemaForeignKey>()
  for (const fk of fks) for (const c of fk.columns) fkOf.set(c, fk)
  const plan = new Map(plans.map((p) => [p.column, p]))
  // A unique FK takes each parent once: its keys are dealt from a shuffled deck.
  const decks = new Map<string, (string | number)[][]>()
  for (const pool of pools) {
    if (pool.fk.columns.length === 1 && unique.has(pool.fk.columns[0]!)) decks.set(pool.fk.name, faker.helpers.shuffle([...pool.keys]))
  }

  const rows: Record<string, MutationValue>[] = []
  let exhausted: string | null = null
  const total = Math.max(0, Math.min(MAX_FAKE_ROWS, Math.floor(count)))
  for (let i = 0; i < total; i++) {
    const row: Record<string, MutationValue> = {}
    const drawn = new Map<string, (string | number)[] | null>()
    let stop = false
    for (const p of plans) {
      const column = columns.get(p.column)
      if (!column || p.generator === 'skip') continue
      if (column.nullable && p.nullPercent > 0 && faker.number.int({ min: 1, max: 100 }) <= p.nullPercent) {
        row[p.column] = null
        continue
      }
      if (p.generator === 'null') {
        row[p.column] = null
        continue
      }
      if (p.generator === 'fixed') {
        row[p.column] = fixedValue(column, p.fixed)
        continue
      }
      const fk = fkOf.get(p.column)
      if (fk && (p.generator === 'auto' || p.generator === 'foreignKey')) {
        if (!drawn.has(fk.name)) {
          const deck = decks.get(fk.name)
          const pool = pools.find((x) => x.fk.name === fk.name)
          let tuple: (string | number)[] | null = null
          if (deck) tuple = deck.pop() ?? null
          else if (pool && pool.keys.length > 0) tuple = faker.helpers.arrayElement(pool.keys)
          if (!tuple && !column.nullable) {
            exhausted = fk.name
            stop = true
            break
          }
          drawn.set(fk.name, tuple)
        }
        const tuple = drawn.get(fk.name)
        row[p.column] = tuple ? tuple[fk.columns.indexOf(p.column)]! : null
        continue
      }
      const generator = p.generator === 'auto' || p.generator === 'foreignKey' ? guessGenerator(column) : p.generator
      let value = valueOf(faker, generator, column)
      const max = maxLength(column)
      if (max !== null && typeof value === 'string' && value.length > max) value = value.slice(0, max)
      row[p.column] = value
    }
    if (stop) break
    for (const [name, set] of seen) {
      if (!(name in row)) continue
      const p = plan.get(name)
      if (p?.generator === 'fixed' || fkOf.has(name)) {
        set.add(String(row[name]))
        continue
      }
      row[name] = makeUnique(row[name]!, set, 2)
      set.add(String(row[name]))
    }
    rows.push(row)
  }
  return { rows, exhausted }
}

/** Insert ops for the generated rows. */
export const fakeOps = (table: string, rows: readonly Record<string, MutationValue>[]): MutationOp[] =>
  rows.map((values) => ({ type: 'insert', table, values }))
