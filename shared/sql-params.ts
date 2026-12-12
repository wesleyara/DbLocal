import { maskLiterals, type SqlDialect } from './sql-split'

/** A `:name` placeholder found in SQL. */
export interface SqlParam {
  name: string
  /** Offset of the `:`. */
  start: number
  /** Offset just after the name. */
  end: number
}

/** What a parameter is sent as. Dates go as `YYYY-MM-DD` / ISO text. */
export type ParamType = 'text' | 'number' | 'date' | 'boolean' | 'null'
export type ParamValue = string | number | boolean | null

/** What a parameter field holds: the type picked in its selector and the text typed. */
export interface ParamField {
  type: ParamType
  raw: string
}

/**
 * `:name` outside string literals, quoted identifiers, comments and dollar-quoted bodies (the same
 * masking as the splitter). Not a parameter: Postgres casts (`::text`), MySQL assignments
 * (`:=`), slices and times written next to a word (`a:b`, `arr[1:2]`).
 */
const PARAM = /(?<![\w:$\]])[:]([A-Za-z_][A-Za-z0-9_]*)/g

export function sqlParams(sql: string, dialect: SqlDialect): SqlParam[] {
  const masked = maskLiterals(sql, dialect)
  const out: SqlParam[] = []
  for (const m of masked.matchAll(PARAM)) {
    out.push({ name: m[1]!, start: m.index!, end: m.index! + m[0].length })
  }
  return out
}

/** Distinct parameter names in order of first appearance. */
export function paramNames(sql: string, dialect: SqlDialect): string[] {
  return [...new Set(sqlParams(sql, dialect).map((p) => p.name))]
}

export class MissingParamError extends Error {
  constructor(readonly param: string) {
    super(`No value for the parameter :${param}`)
  }
}

/**
 * Rewrites `:name` into the driver's placeholders and lists the values in their order: `$1, $2`
 * on Postgres (a repeated name reuses its number), `?` elsewhere (a repeated name repeats the
 * value). Values are never written into the SQL. Throws on a name with no value.
 */
export function bindParams(
  sql: string,
  dialect: SqlDialect,
  values: Readonly<Record<string, ParamValue>>,
): { sql: string; values: ParamValue[] } {
  const found = sqlParams(sql, dialect)
  if (found.length === 0) return { sql, values: [] }
  const missing = found.find((p) => !Object.prototype.hasOwnProperty.call(values, p.name))
  if (missing) throw new MissingParamError(missing.name)
  const out: ParamValue[] = []
  const numbers = new Map<string, number>()
  let text = ''
  let last = 0
  for (const p of found) {
    text += sql.slice(last, p.start)
    if (dialect === 'postgres') {
      let n = numbers.get(p.name)
      if (n === undefined) {
        out.push(values[p.name]!)
        n = out.length
        numbers.set(p.name, n)
      }
      text += `$${n}`
    } else {
      out.push(values[p.name]!)
      text += '?'
    }
    last = p.end
  }
  return { sql: text + sql.slice(last), values: out }
}

/** A first guess of the type from the name: `*_id` number, `*_at` / `*date*` date, `is_*` / `has_*` boolean. */
export function inferParamType(name: string): ParamType {
  const n = name.toLowerCase()
  if (n === 'id' || n.endsWith('_id') || /[a-z]Id$/.test(name) || /^(limit|offset|count|n|num|qty|amount|page|size)$/.test(n)) {
    return 'number'
  }
  if (n.endsWith('_at') || n.includes('date') || n === 'day' || n === 'since' || n === 'until') return 'date'
  if (n.startsWith('is_') || n.startsWith('has_') || /^(is|has)[A-Z]/.test(name)) return 'boolean'
  return 'text'
}

/**
 * The value a field sends for its type. Empty text stays an empty string; an empty number or date
 * is "not filled" (`undefined`), so the run can focus the field instead of guessing.
 */
export function paramValue(type: ParamType, raw: string): ParamValue | undefined {
  switch (type) {
    case 'null':
      return null
    case 'boolean':
      return raw === 'true' ? true : raw === 'false' ? false : undefined
    case 'number': {
      const t = raw.trim()
      if (t === '' || !/^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i.test(t)) return undefined
      const n = Number(t)
      // Past 2^53 a JS number would round: big integers go as text and the database casts them.
      return Number.isSafeInteger(n) || !/^[+-]?\d+$/.test(t) ? n : t.replace(/^\+/, '')
    }
    case 'date':
      return raw.trim() === '' ? undefined : raw.trim()
    default:
      return raw
  }
}

/** Fields that send `values` again (a history entry's parameters back in the strip). */
export function fieldsFromValues(values: Readonly<Record<string, ParamValue>> | null | undefined): Record<string, ParamField> {
  const out: Record<string, ParamField> = {}
  for (const [name, v] of Object.entries(values ?? {})) {
    if (v === null) out[name] = { type: 'null', raw: '' }
    else if (typeof v === 'boolean') out[name] = { type: 'boolean', raw: String(v) }
    else if (typeof v === 'number') out[name] = { type: 'number', raw: String(v) }
    else out[name] = { type: inferParamType(name) === 'date' ? 'date' : 'text', raw: v }
  }
  return out
}

/**
 * The values of `names` from their fields (a name never edited gets its guessed type and an empty
 * value), or the first name whose field is not filled.
 */
export function resolveParams(
  names: readonly string[],
  fields: Readonly<Record<string, ParamField>>,
): { values: Record<string, ParamValue> } | { missing: string } {
  const values: Record<string, ParamValue> = {}
  for (const name of names) {
    const f = fields[name] ?? { type: inferParamType(name), raw: '' }
    const v = paramValue(f.type, f.raw)
    if (v === undefined) return { missing: name }
    values[name] = v
  }
  return { values }
}
