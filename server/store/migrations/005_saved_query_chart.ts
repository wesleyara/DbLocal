import type { Kysely } from 'kysely'

/** The chart a saved query is shown as (JSON `ChartConfig`), null when it is shown as a grid. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('saved_queries').addColumn('chart', 'text').execute()
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('saved_queries').dropColumn('chart').execute()
}
