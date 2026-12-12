/** One entry of `UiDropdownMenu` / `UiContextMenu`. */
export interface MenuItem {
  label: string
  icon?: string
  danger?: boolean
  separator?: boolean
  disabled?: boolean
  /** Shortcut hint shown on the right (`formatShortcut` output). */
  kbd?: string
  /** A checkable item: shows a tick when true; `onSelect` toggles it. */
  checked?: boolean
  /** A submenu (one level). The item itself has no `onSelect`. */
  children?: MenuItem[]
  /** Optional `data-*` hook for tests: rendered as `data-menu-item="<testId>"`. */
  testId?: string
  onSelect?: () => void
}

export const MENU_CONTENT =
  'ui-popup-scroll z-50 min-w-40 rounded-md border border-border bg-surface p-1 shadow-pop'
export const MENU_ITEM =
  'flex h-7 cursor-default items-center gap-2 rounded-sm px-2 text-sm outline-none data-[highlighted]:bg-surface-hover data-[disabled]:pointer-events-none data-[disabled]:opacity-50'

/** Joins menu groups with separators, skipping empty ones. */
export function joinGroups(groups: MenuItem[][]): MenuItem[] {
  const out: MenuItem[] = []
  for (const group of groups) {
    if (!group.length) continue
    if (out.length) out.push({ label: '', separator: true })
    out.push(...group)
  }
  return out
}
