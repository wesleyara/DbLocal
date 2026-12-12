import Database from 'better-sqlite3'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

async function hydrated(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { useNuxtApp?: () => { isHydrating: boolean } }).useNuxtApp?.().isHydrating === false)
}

/** A throw-away SQLite file: users and orders pointing at them; three users, no orders. */
const dir = join(process.cwd(), '.data', 'e2e-fake-data')
const file = join(dir, 'fake.sqlite')
const ids: Record<'local' | 'prod', string> = { local: '', prod: '' }

test.beforeAll(async ({ request }) => {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const db = new Database(file)
  db.exec(`
    create table users (id integer primary key, email text not null unique, name text);
    create table orders (
      id integer primary key,
      user_id integer not null references users(id),
      status text not null default 'new',
      total real not null,
      created_at text
    );
    insert into users values (1, 'a@x.io', 'Ana'), (2, 'b@x.io', 'Bruno'), (3, 'c@x.io', 'Caio');
  `)
  db.close()
  for (const env of ['local', 'prod'] as const) {
    const res = await request.post('/api/connections', { data: { name: `E2E fake ${env}`, dialect: 'sqlite', filePath: file, environment: env } })
    expect(res.ok()).toBeTruthy()
    ids[env] = (await res.json()).id
  }
})

test.afterAll(async ({ request }) => {
  for (const id of Object.values(ids)) if (id) await request.delete(`/api/connections/${id}`)
  rmSync(dir, { recursive: true, force: true })
})

test('generates orders whose user_id only points at existing users', async ({ page }) => {
  test.setTimeout(60_000)
  await page.goto(`/c/${ids.local}/main/t/orders`)
  await hydrated(page)
  await page.locator('[data-more-data]').click()
  await page.locator('[data-menu-item="fake-data"]').click()
  const dialog = page.locator('[data-fake-dialog]')
  // faker is loaded on first use (compiled on demand by a cold dev server).
  await expect(dialog.locator('[data-fake-preview-row]')).toHaveCount(5, { timeout: 30_000 })
  await dialog.locator('[data-fake-count]').fill('250')
  await page.locator('[data-fake-run]').click()
  await expect(page.locator('[data-fake-dialog]')).toHaveCount(0)

  const db = new Database(file, { readonly: true })
  const stats = db.prepare('select count(*) as n, min(user_id) as lo, max(user_id) as hi, count(distinct user_id) as users from orders').get() as Record<string, number>
  db.close()
  expect(stats).toEqual({ n: 250, lo: 1, hi: 3, users: 3 })
  await expect(page.getByText(/(de|of) 250/)).toBeVisible()
})

test('is not offered on a prod connection', async ({ page }) => {
  await page.goto(`/c/${ids.prod}/main/t/orders`)
  await hydrated(page)
  await page.locator('[data-more-data]').click()
  await expect(page.locator('[role="menu"]')).toBeVisible()
  await expect(page.locator('[data-menu-item="fake-data"]')).toHaveCount(0)
})
