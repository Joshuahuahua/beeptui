/**
 * Pure viewport math for the chat list.
 * Like the conversation, the list is a computed window rather than a `scrollbox`, so it is
 * deterministic and testable (see `conversation-scroll.ts` and `docs/LEARNINGS.md`).
 * The window follows the selected row, so it needs no scroll state of its own.
 */

/** Rows the chat pane loses to chrome: its border (2), padding (2 per pad row) and the status bar. */
export function inboxCapacity(height: number, pad: number): number {
  return Math.max(1, height - 1 - 2 - 2 * pad)
}

/** The `[start, end)` slice of rows to draw, keeping `selectedIndex` in view (roughly centred). */
export function inboxWindow(
  rowCount: number,
  selectedIndex: number,
  capacity: number
): { start: number; end: number } {
  const cap = Math.max(1, capacity)
  if (rowCount <= cap) return { start: 0, end: rowCount }
  const selected = Math.min(Math.max(0, selectedIndex), rowCount - 1)
  const start = Math.min(Math.max(0, selected - Math.floor(cap / 2)), rowCount - cap)
  return { start, end: start + cap }
}
