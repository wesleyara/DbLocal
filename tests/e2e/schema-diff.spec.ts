import Database from 'better-sqlite3'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

async function hydrated(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { useNuxtApp?: () => { isHydrating: boolean } }).useNuxtApp?.().isHydrating === false)
}

/** Two throw-away SQLite files: the source has a new table and a changed column. */
const dir = join(process.cwd(), '.data', 'e2e-schema-diff')
const ids = { source: '', target: '' }

test.beforeAll(async ({ request }) => {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const schemas = {
    source: 'create table users (id integer primary key, email text not null, name text); create table tags (id integer primary key, label text not null);',
    target: 'create table users (id integer primary key, email text); create table legacy (id integer primary key);',
  }
  for (const side of ['source', 'target'] as const) {
    const file = join(dir, `${side}.sqlite`)
    const db = new Database(file)
    db.exec(schemas[side])
    db.close()
    const res = await request.post('/api/connections', { data: { name: `E2E diff ${side}`, dialect: 'sqlite', filePath: file, environment: 'local' } })
    expect(res.ok()).toBeTruthy()
    ids[side] = (await res.json()).id
  }
})

test.afterAll(async ({ request }) => {
  for (const id of Object.values(ids)) if (id) await request.delete(`/api/connections/${id}`)
  rmSync(dir, { recursive: true, force: true })
})

test('compares two schemas and opens the script in the SQL editor of the target', async ({ page }) => {
  await page.goto(`/c/${ids.source}/main`)
  await hydrated(page)
  await page.locator('[data-open-more]').click()
  await page.locator('[data-menu-item="open-diff"]').click()
  await expect(page).toHaveURL(/\/diff/)
  await expect(page.locator('[data-diff-page]')).toBeVisible()

  // Pick the target in the URL (the selects are covered by the URL round trip).
  await page.goto(`/c/${ids.source}/main/diff?sc=${ids.source}&ss=main&tc=${ids.target}&ts=main`)
  await expect(page.locator('[data-diff-table="tags"]')).toHaveAttribute('data-status', 'added')
  await expect(page.locator('[data-diff-table="legacy"]')).toHaveAttribute('data-status', 'removed')
  await expect(page.locator('[data-diff-table="legacy"] [data-diff-risky]')).toBeVisible()
  await page.locator('[data-diff-table="users"] [data-diff-select]').click()
  await expect(page.locator('[data-diff-column="name"]')).toBeVisible()

  await page.locator('[data-diff-show-script]').click()
  await expect(page.locator('[data-diff-script]')).toContainText('CREATE TABLE')
  await page.locator('[data-diff-open-editor]').click()
  await expect(page).toHaveURL(new RegExp(`/c/${ids.target}/main/q/`))
  await expect(page.locator('[data-sql-editor]')).toContainText('DROP TABLE')
})
