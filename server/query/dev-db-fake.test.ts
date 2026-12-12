import { faker } from '@faker-js/faker'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Driver, DriverConfig } from '../drivers'
import { createDriver } from '../drivers'
import { join } from 'node:path'
import type { SchemaSnapshot } from '#shared/types/db'
import { defaultPlans, fakeForeignKeys, fakeOps, generateRows, type ParentPool } from '#shared/fake-data'
import { batches } from '#shared/import-map'
import { planMutations } from './mutation-plan'

/**
 * Fake orders on the dev seed (`pnpm db:up && pnpm db:seed`): user_id only takes users that exist.
 * The inserted rows are deleted afterwards. Opt-in: DBLOCAL_DEV_DB=1.
 */
const enabled = process.env.DBLOCAL_DEV_DB === '1'

const targets: { name: string; config: DriverConfig; schema: string }[] = [
  { name: 'postgres', schema: 'public', config: { id: 'fake-pg', dialect: 'postgres', host: '127.0.0.1', port: 54329, user: 'dblocal', password: 'dblocal', database: 'dblocal_dev' } },
  { name: 'sqlite', schema: 'main', config: { id: 'fake-sqlite', dialect: 'sqlite', filePath: join(process.cwd(), 'fixtures', 'dev.sqlite') } as DriverConfig },
  { name: 'mysql', schema: 'dblocal_dev', config: { id: 'fake-my', dialect: 'mysql', host: '127.0.0.1', port: 33069, user: 'dblocal', password: 'dblocal', database: 'dblocal_dev' } },
]

describe.skipIf(!enabled)('fake data on dev databases', () => {
  for (const target of targets) {
    describe(target.name, () => {
      let driver: Driver
      let snapshot: SchemaSnapshot
      const inserted: number[] = []

      beforeAll(async () => {
        driver = await createDriver(target.config)
        snapshot = await driver.introspect(target.schema)
      })
      afterAll(async () => {
        for (const chunk of batches(inserted)) {
          await driver.applyMutations(planMutations(snapshot, chunk.map((id) => ({ type: 'delete', table: 'orders', pk: { id } }))))
        }
        await driver.close()
      })

      it('inserts 1000 orders pointing only at existing users', async () => {
        faker.seed(7)
        const orders = snapshot.tables.find((t) => t.name === 'orders')!
        const pools: ParentPool[] = []
        for (const fk of fakeForeignKeys(orders)) {
          const read = await driver.readRows({
            dialect: snapshot.dialect,
            schema: target.schema,
            table: fk.refTable,
            primaryKey: ['id'],
            columns: ['id'],
            filter: null,
            sort: [{ column: 'id', direction: 'asc' }],
            limit: 500,
            offset: 0,
          })
          pools.push({ fk, keys: read.map((r) => [Number(r.id)]) })
        }
        const users = new Set(pools[0]!.keys.map((k) => k[0]))
        const { rows } = generateRows(faker, orders, defaultPlans(orders), 1000, pools)
        expect(rows).toHaveLength(1000)
        for (const chunk of batches(fakeOps('orders', rows))) {
          const results = await driver.applyMutations(planMutations(snapshot, chunk))
          for (const r of results) {
            const row = r.row as { id: number | string; user_id: number | string }
            inserted.push(Number(row.id))
            expect(users.has(Number(row.user_id))).toBe(true)
          }
        }
        expect(inserted).toHaveLength(1000)
      })
    })
  }
})
