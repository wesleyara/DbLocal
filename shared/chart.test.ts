import { describe, expect, it } from 'vitest'
import { autoConfig, buildChart, chartSvg, chartable, compactNumber, fitConfig, layoutChart, niceTicks, numericColumns, toNumber, type ChartColumn } from './chart'

const cols: ChartColumn[] = [
  { name: 'day', kind: 'date' },
  { name: 'status', kind: 'string' },
  { name: 'total', kind: 'number' },
  { name: 'n', kind: 'string' },
]

describe('columns and config', () => {
  it('reads numbers, numeric text of number columns and finds numeric columns', () => {
    expect(toNumber('12.5', 'number')).toBe(12.5)
    expect(toNumber('12.5', 'string')).toBeUndefined()
    expect(toNumber(null)).toBeNull()
    expect(toNumber('abc', 'number')).toBeUndefined()
    // `n` is typed text by the driver but holds numbers (SQLite expressions).
    expect(numericColumns(cols, [{ day: '2026-01-01', status: 'a', total: '3', n: 2 }])).toEqual(['total', 'n'])
    expect(chartable([{ name: 'a', kind: 'string' }], [{ a: 'x' }])).toBe(false)
  })

  it('picks the first non-numeric column for X and draws time as lines', () => {
    expect(autoConfig(cols, [{ day: '2026-01-01', status: 'a', total: 1, n: 2 }])).toEqual({ type: 'line', x: 'day', series: ['total', 'n'] })
    expect(autoConfig(cols.slice(1), [{ status: 'a', total: 1, n: 2 }])).toEqual({ type: 'bar', x: 'status', series: ['total', 'n'] })
  })

  it('fits a saved config to the result: gone columns are dropped, an empty pick falls back', () => {
    const rows = [{ day: '2026-01-01', status: 'a', total: 1, n: 2 }]
    expect(fitConfig({ type: 'bar', x: 'status', series: ['gone', 'n'] }, cols, rows)).toEqual({ type: 'bar', x: 'status', series: ['n'] })
    expect(fitConfig({ type: 'pie', x: 'status', series: ['gone'] }, cols, rows)).toEqual({ type: 'pie', x: 'status', series: ['total'] })
    expect(fitConfig({ type: 'bar', x: 'missing', series: ['total'] }, cols, rows).x).toBe('day')
  })
})

describe('buildChart', () => {
  it('sorts a time X by time and sums repeated values', () => {
    const rows = [
      { day: '2026-01-03', total: 5 },
      { day: '2026-01-01', total: 1 },
      { day: '2026-01-03', total: '2' },
    ]
    const data = buildChart({ type: 'line', x: 'day', series: ['total'] }, cols, rows)
    expect(data.xKind).toBe('time')
    expect(data.categories).toEqual(['2026-01-01', '2026-01-03'])
    expect(data.series[0]!.values).toEqual([1, 7])
    expect(data.aggregated).toBe(true)
  })

  it('keeps the query order for text and counts values that are not numbers', () => {
    const rows = [
      { status: 'shipped', total: 3 },
      { status: 'new', total: 'oops' },
      { status: 'paid', total: null },
    ]
    const data = buildChart({ type: 'bar', x: 'status', series: ['total'] }, [{ name: 'status', kind: 'string' }, { name: 'total', kind: 'string' }], rows)
    expect(data.categories).toEqual(['shipped', 'new', 'paid'])
    expect(data.series[0]!.values).toEqual([3, null, null])
    expect(data.skipped).toBe(1)
  })

  it('uses the row number without an X and shows datetimes with minutes', () => {
    expect(buildChart({ type: 'bar', x: null, series: ['total'] }, cols, [{ total: 1 }, { total: 2 }]).categories).toEqual(['1', '2'])
    const data = buildChart({ type: 'line', x: 'day', series: ['total'] }, [{ name: 'day', kind: 'datetime' }, ...cols.slice(2)], [{ day: '2026-01-01T10:30:00Z', total: 1 }])
    expect(data.categories).toEqual(['2026-01-01 10:30'])
  })
})

describe('scales and geometry', () => {
  it('makes round ticks', () => {
    expect(niceTicks(0, 97, 5)).toMatchObject({ min: 0, max: 100, step: 20 })
    expect(niceTicks(-3, 7, 5).ticks).toEqual([-4, -2, 0, 2, 4, 6, 8])
    expect(niceTicks(5, 5).ticks.length).toBeGreaterThan(1)
    expect(compactNumber(12_345)).toBe('12.3k')
    expect(compactNumber(2_500_000)).toBe('2.5M')
    expect(compactNumber(0.25)).toBe('0.25')
  })

  it('lays out grouped bars from the zero line, lines with gaps and pie slices', () => {
    const data = buildChart({ type: 'bar', x: 'status', series: ['total', 'n'] }, cols, [
      { status: 'a', total: 10, n: -5 },
      { status: 'b', total: null, n: 4 },
    ])
    const bars = layoutChart(data, 'bar', 400, 240)
    expect(bars.bars).toHaveLength(3)
    const negative = bars.bars.find((b) => b.series === 1 && b.index === 0)!
    expect(negative.y).toBeCloseTo(bars.zeroY)
    expect(bars.legend.map((l) => l.label)).toEqual(['total', 'n'])

    const lines = layoutChart(data, 'line', 400, 240)
    expect(lines.lines[0]!.points).toHaveLength(1)
    expect(lines.lines[1]!.path.startsWith('M')).toBe(true)

    const pie = layoutChart(buildChart({ type: 'pie', x: 'status', series: ['total'] }, cols, [{ status: 'a', total: 3 }, { status: 'b', total: 1 }]), 'pie', 300, 300)
    expect(pie.slices.map((s) => s.share)).toEqual([0.75, 0.25])
    const svg = chartSvg(pie, { bg: '#fff', fg: '#000', muted: '#666', grid: '#eee', series: ['#f00', '#0f0'] })
    expect(svg).toContain('<svg')
    expect(svg).toContain('75%')
    expect(svg).not.toContain('var(')
  })
})
