import { describe, expect, test } from 'bun:test'
import { EMOJI_TABLE, searchEmoji } from '@/state/emoji-data.ts'
import { reduce } from '@/state/reducer.ts'
import { initialState } from '@/state/types.ts'

describe('searchEmoji', () => {
  test('table has no duplicates and every entry has a name', () => {
    const set = new Set(EMOJI_TABLE.map((e) => e.emoji))
    expect(set.size).toBe(EMOJI_TABLE.length)
    expect(EMOJI_TABLE.every((e) => e.name.length > 0)).toBe(true)
  })

  test('matches by name words, all words required', () => {
    expect(searchEmoji('skull').some((e) => e.emoji === '💀')).toBe(true)
    expect(searchEmoji('heart yellow').map((e) => e.emoji)).toEqual(['💛'])
    expect(searchEmoji(':fire:')[0]?.emoji).toBe('🔥')
  })

  test('empty query lists the table; no match is empty', () => {
    expect(searchEmoji('').length).toBeGreaterThan(10)
    expect(searchEmoji('zzzqqq')).toEqual([])
  })

  test('a typed or pasted emoji is offered first, even if unlisted', () => {
    expect(searchEmoji('🦥')[0]).toEqual({ emoji: '🦥', name: 'as typed' })
    expect(searchEmoji('💛').filter((e) => e.emoji === '💛')).toHaveLength(1)
  })
})

describe('emoji search reducer', () => {
  test('opening resets; typing resets the cursor; moves clamp', () => {
    let s = reduce(initialState, { type: 'overlay/opened', overlay: 'emojiSearch' })
    expect(s.emojiQuery).toBe('')
    s = reduce(s, { type: 'emojiSearch/moved', delta: 3 })
    expect(s.emojiResultCursor).toBe(3)
    s = reduce(s, { type: 'emojiSearch/queryChanged', query: 'heart' })
    expect(s.emojiResultCursor).toBe(0)
    s = reduce(s, { type: 'emojiSearch/moved', delta: -5 })
    expect(s.emojiResultCursor).toBe(0)
    s = reduce(s, { type: 'emojiSearch/moved', delta: 999 })
    expect(s.emojiResultCursor).toBe(searchEmoji('heart').length - 1)
  })
})

describe('full emoji set', () => {
  test('covers far more than the curated list, without skin-tone components', () => {
    expect(EMOJI_TABLE.length).toBeGreaterThan(1500)
    expect(EMOJI_TABLE.some((e) => e.emoji === '🏻')).toBe(false)
  })

  test('long-tail emojis are searchable by name', () => {
    expect(searchEmoji('sloth').some((e) => e.emoji === '🦥')).toBe(true)
    expect(searchEmoji('flag japan').length).toBeGreaterThan(0)
  })

  test('curated entries rank first', () => {
    expect(EMOJI_TABLE[0]?.emoji).toBe('😀')
  })
})
