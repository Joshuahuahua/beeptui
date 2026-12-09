import { describe, expect, test } from 'bun:test'
import {
  allMessageLinks,
  extractLinks,
  isLinkedAttachment,
  firstVideoLink,
  isVideoLink,
  markLinkRuns,
} from '@/state/links.ts'

describe('extractLinks', () => {
  test('finds http and https links, in order, deduplicated', () => {
    expect(
      extractLinks('see https://a.example/x and http://b.example then https://a.example/x')
    ).toEqual(['https://a.example/x', 'http://b.example'])
  })

  test('strips trailing sentence punctuation', () => {
    expect(extractLinks('go to https://a.example/x, or (https://b.example/y).')).toEqual([
      'https://a.example/x',
      'https://b.example/y',
    ])
  })

  test('keeps a balanced closing paren', () => {
    expect(extractLinks('https://en.example/wiki/Foo_(bar)')).toEqual([
      'https://en.example/wiki/Foo_(bar)',
    ])
  })

  test('ignores other schemes and plain text', () => {
    expect(extractLinks('ftp://x.example javascript:alert(1) file:///etc/passwd hello')).toEqual([])
    expect(extractLinks(undefined)).toEqual([])
  })

  test('reads hrefs out of HTML anchors', () => {
    expect(extractLinks('<a href="https://a.example/?q=1&amp;r=2">click here</a>')).toEqual([
      'https://a.example/?q=1&r=2',
    ])
  })

  test('refuses non-http hrefs', () => {
    expect(extractLinks('<a href="javascript:alert(1)">x</a>')).toEqual([])
  })
})

describe('markLinkRuns', () => {
  test('marks the link bold and adds the icon after it', () => {
    expect(markLinkRuns([{ text: 'see https://a.example/x, ok' }])).toEqual([
      { text: 'see ' },
      { text: 'https://a.example/x', link: true, bold: true },
      { text: ' 🔗' },
      { text: ', ok' },
    ])
  })

  test('leaves link-free runs alone', () => {
    expect(markLinkRuns([{ text: 'hello', italic: true }])).toEqual([
      { text: 'hello', italic: true },
    ])
  })
})

describe('video links', () => {
  test('recognises direct video URLs, ignoring the query', () => {
    expect(isVideoLink('https://cdn.example.com/a/clip.MOV?ex=1&hm=2')).toBe(true)
    expect(isVideoLink('https://cdn.example.com/a/clip.mp4')).toBe(true)
  })

  test('rejects pages, images and other schemes', () => {
    expect(isVideoLink('https://example.com/watch?v=abc')).toBe(false)
    expect(isVideoLink('https://example.com/a.png')).toBe(false)
    expect(isVideoLink('file:///tmp/a.mp4')).toBe(false)
    expect(isVideoLink('not a url')).toBe(false)
  })

  test('firstVideoLink picks the first video link in the text', () => {
    const text = 'see https://example.com/page and https://cdn.example.com/x.webm?z=1 ok'
    expect(firstVideoLink({ text })).toBe('https://cdn.example.com/x.webm?z=1')
    expect(firstVideoLink({ text: 'no links' })).toBeNull()
  })
})

describe('link-only attachments', () => {
  const att = { kind: 'image', id: 'https://cdn.example.com/a/b.mp4?x=1', fileName: 'b.mp4' }

  test('an attachment whose id is a web URL is linked, an mxc one is not', () => {
    expect(isLinkedAttachment(att)).toBe(true)
    expect(isLinkedAttachment({ id: 'mxc://beeper/abc' })).toBe(false)
  })

  test('its link counts as a link of the message, and a video link plays', () => {
    expect(allMessageLinks({ attachments: [att] })).toEqual([att.id])
    expect(firstVideoLink({ attachments: [att] })).toBe(att.id)
  })
})
