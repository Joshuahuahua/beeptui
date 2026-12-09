import type { AttachmentSummary } from '@/beeper/types.ts'
import type { MessageEntity } from '@/state/types.ts'

/** `HH:MM` in the user's local timezone from an ISO timestamp; empty string if
 *  unparseable, so a missing/odd timestamp never renders `undefined` or `NaN`. */
export function formatTime(timestamp: string): string {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Is this attachment an image we could preview inline? Trusts an explicit
 *  `image` kind, or an `image/*` MIME type when the kind is coarser. */
export function isImageAttachment(attachment: AttachmentSummary): boolean {
  return attachment.kind === 'image' || (attachment.mimeType?.startsWith('image/') ?? false)
}

/** Is this attachment a video we can show a poster frame for and play? */
export function isVideoAttachment(attachment: AttachmentSummary): boolean {
  return attachment.kind === 'video' || (attachment.mimeType?.startsWith('video/') ?? false)
}

/** An animated GIF: the preview shows one frame, so `v` plays it instead. */
export function isGifAttachment(attachment: AttachmentSummary): boolean {
  return (
    attachment.mimeType === 'image/gif' ||
    (attachment.fileName?.toLowerCase().endsWith('.gif') ?? false)
  )
}

/** Compact human-readable byte size (e.g. `20 KB`, `1.4 MB`). */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let size = bytes / 1024
  let unit = 0
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024
    unit += 1
  }
  const rounded = size >= 10 ? Math.round(size) : Math.round(size * 10) / 10
  return `${rounded} ${units[unit]}`
}

export function attachmentLabel(attachment: AttachmentSummary): string {
  const name = attachment.fileName ? `${attachment.kind}: ${attachment.fileName}` : attachment.kind
  return attachment.fileSize !== undefined ? `${name} · ${formatSize(attachment.fileSize)}` : name
}

/** The trailing status glyph for a message (`⚠ failed`, `…`), or ''.
 *  Appended after the body by the message layout. */
export function messageStatusMarker(message: MessageEntity): string {
  if (message.status === 'failed') return ' ⚠ failed'
  if (message.status === 'pending') return ' …'
  return ''
}

/** The read-receipt glyph shown beside the header timestamp, or ''.
 *  Only on our own messages that a receipt reports as seen, or that `replied` marks as
 *  answered (some networks report no receipts, so a reply is the best signal). */
export function readReceiptMarker(message: MessageEntity, replied = false): string {
  return message.isSender && (message.isSeen === true || replied) ? readReceiptGlyph : ''
}

let readReceiptGlyph = '👀'

/** Override the read-receipt glyph (config `readReceipt`). */
export function setReadReceiptGlyph(glyph: string): void {
  readReceiptGlyph = glyph
}

/** Local calendar day of an ISO timestamp as `YYYY-MM-DD`, or '' if unparseable. */
export function dayKey(timestamp: string): string {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Divider label for a local day key: Today, Yesterday, or e.g. `Mon 3 Aug`
 *  (with the year when it is not the current one). `now` is injected so the
 *  label is testable and the layout itself never reads the clock. */
export function formatDayLabel(day: string, now: Date): string {
  const [y, m, d] = day.split('-').map(Number)
  if (y === undefined || m === undefined || d === undefined) return ''
  const date = new Date(y, m - 1, d)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.round((today.getTime() - date.getTime()) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  const label = date.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
  return y === now.getFullYear() ? label : `${label} ${y}`
}
