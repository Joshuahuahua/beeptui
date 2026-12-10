import { Fragment, memo, useSyncExternalStore, type ReactNode } from 'react'
import { useTerminalDimensions } from '@opentui/react'
import { platformResolver, type ActiveConversation } from '@/state/selectors.ts'
import type { Density, MessageEntity } from '@/state/types.ts'
import type { StyledRun } from '@/state/message-html.ts'
import { layOutMessages, totalRows, type LayoutRow } from '@/state/message-layout.ts'
import type { ImagePreviewCache } from '@/tui/image-preview-cache.ts'
import { imageIdColor, placeholderRow } from '@/tui/kitty-graphics.ts'
import { RGBA } from '@opentui/core'
import '@/tui/components/ImageSlice.tsx'
import { networkColor, type NetworkColors } from '@/tui/components/InboxPane.tsx'
import {
  CARET_GUTTER,
  clampOffset,
  conversationCapacity,
  conversationContentWidth,
  maxScrollOffset,
  visibleRows,
} from '@/state/conversation-scroll.ts'
import { ConversationActionMenu } from '@/tui/components/ConversationActionMenu.tsx'
import { EmojiPicker } from '@/tui/components/EmojiPicker.tsx'
import { EmojiSearch } from '@/tui/components/EmojiSearch.tsx'
import { conversationActionsFor, type ConversationAction } from '@/state/reactions.ts'
import { formatDayLabel } from '@/state/message-format.ts'
import { displayWidth } from '@/state/text-width.ts'
import { useTheme } from '@/tui/theme/context.tsx'
import type { Theme } from '@/tui/theme/theme.ts'

/** The floating menu open over the message cursor, if any. Positioned by this
 *  component just under (or above) the selected message row. */
export type ConversationMenu =
  | { kind: 'actions'; actionCursor: number }
  | { kind: 'emoji'; emojiCursor: number }
  | { kind: 'emojiSearch'; query: string; cursor: number }
  | null

export interface ConversationViewProps {
  conversation: ActiveConversation
  focused: boolean
  /** Floating action-menu / emoji-picker anchored on the selected message. */
  menu?: ConversationMenu
  /** Mouse wheel over the pane: -1 is up (older), 1 is down. */
  onScroll?: (direction: -1 | 1) => void
  /** Test override for the viewport height in rows. */
  capacityOverride?: number
  /** Test override for the content width in columns. */
  widthOverride?: number
  /** Per-network colour overrides from config. */
  networkColors?: NetworkColors | undefined
  /** Layout density; `compact` strips pane padding and the message separator. */
  density?: Density | undefined
  /** An older page has been asked for and hasn't arrived — the top hint says so
   *  rather than leaving the pane looking like it ignored the keypress. */
  loadingOlder?: boolean
  /** Message being replied to, marked so it is obvious what the draft answers.
   *  Distinct from the selection cursor: the cursor is where the arrow keys
   *  are, this is what the reply targets, and they are rarely the same message
   *  because starting a reply moves focus to compose. */
  replyToId?: string | null
  /** The first-unread message the Unread divider sits above, if any. */
  unreadAnchorId?: string | null
  /** Inline image thumbnails; null (tests, doctor) keeps text placeholders. */
  previewCache?: ImagePreviewCache | null
}

/** Rows a floating menu occupies (border + rows + hint), for open-up/down choice. */
function menuHeight(
  menu: NonNullable<ConversationMenu>,
  actions: readonly ConversationAction[]
): number {
  // border (2) + hint (1) + content rows.
  if (menu.kind === 'emojiSearch') return 2 + 1 + 1 + 8 // border, hint, query, <=8 results
  return menu.kind === 'emoji' ? 2 + 1 + 1 : 2 + 1 + actions.length
}

function rowStyle(
  message: MessageEntity | undefined,
  selected: boolean,
  theme: Theme
): { fg?: string } {
  // Selection highlight wins visually — it's the active cursor.
  if (selected) return { fg: theme.selectionFg }
  if (message?.status === 'failed') return { fg: theme.danger }
  if (message?.status === 'pending') return { fg: theme.muted }
  return {}
}

/** Render one styled run as nested bold/italic/underline modifier spans — those
 *  set the real terminal attributes (a `style` bool on `<span>` does not). */
export function renderRun(
  run: StyledRun,
  key: number,
  linkColor?: string,
  cache: ImagePreviewCache | null = null
): ReactNode {
  let node: ReactNode = run.text
  if (run.emoji !== undefined && cache !== null) {
    // A custom emoji is one cell of terminal-held pixels. While it loads, or when it cannot be
    // shown (failed, or the terminal has no image support), the run's fallback glyph stays.
    const entry = cache.get(run.emoji.url, 1, 1)
    if (entry.status === 'ready' && entry.kitty !== undefined) {
      const { r, g, b } = imageIdColor(entry.kitty.id)
      node = <span style={{ fg: RGBA.fromInts(r, g, b, 255) }}>{placeholderRow(0, 1)}</span>
    }
  }
  if (run.link && linkColor !== undefined) node = <span style={{ fg: linkColor }}>{node}</span>
  if (run.underline) node = <u>{node}</u>
  if (run.italic) node = <i>{node}</i>
  if (run.bold) node = <b>{node}</b>
  return <Fragment key={key}>{node}</Fragment>
}

/** `─── Today ───` / `─── Unread ───`, centred across the content column. */
function Divider({
  row,
  blockCols,
  now,
}: {
  row: Extract<LayoutRow, { kind: 'divider' }>
  blockCols: number
  now: Date
}) {
  const theme = useTheme()
  const label =
    row.tone === 'unread'
      ? 'Unread'
      : row.tone === 'platform'
        ? `via ${row.label}`
        : formatDayLabel(row.day, now)
  const text = ` ${label} `
  const rule = Math.max(2, blockCols - displayWidth(text))
  const left = Math.floor(rule / 2)
  const line = `${'─'.repeat(left)}${text}${'─'.repeat(rule - left)}`
  return <text style={{ fg: row.tone === 'unread' ? theme.accent : theme.muted }}>{line}</text>
}

/** Distinct mid-tone name colours that hold up on light and dark backgrounds. */
const NAME_COLORS = [
  '#e06c75',
  '#d19a66',
  '#c0b050',
  '#7cc06a',
  '#4fb8a8',
  '#61afef',
  '#a78bdb',
  '#d070b8',
]

/** Your name takes the theme accent; everyone else gets a stable colour from their id. */
function nameColor(row: Extract<LayoutRow, { kind: 'header' }>, accent: string): string {
  if (row.own) return accent
  let hash = 0
  for (const ch of row.senderId) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return NAME_COLORS[hash % NAME_COLORS.length] ?? accent
}

/** One laid-out row, drawn inside the content column so that every line —
 *  header, body, wrapped continuation — starts at the same column. */
function RowContent({
  row,
  style,
  cache,
  blockCols,
  now,
  selected,
}: {
  row: LayoutRow
  selected: boolean
  style: { fg?: string }
  cache: ImagePreviewCache | null
  blockCols: number
  now: Date
}) {
  const theme = useTheme()
  if (row.kind === 'blank') return <text> </text>
  if (row.kind === 'divider') return <Divider row={row} blockCols={blockCols} now={now} />
  if (row.kind === 'body') {
    const body = (
      <text style={style}>
        {row.runs.map((run, i) => renderRun(run, i, selected ? undefined : theme.accent, cache))}
      </text>
    )
    return row.indent ? <box style={{ marginLeft: row.indent }}>{body}</box> : body
  }
  if (row.kind === 'image') {
    // Ready pixels paint through the image-slice renderable, one 2-px band
    // per row. Anything else — loading, failed, no cache — is the text
    // placeholder on the block's first row, blanks beneath (invariant 8:
    // the block is never a silent gap, and a failure never fakes pixels).
    const entry =
      cache !== null && blockCols > 0
        ? cache.get(row.attachmentId, blockCols, row.of, false, row.video === true)
        : null
    if (entry?.status === 'ready') {
      if (row.slice >= entry.rows) return <text> </text>
      // Your own images sit against the right edge, under your own text.
      const shift = row.own === true ? Math.max(0, blockCols - entry.cols) : 0
      return (
        <image-slice
          attachmentId={row.attachmentId}
          slice={row.slice}
          of={row.of}
          blockCols={blockCols}
          cache={cache}
          video={row.video === true}
          version={cache?.version ?? 0}
          style={{ height: 1, width: shift > 0 ? entry.cols : '100%', marginLeft: shift }}
        />
      )
    }
    // A video's thumbnail needs the whole video fetched first, so say what is going on.
    const hint =
      entry?.status === 'loading'
        ? row.video === true
          ? ' ⟳ fetching video for thumbnail…'
          : ' …'
        : ''
    const label = row.slice === 0 ? `${row.placeholder}${hint}` : ' '
    const shift = row.own === true ? Math.max(0, blockCols - displayWidth(label)) : 0
    const text = <text style={style}>{label}</text>
    return shift > 0 ? <box style={{ marginLeft: shift }}>{text}</box> : text
  }
  // Header: sender, then the timestamp right beside it in a muted tone.
  return (
    <box style={{ flexDirection: 'row', ...(row.indent ? { marginLeft: row.indent } : {}) }}>
      <text style={selected ? style : { fg: nameColor(row, theme.accent) }}>
        <b>{row.sender}</b>
      </text>
      {row.time === '' ? null : (
        <text style={selected ? style : { fg: theme.muted }}>{` ${row.time}`}</text>
      )}
    </box>
  )
}

/**
 * Center pane: the selected chat's message history as a computed, bottom-pinned
 * window over the loaded messages (`scrollOffset` from state). Scrolling and
 * paging are driven by the reducer; this component only renders.
 *
 * The window is measured in rows, not messages — a message is a header row plus
 * however many rows its body wraps onto, plus a separator. `message-layout.ts`
 * computes that and the reducer slices with the same functions, so the drawn
 * window and the reducer's idea of it cannot drift apart.
 */
export const ConversationView = memo(function ConversationView({
  conversation,
  focused,
  menu = null,
  onScroll,
  capacityOverride,
  widthOverride,
  networkColors,
  density = 'comfortable',
  loadingOlder = false,
  replyToId = null,
  previewCache = null,
  unreadAnchorId = null,
}: ConversationViewProps) {
  const theme = useTheme()
  const { height, width } = useTerminalDimensions()
  // Repaint when a thumbnail lands: the cache's version is the store, and a
  // bump swaps placeholder rows for image-slice rows on the next render.
  useSyncExternalStore(
    (onChange) => previewCache?.subscribe(onChange) ?? (() => {}),
    () => previewCache?.version ?? 0
  )
  const {
    chat,
    messages,
    hasMoreOlder,
    scrollOffset,
    newMessagesBelow,
    selectedMessageId,
    loaded,
  } = conversation
  const pad = density === 'compact' ? 0 : 1
  const borderColor = focused ? theme.borderFocused : theme.border

  if (chat === null) {
    return (
      <box
        title={focused ? 'Conversation ●' : 'Conversation'}
        border
        borderColor={borderColor}
        style={{ flexGrow: 1, padding: pad }}
      >
        <text>Select a chat with j/k, then ⏎.</text>
      </box>
    )
  }

  const capacity = capacityOverride ?? conversationCapacity(height, density)
  const contentWidth = widthOverride ?? conversationContentWidth(width, density)
  const layouts = layOutMessages(messages, contentWidth, {
    separator: density !== 'compact',
    unreadAnchorId,
    platformOf: platformResolver(conversation.sources),
    alignOwn: true,
  })
  const now = new Date()
  const total = totalRows(layouts)
  const visible = visibleRows(layouts, capacity, scrollOffset)

  const atOldestLoaded =
    clampOffset(scrollOffset, total, capacity) >= maxScrollOffset(total, capacity)
  const topHint = loadingOlder
    ? '— loading older… —'
    : atOldestLoaded
      ? hasMoreOlder
        ? '— ↑ for older —'
        : '— start of history —'
      : '— ↑ older —'

  // Anchor the floating menu on the selected message's *first* row within the
  // visible window: open downward just under it, or upward when it would
  // overflow the bottom. `top`/`left` are relative to the (position:relative)
  // messages box, whose row 0 is the first visible row.
  const byId = new Map(messages.map((m) => [m.id, m]))
  const menuActions = conversationActionsFor(
    selectedMessageId !== null ? (byId.get(selectedMessageId) ?? null) : null
  )
  const menuRow =
    menu !== null ? visible.findIndex((r) => r.messageId === selectedMessageId && r.first) : -1
  const showMenu = menu !== null && menuRow >= 0
  const menuTop =
    showMenu && menu !== null
      ? menuRow + 1 + menuHeight(menu, menuActions) <= capacity
        ? menuRow + 1
        : Math.max(0, menuRow - menuHeight(menu, menuActions))
      : 0

  return (
    <box
      title={focused ? 'Conversation ●' : 'Conversation'}
      border
      borderColor={borderColor}
      style={{ flexGrow: 1, flexDirection: 'column', padding: pad }}
      onMouseScroll={(event) => {
        const dir = event.scroll?.direction
        if (dir === 'up') onScroll?.(-1)
        else if (dir === 'down') onScroll?.(1)
      }}
    >
      <box style={{ flexShrink: 0, flexDirection: 'row' }}>
        <text>{`${chat.title} · `}</text>
        <text style={{ fg: networkColor(chat.network, networkColors) }}>{chat.network}</text>
      </box>
      <text style={{ flexShrink: 0, fg: theme.muted }}>{topHint}</text>
      <box style={{ flexGrow: 1, flexDirection: 'column', position: 'relative' }}>
        {visible.length === 0 ? (
          // Highlighted but never opened is not the same as opened and empty.
          <text style={{ fg: theme.muted }}>
            {loaded ? 'No messages yet.' : 'Press ⏎ to open this chat.'}
          </text>
        ) : (
          visible.map((vr, i) => {
            const selected = vr.messageId === selectedMessageId
            // A quote bar in the gutter marks the reply target — a different
            // glyph from the `›` cursor so the two never read as the same state.
            const replying = replyToId !== null && vr.messageId === replyToId
            const style = rowStyle(byId.get(vr.messageId), selected, theme)
            // The separator belongs to the message above it but not to its
            // block — tinting it would run the highlight a row too far.
            const tinted = selected && vr.row.kind !== 'blank' && vr.row.kind !== 'divider'
            // A `›` caret marks the message cursor, mirroring the Net/Chats
            // rails. It lives in its own column rather than in the text, so
            // wrapped lines stay aligned under the sender name.
            return (
              <box
                key={`${vr.messageId}-${i}`}
                style={{
                  flexDirection: 'row',
                  height: 1,
                  flexShrink: 0,
                  ...(tinted ? { backgroundColor: theme.selectionBg } : {}),
                }}
              >
                <box style={{ width: CARET_GUTTER, flexShrink: 0 }}>
                  <text style={replying ? { fg: theme.accent } : style}>
                    {selected && vr.first
                      ? '›'
                      : replying && vr.row.kind !== 'blank' && vr.row.kind !== 'divider'
                        ? '┃'
                        : ' '}
                  </text>
                </box>
                <box style={{ flexGrow: 1, flexDirection: 'column' }}>
                  <RowContent
                    row={vr.row}
                    style={style}
                    selected={selected}
                    cache={previewCache}
                    blockCols={contentWidth}
                    now={now}
                  />
                </box>
              </box>
            )
          })
        )}
        {showMenu && menu !== null ? (
          <box style={{ position: 'absolute', top: menuTop, left: CARET_GUTTER, zIndex: 20 }}>
            {menu.kind === 'actions' ? (
              <ConversationActionMenu cursor={menu.actionCursor} actions={menuActions} />
            ) : menu.kind === 'emojiSearch' ? (
              <EmojiSearch query={menu.query} cursor={menu.cursor} />
            ) : (
              <EmojiPicker cursor={menu.emojiCursor} />
            )}
          </box>
        ) : null}
      </box>
      {/* The new-messages affordance takes priority — it's transient and time
          sensitive — then the selection hint, then the plain scrolled-up hint.
          The row is always drawn, blank when there is nothing to say: a
          conditional row would make the chrome height vary, and the viewport
          capacity is a constant that has to stay true. */}
      {newMessagesBelow ? (
        <text style={{ flexShrink: 0, height: 1, fg: theme.accent }}>
          — ↓ new messages — press G for latest —
        </text>
      ) : selectedMessageId !== null ? (
        <text style={{ flexShrink: 0, height: 1, fg: theme.accent }}>
          — ↑/↓ move · ⏎ actions · r reply · Esc back —
        </text>
      ) : scrollOffset > 0 ? (
        <text style={{ flexShrink: 0, height: 1, fg: theme.muted }}>— ↓ j for newer —</text>
      ) : (
        <text style={{ flexShrink: 0, height: 1 }}> </text>
      )}
    </box>
  )
})
