import type { AttachmentSummary, MessageSummary } from '@/beeper/types.ts'
import { attachmentLabel } from '@/state/message-format.ts'
import { hasHtml, htmlToPlainText } from '@/state/message-html.ts'
import { messageLinks } from '@/state/links.ts'

/** One reaction in the popup: the glyph (or custom-emoji image) and the people behind it. */
export interface InfoReaction {
  key: string
  /** A custom emoji's image (`mxc://` URL); the glyph is a fallback until it loads. */
  imgURL?: string
  count: number
  names: string[]
}

/** Participant id → display name, learned from the loaded messages (`You` for our own).
 *  Reactors who never sent a loaded message are not in it. */
export function reactorNames(messages: readonly MessageSummary[]): Record<string, string> {
  const names: Record<string, string> = {}
  for (const m of messages) {
    if (m.isSender) names[m.senderId] = 'You'
    else if (m.senderName !== undefined && names[m.senderId] === undefined) {
      names[m.senderId] = m.senderName
    }
  }
  return names
}

/** Everything the message-info popup (`K`) shows, derived from one message. */
export interface MessageInfo {
  sender: string
  /** Full local date and time, e.g. `2026-07-30 09:05:12`; empty when the timestamp is unusable. */
  when: string
  text: string
  edited: boolean
  /** One entry per reaction key, with who reacted. */
  reactions: InfoReaction[]
  /** Beeper allows one attachment per message, so this is it (or null). */
  attachment: (AttachmentSummary & { label: string }) | null
  links: string[]
}

const pad = (n: number) => String(n).padStart(2, '0')

/** `YYYY-MM-DD HH:MM:SS` in the user's local timezone; empty if unparseable. */
export function formatFullTime(timestamp: string): string {
  const d = new Date(timestamp)
  if (Number.isNaN(d.getTime())) return ''
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  )
}

export function describeMessage(
  message: MessageSummary,
  names: Readonly<Record<string, string>> = {}
): MessageInfo {
  const first = message.attachments?.[0]
  return {
    sender: message.senderName ?? (message.isSender ? 'You' : message.senderId),
    when: formatFullTime(message.timestamp),
    // Plain text keeps its own line breaks; the HTML path would fold them into spaces.
    text: (hasHtml(message.text ?? '')
      ? htmlToPlainText(message.text ?? '')
      : (message.text ?? '')
    ).trim(),
    edited: message.isEdited === true,
    reactions: (message.reactions ?? []).map((r) => ({
      key: r.key,
      ...(r.imgURL !== undefined ? { imgURL: r.imgURL } : {}),
      count: r.count,
      names: (r.participantIds ?? []).map((id) => names[id] ?? 'Someone'),
    })),
    attachment: first === undefined ? null : { ...first, label: attachmentLabel(first) },
    links: messageLinks(message),
  }
}

/** Word-wrap `text` to `width` columns (hard-breaking over-long words), keeping paragraph
 *  breaks. Returns at most `maxRows` rows; the last ends in `…` when text was cut. */
export function wrapRows(text: string, width: number, maxRows: number): string[] {
  const w = Math.max(1, width)
  const rows: string[] = []
  for (const paragraph of text.split('\n')) {
    let line = ''
    for (let word of paragraph.split(/\s+/).filter((s) => s.length > 0)) {
      while (word.length > w) {
        if (line !== '') {
          rows.push(line)
          line = ''
        }
        rows.push(word.slice(0, w))
        word = word.slice(w)
      }
      if (line === '') line = word
      else if (line.length + 1 + word.length <= w) line += ` ${word}`
      else {
        rows.push(line)
        line = word
      }
    }
    rows.push(line)
  }
  if (rows.length <= maxRows) return rows
  const kept = rows.slice(0, Math.max(1, maxRows))
  const last = kept[kept.length - 1] ?? ''
  kept[kept.length - 1] = `${last.slice(0, Math.max(0, w - 1))}…`
  return kept
}
