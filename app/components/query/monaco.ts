import type * as Monaco from 'monaco-editor'

/** Monaco is loaded once, on the client, the first time an editor needs it. */
let loading: Promise<typeof Monaco> | null = null

export function loadMonaco(): Promise<typeof Monaco> {
  loading ??= Promise.all([
    import('monaco-editor/editor/editor.main'),
    import('monaco-editor/editor/editor.worker?worker'),
    import('monaco-editor/language/json/json.worker?worker'),
  ]).then(([api, EditorWorker, JsonWorker]) => {
    ;(self as unknown as { MonacoEnvironment: object }).MonacoEnvironment = {
      getWorker: (_id: string, label: string) => (label === 'json' ? new JsonWorker.default() : new EditorWorker.default()),
    }
    return api as unknown as typeof Monaco
  })
  return loading
}

/** Any CSS colour as `#rrggbb`: Monaco themes only take hex, the tokens may be oklch. */
function hex(token: string, fallback: string): string {
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(token).trim()
    if (!raw) return fallback
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    if (!ctx) return fallback
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = raw
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
    return `#${[r, g, b].map((v) => (v ?? 0).toString(16).padStart(2, '0')).join('')}`
  } catch {
    return fallback
  }
}

/** Defines (again) the `dblocal` theme from the CSS tokens and returns its name. */
export function monacoTheme(m: typeof Monaco): string {
  const dark = document.documentElement.dataset.theme !== 'light' &&
    (document.documentElement.dataset.theme === 'dark' || matchMedia('(prefers-color-scheme: dark)').matches)
  const bg = hex('--bg', dark ? '#09090b' : '#ffffff')
  const fg = hex('--fg', dark ? '#fafafa' : '#18181b')
  const muted = hex('--fg-subtle', '#71717a')
  const accent = hex('--accent', '#6d5ce8')
  const border = hex('--border', '#3f3f46')
  const surface = hex('--surface', bg)
  m.editor.defineTheme('dblocal', {
    base: dark ? 'vs-dark' : 'vs',
    inherit: true,
    rules: [
      { token: 'keyword', foreground: accent.slice(1) },
      { token: 'comment', foreground: muted.slice(1), fontStyle: 'italic' },
      { token: 'string', foreground: hex('--type-string', '#16a34a').slice(1) },
      { token: 'string.value.json', foreground: hex('--type-string', '#16a34a').slice(1) },
      { token: 'string.key.json', foreground: accent.slice(1) },
      { token: 'number', foreground: hex('--type-number', '#d97706').slice(1) },
      { token: 'keyword.json', foreground: hex('--type-boolean', '#7c3aed').slice(1) },
    ],
    colors: {
      'editor.background': bg,
      'editor.foreground': fg,
      'editorLineNumber.foreground': muted,
      'editorLineNumber.activeForeground': fg,
      'editor.lineHighlightBackground': surface,
      'editorWidget.background': surface,
      'editorSuggestWidget.background': surface,
      'editorSuggestWidget.border': border,
      'editor.selectionBackground': `${accent}55`,
      'editorCursor.foreground': accent,
    },
  })
  return 'dblocal'
}

/** Re-applies the theme whenever the app switches light / dark. Returns the disconnect function. */
export function followTheme(m: typeof Monaco): () => void {
  const observer = new MutationObserver(() => m.editor.setTheme(monacoTheme(m)))
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] })
  return () => observer.disconnect()
}
