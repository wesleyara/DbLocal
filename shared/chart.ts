import type { ColumnKind } from './types/db'

/**
 * Charts of a query result, pure: which columns can be drawn, the data (X categories and numeric
 * series, repeated X summed), nice axis ticks and the geometry of bars, lines and pie slices. The
 * same geometry draws the on-screen SVG and the exported one (`chartSvg`).
 */

export type ChartType = 'bar' | 'line' | 'pie'

export interface ChartConfig {
  type: ChartType
  /** Column on the X axis (pie: the slice labels); null uses the row number. */
  x: string | null
  /** Numeric columns drawn as series; a pie draws the first one. */
  series: string[]
}

export interface ChartColumn {
  name: string
  kind: ColumnKind
}

type Row = Record<string, unknown>

/** Categories drawn at most; past this the chart says it is cut. */
export const MAX_CATEGORIES = 500
/** Series colours: `--chart-1` .. `--chart-8` in `main.css`. */
export const SERIES_COLOURS = 8
const SAMPLE = 200

const NUMERIC_TEXT = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i
const ISO_DATE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/

/** A cell as a number: `null` for NULL, `undefined` for a value that is not a number. */
export function toNumber(value: unknown, kind?: ColumnKind): number | null | undefined {
  if (value === null || value === undefined) return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'bigint') return Number(value)
  // Postgres numeric / bigint and MySQL decimal arrive as text.
  if (typeof value === 'string' && (kind === 'number' || kind === undefined) && NUMERIC_TEXT.test(value.trim())) return Number(value)
  return undefined
}

/** Columns that can be a series: numeric by type, or whose values are all numbers (SQLite expressions). */
export function numericColumns(columns: readonly ChartColumn[], rows: readonly Row[]): string[] {
  const sample = rows.slice(0, SAMPLE)
  return columns
    .filter((c) => {
      if (c.kind === 'number') return true
      if (c.kind !== 'string' && c.kind !== 'other') return false
      let seen = false
      for (const row of sample) {
        const v = row[c.name]
        if (v === null || v === undefined) continue
        if (typeof v !== 'number' && typeof v !== 'bigint') return false
        seen = true
      }
      return seen
    })
    .map((c) => c.name)
}

/** Whether the result can be charted at all: at least one numeric column. */
export const chartable = (columns: readonly ChartColumn[], rows: readonly Row[]): boolean => numericColumns(columns, rows).length > 0

function isTimeColumn(column: ChartColumn | undefined, rows: readonly Row[]): boolean {
  if (!column) return false
  if (column.kind === 'datetime' || column.kind === 'date') return true
  if (column.kind !== 'string') return false
  let seen = false
  for (const row of rows.slice(0, SAMPLE)) {
    const v = row[column.name]
    if (v === null || v === undefined) continue
    if (typeof v !== 'string' || !ISO_DATE.test(v)) return false
    seen = true
  }
  return seen
}

/** First choices: the first non-numeric column on X, the numeric ones as series; a time X draws lines. */
export function autoConfig(columns: readonly ChartColumn[], rows: readonly Row[]): ChartConfig {
  const numeric = numericColumns(columns, rows)
  const xColumn = columns.find((c) => !numeric.includes(c.name)) ?? null
  const series = numeric.filter((n) => n !== xColumn?.name)
  return {
    type: isTimeColumn(xColumn ?? undefined, rows) ? 'line' : 'bar',
    x: xColumn?.name ?? null,
    series,
  }
}

/**
 * A saved or edited config applied to this result: columns that are gone are dropped and an empty
 * pick falls back to the automatic one, so a chart never comes out blank by mistake.
 */
export function fitConfig(config: ChartConfig | null | undefined, columns: readonly ChartColumn[], rows: readonly Row[]): ChartConfig {
  const auto = autoConfig(columns, rows)
  if (!config) return auto
  const names = new Set(columns.map((c) => c.name))
  const numeric = new Set(numericColumns(columns, rows))
  const x = config.x !== null && names.has(config.x) ? config.x : config.x === null ? null : auto.x
  let series = config.series.filter((s) => numeric.has(s) && s !== x)
  if (series.length === 0) series = auto.series.filter((s) => s !== x)
  if (series.length === 0) series = [...numeric].filter((s) => s !== x).slice(0, 1)
  return { type: config.type, x, series: config.type === 'pie' ? series.slice(0, 1) : series }
}

export interface ChartSeries {
  name: string
  /** One value per category; null where there was nothing to draw. */
  values: (number | null)[]
}

export interface ChartData {
  categories: string[]
  series: ChartSeries[]
  /** How X was read: time (sorted by time), or categories in the order of the query. */
  xKind: 'time' | 'category'
  /** Values in the series that are not numbers and were left out. */
  skipped: number
  /** Some X values repeated and their values were summed. */
  aggregated: boolean
  /** More than `MAX_CATEGORIES` categories: the rest is not drawn. */
  truncated: boolean
}

function timeOf(value: unknown): number | null {
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'string' && ISO_DATE.test(value)) {
    const t = Date.parse(value.length === 10 ? `${value}T00:00:00Z` : value.replace(' ', 'T'))
    return Number.isNaN(t) ? null : t
  }
  return null
}

function timeLabel(ms: number, dateOnly: boolean): string {
  const iso = new Date(ms).toISOString()
  return dateOnly ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`
}

const labelOf = (value: unknown): string =>
  value === null || value === undefined ? '∅' : typeof value === 'object' ? JSON.stringify(value) : String(value)

/** The data to draw: one category per distinct X (summed when repeated), sorted by time for a time X. */
export function buildChart(config: ChartConfig, columns: readonly ChartColumn[], rows: readonly Row[]): ChartData {
  const xColumn = config.x === null ? undefined : columns.find((c) => c.name === config.x)
  const time = isTimeColumn(xColumn, rows)
  const kinds = new Map(columns.map((c) => [c.name, c.kind]))
  const seriesNames = config.type === 'pie' ? config.series.slice(0, 1) : config.series
  const index = new Map<string | number, number>()
  const keys: (string | number)[] = []
  const labels: string[] = []
  const sums = seriesNames.map(() => [] as (number | null)[])
  let skipped = 0
  let aggregated = false
  let truncated = false

  rows.forEach((row, i) => {
    let key: string | number
    let label: string
    if (!xColumn) {
      key = i
      label = String(i + 1)
    } else if (time) {
      const t = timeOf(row[xColumn.name])
      key = t ?? `~${labelOf(row[xColumn.name])}`
      label = t === null ? labelOf(row[xColumn.name]) : ''
    } else {
      label = labelOf(row[xColumn.name])
      key = label
    }
    let at = index.get(key)
    if (at === undefined) {
      if (keys.length >= MAX_CATEGORIES) {
        truncated = true
        return
      }
      at = keys.length
      index.set(key, at)
      keys.push(key)
      labels.push(label)
      for (const s of sums) s.push(null)
    } else {
      aggregated = true
    }
    seriesNames.forEach((name, si) => {
      const n = toNumber(row[name], kinds.get(name))
      if (n === undefined) skipped++
      else if (n !== null) sums[si]![at] = (sums[si]![at] ?? 0) + n
    })
  })

  let order = keys.map((_, i) => i)
  if (time) {
    const times = keys.filter((k): k is number => typeof k === 'number')
    const dateOnly = times.every((t) => t % 86_400_000 === 0)
    keys.forEach((k, i) => {
      if (typeof k === 'number') labels[i] = timeLabel(k, dateOnly)
    })
    // Values that are not dates go last, in their order.
    order = order.sort((a, b) => {
      const ka = keys[a]!
      const kb = keys[b]!
      if (typeof ka === 'number' && typeof kb === 'number') return ka - kb
      if (typeof ka === 'number') return -1
      if (typeof kb === 'number') return 1
      return a - b
    })
  }

  return {
    categories: order.map((i) => labels[i]!),
    series: seriesNames.map((name, si) => ({ name, values: order.map((i) => sums[si]![i] ?? null) })),
    xKind: time ? 'time' : 'category',
    skipped,
    aggregated,
    truncated,
  }
}

// ---- scales -------------------------------------------------------------------------------------

export interface Ticks {
  min: number
  max: number
  step: number
  ticks: number[]
}

function niceStep(raw: number): number {
  const exp = Math.floor(Math.log10(raw))
  const base = 10 ** exp
  const f = raw / base
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10
  return nice * base
}

/** Round axis bounds and evenly spaced ticks (about `count`) covering `[min, max]`. */
export function niceTicks(min: number, max: number, count = 5): Ticks {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1, step: 1, ticks: [0, 1] }
  if (min > max) [min, max] = [max, min]
  if (min === max) {
    const pad = min === 0 ? 1 : Math.abs(min) * 0.5
    min -= pad
    max += pad
  }
  const step = niceStep((max - min) / Math.max(1, count))
  const lo = Math.floor(min / step) * step
  const hi = Math.ceil(max / step) * step
  const ticks: number[] = []
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Number(v.toPrecision(12)))
  return { min: lo, max: hi, step, ticks }
}

/** Short number for ticks and labels: 1.2k, 3.4M, at most 3 significant digits after scaling. */
export function compactNumber(n: number): string {
  const a = Math.abs(n)
  const fmt = (v: number, unit: string) => `${Number(v.toPrecision(3))}${unit}`
  if (a >= 1e12) return fmt(n / 1e12, 'T')
  if (a >= 1e9) return fmt(n / 1e9, 'B')
  if (a >= 1e6) return fmt(n / 1e6, 'M')
  if (a >= 1e4) return fmt(n / 1e3, 'k')
  return String(Number(n.toPrecision(6)))
}

// ---- geometry ------------------------------------------------------------------------------------

export interface LegendItem {
  x: number
  y: number
  label: string
  colour: number
}

export interface ChartGeometry {
  width: number
  height: number
  plot: { x: number; y: number; w: number; h: number }
  legend: LegendItem[]
  yTicks: { y: number; label: string }[]
  xLabels: { x: number; label: string }[]
  /** Y of the zero line (bars grow from it). */
  zeroY: number
  /** Hover bands, one per category (bar / line). */
  bands: { x: number; w: number; index: number }[]
  bars: { x: number; y: number; w: number; h: number; series: number; index: number }[]
  lines: { series: number; path: string; points: { x: number; y: number; index: number }[] }[]
  slices: { path: string; index: number; colour: number; share: number; labelX: number; labelY: number }[]
}

const CHAR = 6.6
const LEGEND_ROW = 18

function legendLayout(labels: string[], width: number, left: number): { items: LegendItem[]; height: number } {
  const items: LegendItem[] = []
  let x = left
  let y = 4
  labels.forEach((label, i) => {
    const text = label.length > 28 ? `${label.slice(0, 27)}…` : label
    const w = 18 + text.length * CHAR + 14
    if (x + w > width - 4 && x > left) {
      x = left
      y += LEGEND_ROW
    }
    items.push({ x, y, label: text, colour: i % SERIES_COLOURS })
    x += w
  })
  return { items, height: labels.length > 0 ? y + LEGEND_ROW + 4 : 0 }
}

function arc(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const p = (a: number) => `${(cx + r * Math.sin(a)).toFixed(2)} ${(cy - r * Math.cos(a)).toFixed(2)}`
  if (a1 - a0 >= Math.PI * 2 - 1e-9) {
    return `M ${p(0)} A ${r} ${r} 0 1 1 ${p(Math.PI)} A ${r} ${r} 0 1 1 ${p(0)} Z`
  }
  const large = a1 - a0 > Math.PI ? 1 : 0
  return `M ${cx} ${cy} L ${p(a0)} A ${r} ${r} 0 ${large} 1 ${p(a1)} Z`
}

/** Where everything goes in a `width` × `height` box. */
export function layoutChart(data: ChartData, type: ChartType, width: number, height: number): ChartGeometry {
  const empty: ChartGeometry = {
    width,
    height,
    plot: { x: 0, y: 0, w: width, h: height },
    legend: [],
    yTicks: [],
    xLabels: [],
    zeroY: height,
    bands: [],
    bars: [],
    lines: [],
    slices: [],
  }
  const n = data.categories.length
  if (n === 0 || data.series.length === 0) return empty

  if (type === 'pie') {
    const values = data.series[0]!.values
    const total = values.reduce<number>((s, v) => s + (v !== null && v > 0 ? v : 0), 0)
    const shown = data.categories.map((label, i) => ({ label, i, v: values[i] ?? 0 })).filter((s) => s.v > 0)
    const legend = legendLayout(shown.map((s) => s.label), width, 8)
    const top = legend.height + 8
    const r = Math.max(10, Math.min(width - 16, height - top - 8) / 2)
    const cx = width / 2
    const cy = top + (height - top) / 2
    let a = 0
    const slices = shown.map((s, k) => {
      const share = total > 0 ? s.v / total : 0
      const a1 = a + share * Math.PI * 2
      const mid = (a + a1) / 2
      const slice = {
        path: arc(cx, cy, r, a, a1),
        index: s.i,
        colour: k % SERIES_COLOURS,
        share,
        labelX: cx + r * 0.62 * Math.sin(mid),
        labelY: cy - r * 0.62 * Math.cos(mid),
      }
      a = a1
      return slice
    })
    return { ...empty, legend: legend.items, slices, plot: { x: cx - r, y: cy - r, w: r * 2, h: r * 2 } }
  }

  const all = data.series.flatMap((s) => s.values.filter((v): v is number => v !== null))
  let lo = Math.min(...all, type === 'bar' ? 0 : Infinity)
  let hi = Math.max(...all, type === 'bar' ? 0 : -Infinity)
  if (!Number.isFinite(lo)) [lo, hi] = [0, 1]
  const plotHeightGuess = height - 60
  const ticks = niceTicks(lo, hi, Math.max(2, Math.min(8, Math.floor(plotHeightGuess / 40))))
  const tickLabels = ticks.ticks.map(compactNumber)
  const left = Math.ceil(Math.max(...tickLabels.map((l) => l.length)) * CHAR) + 14
  const legend = legendLayout(data.series.map((s) => s.name), width, left)
  const top = legend.height + 8
  const bottom = 24
  const plot = { x: left, y: top, w: Math.max(10, width - left - 12), h: Math.max(10, height - top - bottom) }
  const y = (v: number) => plot.y + plot.h - ((v - ticks.min) / (ticks.max - ticks.min)) * plot.h
  const band = plot.w / n
  const centre = (i: number) => plot.x + band * (i + 0.5)

  // Labels that would overlap are thinned out: every k-th one is written.
  const widest = Math.max(...data.categories.map((c) => Math.min(c.length, 18))) * CHAR + 8
  const every = Math.max(1, Math.ceil(widest / band))
  const xLabels = data.categories
    .map((c, i) => ({ x: centre(i), label: c.length > 18 ? `${c.slice(0, 17)}…` : c, i }))
    .filter((l) => l.i % every === 0)
    .map(({ x, label }) => ({ x, label }))

  const zeroY = y(Math.min(Math.max(0, ticks.min), ticks.max))
  const geometry: ChartGeometry = {
    ...empty,
    plot,
    legend: legend.items,
    yTicks: ticks.ticks.map((v, i) => ({ y: y(v), label: tickLabels[i]! })),
    xLabels,
    zeroY,
    bands: data.categories.map((_, i) => ({ x: plot.x + band * i, w: band, index: i })),
  }

  if (type === 'bar') {
    const groupW = band * 0.8
    const barW = groupW / data.series.length
    data.series.forEach((s, si) => {
      s.values.forEach((v, i) => {
        if (v === null) return
        const x = plot.x + band * i + band * 0.1 + barW * si
        const yv = y(v)
        geometry.bars.push({ x, y: Math.min(yv, zeroY), w: Math.max(1, barW - (data.series.length > 1 ? 1 : 0)), h: Math.max(0.5, Math.abs(zeroY - yv)), series: si, index: i })
      })
    })
  } else {
    geometry.lines = data.series.map((s, si) => {
      const points = s.values.flatMap((v, i) => (v === null ? [] : [{ x: centre(i), y: y(v), index: i }]))
      let path = ''
      let prev = -2
      for (const p of points) {
        path += `${p.index === prev + 1 ? 'L' : 'M'} ${p.x.toFixed(2)} ${p.y.toFixed(2)} `
        prev = p.index
      }
      return { series: si, path: path.trim(), points }
    })
  }
  return geometry
}

// ---- standalone SVG (export) ----------------------------------------------------------------------

export interface ChartColours {
  bg: string
  fg: string
  muted: string
  grid: string
  series: string[]
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The chart as a standalone SVG document, with resolved colours (no CSS variables). */
export function chartSvg(g: ChartGeometry, colours: ChartColours, font = 'Inter, system-ui, sans-serif'): string {
  const colour = (i: number) => colours.series[i % colours.series.length] ?? colours.fg
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${g.width}" height="${g.height}" viewBox="0 0 ${g.width} ${g.height}" font-family="${esc(font)}" font-size="11">`,
    `<rect width="100%" height="100%" fill="${colours.bg}"/>`,
  ]
  for (const t of g.yTicks) {
    out.push(`<line x1="${g.plot.x}" x2="${g.plot.x + g.plot.w}" y1="${t.y}" y2="${t.y}" stroke="${colours.grid}"/>`)
    out.push(`<text x="${g.plot.x - 6}" y="${t.y + 4}" text-anchor="end" fill="${colours.muted}">${esc(t.label)}</text>`)
  }
  for (const l of g.xLabels) out.push(`<text x="${l.x}" y="${g.plot.y + g.plot.h + 16}" text-anchor="middle" fill="${colours.muted}">${esc(l.label)}</text>`)
  if (g.bars.length > 0 || g.lines.length > 0) {
    out.push(`<line x1="${g.plot.x}" x2="${g.plot.x + g.plot.w}" y1="${g.zeroY}" y2="${g.zeroY}" stroke="${colours.muted}"/>`)
  }
  for (const b of g.bars) out.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="1" fill="${colour(b.series)}"/>`)
  for (const l of g.lines) {
    out.push(`<path d="${l.path}" fill="none" stroke="${colour(l.series)}" stroke-width="2" stroke-linejoin="round"/>`)
    for (const p of l.points) out.push(`<circle cx="${p.x}" cy="${p.y}" r="2.5" fill="${colour(l.series)}"/>`)
  }
  for (const s of g.slices) {
    out.push(`<path d="${s.path}" fill="${colour(s.colour)}" stroke="${colours.bg}" stroke-width="1.5"/>`)
    if (s.share >= 0.06) {
      out.push(`<text x="${s.labelX}" y="${s.labelY + 4}" text-anchor="middle" fill="${colours.bg}" font-weight="600">${Math.round(s.share * 100)}%</text>`)
    }
  }
  for (const item of g.legend) {
    out.push(`<rect x="${item.x}" y="${item.y + 3}" width="10" height="10" rx="2" fill="${colour(item.colour)}"/>`)
    out.push(`<text x="${item.x + 16}" y="${item.y + 12}" fill="${colours.fg}">${esc(item.label)}</text>`)
  }
  out.push('</svg>')
  return out.join('')
}
