import { describe, expect, test } from 'bun:test'
import type { MessageSummary } from '@/beeper/types.ts'
import { describeMessage, reactorNames, wrapRows } from '@/state/message-info.ts'

const base: MessageSummary = {
  id: 'm1',
  chatId: 'c1',
  accountId: 'a',
  senderId: 'u1',
  timestamp: '2026-07-30T09:05:12.000Z',
  sortKey: '1',
  isSender: false,
  isUnread: false,
}

describe('describeMessage', () => {
  test('falls back to You / the sender id when there is no name', () => {
    expect(describeMessage({ ...base, isSender: true }).sender).toBe('You')
    expect(describeMessage(base).sender).toBe('u1')
    expect(describeMessage({ ...base, senderName: 'Ada' }).sender).toBe('Ada')
  })

  test('collects text, links, reactions and the single attachment', () => {
    const info = describeMessage({
      ...base,
      text: 'see https://a.example/x and https://b.example',
      isEdited: true,
      reactions: [
        { key: '👍', count: 2, isEmoji: true },
        { key: '❤️', count: 1, isEmoji: true },
      ],
      attachments: [{ kind: 'video', fileName: 'v.mp4', id: 'mxc://v', fileSize: 2048 }],
    })
    expect(info.links).toEqual(['https://a.example/x', 'https://b.example'])
    expect(info.reactions).toEqual([
      { key: '👍', count: 2, names: [] },
      { key: '❤️', count: 1, names: [] },
    ])
    expect(info.edited).toBe(true)
    expect(info.attachment?.label).toContain('v.mp4')
  })

  test('has no attachment, links or reactions when the message has none', () => {
    const info = describeMessage({ ...base, text: 'hi' })
    expect(info.attachment).toBeNull()
    expect(info.links).toEqual([])
    expect(info.reactions).toEqual([])
  })
})

describe('wrapRows', () => {
  test('wraps on words and keeps paragraph breaks', () => {
    expect(wrapRows('aaa bbb ccc\nd', 7, 10)).toEqual(['aaa bbb', 'ccc', 'd'])
  })
  test('hard-breaks a word longer than the width', () => {
    expect(wrapRows('abcdefgh', 3, 10)).toEqual(['abc', 'def', 'gh'])
  })
  test('truncates with an ellipsis past maxRows', () => {
    expect(wrapRows('a b c d', 1, 2)).toEqual(['a', '…'])
  })
})

describe('reactions with names', () => {
  test('resolves participants from loaded senders, falling back to Someone', () => {
    const names = reactorNames([
      { ...base, senderId: 'u1', senderName: 'Ada' },
      { ...base, id: 'm2', senderId: 'me', isSender: true },
    ])
    const info = describeMessage(
      {
        ...base,
        reactions: [{ key: '👍', count: 3, isEmoji: true, participantIds: ['u1', 'me', 'zz'] }],
      },
      names
    )
    expect(info.reactions[0]?.names).toEqual(['Ada', 'You', 'Someone'])
  })
})
