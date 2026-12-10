import { useTerminalDimensions } from '@opentui/react'
import { useSyncExternalStore } from 'react'
import type { MessageSummary } from '@/beeper/types.ts'
import { isImageAttachment, isVideoAttachment } from '@/state/message-format.ts'
import {
  describeMessage,
  wrapRows,
  type MessageInfo as MessageInfoData,
} from '@/state/message-info.ts'
import { firstPreviewAttachment } from '@/state/reactions.ts'
import { isVideoLink } from '@/state/links.ts'
import type { ImagePreviewCache } from '@/tui/image-preview-cache.ts'
import '@/tui/components/ImageSlice.tsx'
import { renderRun } from '@/tui/components/ConversationView.tsx'
import { displayWidth } from '@/state/text-width.ts'
import { CUSTOM_EMOJI_FALLBACK } from '@/state/message-html.ts'
import { useTheme } from '@/tui/theme/context.tsx'

export interface MessageInfoProps {
  message: MessageSummary
  /** Index of the highlighted link. */
  cursor: number
  /** Participant id → name, for the reaction rows. */
  names?: Readonly<Record<string, string>>
  /** First visible text row. */
  scrollOffset?: number
  cache: ImagePreviewCache | null
}

const MARGIN_COLS = 4
const MARGIN_ROWS = 2
const MAX_BOX_WIDTH = 80
const MAX_PREVIEW_ROWS = 14
const MIN_PREVIEW_ROWS = 4
const MAX_LINK_ROWS = 5
const MAX_REACTION_ROWS = 6

/** The popup's outer size and the width its content gets (border 2 + padding 4 across, 2 down). */
export function infoGeometry(width: number, height: number) {
  const boxWidth = Math.max(30, Math.min(MAX_BOX_WIDTH, width - MARGIN_COLS * 2))
  const boxHeight = Math.max(10, height - MARGIN_ROWS * 2)
  return { boxWidth, boxHeight, contentCols: boxWidth - 6, contentRows: boxHeight - 4 }
}

/** How the popup's rows are shared out: text keeps a few rows, the preview takes the rest. */
export function infoLayout(
  info: MessageInfoData,
  hasPreview: boolean,
  width: number,
  height: number
) {
  const { contentCols, contentRows } = infoGeometry(width, height)
  const linkRows = info.links.length === 0 ? 0 : 1 + Math.min(info.links.length, MAX_LINK_ROWS)
  const reactionRows = Math.min(info.reactions.length, MAX_REACTION_ROWS)
  const wantedText = info.text === '' ? 0 : wrapRows(info.text, contentCols, 10_000).length
  // Blank rows separate the sections that are present: header, text, reactions, attachment
  // (with its preview), links, footer.
  const sections =
    2 +
    (wantedText > 0 ? 1 : 0) +
    (reactionRows > 0 ? 1 : 0) +
    (info.attachment !== null ? 1 : 0) +
    (linkRows > 0 ? 1 : 0)
  const fixed =
    2 + // sender, when
    1 + // footer
    reactionRows +
    (info.attachment !== null ? 1 : 0) +
    linkRows +
    (sections - 1) // spacers
  const room = contentRows - fixed
  const textRows = Math.min(wantedText, Math.max(3, room - (hasPreview ? 6 : 0)))
  const previewRows = hasPreview ? Math.min(MAX_PREVIEW_ROWS, room - textRows) : 0
  return {
    textRows,
    wantedText,
    previewRows,
    showPreview: hasPreview && previewRows >= MIN_PREVIEW_ROWS,
    /** Largest scroll offset for the text. */
    maxScroll: Math.max(0, wantedText - textRows),
  }
}

const clip = (text: string, width: number) =>
  text.length > width ? `${text.slice(0, Math.max(0, width - 1))}…` : text

/** The keys this message offers, for the footer: only what would actually work. */
export function infoHints(message: MessageSummary, cursor: number, scrollable = false): string {
  const info = describeMessage(message)
  const preview = firstPreviewAttachment(message)
  const hints: string[] = []
  if (scrollable) hints.push('PgUp/PgDn scroll')
  if (info.links.length > 1) hints.push('j/k link')
  if (info.links.length > 0) hints.push('⏎ open link')
  if (info.attachment !== null) hints.push('o open', 'd save')
  const selected = info.links[cursor]
  const playable =
    (preview !== null && isVideoAttachment(preview) && !isImageAttachment(preview)) ||
    (info.attachment === null && selected !== undefined && isVideoLink(selected))
  if (playable) hints.push('p play')
  if (info.text.length > 0) hints.push('y copy')
  hints.push('Esc close')
  return hints.join(' · ')
}

/**
 * The message-info popup (`K` on a message): who sent it and when, the full text, reactions,
 * the attachment (with its preview when it is an image or a video poster) and every link.
 * Beeper messages carry at most one attachment, so there is no attachment cursor; the only
 * cursor is over the links. Presentational - the App owns input.
 */
export function MessageInfo({
  message,
  cursor,
  scrollOffset = 0,
  names = {},
  cache,
}: MessageInfoProps) {
  const theme = useTheme()
  const { width, height } = useTerminalDimensions()
  useSyncExternalStore(
    (onChange) => cache?.subscribe(onChange) ?? (() => {}),
    () => cache?.version ?? 0
  )
  const bg = theme.menuBg
  const info = describeMessage(message, names)
  const preview = firstPreviewAttachment(message)
  const video = preview !== null && isVideoAttachment(preview) && !isImageAttachment(preview)
  const { boxWidth, contentCols } = infoGeometry(width, height)

  const { textRows, wantedText, previewRows, showPreview } = infoLayout(
    info,
    preview !== null,
    width,
    height
  )
  const allLines = wantedText === 0 ? [] : wrapRows(info.text, contentCols, 10_000)
  const scroll = Math.min(scrollOffset, Math.max(0, wantedText - textRows))
  const textLines = allLines.slice(scroll, scroll + textRows)

  const entry =
    showPreview && preview !== null
      ? (cache?.get(preview.id, contentCols, previewRows, true, video) ?? null)
      : null

  let previewBody = null
  if (showPreview && preview !== null) {
    if (entry?.status === 'ready') {
      previewBody = (
        <box style={{ flexDirection: 'column', width: entry.cols, height: entry.rows }}>
          {Array.from({ length: entry.rows }, (_, slice) => (
            <image-slice
              key={slice}
              attachmentId={preview.id}
              slice={slice}
              of={previewRows}
              blockCols={contentCols}
              cache={cache}
              video={video}
              version={cache?.version ?? 0}
              style={{ height: 1, width: entry.cols }}
            />
          ))}
        </box>
      )
    } else {
      const label = video ? 'video' : 'image'
      previewBody = (
        <text style={{ fg: theme.muted, bg }}>
          {entry === null || entry.status === 'failed'
            ? `Preview unavailable${entry?.status === 'failed' && entry.reason !== undefined ? `: ${entry.reason}` : '.'}`
            : `Loading ${label} …`}
        </text>
      )
    }
  } else if (preview !== null) {
    previewBody = <text style={{ fg: theme.muted, bg }}>Preview hidden: terminal too small.</text>
  }

  const reactionRows = info.reactions.slice(0, MAX_REACTION_ROWS)
  const spacer = <text style={{ bg }}> </text>
  const first = Math.min(Math.max(0, cursor - 2), Math.max(0, info.links.length - MAX_LINK_ROWS))
  const shownLinks = info.links.slice(first, first + MAX_LINK_ROWS)

  return (
    <box
      title="Message info"
      border
      borderColor={theme.borderFocused}
      style={{
        position: 'absolute',
        top: MARGIN_ROWS,
        left: Math.max(0, Math.floor((width - boxWidth) / 2)),
        width: boxWidth,
        zIndex: 30,
        flexDirection: 'column',
        backgroundColor: bg,
        paddingLeft: 2,
        paddingRight: 2,
        paddingTop: 1,
        paddingBottom: 1,
      }}
    >
      <text style={{ fg: theme.accent, bg }}>{clip(`From: ${info.sender}`, contentCols)}</text>
      <text style={{ fg: theme.muted, bg }}>
        {clip(
          `${info.when}${info.edited ? ' · edited' : ''}${
            wantedText > textRows
              ? ` · lines ${scroll + 1}-${scroll + textLines.length}/${wantedText}`
              : ''
          }`,
          contentCols
        )}
      </text>
      {wantedText > 0 ? (
        <>
          {spacer}
          {textLines.map((line, i) => (
            <text key={`t${i}`} style={{ bg }}>
              {line === '' ? ' ' : line}
            </text>
          ))}
        </>
      ) : null}
      {reactionRows.length > 0 ? (
        <>
          {spacer}
          {reactionRows.map((r) => (
            <text key={r.key} style={{ bg }}>
              {renderRun(
                r.imgURL !== undefined
                  ? { text: CUSTOM_EMOJI_FALLBACK, emoji: { url: r.imgURL, name: '' } }
                  : { text: r.key },
                0,
                undefined,
                cache
              )}
              <span style={{ fg: theme.muted }}>
                {clip(
                  ` ${r.count > 1 ? `×${r.count} ` : ''}${r.names.join(', ')}`,
                  contentCols - (r.imgURL !== undefined ? 1 : displayWidth(r.key))
                )}
              </span>
            </text>
          ))}
        </>
      ) : null}
      {info.attachment !== null ? (
        <>
          {spacer}
          <text style={{ fg: theme.accent, bg }}>
            {clip(`📎 ${info.attachment.label}`, contentCols)}
          </text>
          {previewBody !== null ? (
            <box style={{ flexDirection: 'column', alignItems: 'center' }}>{previewBody}</box>
          ) : null}
        </>
      ) : null}
      {info.links.length > 0 ? (
        <>
          {spacer}
          <text style={{ fg: theme.accent, bg }}>
            {`Links (${Math.min(cursor, info.links.length - 1) + 1}/${info.links.length})`}
          </text>
        </>
      ) : null}
      {shownLinks.map((link, i) => {
        const index = first + i
        return (
          <text
            key={link}
            style={index === cursor ? { bg: theme.selectionBg, fg: theme.selectionFg } : { bg }}
          >
            {clip(`${index === cursor ? '›' : ' '} ${link}`, contentCols)}
          </text>
        )
      })}
      <text style={{ fg: theme.muted, bg }}>
        {clip(infoHints(message, cursor, wantedText > textRows), contentCols)}
      </text>
    </box>
  )
}
