import { describe, expect, test } from 'bun:test'
import { dayKey, formatDayLabel } from '@/state/message-format.ts'
import {
  layOutMessages,
  totalRows,
  type LayoutRow,
  type MessageLayout,
} from '@/state/message-layout.ts'
import { offsetToShowMessage, visibleRows } from '@/state/conversation-scroll.ts'
import { findUnreadAnchor } from '@/state/unread.ts'
import { reduce } from '@/state/reducer.ts'
import { initialState, type MessageEntity } from '@/state/types.ts'

/** A message at a local wall-clock time, so the tests hold in any timezone. */
function msg(id: string, y: number, mo: number, d: number, over: Partial<MessageEntity> = {}) {
  return {
    id,
    chatId: 'c1',
    accountId: 'a',
    senderId: 'x',
    senderName: 'Ada',
    text: id,
    timestamp: new Date(y, mo - 1, d, 12, 0).toISOString(),
    sortKey: id,
    isSender: false,
    isUnread: false,
    status: 'sent',
    ...over,
  } as MessageEntity
}

const dividerKinds = (layout: MessageLayout): LayoutRow[] =>
  layout.rows.filter((r) => r.kind === 'divider')

describe('day dividers', () => {
  test('one per change of day; none for the oldest message or a single-day chat', () => {
    const same = layOutMessages([msg('a', 2026, 8, 3), msg('b', 2026, 8, 3)], 40)
    expect(same.flatMap(dividerKinds)).toHaveLength(0)
    const two = layOutMessages([msg('a', 2026, 8, 3), msg('b', 2026, 8, 4)], 40)
    expect(dividerKinds(two[0]!)).toHaveLength(0)
    expect(dividerKinds(two[1]!)).toEqual([{ kind: 'divider', tone: 'date', day: '2026-08-04' }])
  })

  test('labels: Today, Yesterday, weekday date, with the year when not current', () => {
    const now = new Date(2026, 7, 4, 9, 0)
    expect(formatDayLabel('2026-08-04', now)).toBe('Today')
    expect(formatDayLabel('2026-08-03', now)).toBe('Yesterday')
    expect(formatDayLabel('2026-07-30', now)).toBe('Thu 30 Jul')
    expect(formatDayLabel('2025-12-31', now)).toContain('2025')
    expect(dayKey('garbage')).toBe('')
  })

  test('comfortable gives a blank row below a divider; compact does not', () => {
    const messages = [msg('a', 2026, 8, 3), msg('b', 2026, 8, 4)]
    const comfy = layOutMessages(messages, 40, { separator: true })
    const compact = layOutMessages(messages, 40, { separator: false })
    expect(comfy[1]!.rows.slice(0, 2).map((r) => r.kind)).toEqual(['divider', 'blank'])
    expect(compact[1]!.rows[0]?.kind).toBe('divider')
    expect(compact[1]!.rows[1]?.kind).toBe('header')
  })
})

describe('unread divider', () => {
  test('sits above the anchor, after any day divider', () => {
    const layouts = layOutMessages([msg('a', 2026, 8, 3), msg('b', 2026, 8, 4)], 40, {
      unreadAnchorId: 'b',
    })
    expect(dividerKinds(layouts[1]!)).toEqual([
      { kind: 'divider', tone: 'date', day: '2026-08-04' },
      { kind: 'divider', tone: 'unread' },
    ])
  })

  test('the caret row is the header, and scroll maths includes divider rows', () => {
    const layouts = layOutMessages([msg('a', 2026, 8, 3), msg('b', 2026, 8, 3)], 40, {
      unreadAnchorId: 'b',
    })
    const firsts = visibleRows(layouts, 50, 0).filter((v) => v.first)
    expect(firsts.map((v) => v.row.kind)).toEqual(['header', 'header'])
    const total = totalRows(layouts)
    // Showing b with a tiny viewport anchors its block (divider included) on screen.
    expect(offsetToShowMessage(layouts, 'b', total, 0)).toBe(0)
  })

  test('findUnreadAnchor: oldest unread inbound; asks for older pages while unbounded', () => {
    const win = (items: MessageEntity[], hasMoreOlder: boolean) => ({
      items,
      hasMoreOlder,
      olderCursor: null,
    })
    const read = msg('r', 2026, 8, 3)
    const u1 = msg('u1', 2026, 8, 3, { isUnread: true })
    const mine = msg('mine', 2026, 8, 3, { isSender: true, isUnread: true })
    expect(findUnreadAnchor(undefined)).toEqual({ anchorId: null, needsOlder: false })
    expect(findUnreadAnchor(win([read], true)).anchorId).toBeNull()
    expect(
      findUnreadAnchor(win([read, u1, msg('u2', 2026, 8, 3, { isUnread: true })], true))
    ).toEqual({
      anchorId: 'u1',
      needsOlder: false,
    })
    expect(findUnreadAnchor(win([u1], true))).toEqual({ anchorId: 'u1', needsOlder: true })
    expect(findUnreadAnchor(win([u1], false)).needsOlder).toBe(false)
    expect(findUnreadAnchor(win([mine], false)).anchorId).toBeNull()
  })

  test('unreadAnchor/set selects the anchor in the open chat; chat change clears it', () => {
    let s = reduce(initialState, { type: 'chat/selected', chatId: 'c1' })
    s = reduce(s, { type: 'focus/changed', focus: 'conversation' })
    s = reduce(s, { type: 'unreadAnchor/set', chatId: 'c1', messageId: 'u1' })
    expect(s.unreadAnchor).toBe('u1')
    expect(s.selectedMessageId).toBe('u1')
    expect(
      reduce(s, { type: 'unreadAnchor/set', chatId: 'other', messageId: 'x' }).unreadAnchor
    ).toBe('u1')
    expect(reduce(s, { type: 'chat/selected', chatId: 'c2' }).unreadAnchor).toBeNull()
  })
})
