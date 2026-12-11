import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useKeyboard, useTerminalDimensions } from '@opentui/react'
import {
  selectActiveConversation,
  selectConnectionBanner,
  selectDraft,
  selectInboxRows,
  selectLastFailedSend,
  selectNetworkRail,
  selectReplyContext,
  selectSendTarget,
  selectSelectedMessage,
  selectEditTarget,
  isEditable,
} from '@/state/selectors.ts'
import { checkCapability } from '@/state/capabilities.ts'
import { NARROW_WIDTH, conversationCapacity } from '@/state/conversation-scroll.ts'
import {
  conversationActionsFor,
  firstPreviewAttachment,
  QUICK_REACTIONS,
  SETTINGS_ITEMS,
} from '@/state/reactions.ts'
import { isImageAttachment, isVideoAttachment } from '@/state/message-format.ts'
import { describeMessage, reactorNames } from '@/state/message-info.ts'
import { RAIL_ARCHIVED_ID, RAIL_SETTINGS_ID } from '@/state/types.ts'
import { edgeSelection, moveSelection } from '@/tui/navigation.ts'
import { helpGroups, KEYMAP, resolveCommand, resolveKey, type Binding } from '@/tui/keymap.ts'
import { searchChats } from '@/tui/fuzzy.ts'
import type { Store } from '@/state/store.ts'
import { InboxPane, networkColor, type NetworkColors } from '@/tui/components/InboxPane.tsx'
import { NetworkRail } from '@/tui/components/NetworkRail.tsx'
import { LinkMenu } from '@/tui/components/LinkMenu.tsx'
import { allMessageLinks, firstVideoLink, isVideoLink, messageLinks } from '@/state/links.ts'
import { MuteMenu } from '@/tui/components/MuteMenu.tsx'
import { muteOptionsFor, type MuteOption } from '@/state/mute.ts'
import { SettingsMenu } from '@/tui/components/SettingsMenu.tsx'
import { ThemePicker } from '@/tui/components/ThemePicker.tsx'
import { StatusBar } from '@/tui/components/StatusBar.tsx'
import type { PasteResult } from '@/tui/clipboard-text.ts'
import { ImageViewer } from '@/tui/components/ImageViewer.tsx'
import { infoLayout, MessageInfo } from '@/tui/components/MessageInfo.tsx'
import { ConversationView, type ConversationMenu } from '@/tui/components/ConversationView.tsx'
import type { ImagePreviewCache } from '@/tui/image-preview-cache.ts'
import { searchEmoji } from '@/state/emoji-data.ts'
import { htmlToPlainText } from '@/state/message-html.ts'
import { IMAGE_TOKEN } from '@/state/types.ts'
import { Compose } from '@/tui/components/Compose.tsx'
import { SearchPalette } from '@/tui/components/SearchPalette.tsx'
import { MessageSearchPalette } from '@/tui/components/MessageSearchPalette.tsx'
import { HelpOverlay } from '@/tui/components/HelpOverlay.tsx'
import { ThemeProvider } from '@/tui/theme/context.tsx'
import { BUILTIN_THEMES, type Theme } from '@/tui/theme/theme.ts'
import { resolveTheme } from '@/tui/theme/resolve.ts'

/** Built-ins-only theme registry — the default when launch doesn't supply the
 *  folder-loaded one (e.g. in tests). */
const BUILTIN_REGISTRY = new Map<string, Theme>(Object.entries(BUILTIN_THEMES))

export interface AppProps {
  store: Store
  onQuit: () => void
  /** Show or hide OpenTUI's error console (Ctrl+`). */
  onToggleConsole?: () => void
  onRefresh: () => void
  /** Open a chat (select + focus + load its messages). */
  onOpenChat: (chatId: string) => void
  /** Page older history for a chat using its stored cursor. */
  onLoadOlder: (chatId: string, cursor: string) => void
  /** Send the composed text to a chat (explicit user action, invariant 5).
   *  `replyToId` carries an in-progress reply's target when present. */
  onSend: (chatId: string, text: string, replyToId?: string) => void
  /** Read an image off the clipboard into the chat's pending image. Resolves to a
   *  reason to show when nothing was attached, or null on success. */
  onPasteImage: (chatId: string) => Promise<PasteResult>
  /** Retry a previously failed send. */
  onRetry: (chatId: string, clientId: string, text: string) => void
  /** Run a message search through the adapter (scoped to a chat when given). */
  onSearchMessages: (query: string, scopeChatId: string | null) => void
  /** Archive / unarchive a chat (capability-gated in the runtime). */
  onArchiveChat: (chatId: string) => void
  /** Mute (for a duration) or unmute a chat from the mute menu. */
  onMuteChat: (chatId: string, option: MuteOption) => void
  /** Open the selected message's attachment in the OS viewer. */
  onOpenAttachment: () => void
  /** Play the selected message's video in the terminal (needs mpv). */
  onPlayVideo?: () => void
  /** Play a video link from the message text in the terminal (needs mpv). */
  onPlayVideoLink?: (url: string) => void
  /** Open a link from a message in the default browser. */
  onOpenLink: (url: string) => void
  /** Save the selected message's attachment to Downloads. */
  onSaveAttachment: () => void
  /** Add a reaction to a message (explicit user pick, capability-gated). */
  onReact: (chatId: string, messageId: string, reactionKey: string) => void
  /** Submit an edit of your own message (explicit send in edit mode only). */
  onEditMessage?: (chatId: string, messageId: string, text: string) => void
  /** Copy a message's plain text to the clipboard (`y`). */
  onYank?: (text: string) => void
  /** Effective keymap (base + user config overrides). Defaults to the base. */
  keymap?: readonly Binding[]
  /** Per-network colour overrides from `config.theme.networkColors`. */
  networkColors?: NetworkColors | undefined
  /** name→Theme registry (built-ins + user themes). `t` cycles through its keys.
   *  Defaults to built-ins only. */
  themeRegistry?: Map<string, Theme>
  /** Inline image thumbnail pipeline; null keeps text placeholders. */
  previewCache?: ImagePreviewCache | null
}

/**
 * The shell. Reads store state through selectors and dispatches navigation /
 * focus events; never mutates state or calls the adapter (invariant 4). The
 * keymap is focus-aware: inbox drives selection, conversation drives scrolling /
 * paging, and compose captures every key for text entry.
 */
export function App({
  store,
  onQuit,
  onToggleConsole,
  onRefresh,
  onOpenChat,
  onLoadOlder,
  onSend,
  onPasteImage,
  onRetry,
  onSearchMessages,
  onArchiveChat,
  onMuteChat,
  onOpenAttachment,
  onPlayVideo,
  onPlayVideoLink,
  onOpenLink,
  onSaveAttachment,
  onReact,
  onEditMessage,
  onYank,
  keymap = KEYMAP,
  networkColors,
  themeRegistry = BUILTIN_REGISTRY,
  previewCache = null,
}: AppProps) {
  const state = useSyncExternalStore(store.subscribe, store.getState)
  // Memoize the derived views on the specific state slices they depend on, so
  // that typing in the compose box (which only mutates `state.drafts`) doesn't
  // recompute them or re-render the memoized panels below.
  //
  // Each dep list is the exact set of slices its selector reads — deliberately
  // NOT the whole `state`, which changes on every dispatch and would defeat the
  // memo. exhaustive-deps can't see through the selector call, so it's disabled
  // for this block on purpose.
  /* eslint-disable react-hooks/exhaustive-deps */
  const rows = useMemo(
    () => selectInboxRows(state),
    [state.chats, state.chatOrder, state.filter, state.selectedChatId]
  )
  const rail = useMemo(
    () => selectNetworkRail(state),
    // `railCursor` belongs here: every entry carries `isCursor`, so leaving it
    // out froze the rail's caret — the cursor moved in state and the rail kept
    // drawing the old one until an unrelated change happened to invalidate the
    // memo.
    [
      state.chats,
      state.chatOrder,
      state.accounts,
      state.accountOrder,
      state.filter,
      state.railCursor,
    ]
  )
  const banner = useMemo(() => selectConnectionBanner(state), [state.connection])
  const conversation = useMemo(
    () => selectActiveConversation(state),
    [
      state.selectedChatId,
      state.selectedMessageId,
      state.messagesByChat,
      state.conversationOffset,
      state.newMessagesBelow,
      state.chats,
    ]
  )
  /* eslint-enable react-hooks/exhaustive-deps */
  // Status-bar key hint from the effective keymap, so rebinds show their keys.
  // Context-aware: only advertise keys that actually fire right now. Compose
  // captures every key for text entry, and an open overlay captures input for
  // itself — so the global net/arch/quit shortcuts don't run in either, and
  // showing them there would be a lie (invariant 8: no misleading controls).
  const keyHint = useMemo(() => {
    const display = (command: string) => keymap.find((b) => b.command === command)?.display ?? ''
    if (state.focus === 'compose') return '⏎ send · Esc back'
    if (state.overlay !== 'none') return 'Esc close'
    return `${display('network-cycle')} net · ${display('toggle-archived')} arch · ${display('quit')} quit`
  }, [keymap, state.focus, state.overlay])
  const scopeLabel = rail.find((e) => e.isSelected)?.label ?? 'All'
  const failedSend = selectLastFailedSend(state)
  // Resolve the selected theme name (cycled with `t`) to its tokens; the provider
  // below hands them to every component via `useTheme()`.
  const theme = resolveTheme(state.themeName, themeRegistry)
  // Registry order drives both the `t` cycle and the theme flyout's list.
  const themeNames = useMemo(() => [...themeRegistry.keys()], [themeRegistry])
  const { width, height } = useTerminalDimensions()
  const narrow = width < NARROW_WIDTH
  const focus = state.focus
  const selectedChatId = state.selectedChatId
  const chatOpen = selectedChatId !== null && conversation.chat !== null

  // Tell the reducer the conversation viewport's size, so it can keep the
  // selection cursor on screen as ↑/↓ move it. Width matters as much as height:
  // it decides where messages wrap and therefore how many rows each occupies.
  // Re-dispatched only when a dimension actually changes (guarded in the
  // reducer too).
  const viewportRows = conversationCapacity(height, state.density)
  useEffect(() => {
    store.dispatch({ type: 'viewport/measured', rows: viewportRows, cols: width })
  }, [store, viewportRows, width])

  // The message cursor asked for older history by reaching the top. The reducer
  // records that intent and never fetches (invariant 4); this turns it into the
  // call, once, and `messages/loaded` clears the marker.
  const pendingOlder = state.olderPagePending
  const pendingCursor =
    pendingOlder === null ? null : (state.messagesByChat[pendingOlder]?.olderCursor ?? null)
  useEffect(() => {
    if (pendingOlder !== null && pendingCursor !== null) onLoadOlder(pendingOlder, pendingCursor)
  }, [onLoadOlder, pendingOlder, pendingCursor])

  // Vim-style count prefix for the chat list (`5j`); reset by any non-digit key.
  const pendingCount = useRef('')
  /** True when the emoji picker was opened with the `r` shortcut, so Esc closes it outright. */
  const pickerFromShortcut = useRef(false)

  // Mouse wheel over the conversation pane moves the message cursor, same as j/k.
  // Wheel ticks needed per message, so a fast wheel doesn't race through history.
  const WHEEL_TICKS_PER_MOVE = 2
  const wheelTicks = useRef(0)
  const onWheelScroll = (direction: -1 | 1) => {
    if (store.getState().overlay !== 'none') return
    // Reverse direction restarts the count so a flick back responds straight away.
    if (Math.sign(wheelTicks.current) !== direction) wheelTicks.current = 0
    wheelTicks.current += direction
    if (Math.abs(wheelTicks.current) < WHEEL_TICKS_PER_MOVE) return
    wheelTicks.current = 0
    store.dispatch({ type: 'messageSelection/moved', delta: direction })
  }

  useKeyboard((key) => {
    // A child (Compose's Esc) already handled this key.
    if (key.defaultPrevented) return
    // Read live state (the closure's `state` can be stale under fast input).
    const s = store.getState()

    // The error console can open on its own; this closes (or reopens) it from anywhere.
    // Terminals without CSI-u key reporting send Ctrl+` as a NUL byte (same as Ctrl+Space).
    if ((key.ctrl === true && key.name === '`') || key.sequence === '\u0000') {
      onToggleConsole?.()
      return
    }

    // The renderer no longer exits on Ctrl+C (see launch.ts), so quit here. In the
    // compose box Ctrl+C only clears the draft (handled by Compose), never quits.
    if (key.ctrl === true && key.name === 'c') {
      if (s.focus !== 'compose' || s.overlay !== 'none') onQuit()
      return
    }
    const currentRows = selectInboxRows(s)

    /** Begin a reply on `messageId`. Shared by `a` and the action menu so the
     *  capability gate cannot drift between the two entry points: a network
     *  that reports no reply support gets a named notice, never a dead control
     *  (invariant 8). */
    const startReply = (messageId: string) => {
      const chat = selectActiveConversation(s).chat
      if (chat === null) return
      const capability = checkCapability(chat, 'reply')
      if (!capability.allowed) {
        store.dispatch({ type: 'notice/shown', message: capability.notice })
        return
      }
      store.dispatch({ type: 'reply/started', messageId })
      store.dispatch({ type: 'focus/changed', focus: 'compose' })
    }

    // Overlays capture input first.
    if (s.overlay === 'help') {
      if (resolveCommand({ name: key.name, shift: key.shift }, keymap) === 'quit') onQuit()
      else store.dispatch({ type: 'overlay/closed' })
      return
    }
    if (s.overlay === 'search') {
      if (key.name === 'escape') {
        store.dispatch({ type: 'overlay/closed' })
      } else if (key.name === 'return' || key.name === 'enter') {
        const picked = searchChats(s.searchQuery, currentRows)[s.searchCursor]
        if (picked) onOpenChat(picked.id)
        store.dispatch({ type: 'overlay/closed' })
      } else if (
        key.name === 'up' ||
        key.name === 'down' ||
        (key.ctrl && (key.name === 'p' || key.name === 'n'))
      ) {
        const up = key.name === 'up' || key.name === 'p'
        store.dispatch({
          type: 'search/cursorMoved',
          delta: up ? -1 : 1,
          count: Math.min(12, searchChats(s.searchQuery, currentRows).length),
        })
      } else if (key.name === 'backspace') {
        store.dispatch({ type: 'search/queryChanged', query: s.searchQuery.slice(0, -1) })
      } else if (
        !key.ctrl &&
        !key.meta &&
        (key.sequence?.length ?? 0) === 1 &&
        (key.sequence ?? '') >= ' '
      ) {
        store.dispatch({ type: 'search/queryChanged', query: s.searchQuery + key.sequence })
      }
      return
    }

    if (s.overlay === 'messageSearch') {
      const ms = s.messageSearch
      if (key.name === 'escape') {
        store.dispatch({ type: 'messageSearch/closed' })
      } else if (key.name === 'up') {
        store.dispatch({ type: 'messageSearch/selectionMoved', delta: -1 })
      } else if (key.name === 'down') {
        store.dispatch({ type: 'messageSearch/selectionMoved', delta: 1 })
      } else if (key.name === 'return' || key.name === 'enter') {
        // With results in hand, Enter opens the selected hit; otherwise it runs
        // the search (only when there's a query to run).
        if (ms.status === 'done' && ms.results.length > 0) {
          const hit = ms.results[ms.selectedIndex]
          if (hit) onOpenChat(hit.chatId)
          store.dispatch({ type: 'messageSearch/closed' })
        } else if (ms.query.trim().length > 0) {
          onSearchMessages(ms.query, ms.scopeChatId)
        }
      } else if (key.name === 'backspace') {
        store.dispatch({ type: 'messageSearch/queryChanged', query: ms.query.slice(0, -1) })
      } else if (
        !key.ctrl &&
        !key.meta &&
        (key.sequence?.length ?? 0) === 1 &&
        (key.sequence ?? '') >= ' '
      ) {
        store.dispatch({ type: 'messageSearch/queryChanged', query: ms.query + key.sequence })
      }
      return
    }

    // The conversation action menu (ENTER "dropdown"): ↑/↓ move, ⏎ chooses the
    // action, Esc closes back to the conversation.
    if (s.overlay === 'muteMenu') {
      const chat = s.selectedChatId === null ? undefined : s.chats[s.selectedChatId]
      if (key.name === 'escape') {
        store.dispatch({ type: 'overlay/closed' })
      } else if (key.name === 'up' || key.sequence === 'k') {
        store.dispatch({ type: 'muteMenu/moved', delta: -1 })
      } else if (key.name === 'down' || key.sequence === 'j') {
        store.dispatch({ type: 'muteMenu/moved', delta: 1 })
      } else if (key.name === 'return' || key.name === 'enter') {
        const option = muteOptionsFor(chat?.isMuted === true)[s.muteCursor]
        store.dispatch({ type: 'overlay/closed' })
        if (chat !== undefined && option !== undefined) onMuteChat(chat.id, option)
      }
      return
    }

    if (s.overlay === 'linkMenu') {
      const links = messageLinks(selectSelectedMessage(s))
      if (key.name === 'escape' || key.sequence === 'q') {
        store.dispatch({ type: 'overlay/closed' })
      } else if (key.name === 'up' || key.sequence === 'k') {
        store.dispatch({ type: 'linkMenu/moved', delta: -1 })
      } else if (key.name === 'down' || key.sequence === 'j') {
        store.dispatch({ type: 'linkMenu/moved', delta: 1 })
      } else if (key.name === 'return' || key.name === 'enter') {
        const url = links[s.linkCursor]
        store.dispatch({ type: 'overlay/closed' })
        if (url !== undefined) onOpenLink(url)
      }
      return
    }

    if (s.overlay === 'settingsMenu') {
      if (key.name === 'escape') {
        store.dispatch({ type: 'overlay/closed' })
      } else if (key.name === 'up') {
        store.dispatch({ type: 'settingsMenu/moved', delta: -1 })
      } else if (key.name === 'down') {
        store.dispatch({ type: 'settingsMenu/moved', delta: 1 })
      } else if (key.name === 'return' || key.name === 'enter') {
        if (SETTINGS_ITEMS[s.settingsCursor]?.id === 'theme') {
          store.dispatch({ type: 'overlay/opened', overlay: 'themePicker' })
        }
      }
      return
    }

    if (s.overlay === 'themePicker') {
      // Esc steps back to Settings rather than closing out entirely — this is
      // the one place with two levels, and jumping straight out would lose the
      // user's place.
      if (key.name === 'escape') {
        store.dispatch({ type: 'overlay/opened', overlay: 'settingsMenu' })
      } else if (key.name === 'up') {
        store.dispatch({ type: 'themePicker/moved', delta: -1, count: themeNames.length })
      } else if (key.name === 'down') {
        store.dispatch({ type: 'themePicker/moved', delta: 1, count: themeNames.length })
      } else if (key.name === 'return' || key.name === 'enter') {
        const name = themeNames[s.themeCursor]
        if (name !== undefined) store.dispatch({ type: 'theme/selected', name })
        store.dispatch({ type: 'overlay/closed' })
      }
      return
    }

    if (s.overlay === 'messageInfo') {
      // K's popup. j/k walk the links; ⏎ opens the highlighted link, `o` the attachment (else
      // the link), `d` saves the attachment, `p` plays a video, `y` copies the text.
      const target = selectSelectedMessage(s)
      const links = messageLinks(target)
      const link = links[s.linkCursor]
      const hasAttachment = (target?.attachments?.[0]?.id ?? undefined) !== undefined
      const preview = firstPreviewAttachment(target)
      const isVideo = preview !== null && isVideoAttachment(preview) && !isImageAttachment(preview)
      if (key.name === 'escape' || key.sequence === 'q' || key.sequence === 'K') {
        previewCache?.cancelPriority()
        store.dispatch({ type: 'overlay/closed' })
      } else if (key.name === 'pageup' || key.name === 'pagedown' || key.ctrl === true) {
        // PgUp/PgDn (or Ctrl+U/Ctrl+D) scroll the text half a page; the layout gives the limit.
        if (target !== null) {
          const layout = infoLayout(
            describeMessage(target, reactorNames(selectActiveConversation(s).messages)),
            preview !== null,
            width,
            height
          )
          const up = key.name === 'pageup' || key.name === 'u'
          const down = key.name === 'pagedown' || key.name === 'd'
          if (up || down) {
            const step = Math.max(1, Math.floor(layout.textRows / 2))
            store.dispatch({
              type: 'messageInfo/scrolled',
              delta: up ? -step : step,
              max: layout.maxScroll,
            })
          }
        }
      } else if (key.name === 'up' || key.sequence === 'k') {
        store.dispatch({ type: 'linkMenu/moved', delta: -1 })
      } else if (key.name === 'down' || key.sequence === 'j') {
        store.dispatch({ type: 'linkMenu/moved', delta: 1 })
      } else if (key.name === 'return' || key.name === 'enter') {
        if (link !== undefined) onOpenLink(link)
        else if (hasAttachment) onOpenAttachment()
      } else if (key.sequence === 'o') {
        if (hasAttachment) onOpenAttachment()
        else if (link !== undefined) onOpenLink(link)
      } else if (key.sequence === 'd') {
        if (hasAttachment) onSaveAttachment()
      } else if (key.sequence === 'p') {
        if (isVideo) onPlayVideo?.()
        else if (!hasAttachment && link !== undefined && isVideoLink(link)) onPlayVideoLink?.(link)
      } else if (key.sequence === 'y') {
        const text = htmlToPlainText(target?.text ?? '').trim()
        if (text.length > 0) onYank?.(text)
      }
      return
    }

    if (s.overlay === 'imageViewer') {
      // Esc, q, v or ⏎ dismiss; `o` opens the attachment externally and keeps the popup up.
      // On a video, ⏎ or `p` plays it in the terminal instead of dismissing.
      if (key.sequence === 'o') {
        onOpenAttachment()
        return
      }
      const viewed = firstPreviewAttachment(selectSelectedMessage(s))
      const isVideo = viewed !== null && isVideoAttachment(viewed) && !isImageAttachment(viewed)
      if (isVideo && (key.sequence === 'p' || key.name === 'return' || key.name === 'enter')) {
        onPlayVideo?.()
        return
      }
      if (
        key.name === 'escape' ||
        key.name === 'return' ||
        key.name === 'enter' ||
        key.sequence === 'q' ||
        key.sequence === 'v'
      ) {
        // Closing mid-load abandons the decode instead of letting it run to the end.
        previewCache?.cancelPriority()
        store.dispatch({ type: 'overlay/closed' })
      }
      return
    }

    if (s.overlay === 'conversationActions') {
      if (key.name === 'escape') {
        store.dispatch({ type: 'overlay/closed' })
      } else if (key.name === 'up' || key.sequence === 'k') {
        store.dispatch({ type: 'actionMenu/moved', delta: -1 })
      } else if (key.name === 'down' || key.sequence === 'j') {
        store.dispatch({ type: 'actionMenu/moved', delta: 1 })
      } else if (key.name === 'return' || key.name === 'enter') {
        const action = conversationActionsFor(selectSelectedMessage(s))[s.actionCursor]
        if (action?.id === 'react') {
          pickerFromShortcut.current = false
          store.dispatch({ type: 'overlay/opened', overlay: 'emojiPicker' })
        } else if (action?.id === 'reply' && s.selectedMessageId !== null) {
          store.dispatch({ type: 'overlay/closed' })
          startReply(s.selectedMessageId)
        } else if (action?.id === 'open') {
          store.dispatch({ type: 'overlay/closed' })
          onOpenAttachment()
        }
      }
      return
    }

    // The limited emoji picker: ←/→ move, ⏎ reacts, Esc steps back to the menu.
    if (s.overlay === 'emojiPicker') {
      if (key.name === 'escape') {
        store.dispatch(
          pickerFromShortcut.current
            ? { type: 'overlay/closed' }
            : { type: 'overlay/opened', overlay: 'conversationActions' }
        )
      } else if (key.name === 'left' || key.sequence === 'h') {
        store.dispatch({ type: 'emojiPicker/moved', delta: -1 })
      } else if (key.name === 'right' || key.sequence === 'l') {
        store.dispatch({ type: 'emojiPicker/moved', delta: 1 })
      } else if (key.sequence === '/') {
        store.dispatch({ type: 'overlay/opened', overlay: 'emojiSearch' })
      } else if (
        key.sequence !== undefined &&
        /^[1-9]$/.test(key.sequence) &&
        QUICK_REACTIONS[Number(key.sequence) - 1] !== undefined
      ) {
        // A number key reacts with that slot straight away.
        const emoji = QUICK_REACTIONS[Number(key.sequence) - 1]
        const target = selectSelectedMessage(s)
        if (emoji !== undefined && target !== null && s.selectedChatId !== null) {
          onReact(s.selectedChatId, target.id, emoji)
        }
        store.dispatch({ type: 'overlay/closed' })
      } else if (key.name === 'return' || key.name === 'enter') {
        const emoji = QUICK_REACTIONS[s.emojiCursor]
        const target = selectSelectedMessage(s)
        if (emoji !== undefined && target !== null && s.selectedChatId !== null) {
          onReact(s.selectedChatId, target.id, emoji)
        }
        store.dispatch({ type: 'overlay/closed' })
      }
      return
    }

    // Free emoji search: typed text (or a pasted emoji) filters; ⏎ reacts with the
    // highlighted result; Esc steps back to the quick picker.
    if (s.overlay === 'emojiSearch') {
      if (key.name === 'escape') {
        store.dispatch({ type: 'overlay/opened', overlay: 'emojiPicker' })
      } else if (key.name === 'up') {
        store.dispatch({ type: 'emojiSearch/moved', delta: -1 })
      } else if (key.name === 'down') {
        store.dispatch({ type: 'emojiSearch/moved', delta: 1 })
      } else if (key.name === 'return' || key.name === 'enter') {
        const emoji = searchEmoji(s.emojiQuery)[s.emojiResultCursor]?.emoji
        const target = selectSelectedMessage(s)
        if (emoji !== undefined && target !== null && s.selectedChatId !== null) {
          onReact(s.selectedChatId, target.id, emoji)
        }
        store.dispatch({ type: 'overlay/closed' })
      } else if (key.name === 'backspace') {
        store.dispatch({
          type: 'emojiSearch/queryChanged',
          query: Array.from(s.emojiQuery).slice(0, -1).join(''),
        })
      } else if (key.ctrl !== true && key.meta !== true) {
        const seq = key.name === 'space' ? ' ' : (key.sequence ?? '')
        if (seq.length > 0 && seq >= ' ' && !seq.startsWith('\u001b')) {
          store.dispatch({ type: 'emojiSearch/queryChanged', query: s.emojiQuery + seq })
        }
      }
      return
    }

    // Tab picks the platform a merged chat sends to, from the conversation or compose.
    if (
      key.name === 'tab' &&
      (s.focus === 'conversation' || s.focus === 'compose') &&
      s.selectedChatId !== null &&
      selectSendTarget(s, s.selectedChatId) !== null
    ) {
      store.dispatch({ type: 'merge/targetCycled', chatId: s.selectedChatId })
      return
    }

    // Compose owns every key while focused (letters must type, not run commands).
    if (s.focus === 'compose') return

    // Everything else resolves through the keymap (token first, then the raw
    // character — see `resolveKey`) so config rebinds are honoured everywhere.
    const match = resolveKey({ name: key.name, shift: key.shift, sequence: key.sequence }, keymap)
    const command = match?.command ?? null

    if (command === 'search') {
      store.dispatch({ type: 'overlay/opened', overlay: 'search' })
      return
    }
    if (command === 'help') {
      store.dispatch({ type: 'overlay/opened', overlay: 'help' })
      return
    }
    // Message search scopes to the active chat when one is open, else searches all.
    if (command === 'search-messages') {
      const scopeChatId = s.focus === 'conversation' ? s.selectedChatId : null
      store.dispatch({ type: 'messageSearch/opened', scopeChatId })
      return
    }

    // Refresh is app-wide (inbox, conversation, rail).
    // R is shared with retry: with a failed send in the open conversation it retries instead.
    if (
      command === 'refresh' ||
      (command === 'retry' && !(s.focus === 'conversation' && selectLastFailedSend(s) !== null))
    ) {
      onRefresh()
      return
    }

    // Network-rail scope cycling is app-wide. The matched key picks the
    // direction: the binding's first key cycles forward, any other backward.
    if (command === 'network-cycle' && match !== null) {
      store.dispatch({ type: 'filter/scopeCycled', direction: match.keyIndex === 0 ? 1 : -1 })
      return
    }

    // Unread is an app-wide filter, handled before focus. The archived toggle
    // is inbox-scoped (see the inbox switch below).
    if (command === 'toggle-unread') {
      store.dispatch({ type: 'filter/unreadToggled' })
      return
    }
    if (command === 'toggle-density') {
      store.dispatch({ type: 'density/toggled' })
      return
    }
    if (command === 'cycle-theme') {
      // Advance to the next registered theme (wrapping), and name it in the
      // status bar so the switch is legible.
      const names = themeNames
      const index = names.indexOf(s.themeName)
      const next = names[(index + 1) % names.length] ?? names[0]
      if (next !== undefined) {
        store.dispatch({ type: 'theme/selected', name: next })
        store.dispatch({ type: 'notice/shown', message: `Theme: ${next}` })
      }
      return
    }
    if (command === 'quit') {
      onQuit()
      return
    }

    const conv = selectActiveConversation(s)
    const failed = selectLastFailedSend(s)

    // Rail focus: the leftmost, outermost pane. j/k move the cursor over the
    // scopes plus the Archived toggle; Enter / l / → toggles Archived when the
    // cursor is on it, otherwise drills into the chat list. g/G jump to the first
    // and last *scope*. The global [ ] / a / U shortcuts above still apply.
    if (s.focus === 'rail') {
      const scopes = selectNetworkRail(s).filter((e) => e.kind === 'scope')
      const onArchived = s.railCursor === RAIL_ARCHIVED_ID
      if (command === 'open' || key.name === 'right' || key.sequence === 'l') {
        if (s.railCursor === RAIL_SETTINGS_ID) {
          store.dispatch({ type: 'overlay/opened', overlay: 'settingsMenu' })
        } else if (onArchived) store.dispatch({ type: 'filter/archivedToggled' })
        else store.dispatch({ type: 'focus/changed', focus: 'inbox' })
        return
      }
      switch (command) {
        case 'move-down':
          store.dispatch({ type: 'rail/cursorMoved', direction: 1 })
          break
        case 'move-up':
          store.dispatch({ type: 'rail/cursorMoved', direction: -1 })
          break
        case 'bottom':
          store.dispatch({
            type: 'filter/scopeSelected',
            scope: scopes[scopes.length - 1]?.id ?? 'all',
          })
          break
        default:
          break
      }
      return
    }

    if (s.focus === 'inbox') {
      const seq = key.sequence ?? ''
      if (
        command === null &&
        !key.ctrl &&
        !key.meta &&
        /^[0-9]$/.test(seq) &&
        (seq !== '0' || pendingCount.current !== '')
      ) {
        pendingCount.current = (pendingCount.current + seq).slice(0, 6)
        return
      }
      const count = Math.max(1, Number(pendingCount.current) || 1)
      pendingCount.current = ''
      switch (command) {
        case 'move-down':
          store.dispatch({
            type: 'chat/selected',
            chatId: moveSelection(currentRows, s.selectedChatId, count),
          })
          break
        case 'move-up':
          store.dispatch({
            type: 'chat/selected',
            chatId: moveSelection(currentRows, s.selectedChatId, -count),
          })
          break
        case 'top':
          store.dispatch({ type: 'chat/selected', chatId: edgeSelection(currentRows, 'top') })
          break
        case 'bottom':
          store.dispatch({ type: 'chat/selected', chatId: edgeSelection(currentRows, 'bottom') })
          break
        case 'open': // ⏎ or l
          if (s.selectedChatId !== null) onOpenChat(s.selectedChatId)
          break
        case 'toggle-archived':
          store.dispatch({ type: 'filter/archivedToggled' })
          break
        case 'mute-chat':
          if (s.selectedChatId !== null && s.chats[s.selectedChatId] !== undefined) {
            store.dispatch({ type: 'overlay/opened', overlay: 'muteMenu' })
          }
          break
        case 'archive-chat':
          // Quick-archive the highlighted chat without opening it.
          if (s.selectedChatId !== null) onArchiveChat(s.selectedChatId)
          break
        case 'back':
          // Step out to the network rail (the outermost pane).
          store.dispatch({ type: 'focus/changed', focus: 'rail' })
          break
        default:
          break
      }
      return
    }

    // Conversation focus. A message cursor is always active here (auto-selected
    // on entry — see the reducer's focus/changed), so ↑/↓ move the indicator,
    // ⏎ opens the action menu, and Esc leaves to the inbox. r/o/s act on the
    // selected message; they're raw-matched so `r`/`s` don't run the global
    // refresh/search bindings while a message is selected.
    if (s.selectedMessageId !== null) {
      if (key.sequence === 'a') {
        startReply(s.selectedMessageId)
        return
      }
      if (key.sequence === 'r') {
        pickerFromShortcut.current = true
        store.dispatch({ type: 'overlay/opened', overlay: 'emojiPicker' })
        return
      }
      if (key.sequence === 'y') {
        const target = selectSelectedMessage(s)
        const text = htmlToPlainText(target?.text ?? '').trim()
        // A message that is only a link attachment has no text, so copy its link instead.
        const link = text.length === 0 ? (allMessageLinks(target)[0] ?? null) : null
        if (link !== null) {
          onYank?.(link)
          return
        }
        if (text.length === 0) {
          store.dispatch({ type: 'notice/shown', message: 'Nothing to copy on this message.' })
        } else {
          onYank?.(text)
        }
        return
      }
      if (key.sequence === 'e') {
        const target = selectSelectedMessage(s)
        if (isEditable(target)) {
          store.dispatch({ type: 'edit/started', messageId: target.id })
          store.dispatch({ type: 'focus/changed', focus: 'compose' })
        } else {
          store.dispatch({
            type: 'notice/shown',
            message: 'Only your own text messages can be edited.',
          })
        }
        return
      }
      if (key.sequence === 'o') {
        // An attachment wins; otherwise a lone link opens straight away and several get a picker.
        const target = selectSelectedMessage(s)
        const links = (target?.attachments?.length ?? 0) > 0 ? [] : messageLinks(target)
        if (links.length === 1 && links[0] !== undefined) {
          onOpenLink(links[0])
        } else if (links.length > 1) {
          store.dispatch({ type: 'overlay/opened', overlay: 'linkMenu' })
        } else {
          onOpenAttachment()
        }
        return
      }
      if (key.sequence === 's') {
        onSaveAttachment()
        return
      }
    }

    switch (command) {
      case 'move-up':
        store.dispatch({ type: 'messageSelection/moved', delta: -1 })
        break
      case 'move-down':
        store.dispatch({ type: 'messageSelection/moved', delta: 1 })
        break
      case 'top':
        store.dispatch({ type: 'messageSelection/moved', delta: -conv.messages.length })
        break
      case 'bottom':
        store.dispatch({ type: 'messageSelection/moved', delta: conv.messages.length })
        break
      case 'message-info':
        if (selectSelectedMessage(s) !== null) {
          store.dispatch({ type: 'overlay/opened', overlay: 'messageInfo' })
        }
        break
      case 'view-image':
        // `v` pops the selected message's image up enlarged in the middle of the screen.
        if (firstPreviewAttachment(selectSelectedMessage(s)) !== null) {
          store.dispatch({ type: 'overlay/opened', overlay: 'imageViewer' })
        } else {
          // A link straight to a video plays on request (mpv streams it); nothing is fetched
          // for a thumbnail, so the message stays as it is until you press v.
          const videoLink = firstVideoLink(selectSelectedMessage(s))
          if (videoLink !== null && onPlayVideoLink !== undefined) {
            onPlayVideoLink(videoLink)
          } else {
            store.dispatch({
              type: 'notice/shown',
              message: 'No image or video on the selected message.',
            })
          }
        }
        break
      case 'open':
        // ⏎ opens the action menu on the selected message (the "dropdown").
        if (conv.chat !== null && s.selectedMessageId !== null) {
          store.dispatch({ type: 'overlay/opened', overlay: 'conversationActions' })
        }
        break
      case 'compose':
        if (conv.chat !== null) store.dispatch({ type: 'focus/changed', focus: 'compose' })
        break
      case 'retry':
        if (conv.chat !== null && failed !== null) {
          onRetry(conv.chat.id, failed.clientId, failed.text)
        }
        break
      case 'archive-chat':
        if (conv.chat !== null) onArchiveChat(conv.chat.id)
        break
      case 'back':
        // Leave the conversation: drop the cursor and step out to the inbox.
        store.dispatch({ type: 'messageSelection/cleared' })
        store.dispatch({ type: 'focus/changed', focus: 'inbox' })
        break
      default:
        break
    }
  })

  const sendTarget = chatOpen ? selectSendTarget(state, selectedChatId) : null
  const replyContext = selectReplyContext(state)
  const editTarget = selectEditTarget(state)
  const composePane = chatOpen ? (
    <Compose
      key={`${selectedChatId}:${state.editing ?? ''}`}
      draft={
        editTarget !== null
          ? htmlToPlainText(editTarget.text ?? '')
          : selectDraft(state, selectedChatId)
      }
      editing={editTarget !== null}
      focused={focus === 'compose'}
      targetLabel={sendTarget?.network ?? null}
      targetColor={
        sendTarget !== null ? networkColor(sendTarget.network, networkColors) : undefined
      }
      onTab={sendTarget !== null ? () => {} : undefined}
      hasFailedSend={failedSend !== null}
      replyContext={replyContext}
      hasImage={state.pendingImages[selectedChatId] !== undefined}
      onEdit={(text) => {
        // Edit mode has its own text; never overwrite the chat's saved draft with it.
        if (store.getState().editing !== null) return
        store.dispatch({ type: 'draft/changed', chatId: selectedChatId, text })
        // Deleting the [Image] token drops the image, like the placeholder in Teams.
        if (!text.includes(IMAGE_TOKEN)) {
          store.dispatch({ type: 'image/cleared', chatId: selectedChatId })
        }
      }}
      onSend={(text) => {
        const editingId = store.getState().editing
        if (editingId !== null) {
          onEditMessage?.(selectedChatId, editingId, text)
          store.dispatch({ type: 'focus/changed', focus: 'conversation' })
          return
        }
        onSend(
          selectedChatId,
          store.getState().pendingImages[selectedChatId] !== undefined
            ? text.replace(IMAGE_TOKEN, '').trim()
            : text,
          store.getState().replyTo ?? undefined
        )
      }}
      onPasteImage={async () => {
        const result = await onPasteImage(selectedChatId)
        if (typeof result === 'string') store.dispatch({ type: 'notice/shown', message: result })
        return result === null
          ? { image: true as const }
          : typeof result === 'string'
            ? null
            : result
      }}
      onBlur={() => store.dispatch({ type: 'focus/changed', focus: 'conversation' })}
      onCancelReply={() => store.dispatch({ type: 'reply/cancelled' })}
      onCancelEdit={() => store.dispatch({ type: 'edit/cancelled' })}
    />
  ) : null

  const settingsFlyout =
    state.overlay === 'settingsMenu' ? (
      <SettingsMenu cursor={state.settingsCursor} />
    ) : state.overlay === 'muteMenu' ? (
      <MuteMenu
        options={muteOptionsFor(
          state.selectedChatId !== null && state.chats[state.selectedChatId]?.isMuted === true
        )}
        cursor={state.muteCursor}
      />
    ) : state.overlay === 'themePicker' ? (
      <ThemePicker names={themeNames} cursor={state.themeCursor} active={state.themeName} />
    ) : null

  const infoMessage = state.overlay === 'messageInfo' ? selectSelectedMessage(state) : null

  const viewedImage =
    state.overlay === 'imageViewer' ? firstPreviewAttachment(selectSelectedMessage(state)) : null

  const overlayPane =
    state.overlay === 'help' ? (
      <HelpOverlay groups={helpGroups(keymap)} />
    ) : state.overlay === 'search' ? (
      <SearchPalette
        query={state.searchQuery}
        results={searchChats(state.searchQuery, rows)}
        cursor={state.searchCursor}
      />
    ) : state.overlay === 'messageSearch' ? (
      <MessageSearchPalette state={state.messageSearch} />
    ) : null

  // The action menu / emoji picker are NOT full-screen overlays — they float
  // over the conversation, anchored on the message cursor, so the panes stay
  // mounted (no full-screen redraw). ConversationView positions them.
  const conversationMenu: ConversationMenu =
    state.overlay === 'conversationActions'
      ? { kind: 'actions', actionCursor: state.actionCursor }
      : state.overlay === 'emojiPicker'
        ? { kind: 'emoji', emojiCursor: state.emojiCursor }
        : state.overlay === 'emojiSearch'
          ? { kind: 'emojiSearch', query: state.emojiQuery, cursor: state.emojiResultCursor }
          : null

  return (
    <ThemeProvider theme={theme}>
      <box style={{ flexDirection: 'column', width: '100%', height: '100%', position: 'relative' }}>
        {overlayPane ??
          (narrow ? (
            // No rail column when narrow; rail focus still shows the list (which
            // re-filters as you switch networks), scope visible in the status bar.
            focus === 'inbox' || focus === 'rail' ? (
              <InboxPane
                rows={rows}
                grow
                focused={focus === 'inbox' || focus === 'rail'}
                networkColors={networkColors}
                density={state.density}
              />
            ) : (
              <box style={{ flexDirection: 'column', flexGrow: 1 }}>
                <ConversationView
                  conversation={conversation}
                  focused={focus === 'conversation'}
                  menu={conversationMenu}
                  onScroll={onWheelScroll}
                  networkColors={networkColors}
                  density={state.density}
                  loadingOlder={pendingOlder !== null}
                  replyToId={state.replyTo}
                  unreadAnchorId={state.unreadAnchor}
                  previewCache={previewCache}
                />
                {composePane}
              </box>
            )
          ) : (
            <box style={{ flexDirection: 'row', flexGrow: 1 }}>
              <NetworkRail
                entries={rail}
                unreadOnly={state.filter.unreadOnly}
                focused={focus === 'rail'}
                networkColors={networkColors}
              />
              <InboxPane
                rows={rows}
                focused={focus === 'inbox'}
                networkColors={networkColors}
                density={state.density}
              />
              <box style={{ flexDirection: 'column', flexGrow: 1 }}>
                <ConversationView
                  conversation={conversation}
                  focused={focus === 'conversation'}
                  menu={conversationMenu}
                  onScroll={onWheelScroll}
                  networkColors={networkColors}
                  density={state.density}
                  loadingOlder={pendingOlder !== null}
                  replyToId={state.replyTo}
                  unreadAnchorId={state.unreadAnchor}
                  previewCache={previewCache}
                />
                {composePane}
              </box>
            </box>
          ))}
        {/* Anchored on the root, not on the rail: at 8 columns the rail clips
            its own absolute children and the menu renders as a stub. Sits just
            above the status bar, by the rail's Settings entry. */}
        {settingsFlyout !== null ? (
          <box style={{ position: 'absolute', bottom: 1, left: 1, zIndex: 30 }}>
            {settingsFlyout}
          </box>
        ) : null}
        <StatusBar
          banner={banner}
          accountCount={state.accountOrder.length}
          scopeLabel={scopeLabel}
          archived={state.filter.archived}
          unreadOnly={state.filter.unreadOnly}
          notice={state.notice}
          refreshing={state.refreshing}
          keyHint={keyHint}
        />
        {state.overlay === 'linkMenu' ? (
          <box
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: '100%',
              zIndex: 40,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <LinkMenu
              links={messageLinks(selectSelectedMessage(state))}
              cursor={state.linkCursor}
            />
          </box>
        ) : null}
        {infoMessage !== null ? (
          <MessageInfo
            message={infoMessage}
            cursor={state.linkCursor}
            scrollOffset={state.infoScroll}
            names={reactorNames(selectActiveConversation(state).messages)}
            cache={previewCache}
          />
        ) : null}
        {viewedImage !== null ? (
          <ImageViewer
            attachmentId={viewedImage.id}
            fileName={viewedImage.fileName}
            video={isVideoAttachment(viewedImage) && !isImageAttachment(viewedImage)}
            cache={previewCache}
          />
        ) : null}
      </box>
    </ThemeProvider>
  )
}
