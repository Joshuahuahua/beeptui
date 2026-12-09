import type { MessageSummary } from '@/beeper/types.ts'
import { decodeEntities, type StyledRun, hasHtml, htmlToPlainText } from '@/state/message-html.ts'

/** Candidate URLs: http(s) only, up to whitespace or characters that never end a link. */
const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi

/** Trailing punctuation that is almost always sentence structure, not part of the link. */
const TRAILING = /[.,;:!?'")\]}>]+$/

/** A raw URL match with sentence punctuation removed, or null when it isn't a real http(s) URL. */
function trimLink(candidate: string): string | null {
  let url = candidate
  // Keep a closing paren when the link itself opens one (wikipedia-style).
  while (TRAILING.test(url)) {
    const last = url[url.length - 1]
    if (last === ')' && (url.match(/\(/g)?.length ?? 0) >= (url.match(/\)/g)?.length ?? 0)) break
    url = url.slice(0, -1)
  }
  try {
    return new URL(url).hostname === '' ? null : url
  } catch {
    return null
  }
}

/** Marker shown after a link in the conversation. */
export const LINK_MARKER = ' 🔗'

/**
 * Mark each http(s) link in already-styled runs as a link (bold + accent colour at render time)
 * and append the link icon after it.
 */
export function markLinkRuns(runs: readonly StyledRun[]): StyledRun[] {
  const out: StyledRun[] = []
  for (const run of runs) {
    let cursor = 0
    for (const match of run.text.matchAll(URL_PATTERN)) {
      const url = trimLink(match[0])
      if (url === null) continue
      const start = match.index
      if (start > cursor) out.push({ ...run, text: run.text.slice(cursor, start) })
      out.push({ ...run, text: url, link: true, bold: true })
      out.push({ ...run, text: LINK_MARKER })
      cursor = start + url.length
    }
    if (cursor < run.text.length) out.push({ ...run, text: run.text.slice(cursor) })
  }
  return out
}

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
    const url = trimLink(candidate)
    if (url !== null) seen.add(url)
  }
  return [...seen]
}

export function messageLinks(message: Pick<MessageSummary, 'text'> | null | undefined): string[] {
  return extractLinks(message?.text)
}

const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv'])

/** Whether a link points straight at a video file, judged by the path's extension (the query is
 *  ignored). Only http(s) links count. Nothing is fetched to decide this. */
export function isVideoLink(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    const dot = parsed.pathname.lastIndexOf('.')
    return dot !== -1 && VIDEO_EXTENSIONS.has(parsed.pathname.slice(dot).toLowerCase())
  } catch {
    return false
  }
}

const isHttp = (value: string | undefined): value is string =>
  value !== undefined && /^https?:\/\//i.test(value)

/** An attachment whose id is itself a web URL (an embed the bridge could not store). Beeper has
 *  nothing to download for it, and fetching it ourselves would go to a host that is not Beeper. */
export function isLinkedAttachment(attachment: { id?: string | undefined }): attachment is {
  id: string
} {
  return isHttp(attachment.id)
}

interface LinkSource {
  text?: string | undefined
  attachments?: readonly { id?: string | undefined; fileName?: string | undefined }[] | undefined
}

/** Every web link a message carries: in its text, and on attachments that are only links. */
export function allMessageLinks(message: LinkSource | null | undefined): string[] {
  const found = extractLinks(message?.text)
  for (const a of message?.attachments ?? []) {
    for (const candidate of [a.id, a.fileName]) {
      if (isHttp(candidate) && !found.includes(candidate)) found.push(candidate)
    }
  }
  return found
}

/** The first link in the message that points at a video file, or null. */
export function firstVideoLink(message: LinkSource | null | undefined): string | null {
  return allMessageLinks(message).find(isVideoLink) ?? null
}
