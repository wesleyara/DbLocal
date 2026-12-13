import type { ParamValue } from '../sql-params'
import type { ChartConfig } from '../chart'

export interface SavedQuery {
  id: string
  connectionId: string | null
  name: string
  sql: string
  folder: string | null
  /** The chart the result is shown as; null shows the grid. */
  chart: ChartConfig | null
  createdAt: string
  updatedAt: string
}

export interface SavedQueryInput {
  name: string
  sql: string
  connectionId?: string | null
  folder?: string | null
  chart?: ChartConfig | null
}

export type SavedQueryPatch = Partial<SavedQueryInput>

export interface HistoryEntry {
  id: number
  connectionId: string | null
  sql: string
  durationMs: number | null
  rowCount: number | null
  status: string
  error: string | null
  executedAt: string
  /** Values of the `:name` parameters the statement ran with. */
  params: Record<string, ParamValue> | null
}

export interface HistoryQuery {
  q?: string
  connectionId?: string
  status?: string
  limit?: number
  offset?: number
}

export interface HistoryPage {
  entries: HistoryEntry[]
  total: number
}

export const DEFAULT_HISTORY_RETENTION = 5000
