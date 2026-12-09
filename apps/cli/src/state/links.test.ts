import { describe, expect, test } from 'bun:test'
import { extractLinks, markLinkRuns } from '@/state/links.ts'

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
