<script setup lang="ts">
import type { Faker } from '@faker-js/faker'
import type { SchemaTable } from '#shared/types/db'
import type { MutationErrorItem, MutationOp, MutationResponse, MutationValue } from '#shared/types/mutations'
import type { RowsResponse } from '#shared/types/rows'
import { batches } from '#shared/import-map'
import {
  blockedForeignKeys,
  defaultPlans,
  FAKE_PREVIEW,
  fakeColumns,
  fakeForeignKeys,
  fakeOps,
  generateRows,
  generatorsFor,
  MAX_FAKE_ROWS,
  MAX_PARENT_KEYS,
  type ColumnPlan,
  type FakeGenerator,
  type ParentPool,
} from '#shared/fake-data'
import { usePendingStore } from '~/stores/pending-changes'
import { useSchemaStore } from '~/stores/schema'

/**
 * "Generate data": fills a table with fake rows. Foreign keys take parent keys that exist, unique
 * columns stay unique. The rows go through /mutations in batches, every batch checked (dry run)
 * before the first one is written, like Import. Mounted once by the layout.
 */
const props = defineProps<{ connectionId: string; schema: string }>()
const { target, close } = useFakeData()
const { t } = useI18n()
const { number } = useFormat()
const toast = useToast()
const errors = useConnectionErrors()
const store = useSchemaStore()

const table = computed<SchemaTable | null>(() => (target.value ? store.tables.find((tb) => tb.name === target.value) ?? null : null))
const open = computed({
  get: () => !!table.value,
  set: (v) => {
    if (!v && !running.value) close()
  },
})

const count = ref(100)
const plans = ref<ColumnPlan[]>([])
const pools = ref<ParentPool[]>([])
const customize = ref(false)
const loading = ref(false)
const loadError = ref<string | null>(null)
const preview = ref<Record<string, MutationValue>[]>([])
const running = ref(false)
const phase = ref<'check' | 'write'>('check')
const done = ref(0)
const total = ref(0)
const failure = ref<string | null>(null)
/** Loaded on first use (not in the main bundle). */
const faker = shallowRef<Faker | null>(null)

const columns = computed(() => (table.value ? fakeColumns(table.value) : []))
const fkColumns = computed(() => new Set(table.value ? fakeForeignKeys(table.value).flatMap((fk) => fk.columns) : []))
const blocked = computed(() => (table.value ? blockedForeignKeys(table.value, plans.value, pools.value) : []))
const shownColumns = computed(() => plans.value.filter((p) => p.generator !== 'skip').map((p) => p.column))

/** Parent keys of each foreign key, read page by page (at most `MAX_PARENT_KEYS`). */
async function readPool(fk: SchemaTable['foreignKeys'][number]): Promise<ParentPool> {
  const parent = store.tables.find((tb) => tb.name === fk.refTable)
  const refColumns = fk.refColumns.length > 0 ? fk.refColumns : (parent?.primaryKey ?? [])
  const keys: (string | number)[][] = []
  if (refColumns.length !== fk.columns.length) return { fk, keys }
  const page = 500
  for (let offset = 0; offset < MAX_PARENT_KEYS; offset += page) {
    const res = await $fetch<RowsResponse>(`/api/c/${props.connectionId}/tables/${encodeURIComponent(fk.refTable)}/rows`, {
      method: 'POST',
      body: { schema: props.schema, filter: null, sort: [], limit: page, offset, columns: refColumns },
    })
    for (const row of res.rows) {
      const tuple = refColumns.map((c) => row[c])
      if (tuple.every((v) => typeof v === 'string' || typeof v === 'number')) keys.push(tuple as (string | number)[])
    }
    if (res.rows.length < page) break
  }
  return { fk, keys }
}

async function prepare(): Promise<void> {
  const tb = table.value
  if (!tb) return
  loading.value = true
  loadError.value = null
  failure.value = null
  done.value = 0
  customize.value = false
  plans.value = defaultPlans(tb)
  pools.value = []
  preview.value = []
  try {
    const [mod, read] = await Promise.all([import('@faker-js/faker'), Promise.all(fakeForeignKeys(tb).map(readPool))])
    faker.value = mod.faker
    pools.value = read
    regenerate()
  } catch (err) {
    loadError.value = errors.message(err)
  } finally {
    loading.value = false
  }
}
watch(table, (tb) => tb && void prepare(), { immediate: true })

function regenerate(): void {
  if (!faker.value || !table.value) return
  preview.value = generateRows(faker.value, table.value, plans.value, FAKE_PREVIEW, pools.value).rows
}
watch(plans, regenerate, { deep: true })

function setPlan(column: string, patch: Partial<ColumnPlan>): void {
  plans.value = plans.value.map((p) => (p.column === column ? { ...p, ...patch } : p))
}
const generatorOptions = (column: string) => {
  const c = columns.value.find((x) => x.name === column)
  if (!c) return []
  return generatorsFor(c, fkColumns.value.has(column)).map((g) => ({ value: g, label: t(`fakeData.generators.${g}`) }))
}
const nullable = (column: string) => !!columns.value.find((c) => c.name === column)?.nullable

const countValue = computed({
  get: () => String(count.value),
  set: (v: string) => (count.value = Math.max(1, Math.min(MAX_FAKE_ROWS, Math.floor(Number(v)) || 1))),
})
const percent = computed(() => (total.value === 0 ? 0 : Math.round((done.value / total.value) * 100)))
const canRun = computed(() => !!table.value && !!faker.value && !loading.value && !running.value && blocked.value.length === 0)

const cell = (v: MutationValue | undefined) => (v === undefined ? '' : v === null ? 'NULL' : typeof v === 'object' ? JSON.stringify(v) : String(v))

async function send(ops: MutationOp[], dryRun: boolean): Promise<MutationResponse> {
  return $fetch<MutationResponse>(`/api/c/${props.connectionId}/mutations`, { method: 'POST', body: { schema: props.schema, ops, dryRun } })
}
function describe(err: unknown, offset: number): string {
  const item = ((err as { data?: { data?: { errors?: MutationErrorItem[] } } })?.data?.data?.errors ?? [])[0]
  return item ? t('fakeData.rowFailed', { row: offset + item.index + 1, message: item.message }) : errors.message(err)
}

async function run(): Promise<void> {
  const tb = table.value
  const gen = faker.value
  if (!canRun.value || !tb || !gen) return
  running.value = true
  failure.value = null
  const { rows, exhausted } = generateRows(gen, tb, plans.value, count.value, pools.value)
  const chunks = batches(fakeOps(tb.name, rows))
  total.value = rows.length
  done.value = 0
  let offset = 0
  try {
    phase.value = 'check'
    for (const chunk of chunks) {
      try {
        await send(chunk, true)
      } catch (err) {
        failure.value = describe(err, offset)
        return
      }
      offset += chunk.length
      done.value = offset
    }
    phase.value = 'write'
    offset = 0
    done.value = 0
    for (const chunk of chunks) {
      try {
        await send(chunk, false)
      } catch (err) {
        failure.value = describe(err, offset)
        if (offset > 0) {
          failure.value += ` ${t('fakeData.partial', { count: number(offset) })}`
          usePendingStore().version++
        }
        return
      }
      offset += chunk.length
      done.value = offset
    }
    toast.push({
      kind: 'success',
      title: t('fakeData.done', { count: number(offset), table: tb.name }, offset),
      description: exhausted ? t('fakeData.exhausted', { count: number(offset) }) : undefined,
    })
    usePendingStore().version++
    running.value = false
    close()
  } finally {
    running.value = false
  }
}
</script>

<template>
  <UiDialog v-model:open="open" wide :title="t('fakeData.title', { table: table?.name ?? '' })" :description="t('fakeData.description')">
    <div class="grid gap-3" data-fake-dialog>
      <div class="flex flex-wrap items-center gap-3">
        <label class="flex items-center gap-2 text-xs text-fg-muted">
          {{ t('fakeData.count') }}
          <UiInput v-model="countValue" type="number" mono class="w-28" :min="1" :max="MAX_FAKE_ROWS" data-fake-count />
        </label>
        <UiButton size="sm" :disabled="loading || running" data-fake-shuffle @click="regenerate">
          <Icon name="lucide:shuffle" class="size-3.5" />{{ t('fakeData.shuffle') }}
        </UiButton>
        <UiButton size="sm" variant="ghost" :aria-expanded="customize" data-fake-customize @click="customize = !customize">
          <Icon :name="customize ? 'lucide:chevron-down' : 'lucide:chevron-right'" class="size-3.5" />{{ t('fakeData.customize') }}
        </UiButton>
        <HelpHint id="grid.fakeData" class="ml-auto" />
      </div>

      <p v-if="loadError" class="text-xs text-danger" role="alert">{{ loadError }}</p>
      <p v-for="fk in blocked" :key="fk.name" class="flex items-center gap-1.5 text-xs text-danger" role="alert" data-fake-blocked>
        <Icon name="lucide:circle-alert" class="size-3.5 shrink-0" />{{ t('fakeData.noParents', { columns: fk.columns.join(', '), table: fk.refTable }) }}
      </p>

      <div v-if="customize" class="max-h-64 overflow-auto rounded-md border border-border" data-fake-columns>
        <table class="w-full text-xs">
          <thead class="sticky top-0 bg-bg-subtle text-left text-fg-subtle">
            <tr>
              <th class="px-2 py-1 font-medium">{{ t('fakeData.column') }}</th>
              <th class="px-2 py-1 font-medium">{{ t('fakeData.generator') }}</th>
              <th class="px-2 py-1 font-medium">{{ t('fakeData.nullPercent') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in plans" :key="p.column" class="border-t border-border" :data-fake-column="p.column">
              <td class="font-data px-2 py-1 text-fg">{{ p.column }}</td>
              <td class="px-2 py-1">
                <div class="flex items-center gap-1.5">
                  <UiSelect :model-value="p.generator" :options="generatorOptions(p.column)" @update:model-value="(v) => setPlan(p.column, { generator: (v ?? 'auto') as FakeGenerator })" />
                  <UiInput v-if="p.generator === 'fixed'" :model-value="p.fixed" mono class="w-32" :aria-label="t('fakeData.fixed')" @update:model-value="(v) => setPlan(p.column, { fixed: String(v ?? '') })" />
                </div>
              </td>
              <td class="px-2 py-1">
                <UiInput
                  v-if="nullable(p.column) && p.generator !== 'skip' && p.generator !== 'null'"
                  :model-value="String(p.nullPercent)"
                  type="number"
                  mono
                  class="w-16"
                  :aria-label="t('fakeData.nullPercent')"
                  @update:model-value="(v) => setPlan(p.column, { nullPercent: Math.max(0, Math.min(100, Math.floor(Number(v)) || 0)) })"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="grid gap-1">
        <h3 class="text-xs font-medium text-fg-muted">{{ t('fakeData.preview', { count: FAKE_PREVIEW }) }}</h3>
        <div class="max-h-56 overflow-auto rounded-md border border-border" data-fake-preview>
          <div v-if="loading" class="grid gap-1 p-2">
            <UiSkeleton v-for="i in 4" :key="i" class="h-4" />
          </div>
          <table v-else class="w-full text-xs">
            <thead class="sticky top-0 bg-bg-subtle text-left text-fg-subtle">
              <tr><th v-for="c in shownColumns" :key="c" class="font-data whitespace-nowrap px-2 py-1 font-medium">{{ c }}</th></tr>
            </thead>
            <tbody>
              <tr v-for="(row, i) in preview" :key="i" class="border-t border-border" data-fake-preview-row>
                <td v-for="c in shownColumns" :key="c" class="font-data max-w-48 truncate px-2 py-1" :class="row[c] === null ? 'text-fg-subtle italic' : 'text-fg'">{{ cell(row[c]) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div v-if="running" class="grid gap-1" data-fake-progress>
        <div class="h-1.5 overflow-hidden rounded-full bg-bg-subtle">
          <div class="h-full bg-accent transition-[width]" :style="{ width: `${percent}%` }" />
        </div>
        <p class="text-xs text-fg-muted">{{ t(phase === 'check' ? 'import.checking' : 'import.writing', { done: number(done), total: number(total) }) }}</p>
      </div>
      <p v-if="failure" class="text-xs text-danger" role="alert" data-fake-failure>{{ failure }}</p>
    </div>

    <template #footer>
      <UiButton :disabled="running" @click="close()">{{ t('common.cancel') }}</UiButton>
      <UiButton variant="primary" :disabled="!canRun" :loading="running" data-fake-run @click="run">
        {{ t('fakeData.run', { count: number(count) }, count) }}
      </UiButton>
    </template>
  </UiDialog>
</template>
