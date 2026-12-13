<script setup lang="ts">
import {
  buildChart,
  chartSvg,
  fitConfig,
  layoutChart,
  numericColumns,
  SERIES_COLOURS,
  type ChartConfig,
  type ChartType,
} from '#shared/chart'
import type { SchemaColumn } from '#shared/types/db'
import type { MenuItem } from '~/components/ui/menu'
import { saveBlob } from '~/composables/useDownload'

/**
 * A result drawn as a bar, line or pie chart (own SVG, no chart library). The config row picks the
 * type, X and series; automatic choices fill in whatever is not picked or no longer exists.
 */
const props = defineProps<{ columns: SchemaColumn[]; rows: Record<string, unknown>[]; fileName?: string }>()
const config = defineModel<ChartConfig | null>({ default: null })
const { t } = useI18n()
const { number } = useFormat()
const toast = useToast()

const fitted = computed(() => fitConfig(config.value, props.columns, props.rows))
const numeric = computed(() => numericColumns(props.columns, props.rows))
const data = computed(() => buildChart(fitted.value, props.columns, props.rows))

function set(patch: Partial<ChartConfig>): void {
  config.value = { ...fitted.value, ...patch }
}
function toggleSeries(name: string, on: boolean): void {
  const now = fitted.value.series
  if (fitted.value.type === 'pie') return set({ series: [name] })
  const next = on ? [...now, name] : now.filter((s) => s !== name)
  if (next.length > 0) set({ series: numeric.value.filter((n) => next.includes(n)) })
}

// ---- size --------------------------------------------------------------------------------------
const box = ref<HTMLElement | null>(null)
const size = ref({ w: 640, h: 320 })
let observer: ResizeObserver | null = null
onMounted(() => {
  if (!box.value) return
  observer = new ResizeObserver(([entry]) => {
    if (!entry) return
    size.value = { w: Math.max(200, Math.floor(entry.contentRect.width)), h: Math.max(160, Math.floor(entry.contentRect.height)) }
  })
  observer.observe(box.value)
})
onBeforeUnmount(() => observer?.disconnect())

const geometry = computed(() => layoutChart(data.value, fitted.value.type, size.value.w, size.value.h))
const colour = (i: number) => `var(--chart-${(i % SERIES_COLOURS) + 1})`

// ---- hover -------------------------------------------------------------------------------------
const hover = ref<{ index: number; x: number; y: number } | null>(null)
function onMove(e: MouseEvent): void {
  const g = geometry.value
  const rect = (e.currentTarget as SVGElement).getBoundingClientRect()
  const x = e.clientX - rect.left
  const y = e.clientY - rect.top
  if (fitted.value.type === 'pie') return
  const band = g.bands.find((b) => x >= b.x && x < b.x + b.w)
  hover.value = band && y >= g.plot.y && y <= g.plot.y + g.plot.h ? { index: band.index, x, y } : null
}
function onSlice(e: MouseEvent, index: number): void {
  const rect = (e.currentTarget as SVGElement).ownerSVGElement!.getBoundingClientRect()
  hover.value = { index, x: e.clientX - rect.left, y: e.clientY - rect.top }
}
const tooltip = computed(() => {
  const h = hover.value
  if (!h) return null
  const d = data.value
  return {
    left: Math.min(h.x + 12, size.value.w - 180),
    top: Math.max(4, h.y - 12),
    title: d.categories[h.index] ?? '',
    rows: d.series.map((s, i) => ({
      name: s.name,
      colour: fitted.value.type === 'pie' ? colour(geometry.value.slices.find((sl) => sl.index === h.index)?.colour ?? 0) : colour(i),
      value: s.values[h.index],
    })),
  }
})
const fmt = (v: number | null | undefined) => (v === null || v === undefined ? '—' : number(v))

// ---- config row ----------------------------------------------------------------------------------
const TYPES: { type: ChartType; icon: string }[] = [
  { type: 'bar', icon: 'lucide:chart-column' },
  { type: 'line', icon: 'lucide:chart-line' },
  { type: 'pie', icon: 'lucide:chart-pie' },
]
const ROW_NUMBER = '\u0000row'
const xOptions = computed(() => [
  { value: ROW_NUMBER, label: t('query.chart.rowNumber') },
  ...props.columns.map((c) => ({ value: c.name, label: c.name })),
])
const xModel = computed({
  get: () => fitted.value.x ?? ROW_NUMBER,
  set: (v: string | undefined) => {
    const x = !v || v === ROW_NUMBER ? null : v
    set({ x, series: fitted.value.series.filter((s) => s !== x) })
  },
})
const seriesOpen = ref(false)
const seriesLabel = computed(() =>
  fitted.value.series.length === 1 ? fitted.value.series[0]! : t('query.chart.seriesCount', { count: fitted.value.series.length }),
)

// ---- export --------------------------------------------------------------------------------------
function resolvedColours() {
  const css = getComputedStyle(document.documentElement)
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback
  return {
    bg: v('--bg', '#ffffff'),
    fg: v('--fg', '#18181b'),
    muted: v('--fg-muted', '#52525b'),
    grid: v('--border', '#e4e4e7'),
    series: Array.from({ length: SERIES_COLOURS }, (_, i) => v(`--chart-${i + 1}`, '#3b5bdb')),
  }
}
function rasterise(svg: string, width: number, height: number, scale: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = width * scale
      canvas.height = height * scale
      const ctx = canvas.getContext('2d')
      if (!ctx) return reject(new Error('canvas'))
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('blob'))), 'image/png')
    }
    img.onerror = () => reject(new Error('image'))
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  })
}
async function exportImage(format: 'png' | 'svg'): Promise<void> {
  try {
    const g = geometry.value
    const svg = chartSvg(g, resolvedColours())
    const blob = format === 'svg' ? new Blob([svg], { type: 'image/svg+xml' }) : await rasterise(svg, g.width, g.height, 2)
    saveBlob(blob, `${props.fileName ?? 'chart'}.${format}`)
  } catch {
    toast.push({ kind: 'error', title: t('query.chart.exportFailed') })
  }
}
const moreMenu = computed<MenuItem[]>(() => [
  { label: t('query.chart.exportPng'), icon: 'lucide:image', testId: 'chart-png', onSelect: () => void exportImage('png') },
  { label: t('query.chart.exportSvg'), icon: 'lucide:file-code', testId: 'chart-svg', onSelect: () => void exportImage('svg') },
  { label: '', separator: true },
  { label: t('query.chart.reset'), icon: 'lucide:rotate-ccw', testId: 'chart-reset', onSelect: () => (config.value = null) },
])
</script>

<template>
  <div class="flex h-full min-h-0 flex-col" data-chart>
    <div class="flex flex-wrap items-center gap-2 border-b border-border px-2 py-1 text-xs" data-chart-config>
      <div class="flex items-center rounded-md border border-border p-0.5" role="radiogroup" :aria-label="t('query.chart.type')">
        <button
          v-for="opt in TYPES"
          :key="opt.type"
          type="button"
          role="radio"
          :aria-checked="fitted.type === opt.type"
          :aria-label="t(`query.chart.types.${opt.type}`)"
          :title="t(`query.chart.types.${opt.type}`)"
          class="flex size-6 items-center justify-center rounded-sm"
          :class="fitted.type === opt.type ? 'bg-surface text-fg' : 'text-fg-muted hover:text-fg'"
          :data-chart-type="opt.type"
          @click="set({ type: opt.type, series: opt.type === 'pie' ? fitted.series.slice(0, 1) : fitted.series })"
        >
          <Icon :name="opt.icon" class="size-3.5" />
        </button>
      </div>
      <label class="flex items-center gap-1 text-fg-muted">
        {{ fitted.type === 'pie' ? t('query.chart.labels') : t('query.chart.x') }}
        <UiSelect v-model="xModel" :options="xOptions" data-chart-x />
      </label>
      <span class="flex items-center gap-1 text-fg-muted">
        {{ fitted.type === 'pie' ? t('query.chart.value') : t('query.chart.series') }}
        <UiPopover v-model:open="seriesOpen">
          <template #trigger>
            <button type="button" class="font-data inline-flex h-7 max-w-48 items-center gap-1.5 rounded-md border border-border bg-bg-subtle px-2 text-fg hover:bg-surface" data-chart-series>
              <span class="truncate">{{ seriesLabel }}</span><Icon name="lucide:chevrons-up-down" class="size-3.5 shrink-0 text-fg-subtle" />
            </button>
          </template>
          <div class="grid max-h-64 gap-1.5 overflow-auto" data-chart-series-list>
            <UiCheckbox
              v-for="name in numeric.filter((n) => n !== fitted.x)"
              :key="name"
              :model-value="fitted.series.includes(name)"
              :label="name"
              class="font-data text-xs!"
              :data-chart-series-item="name"
              @update:model-value="(v) => toggleSeries(name, v === true)"
            />
          </div>
        </UiPopover>
      </span>
      <span v-if="data.skipped > 0" class="flex items-center gap-1 text-warning" data-chart-skipped>
        <Icon name="lucide:triangle-alert" class="size-3.5" />{{ t('query.chart.skipped', { count: data.skipped }) }}
      </span>
      <span v-if="data.truncated" class="text-warning">{{ t('query.chart.truncated', { count: data.categories.length }) }}</span>
      <span v-else-if="data.aggregated" class="text-fg-subtle">{{ t('query.chart.aggregated') }}</span>
      <div class="ml-auto flex items-center gap-1">
        <HelpHint id="sql.chart" />
        <UiDropdownMenu :items="moreMenu">
          <UiIconButton icon="lucide:ellipsis" :label="t('query.chart.more')" size="sm" data-chart-more />
        </UiDropdownMenu>
      </div>
    </div>

    <div ref="box" class="relative min-h-0 flex-1 overflow-hidden">
      <svg
        :width="geometry.width"
        :height="geometry.height"
        class="block select-none text-[11px]"
        role="img"
        :aria-label="t('query.chart.label', { type: t(`query.chart.types.${fitted.type}`) })"
        data-chart-svg
        @mousemove="onMove"
        @mouseleave="hover = null"
      >
        <g>
          <template v-for="(tick, i) in geometry.yTicks" :key="`y${i}`">
            <line :x1="geometry.plot.x" :x2="geometry.plot.x + geometry.plot.w" :y1="tick.y" :y2="tick.y" class="stroke-border" />
            <text :x="geometry.plot.x - 6" :y="tick.y + 4" text-anchor="end" class="font-data fill-fg-muted">{{ tick.label }}</text>
          </template>
          <text v-for="(l, i) in geometry.xLabels" :key="`x${i}`" :x="l.x" :y="geometry.plot.y + geometry.plot.h + 16" text-anchor="middle" class="font-data fill-fg-muted">{{ l.label }}</text>
          <rect
            v-if="hover && fitted.type !== 'pie' && geometry.bands[hover.index]"
            :x="geometry.bands[hover.index]!.x"
            :y="geometry.plot.y"
            :width="geometry.bands[hover.index]!.w"
            :height="geometry.plot.h"
            class="fill-surface-hover"
            opacity="0.6"
          />
          <line
            v-if="geometry.bars.length > 0 || geometry.lines.length > 0"
            :x1="geometry.plot.x"
            :x2="geometry.plot.x + geometry.plot.w"
            :y1="geometry.zeroY"
            :y2="geometry.zeroY"
            class="stroke-fg-subtle"
          />
        </g>
        <rect v-for="(b, i) in geometry.bars" :key="`b${i}`" :x="b.x" :y="b.y" :width="b.w" :height="b.h" rx="1" :fill="colour(b.series)" data-chart-bar />
        <g v-for="l in geometry.lines" :key="`l${l.series}`" data-chart-line>
          <path :d="l.path" fill="none" :stroke="colour(l.series)" stroke-width="2" stroke-linejoin="round" />
          <circle v-for="p in l.points" :key="p.index" :cx="p.x" :cy="p.y" :r="hover?.index === p.index ? 4 : 2.5" :fill="colour(l.series)" />
        </g>
        <g v-for="s in geometry.slices" :key="`s${s.index}`" data-chart-slice @mousemove.stop="(e) => onSlice(e, s.index)" @mouseleave="hover = null">
          <path :d="s.path" :fill="colour(s.colour)" class="stroke-bg" stroke-width="1.5" :opacity="hover && hover.index !== s.index ? 0.7 : 1" />
          <text v-if="s.share >= 0.06" :x="s.labelX" :y="s.labelY + 4" text-anchor="middle" class="fill-bg font-semibold">{{ Math.round(s.share * 100) }}%</text>
        </g>
        <g data-chart-legend>
          <g v-for="(item, i) in geometry.legend" :key="`g${i}`">
            <rect :x="item.x" :y="item.y + 3" width="10" height="10" rx="2" :fill="colour(item.colour)" />
            <text :x="item.x + 16" :y="item.y + 12" class="fill-fg">{{ item.label }}</text>
          </g>
        </g>
      </svg>
      <div
        v-if="tooltip"
        class="pointer-events-none absolute z-10 min-w-36 rounded-md border border-border bg-surface px-2 py-1.5 text-xs shadow-pop"
        :style="{ left: `${tooltip.left}px`, top: `${tooltip.top}px` }"
        data-chart-tooltip
      >
        <p class="font-data mb-1 font-medium text-fg">{{ tooltip.title }}</p>
        <p v-for="r in tooltip.rows" :key="r.name" class="flex items-center gap-1.5 text-fg-muted">
          <span class="size-2 rounded-xs" :style="{ background: r.colour }" />
          <span class="truncate">{{ r.name }}</span>
          <span class="font-data ml-auto pl-3 text-fg">{{ fmt(r.value) }}</span>
        </p>
      </div>
      <p v-if="data.categories.length === 0" class="absolute inset-0 flex items-center justify-center text-sm text-fg-muted">{{ t('query.chart.empty') }}</p>
    </div>
  </div>
</template>
