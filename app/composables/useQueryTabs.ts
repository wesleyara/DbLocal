import { tabIcon, useWorkspaceStore, type WorkspaceTab } from '~/stores/workspace'
import { useQueriesStore, type QueryDraft } from '~/stores/queries'

/** `abc` from `/c/1/main/q/abc?run=1`. */
const draftIdOf = (path: string): string | null => /\/q\/([^/?]+)/.exec(path.split('?')[0]!)?.[1] ?? null

/**
 * Opening SQL editor tabs. A draft gets a workspace tab of its own; a saved query that is already
 * open in a tab is reused instead of opening a second copy, so saving always updates that query.
 */
export function useQueryTabs() {
  const workspace = useWorkspaceStore()
  const queries = useQueriesStore()
  const { t } = useI18n()

  const pathOf = (connectionId: string, schema: string, qid: string) => `/c/${connectionId}/${encodeURIComponent(schema)}/q/${qid}`

  /** The workspace tab of this connection that holds the saved query, if one is open. */
  function tabOfSaved(connectionId: string, savedId: string): WorkspaceTab | null {
    return (
      workspace.forConnection(connectionId).find((tab) => {
        const qid = tab.type === 'query' ? draftIdOf(tab.path) : null
        return !!qid && queries.drafts[qid]?.savedId === savedId
      }) ?? null
    )
  }

  /** A new draft in a new tab. `run` makes the tab execute its SQL once mounted. */
  async function openDraft(connectionId: string, schema: string, init: Partial<QueryDraft> = {}, run = false): Promise<void> {
    const qid = queries.create(init)
    const path = pathOf(connectionId, schema, qid)
    workspace.open(connectionId, path, { schema, type: 'query', title: init.name || t('query.untitled'), icon: tabIcon('query') })
    await navigateTo(run ? { path, query: { run: '1' } } : path)
  }

  /** Switches to the tab that holds a saved query (running it there when asked). */
  async function focusTab(tab: WorkspaceTab, run = false): Promise<void> {
    const path = workspace.activate(tab.id) ?? tab.path
    await navigateTo(run ? { path: path.split('?')[0]!, query: { run: '1' } } : path)
  }

  return { tabOfSaved, openDraft, focusTab }
}
