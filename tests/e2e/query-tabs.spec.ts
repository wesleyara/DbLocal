import Database from 'better-sqlite3'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

/** Shortcuts are registered on hydration: pressing a key before that is lost. */
async function hydrated(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { useNuxtApp?: () => { isHydrating: boolean } }).useNuxtApp?.().isHydrating === false)
}

const dir = join(process.cwd(), '.data', 'e2e-query-tabs')
const file = join(dir, 'tabs.sqlite')
let connectionId = ''
let n = 0

test.beforeAll(async ({ request }) => {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const db = new Database(file)
  db.exec(`create table users (id integer primary key, email text); insert into users values (1, 'a@x.io'), (2, 'b@x.io'), (3, 'c@x.io');`)
  db.close()
  const res = await request.post('/api/connections', { data: { name: 'E2E query tabs', dialect: 'sqlite', filePath: file, environment: 'local' } })
  expect(res.ok()).toBeTruthy()
  connectionId = (await res.json()).id
})

test.afterAll(async ({ request }) => {
  if (connectionId) await request.delete(`/api/connections/${connectionId}`)
  rmSync(dir, { recursive: true, force: true })
})

const base = () => `/c/${connectionId}/main`
const tabs = (page: Page) => page.locator('[data-workspace-bar] [role="tab"]')
const tab = (page: Page, title: string) => page.locator(`[data-workspace-bar] [role="tab"][data-tab="${title}"]`)

async function saved(request: APIRequestContext, name: string, sql: string): Promise<string> {
  const res = await request.post('/api/saved-queries', { data: { name, sql, connectionId } })
  expect(res.ok()).toBeTruthy()
  return (await res.json()).id
}
const savedList = async (request: APIRequestContext): Promise<{ id: string; name: string; sql: string }[]> =>
  (await (await request.get('/api/saved-queries', { params: { connectionId } })).json()) as { id: string; name: string; sql: string }[]

async function openEditor(page: Page): Promise<string> {
  const qid = `e2e-tabs-${++n}-${Date.now()}`
  await page.goto(`${base()}/q/${qid}`)
  await hydrated(page)
  await openQueryPanel(page)
  return qid
}

/** The Saved / History panel starts collapsed; its state persists, so open it only when closed. */
async function openQueryPanel(page: Page): Promise<void> {
  const toggle = page.locator('[data-toggle-query-panel]')
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click()
}

async function type(page: Page, text: string): Promise<void> {
  await page.locator('[data-sql-editor] .view-lines').click()
  await page.keyboard.press('End')
  await page.keyboard.type(text)
}

test('running a saved query again binds the tab to it, so saving updates it', async ({ page, request }) => {
  const name = `Bound ${Date.now()}`
  await saved(request, name, 'select id from users where id = 1')
  const before = (await savedList(request)).length
  await openEditor(page)
  await page.locator('[data-saved-query]', { hasText: name }).locator('[data-rerun]').click()
  // The empty tab is filled in place and runs there, named after the saved query.
  await expect(page.locator('h1')).toContainText(name)
  await expect(page.locator('[data-status-bar]')).toContainText('1 rows')

  await type(page, ' -- edited')
  await expect(page.locator('h1')).toContainText('•')
  await page.keyboard.press('Control+s')
  await expect(page.locator('h1')).not.toContainText('•')

  const after = await savedList(request)
  expect(after).toHaveLength(before) // updated, not duplicated
  expect(after.find((q) => q.name === name)?.sql).toContain('-- edited')
})

test('a saved query opens in its own tab once and is focused afterwards', async ({ page, request }) => {
  const name = `Once ${Date.now()}`
  await saved(request, name, 'select * from users')
  await openEditor(page)
  await type(page, 'select 1') // not empty: the saved query goes to a new tab
  const row = page.locator('[data-saved-query]', { hasText: name })

  await row.locator('[data-rerun]').click()
  await expect(tab(page, name)).toBeVisible()
  await expect(page.locator('[data-status-bar]')).toContainText('3 rows')
  const count = await tabs(page).count()

  // Back to the other tab, run it again from the panel: the same tab is focused, none is added.
  await tabs(page).filter({ hasNotText: name }).last().click()
  await expect(page.locator('h1')).toContainText('Untitled query')
  await page.locator('[data-saved-query]', { hasText: name }).locator('[data-rerun]').click()
  await expect(page.locator('h1')).toContainText(name)
  await expect(page.locator('[data-status-bar]')).toContainText('3 rows')
  expect(await tabs(page).count()).toBe(count)
})

test('the result of a run stays on its tab when navigating away and back', async ({ page, request }) => {
  const name = `Keep ${Date.now()}`
  await saved(request, name, 'select * from users')
  await openEditor(page)
  await page.locator('[data-saved-query]', { hasText: name }).locator('[data-rerun]').click()
  await expect(page.locator('[data-status-bar]')).toContainText('3 rows')

  await page.locator('[data-new-query]').click()
  await expect(page.locator('h1')).toContainText('Untitled query')
  await expect(page.locator('[data-status-bar]')).toHaveCount(0)

  await tab(page, name).click()
  await expect(page.locator('h1')).toContainText(name)
  await expect(page.locator('[data-status-bar]')).toContainText('3 rows')
  await expect(page.locator('[data-result-tab]').first()).toBeVisible()
})

test('closing a named query with changes asks first; saved or unnamed ones close at once', async ({ page, request }) => {
  const name = `Dirty ${Date.now()}`
  await saved(request, name, 'select 1')
  await openEditor(page)
  await page.locator('[data-saved-query]', { hasText: name }).locator('[data-rerun]').click()
  await expect(page.locator('h1')).toContainText(name)

  // Unchanged: closes without asking.
  await expect(tab(page, name).locator('[title="Unsaved changes"]')).toHaveCount(0)

  await type(page, ' -- more')
  await expect(tab(page, name).locator('[title="Unsaved changes"]')).toBeVisible()
  await tab(page, name).getByRole('button', { name: 'Close tab' }).click()
  const dialog = page.getByRole('dialog', { name: 'Close tab with unsaved changes?' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(tab(page, name)).toBeVisible()

  // Saving clears the mark: the tab closes without a prompt.
  await page.locator('[data-sql-editor] .view-lines').click()
  await page.keyboard.press('Control+s')
  await expect(tab(page, name).locator('[title="Unsaved changes"]')).toHaveCount(0)
  await tab(page, name).getByRole('button', { name: 'Close tab' }).click()
  await expect(tab(page, name)).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('discarding closes a changed named query, and an unnamed draft never prompts', async ({ page, request }) => {
  const name = `Discard ${Date.now()}`
  await saved(request, name, 'select 2')
  await openEditor(page)
  await type(page, 'select 9') // unnamed text in the first tab
  await page.locator('[data-saved-query]', { hasText: name }).locator('[data-rerun]').click()
  await type(page, ' -- gone')
  await tab(page, name).getByRole('button', { name: 'Close tab' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Discard and close' }).click()
  await expect(tab(page, name)).toHaveCount(0)
  expect((await savedList(request)).find((q) => q.name === name)?.sql).toBe('select 2')

  // The remaining tab holds an unnamed draft with text: closing it asks nothing.
  await tabs(page).filter({ hasText: 'Untitled query' }).first().getByRole('button', { name: 'Close tab' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('a :name parameter gets a field that is focused when empty and reused by Run again', async ({ page }) => {
  await openEditor(page)
  await expect(page.locator('[data-param-strip]')).toHaveCount(0)
  await type(page, 'select email from users where id = :id')
  const field = page.locator('[data-param="id"] [data-param-value]')
  await expect(field).toBeVisible()
  await expect(page.locator('[data-param="id"] [data-param-type]')).toHaveValue('number')

  // Empty at run: the field takes the focus and nothing runs.
  await page.locator('[data-run]').click()
  await expect(field).toBeFocused()
  await expect(page.locator('[data-status-bar]')).toHaveCount(0)

  await field.fill('2')
  await field.press('Enter')
  await expect(page.locator('[data-status-bar]')).toContainText('1 rows')
  await expect(page.locator('[data-results]')).toContainText('b@x.io')

  // The history keeps the value: running the entry again in a new tab fills the field back.
  await page.locator('[data-tab="history"]').click()
  const entry = page.locator('[data-history-entry]', { hasText: ':id' }).first()
  await entry.getByRole('button', { name: 'Run again' }).click()
  await expect(page.locator('[data-param="id"] [data-param-value]')).toHaveValue('2')
  await expect(page.locator('[data-results]')).toContainText('b@x.io')
})

test('a result is drawn as a chart, and a saved query reopens as that chart', async ({ page }) => {
  const name = `Chart ${Date.now()}`
  await openEditor(page)
  await type(page, 'select email, id * 10 as score from users')
  await page.locator('[data-run]').click()
  await expect(page.locator('[data-status-bar]')).toContainText('3 rows')

  await page.locator('[data-view-toggle] [data-view="chart"]').click()
  await expect(page.locator('[data-chart-svg]')).toBeVisible()
  await expect(page.locator('[data-chart-bar]')).toHaveCount(3)
  await page.locator('[data-chart-bar]').first().hover()
  await expect(page.locator('[data-chart-tooltip]')).toContainText('a@x.io')

  await page.locator('[data-chart-type="pie"]').click()
  await expect(page.locator('[data-chart-slice]')).toHaveCount(3)

  await page.locator('[data-save]').click()
  await page.getByRole('textbox', { name: 'Name' }).fill(name)
  await page.locator('[data-confirm-save]').click()
  await expect(page.locator('h1')).toContainText(name)

  // A fresh tab opens the saved query in place; after it runs, the pie is back.
  await openEditor(page)
  await page.locator('[data-saved-query]', { hasText: name }).locator('[data-rerun]').click()
  await expect(page.locator('[data-chart-slice]')).toHaveCount(3)
  await expect(page.locator('[data-chart-type="pie"]')).toHaveAttribute('aria-checked', 'true')

  // Back to the grid.
  await page.locator('[data-view-toggle] [data-view="grid"]').click()
  await expect(page.locator('[data-chart-svg]')).toHaveCount(0)
})
