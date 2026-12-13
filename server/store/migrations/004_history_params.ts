import type { Kysely } from 'kysely'

/** The values bound to `:name` parameters when a statement ran (JSON object), null without parameters. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('query_history').addColumn('params', 'text').execute()
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('query_history').dropColumn('params').execute()
}
