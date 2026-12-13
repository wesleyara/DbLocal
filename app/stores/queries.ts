import { defineStore } from 'pinia'
import type { ExplainResponse } from '#shared/types/explain'
import { DEFAULT_QUERY_LIMIT, DEFAULT_QUERY_TIMEOUT_MS, type QueryResponse } from '#shared/types/query'
import type { ParamField } from '#shared/sql-params'
import type { ChartConfig } from '#shared/chart'

export type { ParamField }

export interface QueryDraft {
  sql: string
  name: string
  /** Saved query this tab is bound to, if any. */
  savedId: string | null
  /** SQL as last saved, to tell whether the tab has unsaved changes. */
  savedSql: string | null
  /** Values of the `:name` parameters, by name; kept after the name leaves the SQL. */
  params?: Record<string, ParamField>
  /** The result is shown as a grid (default) or as a chart. */
  view?: 'grid' | 'chart'
  /** Chart settings; null or absent uses the automatic ones. */
  chart?: ChartConfig | null
}

/**
 * What a tab last ran: results, plan, errors and the selected result tab. Kept in memory per draft
 * (never in localStorage: results can be large), so leaving the page and coming back shows it again,
 * and a statement that finishes while the tab is out of sight still lands here.
 */
export interface QueryRunState {
  result: QueryResponse | null
  plan: ExplainResponse | null
  failure: string | null
  errorLine: number | null
  activeTab: number | 'plan'
  planView: 'tree' | 'raw'
  lastRun: { sql: string; limit: number } | null
  running: boolean
  queryId: string | null
}

/** Run states kept at once; the least recently used one is dropped past this. */
const MAX_RUN_STATES = 30

const KEY = 'dblocal-queries'
const SETTINGS_KEY = 'dblocal-query-settings'

const uid = (): string =>
  (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `q${Date.now()}${Math.random().toString(36).slice(2)}`)
    .replaceAll('-', '')
    .slice(0, 16)

/**
 * SQL editor tabs. Each tab is a draft keyed by the id in its URL (`/c/:id/:schema/q/:qid`); the
 * text is kept in localStorage as it is typed, so a reload or a closed browser loses nothing.
 */
export const useQueriesStore = defineStore('queries', () => {
  const drafts = ref<Record<string, QueryDraft>>({})
  const limit = ref(DEFAULT_QUERY_LIMIT)
  const timeoutMs = ref(DEFAULT_QUERY_TIMEOUT_MS)
  /** "Alert before run": every run (editor and the grid's SQL bar) asks for confirmation first. */
  const alertBeforeRun = ref(false)
  /** Ghost text from the connection's history while typing (zsh-autosuggestions style). */
  const historySuggestions = ref(true)
  let hydrated = false
  const runs = new Map<string, QueryRunState>()

  /** The run state of a draft (created on first use). Shallow: result rows are not made reactive one by one. */
  function runState(id: string): QueryRunState {
    let state = runs.get(id)
    if (state) runs.delete(id)
    else {
      state = shallowReactive<QueryRunState>({
        result: null,
        plan: null,
        failure: null,
        errorLine: null,
        activeTab: 0,
        planView: 'tree',
        lastRun: null,
        running: false,
        queryId: null,
      })
    }
    runs.set(id, state)
    for (const [key, value] of runs) {
      if (runs.size <= MAX_RUN_STATES) break
      if (!value.running && key !== id) runs.delete(key)
    }
    return state
  }

  /** The draft already bound to a saved query, if any (several tabs on one query are not wanted). */
  function findBySaved(savedId: string): string | null {
    hydrate()
    return Object.keys(drafts.value).find((k) => drafts.value[k]!.savedId === savedId) ?? null
  }

  function hydrate(): void {
    if (hydrated) return
    hydrated = true
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}')
      if (saved && typeof saved === 'object') drafts.value = saved
      const settings = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as { limit?: number; timeoutMs?: number; alertBeforeRun?: boolean; historySuggestions?: boolean }
      if (Number.isInteger(settings.limit) && settings.limit! > 0) limit.value = settings.limit!
      if (Number.isInteger(settings.timeoutMs) && settings.timeoutMs! >= 100) timeoutMs.value = settings.timeoutMs!
      if (typeof settings.alertBeforeRun === 'boolean') alertBeforeRun.value = settings.alertBeforeRun
      if (typeof settings.historySuggestions === 'boolean') historySuggestions.value = settings.historySuggestions
    } catch {
      // storage unavailable: drafts live for this page load only
    }
  }

  watch(
    drafts,
    (value) => {
      if (!hydrated) return
      try {
        localStorage.setItem(KEY, JSON.stringify(value))
      } catch {
        // ignore
      }
    },
    { deep: true },
  )
  watch([limit, timeoutMs, alertBeforeRun, historySuggestions], () => {
    if (!hydrated) return
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({
        limit: limit.value,
        timeoutMs: timeoutMs.value,
        alertBeforeRun: alertBeforeRun.value,
        historySuggestions: historySuggestions.value,
      }))
    } catch {
      // ignore
    }
  })

  /** Starts a new draft and returns its id. */
  function create(init: Partial<QueryDraft> = {}): string {
    hydrate()
    const id = uid()
    drafts.value[id] = { sql: '', name: '', savedId: null, savedSql: null, ...init }
    return id
  }

  /** The draft of an id; one is created empty when it is unknown (a link opened on another browser). */
  function ensure(id: string): QueryDraft {
    hydrate()
    if (!drafts.value[id]) drafts.value[id] = { sql: '', name: '', savedId: null, savedSql: null }
    return drafts.value[id]!
  }

  function remove(id: string): void {
    const { [id]: _gone, ...rest } = drafts.value
    drafts.value = rest
    runs.delete(id)
  }

  const isModified = (d: QueryDraft | undefined): boolean => !!d && d.savedId !== null && d.sql !== d.savedSql

  return { drafts, limit, timeoutMs, alertBeforeRun, historySuggestions, hydrate, create, ensure, remove, isModified, runState, findBySaved }
})
