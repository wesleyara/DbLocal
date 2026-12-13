import { z } from 'zod'
import { MAX_QUERY_LIMIT, MAX_QUERY_SQL_LENGTH, MAX_QUERY_TIMEOUT_MS } from '../types/query'

/** Values of `:name` placeholders: text, numbers, booleans or NULL. */
export const paramsSchema = z
  .record(
    z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
    z.union([z.string().max(MAX_QUERY_SQL_LENGTH), z.number(), z.boolean(), z.null()]),
  )
  .refine((v) => Object.keys(v).length <= 200, 'At most 200 parameters')

/** Body of `POST /api/c/:id/query`. */
export const queryRequestSchema = z.object({
  sql: z.string().min(1).max(MAX_QUERY_SQL_LENGTH),
  schema: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(MAX_QUERY_LIMIT).optional(),
  timeoutMs: z.number().int().min(100).max(MAX_QUERY_TIMEOUT_MS).optional(),
  queryId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
  confirmWrites: z.boolean().optional(),
  params: paramsSchema.optional(),
})
