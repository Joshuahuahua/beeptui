import type { ChatMessages } from '@/state/types.ts'

/**
 * Where the Unread divider goes for a chat you have just opened: the oldest
 * loaded message that is unread and not yours. `needsOlder` is true while that
 * message is the oldest one loaded and the server has more history, because the
 * real first unread message may lie further back (a chat showing "26 unread"
 * needs more than one page). Pure; `items` are oldest-first as held in state.
 */
export function findUnreadAnchor(window: ChatMessages | undefined): {
  anchorId: string | null
  needsOlder: boolean
} {
  if (window === undefined) return { anchorId: null, needsOlder: false }
  const index = window.items.findIndex((m) => m.isUnread && !m.isSender)
  const anchor = window.items[index]
  if (anchor === undefined) return { anchorId: null, needsOlder: false }
  return { anchorId: anchor.id, needsOlder: index === 0 && window.hasMoreOlder }
}
