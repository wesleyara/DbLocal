import Database from 'better-sqlite3'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

/** Shortcuts are registered on hydration: pressing a key before that is lost. */
async function hydrated(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { useNuxtApp?: () => { isHydrating: boolean } }).useNuxtApp?.().isHydrating === false)
}

const dir = join(process.cwd(), '.data', 'e2e-productivity')
const file = join(dir, 'prod.sqlite')
let connectionId = ''

test.beforeAll(async ({ request }) => {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const db = new Database(file)
  db.exec(`
    create table users (id integer primary key, email text not null);
    insert into users values (1, 'ana@example.com'), (42, 'zelia@example.com');
    create table orders (id integer primary key, note text);
    insert into orders values (1, 'rush for zelia@example.com');
  `)
  db.close()
  const res = await request.post('/api/connections', {
    data: { name: 'E2E productivity', dialect: 'sqlite', filePath: file, environment: 'local' },
  })
  expect(res.ok()).toBeTruthy()
  connectionId = (await res.json()).id
})

test.afterAll(async ({ request }) => {
  if (connectionId) await request.delete(`/api/connections/${connectionId}`)
  rmSync(dir, { recursive: true, force: true })
})

const home = () => `/c/${connectionId}/main`

test('⌘K opens a table by typing and Enter', async ({ page }) => {
  await page.goto(home())
  await hydrated(page)
  await page.keyboard.press('Control+k')
  const input = page.locator('[data-palette-input]')
  await expect(input).toBeFocused()
  await input.fill('ord')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/t\/orders/)
})

test('#table pk goes straight to the record', async ({ page }) => {
  await page.goto(home())
  await hydrated(page)
  await page.keyboard.press('Control+k')
  await page.locator('[data-palette-input]').fill('#users 42')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/t\/users\?.*r=/)
  await expect(page.locator('[data-record-panel]')).toContainText('zelia@example.com')
})

test('? shows the cheat sheet and Escape closes it', async ({ page }) => {
  await page.goto(`${home()}/t/users`)
  await hydrated(page)
  await page.getByRole('columnheader', { name: /email/ }).waitFor()
  await page.keyboard.press('?')
  await expect(page.locator('[data-shortcuts-sheet]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-shortcuts-sheet]')).toBeHidden()
})

test('global search finds an e-mail across tables', async ({ page }) => {
  await page.goto(`${home()}/t/users`)
  await hydrated(page)
  await page.keyboard.press('Control+Shift+f')
  await page.locator('[data-search-input]').fill('zelia@example.com')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-search-table="users"]')).toBeVisible()
  await expect(page.locator('[data-search-table="orders"]')).toBeVisible()
})

test('the SQL editor suggests a past query as ghost text and offers snippets', async ({ page, request }) => {
  const ran = await request.post(`/api/c/${connectionId}/query`, { data: { sql: 'select id, email from users where id = 42', schema: 'main' } })
  expect(ran.ok()).toBeTruthy()
  await page.goto(`${home()}/q/e2e-autosuggest`)
  await hydrated(page)
  const lines = page.locator('[data-sql-editor] .view-lines')
  await lines.click()
  await page.keyboard.type('select id, em')
  await expect(page.locator('[data-sql-editor] .ghost-text-decoration').first()).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(lines).toHaveText('select id, email from users where id = 42')

  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await page.keyboard.type('create ta')
  await expect(page.locator('.suggest-widget .monaco-list-row').first()).toContainText('create table')
  await page.keyboard.press('Enter')
  await expect(lines).toContainText('id integer PRIMARY KEY AUTOINCREMENT')
})

test('Tab never takes the history suggestion and none shows mid-statement', async ({ page, request }) => {
  const ran = await request.post(`/api/c/${connectionId}/query`, { data: { sql: 'select id, email from users where id = 7', schema: 'main' } })
  expect(ran.ok()).toBeTruthy()
  await page.goto(`${home()}/q/e2e-autosuggest-tab`)
  await hydrated(page)
  const lines = page.locator('[data-sql-editor] .view-lines')
  const ghost = page.locator('[data-sql-editor] .ghost-text-decoration')
  await lines.click()

  // At the end of the statement the suggestion shows, but Tab indents instead of taking it.
  await page.keyboard.type('select id,')
  await expect(ghost.first()).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(ghost).toHaveCount(0)
  await expect(lines).not.toContainText('email')

  // With more of the statement on the lines below, nothing is suggested at the end of line 1.
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await page.keyboard.type('select id')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Enter')
  await page.keyboard.type('from users')
  await page.keyboard.press('Escape')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('End')
  await page.keyboard.type(',')
  await page.waitForTimeout(500)
  await expect(ghost).toHaveCount(0)
})
