/** Pure helpers of the JSON viewer: paths, error positions and the tree's child paging. */

export type JsonSegment = string | number

const IDENT = /^[A-Za-z_$][\w$]*$/

/** JSONPath of a node: `$`, `$.a.b[0]`, `$['a b']`. */
export function jsonPath(segments: readonly JsonSegment[]): string {
  let out = '$'
  for (const s of segments) {
    if (typeof s === 'number') out += `[${s}]`
    else if (IDENT.test(s)) out += `.${s}`
    else out += `['${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}']`
  }
  return out
}

/** 1-based line and column of an offset in `text`. */
export function positionAt(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, Math.max(0, Math.min(offset, text.length)))
  const lines = before.split('\n')
  return { line: lines.length, column: (lines[lines.length - 1]?.length ?? 0) + 1 }
}

/**
 * Where `JSON.parse` failed, from its message: V8 says `at position N` (and newer versions add
 * `(line L column C)`), Firefox says `at line L column C`. Null when the message has neither.
 */
export function jsonErrorPosition(text: string, message: string): { line: number; column: number } | null {
  const lc = /line (\d+) column (\d+)/i.exec(message)
  if (lc) return { line: Number(lc[1]), column: Number(lc[2]) }
  const pos = /position (\d+)/i.exec(message)
  if (pos) return positionAt(text, Number(pos[1]))
  if (/unexpected end/i.test(message)) return positionAt(text, text.length)
  return null
}

/**
 * Offset of the first syntax error in `text`, by a small recursive-descent scan. Used when the
 * engine's message has no position (V8 omits it for short inputs). -1 when the text is valid.
 */
export function jsonErrorOffset(text: string): number {
  let i = 0
  const ws = () => {
    while (i < text.length && ' \t\n\r'.includes(text[i]!)) i++
  }
  const fail = (): never => {
    throw i
  }
  const literal = (word: string) => {
    for (const ch of word) if (text[i++] !== ch) { i--; fail() }
  }
  const string = () => {
    i++ // opening quote
    while (i < text.length) {
      const ch = text[i]!
      if (ch === '"') { i++; return }
      if (ch === '\\') {
        i++
        const esc = text[i]
        if (esc === 'u') {
          for (let k = 1; k <= 4; k++) if (!/[0-9a-fA-F]/.test(text[i + k] ?? '')) { i += k; fail() }
          i += 5
        } else if (esc !== undefined && '"\\/bfnrt'.includes(esc)) i++
        else fail()
      } else if (ch < ' ') fail()
      else i++
    }
    fail()
  }
  const number = () => {
    const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i))
    if (!m || !m[0] || m[0] === '-') fail()
    i += m![0].length
  }
  const value = (): void => {
    ws()
    const ch = text[i]
    if (ch === '{') {
      i++
      ws()
      if (text[i] === '}') { i++; return }
      for (;;) {
        ws()
        if (text[i] !== '"') fail()
        string()
        ws()
        if (text[i] !== ':') fail()
        i++
        value()
        ws()
        if (text[i] === ',') { i++; continue }
        if (text[i] === '}') { i++; return }
        fail()
      }
    }
    if (ch === '[') {
      i++
      ws()
      if (text[i] === ']') { i++; return }
      for (;;) {
        value()
        ws()
        if (text[i] === ',') { i++; continue }
        if (text[i] === ']') { i++; return }
        fail()
      }
    }
    if (ch === '"') return string()
    if (ch === 't') return literal('true')
    if (ch === 'f') return literal('false')
    if (ch === 'n') return literal('null')
    if (ch === '-' || (ch !== undefined && ch >= '0' && ch <= '9')) return number()
    fail()
  }
  try {
    value()
    ws()
    if (i < text.length) fail()
    return -1
  } catch (at) {
    return typeof at === 'number' ? Math.min(at, text.length) : 0
  }
}

/** Parses JSON text; on failure says where. */
export function parseJson(text: string): { ok: true; value: unknown } | { ok: false; message: string; line: number | null; column: number | null } {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    let at = jsonErrorPosition(text, message)
    if (!at) {
      const offset = jsonErrorOffset(text)
      if (offset >= 0) at = positionAt(text, offset)
    }
    return { ok: false, message, line: at?.line ?? null, column: at?.column ?? null }
  }
}

/** The tree shows children in pages, so a node with thousands of items does not freeze the UI. */
export const TREE_PAGE = 200

/** Text of a value for "Copy value": strings as they are, the rest as JSON. */
export function copyTextOf(value: unknown, pretty = true): string {
  if (typeof value === 'string') return value
  if (value === undefined) return ''
  return pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value)
}
