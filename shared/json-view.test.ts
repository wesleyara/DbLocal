import { describe, expect, it } from 'vitest'
import { copyTextOf, jsonErrorOffset, jsonErrorPosition, jsonPath, parseJson, positionAt } from './json-view'

describe('jsonPath', () => {
  it('writes dots for identifiers, brackets for indexes and quoted keys', () => {
    expect(jsonPath([])).toBe('$')
    expect(jsonPath(['a', 'b', 0])).toBe('$.a.b[0]')
    expect(jsonPath(['a b', "it's", '1x', '$ok'])).toBe("$['a b']['it\\'s']['1x'].$ok")
  })
})

describe('error positions', () => {
  it('reads V8, newer V8 and Firefox messages', () => {
    const text = '{\n  "a": 1,\n}'
    expect(positionAt(text, 0)).toEqual({ line: 1, column: 1 })
    expect(jsonErrorPosition(text, 'Unexpected token } in JSON at position 12')).toEqual({ line: 3, column: 1 })
    expect(jsonErrorPosition(text, `Expected double-quoted property name in JSON at position 12 (line 3 column 1)`)).toEqual({ line: 3, column: 1 })
    expect(jsonErrorPosition(text, 'JSON.parse: expected double-quoted property name at line 3 column 1 of the JSON data')).toEqual({ line: 3, column: 1 })
    expect(jsonErrorPosition('{"a":', 'Unexpected end of JSON input')).toEqual({ line: 1, column: 6 })
    expect(jsonErrorPosition('x', 'weird')).toBeNull()
  })

  it('parseJson returns the value or where it failed', () => {
    expect(parseJson('{"a":[1,2]}')).toEqual({ ok: true, value: { a: [1, 2] } })
    const bad = parseJson('{\n"a": }')
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.line).toBe(2)
  })
})

describe('jsonErrorOffset', () => {
  it('finds the first bad character, or -1 for valid JSON', () => {
    expect(jsonErrorOffset('{"a": [1, 2.5e3, "x\\n", true, null, {}]}')).toBe(-1)
    expect(jsonErrorOffset('{"a": }')).toBe(6)
    expect(jsonErrorOffset('[1,]')).toBe(3)
    expect(jsonErrorOffset('{"a" 1}')).toBe(5)
    expect(jsonErrorOffset('"abc')).toBe(4)
    expect(jsonErrorOffset('[1] x')).toBe(4)
    expect(jsonErrorOffset('tru')).toBe(3)
    expect(jsonErrorOffset('')).toBe(0)
  })
})

describe('copyTextOf', () => {
  it('keeps strings raw and formats the rest', () => {
    expect(copyTextOf('x')).toBe('x')
    expect(copyTextOf({ a: 1 }, false)).toBe('{"a":1}')
    expect(copyTextOf([1])).toBe('[\n  1\n]')
    expect(copyTextOf(null)).toBe('null')
  })
})
