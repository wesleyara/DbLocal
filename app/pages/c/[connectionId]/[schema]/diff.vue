<script setup lang="ts">
import type { ConnectionView, NamespaceList } from '#shared/types/connection'
import type { RoutinesResponse } from '#shared/types/routines'
import type { SchemaSnapshot } from '#shared/types/db'
import { diffSchemas, diffScript, type DiffChange, type SchemaDiff, type TableDiff } from '#shared/schema-diff'
import { isSystemNamespace } from '#shared/system-namespaces'
import SqlEditor from '~/components/query/SqlEditor.vue'

/**
 * Schema diff: compares a source (connection + schema) with a target of the same dialect and
 * builds the script that brings the target to the source. Nothing runs here: the script opens in
 * the SQL editor of the target, where the usual confirmations apply. Source and target are in
 * the URL (`sc`, `ss`, `tc`, `ts`), so a comparison is a link.
 */
const route = useRoute()
const routeConnection = route.params.connectionId as string
const routeSchema = route.params.schema as string
const { t } = useI18n()
const { message } = useConnectionErrors()
const queryTabs = useQueryTabs()

const { data: connections } = await useFetch<ConnectionView[]>('/api/connections', { key: 'connections' })

const q = (name: string) => (typeof route.query[name] === 'string' ? (route.query[name] as string) : '')
const side = reactive({
  source: { connection: q('sc') || routeConnection, schema: q('ss') || routeSchema },
  target: { connection: q('tc'), schema: q('ts') },
})
watch(
  side,
  (v) => {
    const query = { sc: v.source.connection, ss: v.source.schema, tc: v.target.connection || undefined, ts: v.target.schema || undefined }
    void navigateTo({ path: route.path, query }, { replace: true })
  },
  { deep: true },
)

const byId = computed(() => new Map((connections.value ?? []).map((c) => [c.id, c])))
const sourceConnection = computed(() => byId.value.get(side.source.connection) ?? null)
const dialect = computed(() => sourceConnection.value?.dialect ?? null)
const connectionOptions = (forTarget: boolean) =>
  (connections.value ?? [])
    .filter((c) => !forTarget || c.dialect === dialect.value)
    .map((c) => ({ value: c.id, label: `${c.name} · ${c.environment}` }))
const otherDialects = computed(() => (connections.value ?? []).filter((c) => c.dialect !== dialect.value).length)

// ---- namespaces of each side's connection -------------------------------------------------------
const namespaces = reactive<Record<string, string[]>>({})
async function loadNamespaces(id: string): Promise<void> {
  if (!id || namespaces[id]) return
  try {
    const res = await $fetch<NamespaceList>(`/api/connections/${id}/connect`, { method: 'POST' })
    namespaces[id] = res.namespaces.filter((n) => !isSystemNamespace(res.dialect, n))
  } catch {
    namespaces[id] = []
  }
}
watch(() => [side.source.connection, side.target.connection], ([a, b]) => {
  void loadNamespaces(a!)
  void loadNamespaces(b!)
}, { immediate: true })
const schemaOptions = (id: string) => (namespaces[id] ?? []).map((n) => ({ value: n, label: n }))
function pickConnection(which: 'source' | 'target', id: string | undefined): void {
  side[which].connection = id ?? ''
  side[which].schema = ''
  if (which === 'source' && byId.value.get(id ?? '')?.dialect !== byId.value.get(side.target.connection)?.dialect) {
    side.target.connection = ''
    side.target.schema = ''
  }
}
function swap(): void {
  const s = { ...side.source }
  Object.assign(side.source, side.target)
  Object.assign(side.target, s)
}

// ---- comparing -----------------------------------------------------------------------------------
const diff = shallowRef<SchemaDiff | null>(null)
const comparing = ref(false)
const failure = ref<string | null>(null)
const selected = ref(new Set<string>())
const active = ref<string | null>(null)
const ready = computed(() => !!side.source.connection && !!side.source.schema && !!side.target.connection && !!side.target.schema)
const same = computed(() => side.source.connection === side.target.connection && side.source.schema === side.target.schema)

/** The live structure of one side (refreshed: a cached snapshot could hide what changed a moment ago). */
async function read(id: string, schema: string) {
  const qs = `schema=${encodeURIComponent(schema)}`
  const [view, routines] = await Promise.all([
    $fetch<{ snapshot: SchemaSnapshot }>(`/api/c/${id}/schema/refresh?${qs}`, { method: 'POST' }),
    $fetch<RoutinesResponse>(`/api/c/${id}/routines?${qs}`).catch(() => null),
  ])
  return { snapshot: view.snapshot, routines: routines?.routines, triggers: routines?.triggers }
}

async function compare(): Promise<void> {
  if (!ready.value || same.value) return
  comparing.value = true
  failure.value = null
  try {
    const [s, tg] = await Promise.all([read(side.source.connection, side.source.schema), read(side.target.connection, side.target.schema)])
    const next = diffSchemas(s, tg)
    diff.value = next
    selected.value = new Set(next.tables.map((x) => x.name))
    active.value = next.tables[0]?.name ?? null
  } catch (err) {
    failure.value = message(err)
  } finally {
    comparing.value = false
  }
}
watch(() => [side.source.connection, side.source.schema, side.target.connection, side.target.schema], () => {
  diff.value = null
  if (ready.value && !same.value) void compare()
}, { immediate: true })

const activeTable = computed<TableDiff | null>(() => diff.value?.tables.find((x) => x.name === active.value) ?? null)
function toggle(name: string, on: boolean): void {
  const next = new Set(selected.value)
  if (on) next.add(name)
  else next.delete(name)
  selected.value = next
}
const allSelected = computed(() => !!diff.value && diff.value.tables.length > 0 && diff.value.tables.every((x) => selected.value.has(x.name)))
function toggleAll(on: boolean): void {
  selected.value = new Set(on && diff.value ? diff.value.tables.map((x) => x.name) : [])
}

const script = computed(() => (diff.value ? diffScript(diff.value, side.target.schema, selected.value) : ''))
const showScript = ref(false)

async function openInEditor(): Promise<void> {
  if (!script.value) return
  await queryTabs.openDraft(side.target.connection, side.target.schema, {
    sql: script.value,
    name: t('diff.draftName', { source: side.source.schema, target: side.target.schema }),
  })
}

// ---- display -------------------------------------------------------------------------------------
const STATUS_TONE = { added: 'success', removed: 'danger', changed: 'warning' } as const
const STATUS_TEXT = { added: 'text-success', removed: 'text-danger', changed: 'text-warning' } as const
const statusIcon = { added: 'lucide:plus', removed: 'lucide:minus', changed: 'lucide:pencil' } as const
const changeLabel = (c: DiffChange) => t(`diff.kinds.${c.kind}`)
const fieldsText = (c: DiffChange) => (c.fields ?? []).map((f) => t(`diff.fields.${f}`)).join(', ')

/** Side-by-side rows of a table: every column name of either side, in the source's order then the target's. */
const columnRows = computed(() => {
  const d = activeTable.value
  if (!d) return []
  const s = new Map((d.source?.columns ?? []).map((c) => [c.name, c]))
  const tg = new Map((d.target?.columns ?? []).map((c) => [c.name, c]))
  const names = [...s.keys(), ...[...tg.keys()].filter((n) => !s.has(n))]
  const changed = new Map(d.changes.filter((c) => c.kind === 'column').map((c) => [c.name, c]))
  return names.map((name) => ({ name, source: s.get(name) ?? null, target: tg.get(name) ?? null, change: changed.get(name) ?? null }))
})
const colText = (c: { nativeType: string; nullable: boolean; default: string | null } | null) =>
  c ? `${c.nativeType}${c.nullable ? '' : ' NOT NULL'}${c.default !== null ? ` = ${c.default}` : ''}` : '—'
</script>

<template>
  <div class="flex h-full min-h-0 flex-col" data-diff-page>
    <header class="flex flex-wrap items-end gap-3 border-b border-border px-4 py-3">
      <div class="grid gap-1">
        <span class="text-xs font-medium text-fg-muted">{{ t('diff.source') }}</span>
        <div class="flex items-center gap-1.5" data-diff-source>
          <UiSelect :model-value="side.source.connection" :options="connectionOptions(false)" :placeholder="t('diff.connection')" @update:model-value="(v) => pickConnection('source', v)" />
          <UiSelect v-model="side.source.schema" :options="schemaOptions(side.source.connection)" :placeholder="t('diff.schema')" />
        </div>
      </div>
      <UiIconButton icon="lucide:arrow-left-right" :label="t('diff.swap')" size="sm" class="mb-0.5" :disabled="!side.target.connection" data-diff-swap @click="swap" />
      <div class="grid gap-1">
        <span class="text-xs font-medium text-fg-muted">{{ t('diff.target') }}</span>
        <div class="flex items-center gap-1.5" data-diff-target>
          <UiSelect :model-value="side.target.connection" :options="connectionOptions(true)" :placeholder="t('diff.connection')" @update:model-value="(v) => pickConnection('target', v)" />
          <UiSelect v-model="side.target.schema" :options="schemaOptions(side.target.connection)" :placeholder="t('diff.schema')" />
        </div>
      </div>
      <UiButton size="sm" class="mb-0.5" :loading="comparing" :disabled="!ready || same" data-diff-compare @click="compare">
        <Icon name="lucide:refresh-cw" class="size-3.5" />{{ t('diff.compare') }}
      </UiButton>
      <HelpHint id="diff.compare" class="mb-1.5" />
      <p v-if="otherDialects > 0 && dialect" class="basis-full text-xs text-fg-subtle">{{ t('diff.sameDialect', { dialect, count: otherDialects }) }}</p>
    </header>

    <div v-if="failure" class="m-4 rounded-md border border-danger/40 bg-danger-soft p-3 text-sm text-danger" role="alert">{{ failure }}</div>
    <div v-else-if="!ready" class="flex flex-1 items-center justify-center p-6">
      <UiEmptyState icon="lucide:git-compare" :title="t('diff.emptyTitle')" :description="t('diff.emptyHint')" />
    </div>
    <div v-else-if="same" class="flex flex-1 items-center justify-center p-6 text-sm text-fg-muted">{{ t('diff.sameSchema') }}</div>
    <div v-else-if="comparing && !diff" class="grid gap-2 p-4">
      <UiSkeleton v-for="i in 6" :key="i" class="h-6" />
    </div>
    <div v-else-if="diff && diff.tables.length === 0 && diff.others.length === 0" class="flex flex-1 items-center justify-center p-6">
      <UiEmptyState icon="lucide:check" :title="t('diff.identical')" :description="t('diff.identicalHint')" data-diff-identical />
    </div>

    <div v-else-if="diff" class="flex min-h-0 flex-1">
      <aside class="flex w-72 shrink-0 flex-col border-r border-border">
        <div class="flex items-center gap-2 border-b border-border px-3 py-1.5 text-xs text-fg-muted">
          <UiCheckbox v-if="diff.tables.length" :model-value="allSelected" class="text-xs!" :label="t('diff.tables', { count: diff.tables.length })" @update:model-value="(v) => toggleAll(v === true)" />
        </div>
        <ul class="min-h-0 flex-1 overflow-auto py-1">
          <li
            v-for="d in diff.tables"
            :key="d.name"
            class="flex items-center gap-2 px-3 py-1"
            :class="active === d.name ? 'bg-surface' : 'hover:bg-surface-hover'"
            :data-diff-table="d.name"
            :data-status="d.status"
          >
            <UiCheckbox :model-value="selected.has(d.name)" :aria-label="t('diff.include', { name: d.name })" @update:model-value="(v) => toggle(d.name, v === true)" />
            <button type="button" class="flex min-w-0 flex-1 items-center gap-1.5 text-left text-sm" data-diff-select @click="active = d.name">
              <Icon :name="statusIcon[d.status]" class="size-3.5 shrink-0" :class="STATUS_TEXT[d.status]" />
              <span class="font-data truncate text-fg">{{ d.name }}</span>
            </button>
            <Icon v-if="d.risky" name="lucide:triangle-alert" class="size-3.5 shrink-0 text-danger" :aria-label="t('diff.risky')" data-diff-risky />
          </li>
        </ul>
        <div v-if="diff.others.length" class="max-h-48 overflow-auto border-t border-border px-3 py-2" data-diff-others>
          <p class="mb-1 text-xs font-medium text-fg-muted">{{ t('diff.othersTitle') }}</p>
          <p v-for="o in diff.others" :key="`${o.kind}:${o.name}`" class="flex items-center gap-1.5 text-xs">
            <Icon :name="statusIcon[o.status]" class="size-3 shrink-0" :class="STATUS_TEXT[o.status]" />
            <span class="text-fg-subtle">{{ t(`diff.otherKinds.${o.kind}`) }}</span>
            <span class="font-data truncate text-fg">{{ o.name }}</span>
          </p>
          <p class="mt-1 text-[11px] text-fg-subtle">{{ t('diff.othersHint') }}</p>
        </div>
      </aside>

      <section class="flex min-w-0 flex-1 flex-col">
        <div class="flex flex-wrap items-center gap-2 border-b border-border px-4 py-1.5">
          <div class="flex items-center rounded-md border border-border p-0.5 text-xs" role="tablist">
            <button type="button" role="tab" :aria-selected="!showScript" class="rounded-sm px-2 py-0.5" :class="!showScript ? 'bg-surface text-fg' : 'text-fg-muted'" @click="showScript = false">{{ t('diff.details') }}</button>
            <button type="button" role="tab" :aria-selected="showScript" class="rounded-sm px-2 py-0.5" :class="showScript ? 'bg-surface text-fg' : 'text-fg-muted'" data-diff-show-script @click="showScript = true">{{ t('diff.script') }}</button>
          </div>
          <span class="text-xs text-fg-subtle">{{ t('diff.renamesHint') }}</span>
          <UiButton size="sm" variant="primary" class="ml-auto" :disabled="!script" data-diff-open-editor @click="openInEditor">
            <Icon name="lucide:terminal" class="size-3.5" />{{ t('diff.openInEditor') }}
          </UiButton>
        </div>

        <div v-if="showScript" class="min-h-0 flex-1" data-diff-script>
          <ClientOnly>
            <SqlEditor v-if="script" :model-value="script" :dialect="diff.dialect" :snapshot="null" :graph="null" read-only />
            <p v-else class="p-4 text-sm text-fg-muted">{{ t('diff.nothingSelected') }}</p>
          </ClientOnly>
        </div>

        <div v-else-if="activeTable" class="min-h-0 flex-1 overflow-auto p-4" data-diff-detail>
          <h2 class="mb-1 flex items-center gap-2 text-sm font-semibold text-fg">
            <span class="font-data">{{ activeTable.name }}</span>
            <UiBadge :tone="STATUS_TONE[activeTable.status]">{{ t(`diff.status.${activeTable.status}`) }}</UiBadge>
            <UiBadge v-if="activeTable.rebuild" tone="warning">{{ t('diff.rebuild') }}</UiBadge>
          </h2>
          <p v-if="activeTable.status === 'added'" class="mb-3 text-xs text-fg-muted">{{ t('diff.addedHint') }}</p>
          <p v-else-if="activeTable.status === 'removed'" class="mb-3 text-xs text-danger">{{ t('diff.removedHint') }}</p>
          <p v-for="u in activeTable.unscripted" :key="u" class="mb-3 text-xs text-warning">{{ t(`diff.unscripted.${u}`) }}</p>

          <table class="mb-4 w-full text-xs">
            <thead class="text-left text-fg-subtle">
              <tr class="border-b border-border">
                <th class="py-1 pr-3 font-medium">{{ t('diff.column') }}</th>
                <th class="py-1 pr-3 font-medium">{{ t('diff.inSource', { name: side.source.schema }) }}</th>
                <th class="py-1 font-medium">{{ t('diff.inTarget', { name: side.target.schema }) }}</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="r in columnRows"
                :key="r.name"
                class="border-b border-border/60"
                :class="r.change?.status === 'added' ? 'bg-success-soft' : r.change?.status === 'removed' ? 'bg-danger-soft' : r.change ? 'bg-warning-soft' : ''"
                :data-diff-column="r.name"
              >
                <td class="font-data py-1 pr-3 text-fg">{{ r.name }}</td>
                <td class="font-data py-1 pr-3 text-fg-muted">{{ colText(r.source) }}</td>
                <td class="font-data py-1 text-fg-muted">{{ colText(r.target) }}</td>
              </tr>
            </tbody>
          </table>

          <ul v-if="activeTable.changes.some((c) => c.kind !== 'column')" class="grid gap-1 text-xs">
            <li v-for="c in activeTable.changes.filter((x) => x.kind !== 'column')" :key="`${c.kind}:${c.name}`" class="flex items-center gap-2">
              <Icon :name="statusIcon[c.status]" class="size-3 shrink-0" :class="STATUS_TEXT[c.status]" />
              <span class="text-fg-subtle">{{ changeLabel(c) }}</span>
              <span class="font-data text-fg">{{ c.name }}</span>
              <span class="font-data text-fg-muted">{{ c.source ?? c.target }}</span>
              <span v-if="fieldsText(c)" class="text-fg-subtle">{{ fieldsText(c) }}</span>
            </li>
          </ul>
        </div>
      </section>
    </div>
  </div>
</template>
