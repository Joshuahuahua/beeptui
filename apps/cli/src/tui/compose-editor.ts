/**
 * Pure text-editing logic for the compose box. Kept out of the component (and
 * out of OpenTUI's `<textarea>`, whose internal state is opaque to tests) so
 * every keystroke transition is deterministic and unit-testable.
 *
 * `cursor` is a character index in `[0, text.length]`.
 */

export interface EditorKey {
  name: string
  shift?: boolean
  ctrl?: boolean
  meta?: boolean
  /** Raw character(s) for the key, if any. */
  sequence?: string
}

export type ComposeAction =
  | { type: 'edit'; text: string; cursor: number }
  | { type: 'send' }
  | { type: 'blur' }
  | { type: 'none' }

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** Start index of the grapheme cluster ending at `cursor` (so emoji aren't split). */
function prevBoundary(text: string, cursor: number): number {
  let start = 0
  for (const { index } of segmenter.segment(text)) {
    if (index >= cursor) break
    start = index
  }
  return start
}

/** End index of the grapheme cluster starting at `cursor`. */
function nextBoundary(text: string, cursor: number): number {
  for (const { index, segment } of segmenter.segment(text)) {
    if (index + segment.length > cursor) return index + segment.length
  }
  return text.length
}

function insert(text: string, cursor: number, chunk: string): ComposeAction {
  const next = text.slice(0, cursor) + chunk + text.slice(cursor)
  return { type: 'edit', text: next, cursor: cursor + chunk.length }
}

/** The printable character a key produces, or null for non-text keys. */
function printableChar(key: EditorKey): string | null {
  if (key.ctrl === true || key.meta === true) return null
  if (key.name === 'space') return ' '
  const seq = key.sequence
  if (seq !== undefined && seq.length === 1 && seq >= ' ' && seq !== '') return seq
  return null
}

/**
 * Apply a keypress to the editor state. Enter sends; Shift+Enter inserts a
 * newline; Esc/Tab blur; Backspace/arrows/Home/End edit; printable keys insert.
 * Sending is only ever the result of an explicit Enter here (invariant 5).
 */
export function applyComposeKey(text: string, cursor: number, key: EditorKey): ComposeAction {
  const clampedCursor = Math.min(Math.max(0, cursor), text.length)

  switch (key.name) {
    case 'return':
    case 'enter':
      return key.shift === true || key.meta === true
        ? insert(text, clampedCursor, '\n')
        : { type: 'send' }
    case 'escape':
    case 'tab':
      return { type: 'blur' }
    case 'backspace':
      if (clampedCursor === 0) return { type: 'none' }
      {
        const start = prevBoundary(text, clampedCursor)
        return {
          type: 'edit',
          text: text.slice(0, start) + text.slice(clampedCursor),
          cursor: start,
        }
      }
    case 'left':
      return { type: 'edit', text, cursor: prevBoundary(text, clampedCursor) }
    case 'right':
      return { type: 'edit', text, cursor: nextBoundary(text, clampedCursor) }
    case 'home':
      return { type: 'edit', text, cursor: 0 }
    case 'end':
      return { type: 'edit', text, cursor: text.length }
    default: {
      const char = printableChar(key)
      return char === null ? { type: 'none' } : insert(text, clampedCursor, char)
    }
  }
}
