import type { MessageSummary } from '@/beeper/types.ts'
import { decodeEntities, hasHtml, htmlToPlainText } from '@/state/message-html.ts'

/** Candidate URLs: http(s) only, up to whitespace or characters that never end a link. */
const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi

/** Trailing punctuation that is almost always sentence structure, not part of the link. */
const TRAILING = /[.,;:!?'")\]}>]+$/

/**
 * Distinct http(s) links in a message's text, in order of appearance.
 * Only http and https are ever returned, so nothing else can reach the OS opener.
 */
export function extractLinks(text: string | undefined): string[] {
  if (text === undefined) return []
  const seen = new Set<string>()
  const candidates: string[] = []
  let plain = text
  if (hasHtml(text)) {
    // Anchor text can differ from the target, so read hrefs before the tags are stripped.
    for (const m of text.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["']/gi)) {
      candidates.push(decodeEntities(m[1] ?? ''))
    }
    plain = htmlToPlainText(text)
  }
  for (const match of plain.matchAll(URL_PATTERN)) candidates.push(match[0])
  for (const candidate of candidates) {
    if (!/^https?:\/\//i.test(candidate)) continue
    let url = candidate
    // Keep a closing paren when the link itself opens one (wikipedia-style).
    while (TRAILING.test(url)) {
      const last = url[url.length - 1]
      if (last === ')' && (url.match(/\(/g)?.length ?? 0) >= (url.match(/\)/g)?.length ?? 0)) break
      url = url.slice(0, -1)
    }
    try {
      const parsed = new URL(url)
      if (parsed.hostname === '') continue
    } catch {
      continue
    }
    seen.add(url)
  }
  return [...seen]
}

export function messageLinks(message: Pick<MessageSummary, 'text'> | null | undefined): string[] {
  return extractLinks(message?.text)
}
