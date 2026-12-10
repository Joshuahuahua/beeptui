/**
 * Turns messages into the exact rows the conversation pane draws.
 *
 * Wrapping happens here rather than in the renderer because the reducer has to
 * predict how tall a message is — viewport-follow and the scroll window are
 * row-based, and a height it cannot compute without a terminal would put the
 * reducer and the view back out of sync (the bug this module exists to kill).
 *
 * Pure: no I/O, no rendering, testable without a terminal.
 */

import type { AttachmentSummary, MessageKind } from '@/beeper/types.ts'
import type { MessageEntity } from '@/state/types.ts'
import { isLinkedAttachment, markLinkRuns } from '@/state/links.ts'
import {
  attachmentLabel,
  dayKey,
  formatTime,
  isImageAttachment,
  isVideoAttachment,
  messageStatusMarker,
  readReceiptMarker,
} from '@/state/message-format.ts'
import {
  CUSTOM_EMOJI_FALLBACK,
  hasHtml,
  htmlToStyledLines,
  type StyledLine,
  type StyledRun,
} from '@/state/message-html.ts'
import { displayWidth, toGraphemes } from '@/state/text-width.ts'

/** One drawn row. `header` is always a single row — the view flexes the sender
 *  left and the time right within it, and clips rather than wrapping. */
export type LayoutRow =
  | {
      kind: 'header'
      sender: string
      senderId: string
      own: boolean
      time: string
      indent?: number
    }
  | { kind: 'body'; runs: StyledRun[]; indent?: number }
  | { kind: 'blank' }
  /** A day boundary (`day` is a local `YYYY-MM-DD`; the view words it) or the
   *  first-unread marker. Part of the following message's block. */
  | { kind: 'divider'; tone: 'date'; day: string }
  | { kind: 'divider'; tone: 'unread' }
  /** A merged chat's next message came from a different platform than the one before. */
  | { kind: 'divider'; tone: 'platform'; label: string }
  | {
      kind: 'image'
      /** Download id (`assets.download`) — a block only exists when it has one. */
      attachmentId: string
      /** The text placeholder this block replaces — drawn while pixels are
       *  pending and forever when decode/fetch fails (invariant 8). */
      placeholder: string
      /** Which row of the block this is, 0-based, and the block height. */
      slice: number
      of: number
      /** Sent by you: the view right-aligns the pixels under your own text. */
      own?: boolean
      /** A video: the block is a poster frame, not the attachment itself. */
      video?: boolean
    }

/**
 * Every image block is exactly this many rows. Fixed, not aspect-derived:
 * attachment metadata carries no dimensions, so a true height would need the
 * bytes first and force a re-layout (a scroll lurch) when they arrive. The
 * painter letterboxes the decoded image inside the block instead
 * (DECISIONS 2026-08-07).
 */
export const IMAGE_BLOCK_ROWS = 8

/** The attachments this message renders as inline image blocks: image-kind or video
 *  (as a poster frame) with a download id. Everything else stays a text placeholder. */
function imageBlockAttachments(message: MessageEntity): AttachmentSummary[] {
  return (message.attachments ?? []).filter(
    (a) =>
      (isImageAttachment(a) || isVideoAttachment(a)) && a.id !== undefined && !isLinkedAttachment(a)
  )
}

export interface MessageLayout {
  messageId: string
  rows: LayoutRow[]
}

export interface LayoutOptions {
  /** Blank row of relief between messages. Off for compact density. */
  separator?: boolean
  /** Draw the read receipt on this message. Defaults to true. */
  showReceipt?: boolean
  /** The message was answered by someone else later (counts as seen). */
  replied?: boolean
  /** The first message you had not read; an Unread divider goes above it. */
  unreadAnchorId?: string | null
  /** Names the platform a message came from, for a merged chat. A divider marks each
   *  change of platform; omitted for ordinary chats. */
  platformOf?: ((message: MessageEntity) => string | undefined) | undefined
  /** Right-align messages you sent, chat-app style. Defaults to false. */
  alignOwn?: boolean
}

/** Own messages wrap at this share of the width so they read as a right-hand block. */
const OWN_WIDTH_SHARE = 0.7

/** A grapheme carrying the style it inherited, so wrapping can cut anywhere
 *  without losing bold/italic/underline. */
interface Atom {
  g: string
  bold: boolean
  italic: boolean
  underline: boolean
  link: boolean
  emoji?: { url: string; name: string }
}

function toAtoms(runs: readonly StyledRun[]): Atom[] {
  const atoms: Atom[] = []
  for (const run of runs) {
    for (const g of toGraphemes(run.text)) {
      atoms.push({
        g,
        bold: run.bold === true,
        italic: run.italic === true,
        underline: run.underline === true,
        link: run.link === true,
        ...(run.emoji !== undefined ? { emoji: run.emoji } : {}),
      })
    }
  }
  return atoms
}

/** Re-group styled graphemes into the fewest runs, dropping false flags so the
 *  output matches what `htmlToStyledLines` produces for unstyled text. */
function toRuns(atoms: readonly Atom[]): StyledRun[] {
  const runs: StyledRun[] = []
  let last: Atom | null = null
  for (const atom of atoms) {
    const sameStyle =
      last !== null &&
      last.bold === atom.bold &&
      last.italic === atom.italic &&
      last.underline === atom.underline &&
      last.link === atom.link &&
      last.emoji === undefined &&
      atom.emoji === undefined
    const tail = runs[runs.length - 1]
    if (sameStyle && tail !== undefined) {
      tail.text += atom.g
    } else {
      runs.push({
        text: atom.g,
        ...(atom.bold ? { bold: true } : {}),
        ...(atom.italic ? { italic: true } : {}),
        ...(atom.underline ? { underline: true } : {}),
        ...(atom.link ? { link: true } : {}),
        ...(atom.emoji !== undefined ? { emoji: atom.emoji } : {}),
      })
    }
    last = atom
  }
  return runs
}

function atomsWidth(atoms: readonly Atom[]): number {
  let w = 0
  for (const atom of atoms) w += displayWidth(atom.g)
  return w
}

/**
 * Greedy word wrap over styled graphemes. Breaks at the last space that fits;
 * a word longer than the whole width is cut mid-word rather than overflowing.
 * A non-positive width degenerates to a single unwrapped line — the caller is
 * mid-resize and a loop here would hang the render.
 */
function wrapAtoms(atoms: readonly Atom[], width: number): Atom[][] {
  if (width <= 0 || atoms.length === 0) return [[...atoms]]
  const lines: Atom[][] = []
  let cur: Atom[] = []
  let curWidth = 0

  for (const atom of atoms) {
    const w = displayWidth(atom.g)
    if (curWidth + w > width && cur.length > 0) {
      let breakAt = -1
      for (let i = cur.length - 1; i > 0; i -= 1) {
        if (cur[i]?.g === ' ') {
          breakAt = i
          break
        }
      }
      if (breakAt > 0) {
        lines.push(cur.slice(0, breakAt))
        cur = cur.slice(breakAt + 1) // the space itself is consumed by the break
      } else {
        lines.push(cur)
        cur = []
      }
      curWidth = atomsWidth(cur)
    }
    // A continuation row never starts with the whitespace that pushed it over;
    // leading space on the *first* row is real indentation and is kept.
    if (atom.g === ' ' && cur.length === 0 && lines.length > 0) continue
    cur.push(atom)
    curWidth += w
  }
  if (cur.length > 0) lines.push(cur)
  return lines.length > 0 ? lines : [[]]
}

/** What to call a media message that arrived with no attachment metadata at
 *  all. Beeper's list endpoint returns IMAGE/VIDEO messages carrying neither
 *  text nor an `attachments` array, and rendered from those two alone they came
 *  out as an empty line — the reply marker and read receipt with nothing between
 *  them. Naming the kind is the least we can honestly say (invariant 8). */
const MEDIA_PLACEHOLDER: Partial<Record<MessageKind, string>> = {
  IMAGE: '[image]',
  VIDEO: '[video]',
  VOICE: '[voice message]',
  AUDIO: '[audio]',
  FILE: '[file]',
  STICKER: '[sticker]',
  LOCATION: '[location]',
}

/** Attachment placeholders and the edited marker — the decorations that read as
 *  part of the body. Delivery status trails; reactions get their own row below. */
function bodyDecorations(message: MessageEntity, hasText: boolean): string {
  const blocks = new Set(imageBlockAttachments(message))
  const labelled = (message.attachments ?? [])
    .filter((a) => !blocks.has(a))
    .map((a) => `[${attachmentLabel(a)}]`)
  // Only a fallback: real attachment metadata, real text, and an image block
  // all win over the bare media-kind label.
  const placeholder =
    labelled.length === 0 && !hasText && blocks.size === 0 && message.kind !== undefined
      ? MEDIA_PLACEHOLDER[message.kind]
      : undefined
  let out = (placeholder !== undefined ? [placeholder] : labelled).join(' ')
  if (message.isEdited === true) out = out.length > 0 ? `${out} (edited)` : '(edited)'
  return out
}

/** The read-only reaction summary (`👍×2 🎉`) as runs, or []. A custom emoji with an image is an
 *  emoji run (fallback glyph until the view has the image); its key is a URL, never shown. */
function reactionRuns(message: MessageEntity): StyledRun[] {
  const runs: StyledRun[] = []
  for (const r of message.reactions ?? []) {
    if (runs.length > 0) runs.push({ text: ' ' })
    const count = r.count > 1 ? `×${r.count}` : ''
    if (r.imgURL !== undefined) {
      runs.push({ text: CUSTOM_EMOJI_FALLBACK, emoji: { url: r.imgURL, name: '' } })
      if (count !== '') runs.push({ text: count })
    } else {
      runs.push({ text: `${r.key}${count}` })
    }
  }
  return runs
}

/** Append text to the last of a run of styled lines, unstyled. */
function appendToLast(lines: StyledLine[], text: string): void {
  if (text.length === 0) return
  const index = Math.max(0, lines.length - 1)
  const last = lines[index] ?? { runs: [] }
  lines[index] = { runs: [...last.runs, { text }] }
}

function isEmpty(lines: readonly StyledLine[]): boolean {
  return lines.every((l) => l.runs.every((r) => r.text.length === 0))
}

/** Append `text` to the last line, separated by a single space — unless there is
 *  nothing to separate from, or the line already ends in one. The reply marker
 *  carries its own trailing space, so a blind join doubles it up. */
function appendPhrase(lines: StyledLine[], text: string): void {
  if (text.length === 0) return
  const last = lines[Math.max(0, lines.length - 1)]?.runs.map((r) => r.text).join('') ?? ''
  const gap = last.length === 0 || last.endsWith(' ') ? '' : ' '
  appendToLast(lines, `${gap}${text}`)
}

/**
 * The message body as styled source lines, before wrapping. The order matters
 * and mirrors what the single-line renderer did: reply marker, text,
 * attachments and edit marker, then the `(no content)` fallback if all of that
 * came to nothing, and only then the delivery marker.
 */
function sourceLines(message: MessageEntity): StyledLine[] {
  const text = message.text ?? ''
  let lines: StyledLine[] = (
    hasHtml(text) ? htmlToStyledLines(text) : [{ runs: text.length > 0 ? [{ text }] : [] }]
  ).map((line) => ({ runs: markLinkRuns(line.runs) }))

  // Captured before the reply marker goes on: the marker is not body text, and
  // treating it as such would suppress the media placeholder on exactly the
  // messages that need it — an image sent as a reply.
  const hasText = !isEmpty(lines)

  if (message.replyToId !== undefined) {
    const first = lines[0] ?? { runs: [] }
    lines[0] = { runs: [{ text: '↩ ' }, ...first.runs] }
  }

  appendPhrase(lines, bodyDecorations(message, hasText))
  // An image block is content: a message it fully represents needs no
  // `(no content)` stand-in and no empty body row under the block.
  if (isEmpty(lines) && imageBlockAttachments(message).length === 0) {
    lines = [{ runs: [{ text: '(no content)' }] }]
  }

  appendToLast(lines, messageStatusMarker(message))

  return lines
}

/**
 * Lay one message out into rows at a given content width — the columns
 * available *inside* the caret gutter, not the pane width.
 */
export function layOutMessage(
  message: MessageEntity,
  width: number,
  options: LayoutOptions = {}
): MessageLayout {
  const own = options.alignOwn === true && message.isSender
  const fullWidth = width
  if (own) width = Math.min(width, Math.max(12, Math.floor(width * OWN_WIDTH_SHARE)))
  const sender = message.senderName ?? (message.isSender ? 'You' : message.senderId)
  const rows: LayoutRow[] = [
    {
      kind: 'header',
      sender,
      senderId: message.senderId,
      own: message.isSender,
      time: [
        formatTime(message.timestamp),
        options.showReceipt === false ? '' : readReceiptMarker(message, options.replied),
      ]
        .filter(Boolean)
        .join(' '),
    },
  ]

  const blocks = imageBlockAttachments(message)
  for (const line of sourceLines(message)) {
    // With a block present, a body line that came to nothing draws nothing —
    // reactions/status still earn their row, but there is no empty line to
    // hold open between the header and the image.
    if (blocks.length > 0 && line.runs.every((r) => r.text.length === 0)) continue
    for (const wrapped of wrapAtoms(toAtoms(line.runs), width)) {
      rows.push({ kind: 'body', runs: toRuns(wrapped) })
    }
  }
  for (const attachment of blocks) {
    const placeholder = `[${attachmentLabel(attachment)}]`
    const video = !isImageAttachment(attachment) && isVideoAttachment(attachment)
    for (let slice = 0; slice < IMAGE_BLOCK_ROWS; slice += 1) {
      // id is present by construction (imageBlockAttachments filters on it).
      rows.push({
        kind: 'image',
        attachmentId: attachment.id ?? '',
        placeholder,
        slice,
        of: IMAGE_BLOCK_ROWS,
        ...(own ? { own: true } : {}),
        ...(video ? { video: true } : {}),
      })
    }
    // The poster is only a still: say it is a video and how to play it.
    if (video) rows.push({ kind: 'body', runs: [{ text: '▶ video · v to play' }] })
  }
  // Reactions get their own row(s) under the message (and under any image block).
  const reactions = reactionRuns(message)
  if (reactions.length > 0) {
    for (const wrapped of wrapAtoms(toAtoms(reactions), width)) {
      rows.push({ kind: 'body', runs: toRuns(wrapped) })
    }
  }
  if (own) {
    // One shared left edge for the whole block, so a wrapped message is flush
    // left inside its right-aligned column rather than ragged on both sides.
    const rowWidth = (row: LayoutRow): number =>
      row.kind === 'body'
        ? row.runs.reduce((n, run) => n + displayWidth(run.text), 0)
        : row.kind === 'header'
          ? displayWidth(row.sender) + (row.time === '' ? 0 : 1 + displayWidth(row.time))
          : 0
    const block = Math.max(1, ...rows.map(rowWidth))
    const indent = Math.max(0, fullWidth - block)
    for (const row of rows) {
      if (row.kind === 'body') row.indent = indent
      else if (row.kind === 'header') row.indent = indent
    }
  }
  if (options.separator === true) rows.push({ kind: 'blank' })

  return { messageId: message.id, rows }
}

/** Rows this message occupies. */
export function layoutHeight(layout: MessageLayout): number {
  return layout.rows.length
}

/**
 * Lay out a run of messages, separating them with a blank row. The last message
 * gets no trailing blank — the list is bottom-pinned, and a trailing separator
 * would float it a row off the floor.
 */
export function layOutMessages(
  messages: readonly MessageEntity[],
  width: number,
  options: LayoutOptions = {}
): MessageLayout[] {
  const separator = options.separator !== false
  // Only the most recent seen message of ours carries the receipt. A message counts as
  // seen when a receipt says so, or when someone else replied after it.
  const lastInbound = messages.findLastIndex((message) => !message.isSender)
  const isSeenAt = (i: number): boolean => readReceiptMarker(messages[i]!, i < lastInbound) !== ''
  const receiptAt = messages.findLastIndex((_, i) => isSeenAt(i))
  return messages.map((message, i) => {
    const layout = layOutMessage(message, width, {
      separator: separator && i < messages.length - 1,
      showReceipt: i === receiptAt,
      replied: i < lastInbound,
      alignOwn: options.alignOwn === true,
    })
    const dividers: LayoutRow[] = []
    // A day divider marks a *change* of day, so a chat that sits entirely on one
    // day gets none; the oldest loaded message has nothing before it to differ from.
    const previous = messages[i - 1]
    const day = dayKey(message.timestamp)
    if (previous !== undefined && day !== '' && day !== dayKey(previous.timestamp)) {
      dividers.push({ kind: 'divider', tone: 'date', day })
    }
    if (previous !== undefined && options.platformOf !== undefined) {
      const platform = options.platformOf(message)
      if (platform !== undefined && platform !== options.platformOf(previous)) {
        dividers.push({ kind: 'divider', tone: 'platform', label: platform })
      }
    }
    if (options.unreadAnchorId !== undefined && message.id === options.unreadAnchorId) {
      dividers.push({ kind: 'divider', tone: 'unread' })
    }
    if (dividers.length === 0) return layout
    // Comfortable density gives each divider a blank row of relief below it
    // (the separator above already comes from the previous message); compact
    // drops the blanks around dividers.
    const rows = dividers.flatMap((d): LayoutRow[] => (separator ? [d, { kind: 'blank' }] : [d]))
    return { ...layout, rows: [...rows, ...layout.rows] }
  })
}

/** Total rows a laid-out run occupies. */
export function totalRows(layouts: readonly MessageLayout[]): number {
  let n = 0
  for (const layout of layouts) n += layout.rows.length
  return n
}
