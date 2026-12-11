import Database from 'better-sqlite3'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const dir = join(process.cwd(), '.data', 'e2e-query-columns')
const file = join(dir, 'cols.sqlite')
let connectionId = ''

test.beforeAll(async ({ request }) => {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const db = new Database(file)
  db.exec('create table items (id integer primary key, label text, score integer)')
  const insert = db.prepare('insert into items values (?, ?, ?)')
  for (let i = 1; i <= 120; i++) insert.run(i, `item ${i}`, (i * 7) % 50)
  db.close()
  const res = await request.post('/api/connections', { data: { name: 'E2E query columns', dialect: 'sqlite', filePath: file, environment: 'local' } })
  expect(res.ok()).toBeTruthy()
  connectionId = (await res.json()).id
})

test.afterAll(async ({ request }) => {
  if (connectionId) await request.delete(`/api/connections/${connectionId}`)
  rmSync(dir, { recursive: true, force: true })
})

async function runQuery(page: Page, sql: string): Promise<void> {
  await page.goto(`/c/${connectionId}/main/q/e2e-cols-${Date.now()}`)
  await page.waitForFunction(() => (window as unknown as { useNuxtApp?: () => { isHydrating: boolean } }).useNuxtApp?.().isHydrating === false)
  await page.locator('[data-sql-editor] .view-lines').click()
  await page.keyboard.type(sql)
  await page.keyboard.press('Control+Enter')
  await expect(page.locator('[data-status-bar]')).toContainText('rows')
}

const header = (page: Page, name: string) => page.locator(`[data-results] [data-h="${name}"]`)
const firstCell = (page: Page, col: number) => page.locator(`[data-results] [data-r="0"][data-c="${col}"]`)

test('the header menu sorts, pins and hides columns of a query result', async ({ page }) => {
  await runQuery(page, 'select id, label, score from items')
  await expect(firstCell(page, 0)).toContainText('1')

  await header(page, 'score').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Sort descending' }).click()
  await expect(firstCell(page, 2)).toContainText('49')
  await expect(header(page, 'score').locator('[aria-sort]')).toHaveAttribute('aria-sort', 'descending')

  await header(page, 'score').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Sort ascending' }).click()
  await expect(firstCell(page, 2)).toContainText('0')

  // Pinned columns come first.
  await header(page, 'label').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Pin column' }).click()
  await expect(page.locator('[data-results] [data-pinned="label"]')).toBeVisible()

  await header(page, 'id').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Hide column' }).click()
  await expect(header(page, 'id')).toHaveCount(0)
  await expect(page.locator('[data-hidden-columns]')).toContainText('1')
  await page.locator('[data-show-hidden]').click()
  await expect(header(page, 'id')).toBeVisible()
  await expect(page.locator('[data-hidden-columns]')).toHaveCount(0)
})

test('a long result scrolls inside the results panel', async ({ page }) => {
  await runQuery(page, 'select id, label, score from items')
  const grid = page.locator('[data-results] [role="grid"]')
  await grid.hover()
  await page.mouse.wheel(0, 1500)
  await expect.poll(() => grid.evaluate((el) => el.scrollTop)).toBeGreaterThan(500)
  await expect(page.locator('[data-results] [data-r="0"]')).toHaveCount(0)
})
