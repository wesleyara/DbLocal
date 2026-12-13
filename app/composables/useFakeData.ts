import type { SchemaTable } from '#shared/types/db'
import { editableKey } from '#shared/editable'

/** Which table the "Generate data" dialog is open for (one dialog, mounted by the layout). */
export function useFakeData() {
  const target = useState<string | null>('fake-data-target', () => null)
  return {
    target,
    open: (table: string) => (target.value = table),
    close: () => (target.value = null),
  }
}

/** Fake data is offered on editable tables of connections that are neither prod nor read-only. */
export function canFakeData(
  table: SchemaTable | null | undefined,
  connection: { environment?: string; readonly?: boolean; readonlyGlobal?: boolean } | null | undefined,
): boolean {
  return !!table && !!connection && connection.environment !== 'prod' && !connection.readonly && !connection.readonlyGlobal && editableKey(table) !== null
}
