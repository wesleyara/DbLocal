import type { ColumnKind } from './types/db'
import type { SortItem } from './types/rows'

const isBlank = (v: unknown): boolean => v === null || v === undefined

function compareValues(a: unknown, b: unknown, kind: ColumnKind | undefined): number {
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b)
  if (kind === 'number' || (typeof a === 'number' && typeof b === 'number')) {
    const x = Number(a)
    const y = Number(b)
    if (Number.isFinite(x) && Number.isFinite(y)) return x < y ? -1 : x > y ? 1 : 0
  }
  const x = typeof a === 'object' ? JSON.stringify(a) : String(a)
  const y = typeof b === 'object' ? JSON.stringify(b) : String(b)
  return x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' })
}

/**
 * Sorts the rows of a result already on screen (a result has no server side sort: it is whatever the
 * statement returned). Stable, several keys, NULLs last whatever the direction. Returns a new array.
 */
export function sortRows<T extends Record<string, unknown>>(
  rows: T[],
  sort: SortItem[],
  kindOf: (column: string) => ColumnKind | undefined = () => undefined,
): T[] {
  if (sort.length === 0) return rows
  const indexed = rows.map((row, index) => ({ row, index }))
  indexed.sort((p, q) => {
    for (const { column, direction } of sort) {
      const a = p.row[column]
      const b = q.row[column]
      if (isBlank(a) || isBlank(b)) {
        if (isBlank(a) && isBlank(b)) continue
        return isBlank(a) ? 1 : -1
      }
      const c = compareValues(a, b, kindOf(column))
      if (c !== 0) return direction === 'asc' ? c : -c
    }
    return p.index - q.index
  })
  return indexed.map((x) => x.row)
}
