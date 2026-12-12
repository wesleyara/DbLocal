import { describe, expect, it } from 'vitest'
import { bindParams, fieldsFromValues, inferParamType, MissingParamError, paramNames, paramValue, resolveParams, sqlParams } from './sql-params'

describe('sqlParams', () => {
  it('finds :name placeholders in order', () => {
    expect(sqlParams('select * from users where id = :id and name = :name', 'postgres').map((p) => p.name)).toEqual(['id', 'name'])
    expect(paramNames('select :a, :b, :a', 'sqlite')).toEqual(['a', 'b'])
  })

  it('ignores strings, comments, quoted identifiers, casts and dollar bodies', () => {
    const sql = [
      `select '::text', 'a:b', "x:y", col::text, now()::date -- :x`,
      `/* :y */ from t where a = :real and $$ :z $$ = $tag$ :w $tag$`,
    ].join('\n')
    expect(paramNames(sql, 'postgres')).toEqual(['real'])
    expect(paramNames('select `c:d`, @v := 1, :ok from t # :no', 'mysql')).toEqual(['ok'])
    expect(paramNames('select arr[1:2], ts > :since, a:b', 'postgres')).toEqual(['since'])
  })
})

describe('bindParams', () => {
  it('numbers Postgres placeholders and reuses a repeated name', () => {
    expect(bindParams('select :a, :b, :a', 'postgres', { a: 1, b: 'x' })).toEqual({ sql: 'select $1, $2, $1', values: [1, 'x'] })
  })

  it('uses ? elsewhere and repeats the value', () => {
    expect(bindParams('select :a, :b, :a', 'mysql', { a: 1, b: null })).toEqual({ sql: 'select ?, ?, ?', values: [1, null, 1] })
    expect(bindParams("select ':a', :a", 'sqlite', { a: true })).toEqual({ sql: "select ':a', ?", values: [true] })
  })

  it('leaves SQL without parameters alone and refuses a missing value', () => {
    expect(bindParams('select 1', 'postgres', {})).toEqual({ sql: 'select 1', values: [] })
    expect(() => bindParams('select :x', 'postgres', {})).toThrow(MissingParamError)
  })
})

describe('types and values', () => {
  it('guesses the type from the name', () => {
    expect(inferParamType('id')).toBe('number')
    expect(inferParamType('user_id')).toBe('number')
    expect(inferParamType('userId')).toBe('number')
    expect(inferParamType('limit')).toBe('number')
    expect(inferParamType('created_at')).toBe('date')
    expect(inferParamType('start_date')).toBe('date')
    expect(inferParamType('is_active')).toBe('boolean')
    expect(inferParamType('email')).toBe('text')
  })

  it('turns field text into the value sent', () => {
    expect(paramValue('number', '42')).toBe(42)
    expect(paramValue('number', '1.5')).toBe(1.5)
    expect(paramValue('number', '')).toBeUndefined()
    expect(paramValue('number', 'abc')).toBeUndefined()
    expect(paramValue('number', '9007199254740993')).toBe('9007199254740993')
    expect(paramValue('text', '')).toBe('')
    expect(paramValue('date', '2026-01-02')).toBe('2026-01-02')
    expect(paramValue('date', ' ')).toBeUndefined()
    expect(paramValue('boolean', 'true')).toBe(true)
    expect(paramValue('boolean', '')).toBeUndefined()
    expect(paramValue('null', 'whatever')).toBeNull()
  })
})

describe('resolveParams / fieldsFromValues', () => {
  it('resolves filled fields and reports the first missing one', () => {
    expect(resolveParams(['id', 'q'], { id: { type: 'number', raw: '4' }, q: { type: 'text', raw: '' } })).toEqual({ values: { id: 4, q: '' } })
    expect(resolveParams(['id', 'since'], { id: { type: 'number', raw: '4' } })).toEqual({ missing: 'since' })
    expect(resolveParams(['flag'], { flag: { type: 'null', raw: '' } })).toEqual({ values: { flag: null } })
  })

  it('turns stored values back into fields', () => {
    expect(fieldsFromValues({ id: 3, ok: false, n: null, since: '2026-01-01', q: 'x' })).toEqual({
      id: { type: 'number', raw: '3' },
      ok: { type: 'boolean', raw: 'false' },
      n: { type: 'null', raw: '' },
      since: { type: 'date', raw: '2026-01-01' },
      q: { type: 'text', raw: 'x' },
    })
    expect(fieldsFromValues(null)).toEqual({})
  })
})
