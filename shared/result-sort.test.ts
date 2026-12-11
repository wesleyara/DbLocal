import { describe, expect, it } from 'vitest'
import { sortRows } from './result-sort'

const rows = [
  { id: 2, name: 'b', n: '10' },
  { id: 1, name: 'B', n: '9' },
  { id: 3, name: null, n: null },
  { id: 4, name: 'a', n: '100' },
]

describe('sortRows', () => {
  it('returns the same rows when there is no sort', () => {
    expect(sortRows(rows, [])).toBe(rows)
  })

  it('sorts numbers numerically, also when they arrive as strings (bigint)', () => {
    expect(sortRows(rows, [{ column: 'n', direction: 'asc' }], () => 'number').map((r) => r.id)).toEqual([1, 2, 4, 3])
    expect(sortRows(rows, [{ column: 'n', direction: 'desc' }], () => 'number').map((r) => r.id)).toEqual([4, 2, 1, 3])
  })

  it('keeps NULLs last in both directions and does not mutate the input', () => {
    const before = rows.map((r) => r.id)
    expect(sortRows(rows, [{ column: 'name', direction: 'asc' }]).map((r) => r.id).at(-1)).toBe(3)
    expect(sortRows(rows, [{ column: 'name', direction: 'desc' }]).map((r) => r.id).at(-1)).toBe(3)
    expect(rows.map((r) => r.id)).toEqual(before)
  })

  it('is stable and breaks ties with the next key', () => {
    const tied = [
      { g: 1, v: 3, i: 0 },
      { g: 1, v: 1, i: 1 },
      { g: 0, v: 2, i: 2 },
      { g: 1, v: 1, i: 3 },
    ]
    const out = sortRows(tied, [{ column: 'g', direction: 'asc' }, { column: 'v', direction: 'asc' }])
    expect(out.map((r) => r.i)).toEqual([2, 1, 3, 0])
  })

  it('compares text case-insensitively with natural numbers', () => {
    const t = [{ s: 'item 10' }, { s: 'Item 2' }, { s: 'item 1' }]
    expect(sortRows(t, [{ column: 's', direction: 'asc' }]).map((r) => r.s)).toEqual(['item 1', 'Item 2', 'item 10'])
  })
})
