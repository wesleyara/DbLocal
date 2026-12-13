<script setup lang="ts">
import type { ConnectionView } from '#shared/types/connection'
import type { ExplainResponse } from '#shared/types/explain'
import type { StatementResult } from '#shared/types/query'
import type { SavedQuery } from '#shared/types/saved-queries'
import { resultColumn } from '#shared/result-columns'
import { hasDanger } from '#shared/sql-risk'
import { classifyStatement, splitStatements } from '#shared/sql-split'
import { fieldsFromValues, paramNames, resolveParams, type ParamValue } from '#shared/sql-params'
import { usePendingStore } from '~/stores/pending-changes'
import { useWorkspaceStore } from '~/stores/workspace'
import PendingBar from '~/components/grid/PendingBar.vue'
import { formatResult, type ExportFormat } from '#shared/export-format'
import { useSchemaStore } from '~/stores/schema'
import { useQueriesStore } from '~/stores/queries'
import { useUiStore } from '~/stores/ui'
import SqlEditor from '~/components/query/SqlEditor.vue'
import PlanTree from '~/components/query/PlanTree.vue'
import QuerySidePanel from '~/components/query/QuerySidePanel.vue'
import ResultGrid from '~/components/query/ResultGrid.vue'
import RunConfirmDialog from '~/components/query/RunConfirmDialog.vue'
import RunButton from '~/components/query/RunButton.vue'
import ParamStrip from '~/components/query/ParamStrip.vue'
import ResultChart from '~/components/query/ResultChart.vue'
import { autoConfig, chartable, type ChartConfig } from '#shared/chart'
import type { MenuItem } from '~/components/ui/menu'
import { shortcutLabel } from '~/composables/useShortcuts'

const route = useRoute()
const id = route.params.connectionId as string
const schemaName = route.params.schema as string
const qid = route.params.qid as string
const { t } = useI18n()
const { number } = useFormat()
const toast = useToast()
const store = useSchemaStore()
const queries = useQueriesStore()
const queryTabs = useQueryTabs()
queries.hydrate()
const draft = queries.ensure(qid)
const sqlHistory = useSqlHistory(id)

const { data: view } = await useFetch<ConnectionView>(`/api/connections/${id}`, { key: `connection-${id}` })
await store.ensure(id, schemaName).catch(() => {})

const envText: Record<ConnectionView['environment'], string> = {
  local: 'text-env-local',
  staging: 'text-env-staging',
  prod: 'text-env-prod',
}
const dialect = computed(() => (view.value?.dialect ?? store.dialect ?? 'postgres') as 'postgres' | 'mysql' | 'sqlite')
const readonly = computed(() => !!view.value && (view.value.readonly || view.value.readonlyGlobal))

const editor = ref<InstanceType<typeof SqlEditor> | null>(null)
const sidePanel = ref<InstanceType<typeof QuerySidePanel> | null>(null)
const ui = useUiStore()

// ---- running -----------------------------------------------------------------------------------
// The run state outlives this page: leaving the tab and coming back (or a statement finishing while
// it is out of sight) keeps the results, plan, errors and the selected result tab.
const run = queries.runState(qid)
const result = toRef(run, 'result')
const running = toRef(run, 'running')
const queryId = toRef(run, 'queryId')
const failure = toRef(run, 'failure')
const errorLine = toRef(run, 'errorLine')
const activeTab = toRef(run, 'activeTab')
const lastRun = toRef(run, 'lastRun')
const pendingConfirm = ref<{ sql: string; kinds: string[] } | null>(null)
/** SQL waiting for the "Alert before run" confirmation. */
const alertSql = ref<string | null>(null)

// ---- parameters: `:name` fields, shown only when the SQL has some -------------------------------
const paramStrip = ref<InstanceType<typeof ParamStrip> | null>(null)
const names = computed(() => paramNames(draft.sql, dialect.value))
const paramFields = computed({
  get: () => draft.params ?? {},
  set: (v) => (draft.params = v),
})
/**
 * The values `sql` needs: `{}` without parameters, `null` when a field is not filled (the strip
 * focuses it, so the run stops there instead of opening a dialog).
 */
function paramsFor(sql: string): Record<string, ParamValue> | null {
  const res = resolveParams(paramNames(sql, dialect.value), draft.params ?? {})
  if ('values' in res) return res.values
  void nextTick(() => paramStrip.value?.focus(res.missing))
  return null
}

const newQueryId = () => `q${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`

function lineOfError(message: string, sql: string): number | null {
  const m = /\bline (\d+)/i.exec(message)
  if (!m) return null
  const start = draft.sql.indexOf(sql)
  const offset = start > 0 ? draft.sql.slice(0, start).split('\n').length - 1 : 0
  return Number(m[1]) + offset
}

async function execute(sql: string, confirmWrites = false, keepTab = false): Promise<void> {
  if (!sql.trim() || running.value) return
  const params = paramsFor(sql)
  if (!params) return
  running.value = true
  failure.value = null
  errorLine.value = null
  queryId.value = newQueryId()
  const limit = queries.limit
  try {
    const res = await $fetch<QueryResponse>(`/api/c/${id}/query`, {
      method: 'POST',
      body: {
        sql,
        schema: schemaName,
        limit,
        timeoutMs: queries.timeoutMs,
        queryId: queryId.value,
        confirmWrites: confirmWrites || undefined,
        params: Object.keys(params).length > 0 ? params : undefined,
      },
    })
    result.value = res
    lastRun.value = { sql, limit }
    const tab = activeTab.value
    if (!keepTab || typeof tab !== 'number' || !res.statements[tab]) {
      activeTab.value = Math.max(0, res.statements.findIndex((s) => s.status !== 'ok' && s.status !== 'skipped'))
    }
    const bad = res.statements.find((s) => s.error)
    if (bad?.error) errorLine.value = lineOfError(bad.error.message, bad.sql)
    if (res.schemaInvalidated) await store.load(id, schemaName).catch(() => {})
  } catch (err) {
    const data = (err as { data?: { data?: { code?: string; kinds?: string[]; message?: string } } }).data?.data
    if (data?.code === 'confirmation_required') {
      pendingConfirm.value = { sql, kinds: data.kinds ?? [] }
    } else {
      failure.value =
        data?.message || (err as { data?: { statusMessage?: string } }).data?.statusMessage || t('errors.unknown')
    }
  } finally {
    running.value = false
    queryId.value = null
    void sidePanel.value?.refresh()
    void sqlHistory.refresh()
  }
}

async function cancel(): Promise<void> {
  if (!queryId.value) return
  await $fetch(`/api/c/${id}/query/${queryId.value}/cancel`, { method: 'POST' }).catch(() => {})
}

/**
 * Runs at once, or first shows what is about to run: always for destructive statements (DROP,
 * TRUNCATE, DELETE / UPDATE without WHERE, ...), and for everything when "Alert before run" is on.
 */
function request(sql: string): void {
  if (!sql.trim() || running.value) return
  if (!paramsFor(sql)) return
  if (queries.alertBeforeRun || hasDanger(sql, dialect.value)) alertSql.value = sql
  else void execute(sql)
}
const runCurrent = (sql?: string) => request(sql ?? editor.value?.currentSql() ?? draft.sql)
const runAll = () => request(draft.sql)

// ---- editing results: pending changes of this tab, saved by the PendingBar ----------------------
const pendingStore = usePendingStore()
const workspace = useWorkspaceStore()
const tabId = computed(() => workspace.active?.id ?? '_')
// A tab is dirty with pending result edits, or when a named (saved) query differs from what is saved:
// closing it then asks first.
watch(
  () => pendingStore.count(tabId.value) > 0 || queries.isModified(draft),
  (dirty) => {
    if (workspace.active) workspace.setDirty(workspace.active.id, dirty)
  },
  { immediate: true },
)
// After a save the result shows the stored values: the last run is repeated when it only reads.
watch(
  () => pendingStore.version,
  () => {
    const last = lastRun.value
    if (!last || running.value) return
    const statements = splitStatements(last.sql, dialect.value)
    if (statements.length > 0 && statements.every((st) => classifyStatement(st.sql, dialect.value) === 'read')) {
      void execute(last.sql, false, true)
    }
  },
)

// ---- explain -----------------------------------------------------------------------------------
const plan = toRef(run, 'plan')
const explaining = ref(false)
const planView = toRef(run, 'planView')
const confirmAnalyze = ref(false)

async function explain(analyze: boolean): Promise<void> {
  const sql = editor.value?.currentSql() ?? draft.sql
  if (!sql.trim()) return
  const params = paramsFor(sql)
  if (!params) return
  explaining.value = true
  failure.value = null
  try {
    plan.value = await $fetch<ExplainResponse>(`/api/c/${id}/explain`, {
      method: 'POST',
      body: { sql, schema: schemaName, analyze, params: Object.keys(params).length > 0 ? params : undefined },
    })
    activeTab.value = 'plan'
  } catch (err) {
    const d = (err as { data?: { data?: { message?: string }; statusMessage?: string } }).data
    failure.value = d?.data?.message || d?.statusMessage || t('errors.unknown')
  } finally {
    explaining.value = false
  }
}
// Secondary run actions live behind the Run button's arrow; their shortcuts are unchanged.
const runMenu = computed<MenuItem[]>(() => [
  { label: t('query.runAll'), icon: 'lucide:list-video', kbd: shortcutLabel('mod+shift+enter'), testId: 'run-all', disabled: running.value, onSelect: runAll },
  { label: t('query.explain.run'), icon: 'lucide:git-fork', testId: 'explain', disabled: running.value, onSelect: () => void explain(false) },
  ...(dialect.value !== 'sqlite'
    ? [{ label: t('query.explain.analyze'), icon: 'lucide:gauge', testId: 'explain-analyze', disabled: running.value || explaining.value, onSelect: () => (confirmAnalyze.value = true) }]
    : []),
  { label: t('query.format'), icon: 'lucide:align-left', kbd: shortcutLabel('shift+alt+f'), testId: 'format', onSelect: () => editor.value?.format() },
  { label: '', separator: true },
  { label: t('query.alert.toggle'), checked: queries.alertBeforeRun, testId: 'alert-before-run', onSelect: () => (queries.alertBeforeRun = !queries.alertBeforeRun) },
])
const planTotal = computed(() => {
  const root = plan.value?.plan
  return root ? (root.timeMs ?? root.cost) : null
})

// ---- results -----------------------------------------------------------------------------------
const asColumn = resultColumn

const current = computed<StatementResult | null>(() =>
  typeof activeTab.value === 'number' ? (result.value?.statements[activeTab.value] ?? null) : null,
)
const currentColumns = computed(() => (current.value?.columns ?? []).map(asColumn))
// ---- chart view: offered only when the result has a numeric column -----------------------------
const canChart = computed(() => {
  const s = current.value
  return !!s && s.status === 'ok' && s.columns.length > 0 && chartable(currentColumns.value, s.rows)
})
const showChart = computed(() => draft.view === 'chart' && canChart.value)
const chartModel = computed({
  get: () => draft.chart ?? null,
  set: (v: ChartConfig | null) => (draft.chart = v),
})
/** What a save stores: the chart in use (its automatic choices made explicit), or null for the grid. */
function chartToSave(): ChartConfig | null {
  if (draft.view !== 'chart') return null
  if (draft.chart) return draft.chart
  const s = current.value
  return s && canChart.value ? autoConfig(currentColumns.value, s.rows) : null
}

const tabLabel = (s: StatementResult) => `${s.index + 1} · ${s.sql.replace(/\s+/g, ' ').slice(0, 22)}`
const statusTone = (s: StatementResult) => (s.status === 'ok' ? 'text-success' : s.status === 'skipped' ? 'text-fg-subtle' : 'text-danger')

function exportCurrent(format: ExportFormat): void {
  const s = current.value
  if (!s) return
  const text = formatResult(format, s.columns.map((c) => c.name), s.rows)
  saveBlob(new Blob([text], { type: format === 'csv' ? 'text/csv' : 'application/json' }), `query-${s.index + 1}.${format}`)
}
async function exportAll(format: ExportFormat): Promise<void> {
  const s = current.value
  if (!s) return
  const params = paramsFor(s.sql)
  if (!params) return
  try {
    await downloadFrom(
      `/api/c/${id}/export`,
      { sql: s.sql, schema: schemaName, format, params: Object.keys(params).length > 0 ? params : undefined },
      `query.${format}`,
    )
  } catch {
    toast.push({ kind: 'error', title: t('query.exportFailed') })
  }
}
const exportMenu = computed(() => [
  { label: t('query.exportCsv'), icon: 'lucide:file-spreadsheet', onSelect: () => exportCurrent('csv') },
  { label: t('query.exportJson'), icon: 'lucide:file-json', onSelect: () => exportCurrent('json') },
  { label: '', separator: true },
  { label: t('query.exportAllCsv'), icon: 'lucide:download', onSelect: () => void exportAll('csv') },
  { label: t('query.exportAllJson'), icon: 'lucide:download', onSelect: () => void exportAll('json') },
])

// ---- saving ------------------------------------------------------------------------------------
const saveOpen = ref(false)
const saveName = ref('')
const saveGlobal = ref(false)

async function save(): Promise<void> {
  if (!draft.sql.trim()) return
  if (draft.savedId) {
    await $fetch<SavedQuery>(`/api/saved-queries/${draft.savedId}`, { method: 'PATCH', body: { sql: draft.sql, chart: chartToSave() } })
    draft.savedSql = draft.sql
    toast.push({ kind: 'success', title: t('query.saved') })
    void sidePanel.value?.refresh()
  } else {
    saveName.value = draft.name
    saveOpen.value = true
  }
}
async function confirmSave(): Promise<void> {
  const name = saveName.value.trim()
  if (!name) return
  const created = await $fetch<SavedQuery>('/api/saved-queries', {
    method: 'POST',
    body: { name, sql: draft.sql, connectionId: saveGlobal.value ? null : id, chart: chartToSave() },
  })
  Object.assign(draft, { savedId: created.id, name: created.name, savedSql: created.sql })
  saveOpen.value = false
  toast.push({ kind: 'success', title: t('query.saved') })
  void sidePanel.value?.refresh()
}

async function openFromPanel(
  p: { sql: string; savedId?: string; name?: string; params?: Record<string, ParamValue> | null; chart?: ChartConfig | null },
  runIt = false,
): Promise<void> {
  // A saved query lives in one tab: this one when it is already bound to it, else the tab that holds
  // it, so saving always updates the query that exists. Otherwise it opens in the current tab when
  // that is empty, or in a new one. With `runIt` the statement executes in the tab where it ends up,
  // so its result is the one on screen.
  if (p.savedId) {
    if (draft.savedId === p.savedId) {
      if (runIt) void runCurrent(draft.sql)
      return
    }
    const open = queryTabs.tabOfSaved(id, p.savedId)
    if (open) return queryTabs.focusTab(open, runIt)
  }
  // A history entry brings back the values it ran with; the draft's own fields win for other names.
  const params = p.params ? { ...draft.params, ...fieldsFromValues(p.params) } : draft.params
  // A saved query brings its chart back: it opens in the chart view.
  const chart = p.savedId ? { chart: p.chart ?? null, view: p.chart ? ('chart' as const) : ('grid' as const) } : {}
  const init = { sql: p.sql, savedId: p.savedId ?? null, name: p.name ?? '', savedSql: p.savedId ? p.sql : null, params, ...chart }
  if (!draft.sql.trim() && !draft.savedId) {
    Object.assign(draft, init)
    if (runIt) void runCurrent(p.sql)
    return
  }
  await queryTabs.openDraft(id, schemaName, init, runIt)
}

// A tab opened by "Run again" runs its statement once it is mounted, then drops the flag from the URL.
onMounted(() => {
  if (route.query.run !== '1') return
  void navigateTo({ path: route.path, query: {} }, { replace: true })
  if (draft.sql.trim()) void runCurrent(draft.sql)
})

// ---- layout: editor / results split ------------------------------------------------------------
const split = ref(45)
const root = ref<HTMLElement | null>(null)
const dragging = ref(false)
function onMove(e: PointerEvent) {
  if (!dragging.value || !root.value) return
  const box = root.value.getBoundingClientRect()
  split.value = Math.min(80, Math.max(15, ((e.clientY - box.top) / box.height) * 100))
}

const settingsOpen = ref(false)
const limitText = computed({ get: () => String(queries.limit), set: (v) => (queries.limit = Math.max(1, Math.min(100_000, Math.floor(Number(v)) || 1000))) })
const timeoutText = computed({
  get: () => String(Math.round(queries.timeoutMs / 1000)),
  set: (v) => (queries.timeoutMs = Math.max(1, Math.min(600, Math.floor(Number(v)) || 30)) * 1000),
})

</script>

<template>
  <div class="flex h-full min-h-0">
    <div ref="root" class="flex h-full min-h-0 min-w-0 flex-1 flex-col" @pointermove="onMove" @pointerup="dragging = false">
      <div v-if="view" class="h-0.5 shrink-0" :class="{ 'bg-env-local': view.environment === 'local', 'bg-env-staging': view.environment === 'staging', 'bg-env-prod': view.environment === 'prod' }" aria-hidden="true" />
      <header class="flex flex-wrap items-center gap-1.5 border-b border-border px-3 py-1.5">
        <h1 class="max-w-48 truncate text-sm font-semibold text-fg">{{ draft.name || t('query.untitled') }}<span v-if="queries.isModified(draft)" class="text-warning"> •</span></h1>
        <span v-if="view" class="font-data text-xs font-medium uppercase" :class="envText[view.environment]">{{ view.environment }}</span>
        <UiBadge v-if="readonly" tone="warning">{{ t('shell.status.readonly') }}</UiBadge>
        <HelpHint v-if="readonly" id="sql.readonly" />

        <div class="ml-3 flex items-center gap-1">
          <RunButton :running="running" :loading="explaining" :items="runMenu" kbd="⌘↵" @run="runCurrent()" @cancel="cancel" />
        </div>

        <div class="ml-auto flex items-center gap-1">
          <UiButton size="sm" data-save @click="save"><Icon name="lucide:save" class="size-3.5" />{{ t('common.save') }}</UiButton>
          <UiPopover v-model:open="settingsOpen">
            <template #trigger><UiIconButton icon="lucide:settings-2" :label="t('query.settings')" size="sm" /></template>
            <div class="grid w-56 gap-2">
              <div class="flex items-center justify-between text-xs font-medium text-fg"><span>{{ t('query.settings') }}</span><HelpHint id="sql.limits" /></div>
              <label class="grid gap-1 text-xs text-fg-muted">{{ t('query.rowLimit') }}<UiInput v-model="limitText" type="number" mono /></label>
              <label class="grid gap-1 text-xs text-fg-muted">{{ t('query.timeoutSeconds') }}<UiInput v-model="timeoutText" type="number" mono /></label>
              <div class="flex items-center justify-between">
                <UiCheckbox v-model="queries.historySuggestions" class="text-xs! text-fg-muted" :label="t('query.historySuggestions')" data-history-suggestions />
                <HelpHint id="sql.historySuggestions" />
              </div>
            </div>
          </UiPopover>
          <UiIconButton
            icon="lucide:panel-right"
            :label="t('query.togglePanel')"
            size="sm"
            :class="ui.queryPanel && 'bg-surface text-fg'"
            :aria-pressed="ui.queryPanel"
            data-toggle-query-panel
            @click="ui.queryPanel = !ui.queryPanel"
          />
        </div>
      </header>

      <div class="min-h-0" :style="{ height: `${split}%` }">
        <ClientOnly>
          <SqlEditor
            ref="editor"
            v-model="draft.sql"
            :dialect="dialect"
            :snapshot="store.snapshot"
            :graph="store.graph"
            :error-line="errorLine"
            :history="queries.historySuggestions ? sqlHistory.entries.value : []"
            @run="runCurrent"
            @run-all="runAll"
            @save="save"
          />
        </ClientOnly>
      </div>
      <ParamStrip v-if="names.length > 0" ref="paramStrip" v-model="paramFields" :names="names" @run="runCurrent()" />
      <div
        class="h-1 shrink-0 cursor-row-resize border-y border-border bg-bg-subtle hover:bg-accent/40"
        role="separator"
        :aria-label="t('query.resize')"
        @pointerdown="(e) => { dragging = true; (e.target as HTMLElement).setPointerCapture(e.pointerId) }"
      />

      <section class="relative flex min-h-0 flex-1 flex-col" data-results :aria-busy="running">
        <PendingBar
          v-if="view"
          :connection-id="id"
          :schema="schemaName"
          :tab-id="tabId"
          :connection-name="view.name"
          :environment="view.environment"
        />
        <!-- While a statement runs: a spinner in place of the empty state, or a chip over the previous result. -->
        <div v-if="running && (result || plan)" class="pointer-events-none absolute right-2 top-9 z-30 flex items-center gap-1.5 rounded-sm border border-border bg-surface px-2 py-0.5 text-xs text-fg-muted" data-running>
          <UiSpinner class="size-3" />{{ t('query.running') }}
        </div>
        <div v-if="result || plan" class="flex items-center gap-1 overflow-x-auto border-b border-border px-2">
          <button
            v-for="s in result?.statements ?? []"
            :key="s.index"
            type="button"
            class="font-data -mb-px h-7 shrink-0 border-b-2 px-2 text-xs"
            :class="[activeTab === s.index ? 'border-accent text-fg' : 'border-transparent text-fg-muted hover:text-fg', statusTone(s)]"
            data-result-tab
            @click="activeTab = s.index"
          >
            {{ tabLabel(s) }}
          </button>
          <button
            v-if="plan"
            type="button"
            class="-mb-px h-7 shrink-0 border-b-2 px-2 text-xs"
            :class="activeTab === 'plan' ? 'border-accent text-fg' : 'border-transparent text-fg-muted hover:text-fg'"
            data-plan-tab
            @click="activeTab = 'plan'"
          >
            {{ plan.analyzed ? t('query.explain.analyze') : t('query.explain.run') }}
          </button>
        </div>

        <div v-if="failure" class="m-2 rounded-md border border-danger/40 bg-danger-soft p-3 text-sm text-danger" role="alert" data-error>
          {{ failure }}
        </div>

        <div v-if="running && !result && !plan" class="flex flex-1 items-center justify-center gap-2 p-4 text-sm text-fg-muted" data-running>
          <UiSpinner class="size-4" />{{ t('query.running') }}
        </div>
        <div v-else-if="!result && !plan && !failure" class="flex flex-1 items-center justify-center p-4">
          <UiEmptyState icon="lucide:terminal" :title="t('query.emptyTitle')" :description="t('query.emptyHint')" />
        </div>

        <!-- Explain plan -->
        <div v-else-if="activeTab === 'plan' && plan" class="min-h-0 flex-1 overflow-auto p-2" data-plan>
          <div class="mb-2 flex items-center gap-2 text-xs text-fg-muted">
            <button type="button" class="rounded-sm px-2 py-0.5" :class="planView === 'tree' ? 'bg-surface text-fg' : ''" @click="planView = 'tree'">{{ t('query.explain.tree') }}</button>
            <button type="button" class="rounded-sm px-2 py-0.5" :class="planView === 'raw' ? 'bg-surface text-fg' : ''" @click="planView = 'raw'">{{ t('query.explain.raw') }}</button>
            <span class="font-data ml-auto">{{ plan.durationMs }} ms</span>
          </div>
          <p v-if="plan.analyzed" class="mb-2 text-xs text-warning">{{ t('query.explain.analyzeWarning') }}</p>
          <PlanTree v-if="planView === 'tree' && plan.plan" :node="plan.plan" :total="planTotal" />
          <p v-else-if="planView === 'tree'" class="text-sm text-fg-muted">{{ t('query.explain.unparsed') }}</p>
          <pre v-if="planView === 'raw' || !plan.plan" class="font-data overflow-auto rounded-md border border-border bg-bg-subtle p-2 text-xs text-fg">{{ plan.raw }}</pre>
        </div>

        <!-- One result set -->
        <template v-else-if="current">
          <div v-if="showChart" class="min-h-0 flex-1">
            <ResultChart v-model="chartModel" :columns="currentColumns" :rows="current.rows" :file-name="draft.name || 'query'" />
          </div>
          <div v-else-if="current.status === 'ok' && current.columns.length > 0" class="min-h-0 flex-1">
            <ResultGrid
              :key="`${current.sql}-${current.index}`"
              :connection-id="id"
              :schema="schemaName"
              :dialect="dialect"
              :sql="current.sql"
              :columns="currentColumns"
              :rows="current.rows"
              :readonly="readonly || !view"
            />
          </div>
          <div v-else-if="current.status === 'ok'" class="p-4 text-sm text-fg-muted" data-write-result>
            {{ current.affectedRows !== null ? t('query.affected', { count: current.affectedRows }) : t('query.done') }}
          </div>
          <div v-else-if="current.status === 'skipped'" class="p-4 text-sm text-fg-subtle">{{ t('query.skipped') }}</div>
          <div v-else class="m-2 rounded-md border border-danger/40 bg-danger-soft p-3 text-sm text-danger" role="alert" data-error>
            <p class="font-data whitespace-pre-wrap break-words">{{ current.error?.message }}</p>
          </div>

          <footer class="flex items-center gap-3 border-t border-border px-3 py-1 text-xs text-fg-muted" data-status-bar>
            <span class="font-data">{{ current.durationMs }} ms</span>
            <span class="font-data">{{ t('query.rows', { count: number(current.rowCount) }) }}</span>
            <span v-if="current.truncated" class="text-warning" data-truncated>
              {{ t('query.truncated', { count: number(lastRun?.limit ?? queries.limit) }) }}
            </span>
            <span v-for="n in current.notices" :key="n" class="truncate text-fg-subtle">{{ n }}</span>
            <div v-if="canChart" class="ml-auto flex items-center rounded-md border border-border p-px" role="radiogroup" :aria-label="t('query.chart.view')" data-view-toggle>
              <button
                v-for="v in (['grid', 'chart'] as const)"
                :key="v"
                type="button"
                role="radio"
                :aria-checked="(showChart ? 'chart' : 'grid') === v"
                class="inline-flex h-5 items-center gap-1 rounded-sm px-1.5"
                :class="(showChart ? 'chart' : 'grid') === v ? 'bg-surface text-fg' : 'hover:text-fg'"
                :data-view="v"
                @click="draft.view = v"
              >
                <Icon :name="v === 'grid' ? 'lucide:table-2' : 'lucide:chart-column'" class="size-3" />{{ t(`query.chart.views.${v}`) }}
              </button>
            </div>
            <UiDropdownMenu v-if="current.status === 'ok' && current.columns.length > 0" :items="exportMenu">
              <button type="button" class="inline-flex h-6 items-center gap-1 rounded-md border border-border px-2 hover:bg-surface hover:text-fg" :class="!canChart && 'ml-auto'" data-export-result>
                <Icon name="lucide:download" class="size-3" />{{ t('query.export') }}
              </button>
            </UiDropdownMenu>
          </footer>
        </template>
      </section>
    </div>

    <QuerySidePanel
      v-if="ui.queryPanel"
      ref="sidePanel"
      :connection-id="id"
      :active-saved-id="draft.savedId"
      @open="openFromPanel"
      @rerun="(payload) => openFromPanel(payload, true)"
    />

    <UiDialog :open="!!pendingConfirm" :title="t('query.confirmTitle')" :description="t('query.confirmProd')" @update:open="(v) => !v && (pendingConfirm = null)">
      <pre class="font-data max-h-48 overflow-auto rounded-md border border-border bg-bg-subtle p-2 text-xs">{{ pendingConfirm?.sql }}</pre>
      <template #footer>
        <UiButton @click="pendingConfirm = null">{{ t('common.cancel') }}</UiButton>
        <UiButton variant="danger" data-confirm-run @click="() => { const p = pendingConfirm; pendingConfirm = null; if (p) void execute(p.sql, true) }">
          {{ t('query.runAnyway') }}
        </UiButton>
      </template>
    </UiDialog>

    <RunConfirmDialog
      :sql="alertSql"
      :dialect="dialect"
      :prod="view?.environment === 'prod'"
      :connection-name="view?.name"
      @cancel="alertSql = null"
      @confirm="(sql) => { alertSql = null; void execute(sql, true) }"
    />

    <UiDialog v-model:open="confirmAnalyze" :title="t('query.explain.analyze')" :description="t('query.explain.analyzeWarning')">
      <template #footer>
        <UiButton @click="confirmAnalyze = false">{{ t('common.cancel') }}</UiButton>
        <UiButton variant="primary" @click="() => { confirmAnalyze = false; void explain(true) }">{{ t('query.explain.analyze') }}</UiButton>
      </template>
    </UiDialog>

    <UiDialog v-model:open="saveOpen" :title="t('query.saveTitle')">
      <div class="grid gap-3">
        <UiInput v-model="saveName" :placeholder="t('query.namePlaceholder')" :aria-label="t('common.name')" @keydown.enter="confirmSave" />
        <UiCheckbox v-model="saveGlobal" :label="t('query.saveGlobal')" />
      </div>
      <template #footer>
        <UiButton @click="saveOpen = false">{{ t('common.cancel') }}</UiButton>
        <UiButton variant="primary" :disabled="!saveName.trim()" data-confirm-save @click="confirmSave">{{ t('common.save') }}</UiButton>
      </template>
    </UiDialog>
  </div>
</template>
