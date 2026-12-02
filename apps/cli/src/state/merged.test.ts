import { describe, expect, test } from 'bun:test'
import { reduce } from '@/state/reducer.ts'
import { initialState, type AppState } from '@/state/types.ts'
import {
  platformResolver,
  selectInboxRows,
  selectNetworkRail,
  selectSendTarget,
} from '@/state/selectors.ts'
import { layOutMessages } from '@/state/message-layout.ts'
import { mapChat, MERGED_NETWORK } from '@/beeper/types.ts'
import type { ChatSummary } from '@/beeper/types.ts'

const merged: ChatSummary = {
  id: 'm1',
  accountId: 'matrix',
  network: MERGED_NETWORK,
  title: 'Pat',
  type: 'single',
  unreadCount: 1,
  isArchived: false,
  isMuted: false,
  mergedChatIds: ['a', 'b'],
}
const plain: ChatSummary = { ...merged, id: 'p1', network: 'Beeper', title: 'Bot' }
delete plain.mergedChatIds

function loaded(): AppState {
  let s = reduce(initialState, { type: 'chats/loaded', chats: [merged, plain] })
  s = reduce(s, {
    type: 'accounts/loaded',
    accounts: [
      {
        id: 'matrix',
        network: 'Beeper',
        bridgeType: 'matrix',
        provider: 'local',
        displayName: 'x',
      },
    ],
  })
  return s
}

describe('merged chats', () => {
  test('mapChat flags merged chats and relabels the network', () => {
    const c = mapChat({
      id: 'm',
      accountID: 'matrix',
      network: 'Beeper',
      type: 'single',
      title: 't',
      unreadCount: 0,
      participants: { items: [], hasMore: false, total: 0 },
      merge: { chatIDs: ['a', 'b'] },
    } as never)
    expect(c.network).toBe(MERGED_NETWORK)
    expect(c.mergedChatIds).toEqual(['a', 'b'])
  })

  test('rail gets a Merged scope that only lists merged chats', () => {
    let s = loaded()
    expect(selectNetworkRail(s).map((e) => e.id)).toEqual([
      'all',
      'merged',
      'matrix',
      'archived',
      'settings',
    ])
    s = reduce(s, { type: 'filter/scopeSelected', scope: 'merged' })
    expect(selectInboxRows(s).map((r) => r.id)).toEqual(['m1'])
    s = reduce(s, { type: 'filter/scopeSelected', scope: 'matrix' })
    expect(selectInboxRows(s).map((r) => r.id)).toEqual(['p1'])
  })

  test('Tab cycles the send target and wraps', () => {
    let s = loaded()
    expect(selectSendTarget(s, 'm1')).toBeNull()
    s = reduce(s, {
      type: 'merge/sourcesLoaded',
      chatId: 'm1',
      sources: [
        { chatId: 'a', network: 'Instagram' },
        { chatId: 'b', network: 'Discord' },
      ],
    })
    expect(selectSendTarget(s, 'm1')?.network).toBe('Instagram')
    s = reduce(s, { type: 'merge/targetCycled', chatId: 'm1' })
    expect(selectSendTarget(s, 'm1')?.chatId).toBe('b')
    s = reduce(s, { type: 'merge/targetCycled', chatId: 'm1' })
    expect(selectSendTarget(s, 'm1')?.chatId).toBe('a')
  })

  test('defaults to the platform of the latest message, until you Tab', () => {
    const sent = (id: string, chatId: string, accountId: string, isSender: boolean) => ({
      id,
      chatId,
      accountId,
      senderId: 'x',
      timestamp: `2026-07-30T09:0${id}:00.000Z`,
      sortKey: id,
      isSender,
      isUnread: false,
    })
    let s = reduce(loaded(), {
      type: 'messages/loaded',
      chatId: 'm1',
      page: 'initial',
      messages: [
        sent('1', 'a', 'acc-a', true),
        sent('2', 'b', 'acc-b', true),
        sent('3', 'a', 'acc-a', false),
      ],
    })
    s = reduce(s, {
      type: 'merge/sourcesLoaded',
      chatId: 'm1',
      sources: [
        { chatId: 'a', network: 'Instagram', accountId: 'acc-a' },
        { chatId: 'b', network: 'Facebook', accountId: 'acc-b' },
      ],
    })
    // The latest message (3) is an incoming one on Instagram.
    expect(selectSendTarget(s, 'm1')?.network).toBe('Instagram')
    s = reduce(s, { type: 'merge/targetCycled', chatId: 'm1' })
    expect(selectSendTarget(s, 'm1')?.network).toBe('Facebook')
  })

  test('replying to a message switches the send target to its platform', () => {
    const msg = (id: string, chatId: string, accountId: string) => ({
      id,
      chatId,
      accountId,
      senderId: 's',
      senderName: 'Pat',
      text: id,
      timestamp: `2026-07-30T09:0${id}:00.000Z`,
      sortKey: id,
      isSender: false,
      isUnread: false,
    })
    let s = reduce(loaded(), {
      type: 'messages/loaded',
      chatId: 'm1',
      page: 'initial',
      messages: [msg('1', 'b', 'acc-b'), msg('2', 'a', 'acc-a')],
    })
    s = reduce(s, {
      type: 'merge/sourcesLoaded',
      chatId: 'm1',
      sources: [
        { chatId: 'a', network: 'Instagram', accountId: 'acc-a' },
        { chatId: 'b', network: 'Facebook', accountId: 'acc-b' },
      ],
    })
    s = reduce(s, { type: 'chat/selected', chatId: 'm1' })
    expect(selectSendTarget(s, 'm1')?.network).toBe('Instagram')
    s = reduce(s, { type: 'reply/started', messageId: '1' })
    expect(selectSendTarget(s, 'm1')?.network).toBe('Facebook')
    s = reduce(s, { type: 'reply/started', messageId: '2' })
    expect(selectSendTarget(s, 'm1')?.network).toBe('Instagram')
  })

  describe('reply platform switching', () => {
    const msg = (id: string, chatId: string, accountId: string) => ({
      id,
      chatId,
      accountId,
      senderId: 's',
      senderName: 'Pat',
      text: id,
      timestamp: `2026-07-30T09:0${id}:00.000Z`,
      sortKey: id,
      isSender: false,
      isUnread: false,
    })
    function open(): AppState {
      let s = reduce(loaded(), {
        type: 'messages/loaded',
        chatId: 'm1',
        page: 'initial',
        messages: [msg('1', 'b', 'acc-b'), msg('2', 'a', 'acc-a')],
      })
      s = reduce(s, {
        type: 'merge/sourcesLoaded',
        chatId: 'm1',
        sources: [
          { chatId: 'a', network: 'Instagram', accountId: 'acc-a' },
          { chatId: 'b', network: 'Facebook', accountId: 'acc-b' },
        ],
      })
      return reduce(s, { type: 'chat/selected', chatId: 'm1' })
    }
    const net = (s: AppState) => selectSendTarget(s, 'm1')?.network

    test('cancelling a reply returns to the latest-message platform', () => {
      let s = reduce(open(), { type: 'reply/started', messageId: '1' })
      expect(net(s)).toBe('Facebook')
      s = reduce(s, { type: 'reply/cancelled' })
      expect(net(s)).toBe('Instagram')
      expect(s.sendTargets['m1']).toBeUndefined()
    })

    test('cancelling restores an explicit Tab choice', () => {
      let s = reduce(open(), { type: 'merge/targetCycled', chatId: 'm1' })
      expect(net(s)).toBe('Facebook')
      s = reduce(s, { type: 'reply/started', messageId: '2' })
      expect(net(s)).toBe('Instagram')
      s = reduce(s, { type: 'reply/cancelled' })
      expect(net(s)).toBe('Facebook')
    })

    test('moving the reply between messages still restores the original', () => {
      let s = reduce(open(), { type: 'reply/started', messageId: '1' })
      s = reduce(s, { type: 'reply/started', messageId: '2' })
      s = reduce(s, { type: 'reply/started', messageId: '1' })
      s = reduce(s, { type: 'reply/cancelled' })
      expect(net(s)).toBe('Instagram')
    })

    test('sending the reply keeps the replied-to platform', () => {
      let s = reduce(open(), { type: 'reply/started', messageId: '1' })
      s = reduce(s, {
        type: 'send/requested',
        chatId: 'm1',
        targetChatId: 'b',
        clientId: 'c1',
        text: 'hi',
        timestamp: '2026-07-30T09:09:00.000Z',
        replyToId: '1',
      })
      expect(s.replyRestoreTarget).toBeNull()
      expect(net(s)).toBe('Facebook')
      // A later cancel has nothing to restore.
      s = reduce(s, { type: 'reply/cancelled' })
      expect(net(s)).toBe('Facebook')
    })

    test('starting an edit abandons the reply and restores the platform', () => {
      let s = reduce(open(), { type: 'reply/started', messageId: '1' })
      s = reduce(s, { type: 'edit/started', messageId: '2' })
      expect(net(s)).toBe('Instagram')
    })

    test('replying to a message from the already-selected platform changes nothing', () => {
      let s = reduce(open(), { type: 'reply/started', messageId: '2' })
      expect(net(s)).toBe('Instagram')
      s = reduce(s, { type: 'reply/cancelled' })
      expect(net(s)).toBe('Instagram')
    })

    test('replying in a non-merged chat leaves send targets alone', () => {
      let s = reduce(loaded(), { type: 'chat/selected', chatId: 'p1' })
      s = reduce(s, { type: 'reply/started', messageId: 'x' })
      expect(s.sendTargets).toEqual({})
      expect(s.replyRestoreTarget).toBeNull()
    })
  })

  test('a send keeps the chosen platform as the default afterwards', () => {
    let s = reduce(loaded(), {
      type: 'merge/sourcesLoaded',
      chatId: 'm1',
      sources: [
        { chatId: 'a', network: 'Instagram', accountId: 'acc-a' },
        { chatId: 'b', network: 'Facebook', accountId: 'acc-b' },
      ],
    })
    s = reduce(s, {
      type: 'send/requested',
      chatId: 'm1',
      targetChatId: 'b',
      clientId: 'c1',
      text: 'hi',
      timestamp: '2026-07-30T09:09:00.000Z',
    })
    const pending = s.messagesByChat['m1']?.items.find((m) => m.clientId === 'c1')
    expect(pending?.chatId).toBe('b')
    expect(pending?.accountId).toBe('acc-b')
    expect(selectSendTarget(s, 'm1')?.network).toBe('Facebook')
  })

  test('merged chat ranks by newest member activity and hides its members', () => {
    const memberA: ChatSummary = { ...plain, id: 'a', title: 'A', lastActivity: '2026-01-03' }
    const memberB: ChatSummary = { ...plain, id: 'b', title: 'B', lastActivity: '2026-01-01' }
    const other: ChatSummary = { ...plain, id: 'o', title: 'O', lastActivity: '2026-01-02' }
    const m: ChatSummary = { ...merged, lastActivity: '2025-12-01' }
    const s = reduce(initialState, { type: 'chats/loaded', chats: [other, memberB, m, memberA] })
    expect(s.chatOrder).toEqual(['m1', 'o'])
  })
})

describe('platform dividers', () => {
  test('a divider marks each change of platform between messages', () => {
    const at = (id: string, chatId: string) => ({
      id,
      chatId,
      accountId: `acc-${chatId}`,
      senderId: 'x',
      timestamp: `2026-07-30T09:0${id}:00.000Z`,
      sortKey: id,
      isSender: false,
      isUnread: false,
      status: 'sent' as const,
    })
    const platformOf = platformResolver([
      { chatId: 'a', network: 'Instagram', accountId: 'acc-a' },
      { chatId: 'b', network: 'Facebook', accountId: 'acc-b' },
    ])
    const layouts = layOutMessages([at('1', 'a'), at('2', 'a'), at('3', 'b')], 40, { platformOf })
    const labels = layouts.map((l) =>
      l.rows.flatMap((r) => (r.kind === 'divider' && r.tone === 'platform' ? [r.label] : []))
    )
    expect(labels).toEqual([[], [], ['Facebook']])
    expect(platformResolver([{ chatId: 'a', network: 'Instagram' }])).toBeUndefined()
  })
})
