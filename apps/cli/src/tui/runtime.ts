import type {
  MessageHistoryPage,
  MessageSearchOptions,
  MessageSearchPage,
} from '@/beeper/client.ts'
import { isLinkedAttachment, isVideoLink } from '@/state/links.ts'
import { formatSize, isGifAttachment } from '@/state/message-format.ts'
import { PlaybackError } from '@/tui/video-play.ts'
import { BeeperError, normalizeError } from '@/beeper/errors.ts'
import type {
  Account,
  AttachmentSummary,
  ChatSummary,
  SendResult,
  ServerInfo,
} from '@/beeper/types.ts'
import type { OpenTypeHint } from '@/tui/os-open.ts'
import type { WatchEvent } from '@/beeper/watch-protocol.ts'
import type { WatchStatus } from '@/beeper/watch.ts'
import type { AppEvent, AppState, ConnectionState, PendingImage } from '@/state/types.ts'
import { selectInboxRows, selectSelectedMessage } from '@/state/selectors.ts'
import { findUnreadAnchor } from '@/state/unread.ts'
import { checkCapability } from '@/state/capabilities.ts'
import type { MuteOption } from '@/state/mute.ts'
import { localSearchMessages, toHit } from '@/tui/message-search.ts'

/**
 * The adapter surface the runtime needs. `BeeperAdapter` satisfies it; tests
 * pass a fake so the boot sequence is exercised without a live Beeper.
 */
export interface Gateway {
  getInfo(): Promise<ServerInfo>
  listAccounts(): Promise<Account[]>
  listChats(options?: { limit?: number }): Promise<ChatSummary[]>
  listMessages(
    chatId: string,
    options?: { limit?: number; cursor?: string }
  ): Promise<MessageHistoryPage>
  sendMessage(
    chatId: string,
    text: string,
    options?: {
      replyToId?: string
      attachment?: { uploadID: string; fileName?: string; mimeType?: string }
    }
  ): Promise<SendResult>
  uploadAsset(bytes: Uint8Array, mimeType: string, fileName: string): Promise<{ uploadID: string }>
  getChat(chatId: string): Promise<ChatSummary>
  searchMessages(query: string, options?: MessageSearchOptions): Promise<MessageSearchPage>
  setArchived(chatId: string, archived: boolean): Promise<void>
  setMuted(chatId: string, muted: boolean): Promise<void>
  markRead(chatId: string): Promise<void>
  addReaction(chatId: string, messageId: string, reactionKey: string): Promise<void>
  editMessage(chatId: string, messageId: string, text: string): Promise<void>
  downloadAttachment(id: string): Promise<{ localPath: string }>
}

export interface SendParams {
  chatId: string
  /** Stable client id linking the optimistic message to its result. */
  clientId: string
  text: string
  /** ISO timestamp (injected by the caller so this stays deterministic). */
  timestamp: string
  /** When present, send as a reply to this message id (capability-gated upstream). */
  replyToId?: string
  /** Underlying chat to deliver to (merged chats). Defaults to `chatId`. */
  targetChatId?: string
  /** A pasted image to upload and attach. If the upload fails the send fails (nothing is
   *  sent without it). */
  image?: PendingImage
}

type Dispatch = (event: AppEvent) => void

/** Map an adapter failure onto a connection state. */
function connectionForError(error: BeeperError): 'unreachable' | 'unauthorized' {
  return error.kind === 'unauthorized' ? 'unauthorized' : 'unreachable'
}

/**
 * Boot: connect, load server info + accounts + chats, and land in a `connected`
 * state — or a visible, named degraded state on failure. Resolves to whether it
 * fully loaded, so the caller can resync once the live socket connects. Never throws; the UI
 * always has an honest connection state to render (CLAUDE.md invariant 8).
 */
export async function bootstrap(gateway: Gateway, dispatch: Dispatch): Promise<boolean> {
  dispatch({ type: 'connection/changed', state: 'connecting' })
  try {
    const server = await gateway.getInfo()
    dispatch({ type: 'server/loaded', server })

    const accounts = await gateway.listAccounts()
    dispatch({ type: 'accounts/loaded', accounts })

    const chats = await gateway.listChats()
    dispatch({ type: 'chats/loaded', chats })

    dispatch({ type: 'error/cleared' })
    dispatch({ type: 'connection/changed', state: 'connected' })
    return true
  } catch (err) {
    const error = normalizeError(err)
    dispatch({ type: 'connection/changed', state: connectionForError(error) })
    dispatch({ type: 'error/raised', kind: error.kind, message: error.message })
    return false
  }
}

/** Re-fetch chats (manual refresh; the live watch normally keeps the list current). */
export async function refreshChats(gateway: Gateway, dispatch: Dispatch): Promise<void> {
  dispatch({ type: 'refresh/changed', active: true })
  // Hold the indicator briefly so a fast refresh is still visible.
  const minVisible = new Promise((resolve) => setTimeout(resolve, 600))
  try {
    const chats = await gateway.listChats()
    dispatch({ type: 'chats/loaded', chats })
  } catch (err) {
    const error = normalizeError(err)
    dispatch({ type: 'connection/changed', state: connectionForError(error) })
    dispatch({ type: 'error/raised', kind: error.kind, message: error.message })
  } finally {
    await minVisible
    dispatch({ type: 'refresh/changed', active: false })
  }
}

/**
 * Open a chat: select it, focus the conversation, and load the most recent page
 * of messages. Errors surface as a connection/error state, never a crash.
 */
export async function openChat(
  gateway: Gateway,
  dispatch: Dispatch,
  chatId: string,
  getState?: () => AppState
): Promise<void> {
  dispatch({ type: 'chat/selected', chatId })
  dispatch({ type: 'focus/changed', focus: 'conversation' })
  try {
    const chat = getState?.().chats[chatId]
    if (chat?.mergedChatIds !== undefined) {
      void loadMergeSources(gateway, dispatch, chatId, chat.mergedChatIds)
    }
    const page = await gateway.listMessages(chatId)
    dispatch({
      type: 'messages/loaded',
      chatId,
      messages: page.messages,
      page: 'initial',
      hasMoreOlder: page.hasMore,
      olderCursor: page.cursor,
    })
    if (getState !== undefined) {
      await anchorFirstUnread(gateway, dispatch, getState, chatId)
      await markChatRead(gateway, dispatch, getState, chatId)
    }
  } catch (err) {
    const error = normalizeError(err)
    dispatch({ type: 'error/raised', kind: error.kind, message: error.message })
  }
}

/** Mark an opened chat read in Beeper, then clear its local unread count so the inbox
 *  dot goes away. Runs after the Unread divider is anchored (the divider survives).
 *  A failure is silent: the chat just stays unread, which is honest. */
async function markChatRead(
  gateway: Gateway,
  dispatch: Dispatch,
  getState: () => AppState,
  chatId: string
): Promise<void> {
  const chat = getState().chats[chatId]
  if (chat === undefined || chat.unreadCount === 0) return
  try {
    await Promise.all((chat.mergedChatIds ?? [chatId]).map((id) => gateway.markRead(id)))
    const current = getState().chats[chatId]
    if (current !== undefined) {
      dispatch({ type: 'chats/upserted', chat: { ...current, unreadCount: 0 } })
    }
  } catch {
    // Leave the chat unread; the next refresh reflects Beeper's real state.
  }
}

/** Resolve which platforms a merged chat can send to. A source that fails to load is
 *  left out; with none left the chat shows no target and sends to the merged chat. */
async function loadMergeSources(
  gateway: Gateway,
  dispatch: Dispatch,
  chatId: string,
  ids: string[]
): Promise<void> {
  const results = await Promise.all(
    ids.map(async (id) => {
      try {
        const source = await gateway.getChat(id)
        return { chatId: id, network: source.network, accountId: source.accountId }
      } catch {
        return null
      }
    })
  )
  const sources = results.filter((r) => r !== null)
  dispatch({ type: 'merge/sourcesLoaded', chatId, sources })
}

/** Most extra pages fetched hunting for the first unread message, so a chat with
 *  a huge backlog cannot pull unbounded history into memory. */
export const MAX_UNREAD_PAGES = 10

/** Find the first message you had not read, paging back while it is not yet
 *  loaded, then anchor the Unread divider there. Read-only: it fetches history
 *  and never marks anything read. */
async function anchorFirstUnread(
  gateway: Gateway,
  dispatch: Dispatch,
  getState: () => AppState,
  chatId: string
): Promise<void> {
  for (let pages = 0; ; pages += 1) {
    const window = getState().messagesByChat[chatId]
    const { anchorId, needsOlder } = findUnreadAnchor(window)
    const cursor = window?.olderCursor ?? null
    if (needsOlder && cursor !== null && pages < MAX_UNREAD_PAGES) {
      const older = await gateway.listMessages(chatId, { cursor })
      dispatch({
        type: 'messages/loaded',
        chatId,
        messages: older.messages,
        page: 'older',
        hasMoreOlder: older.hasMore,
        olderCursor: older.cursor,
      })
      continue
    }
    if (anchorId !== null) dispatch({ type: 'unreadAnchor/set', chatId, messageId: anchorId })
    return
  }
}

/** Attempt delivery, reconciling to sent or failed. Shared by send + retry.
 *  On success we only confirm the optimistic message (flip it to 'sent'); the
 *  real server message arrives via the live echo and reconciles by text in the
 *  reducer — so we never synthesize a duplicate with a guessed id. */
async function attemptSend(
  gateway: Gateway,
  dispatch: Dispatch,
  params: SendParams
): Promise<void> {
  try {
    const attachment =
      params.image !== undefined
        ? {
            ...(await gateway.uploadAsset(
              params.image.bytes,
              params.image.mimeType,
              params.image.fileName
            )),
            fileName: params.image.fileName,
            mimeType: params.image.mimeType,
          }
        : undefined
    await gateway.sendMessage(params.targetChatId ?? params.chatId, params.text, {
      ...(params.replyToId !== undefined ? { replyToId: params.replyToId } : {}),
      ...(attachment !== undefined ? { attachment } : {}),
    })
    dispatch({ type: 'send/succeeded', chatId: params.chatId, clientId: params.clientId })
  } catch {
    // A failed send stays visible on the message; never a silent success
    // (invariant 5). The error kind isn't surfaced globally — the message
    // carries the failure and can be retried.
    dispatch({ type: 'send/failed', chatId: params.chatId, clientId: params.clientId })
  }
}

/**
 * Send a message. This is the ONLY path that emits `send/requested`, and it is
 * only ever called from an explicit user send action (invariant 5). The message
 * appears immediately as pending, the draft clears, then it reconciles.
 */
export async function submitSend(
  gateway: Gateway,
  dispatch: Dispatch,
  params: SendParams
): Promise<void> {
  dispatch({
    type: 'send/requested',
    chatId: params.chatId,
    clientId: params.clientId,
    text: params.text,
    timestamp: params.timestamp,
    ...(params.replyToId !== undefined ? { replyToId: params.replyToId } : {}),
    ...(params.targetChatId !== undefined ? { targetChatId: params.targetChatId } : {}),
  })
  dispatch({ type: 'draft/changed', chatId: params.chatId, text: '' })
  if (params.image !== undefined) dispatch({ type: 'image/cleared', chatId: params.chatId })
  await attemptSend(gateway, dispatch, params)
}

/** Retry a previously failed send (explicit user action). */
export async function retrySend(
  gateway: Gateway,
  dispatch: Dispatch,
  params: SendParams
): Promise<void> {
  dispatch({ type: 'send/retried', chatId: params.chatId, clientId: params.clientId })
  await attemptSend(gateway, dispatch, params)
}

// ── Message search ──────────────────────────────────────────────────────

/**
 * Run a message search through the adapter and dispatch the results. Honest
 * about coverage (invariant 8):
 *  - server honored the scope → results as-is, flagged `partial` only if capped;
 *  - server ignored a chat scope → filter to the scope locally and label it;
 *  - server search failed → fall back to searching loaded history, labeled
 *    partial, or a named error state when even that is empty.
 * `getState` is read after the await so hits are enriched with current chats.
 */
export async function runMessageSearch(
  gateway: Gateway,
  dispatch: Dispatch,
  getState: () => AppState,
  query: string,
  scopeChatId: string | null
): Promise<void> {
  dispatch({ type: 'messageSearch/requested' })
  try {
    const page = await gateway.searchMessages(
      query,
      scopeChatId !== null ? { chatId: scopeChatId } : {}
    )
    const state = getState()
    if (scopeChatId !== null && !page.scopeHonored) {
      const scoped = page.messages
        .filter((m) => m.chatId === scopeChatId)
        .map((m) => toHit(state, m))
      dispatch({
        type: 'messageSearch/resultsLoaded',
        results: scoped,
        partial: true,
        note: 'Scoped locally — server search is chat-wide',
      })
      return
    }
    dispatch({
      type: 'messageSearch/resultsLoaded',
      results: page.messages.map((m) => toHit(state, m)),
      partial: page.capped,
      note: page.capped ? 'Showing first results' : null,
    })
  } catch {
    // Server search unavailable: fall back to loaded history, clearly partial.
    const local = localSearchMessages(getState(), query, scopeChatId)
    if (local.length > 0) {
      dispatch({
        type: 'messageSearch/resultsLoaded',
        results: local,
        partial: true,
        note: 'Local results — server search unavailable',
      })
    } else {
      dispatch({ type: 'messageSearch/failed', note: 'Search unavailable' })
    }
  }
}

// ── Archive ─────────────────────────────────────────────────────────────

/**
 * Archive or unarchive a chat (toggles based on its current state). Works from
 * either the chat list or an open conversation — the target is passed in, not
 * assumed to be the open chat. Capability-gated: if the platform reports archive
 * isn't supported, we show a named notice and make no call (degrade visibly,
 * invariant 8).
 *
 * **Optimistic:** the flip is applied to state immediately (so the UI responds
 * instantly) and the network call runs in the background. On failure we revert
 * the flip and surface a named notice — never a silent fake success: a failed
 * archive visibly reappears and says why. The full chat object is reconciled
 * later by the live `chat.upserted` event. The selection moves to the
 * neighbouring chat (below, else above) so the list cursor stays put for quick
 * successive archiving.
 */
export async function archiveChat(
  gateway: Gateway,
  dispatch: Dispatch,
  getState: () => AppState,
  chatId: string
): Promise<void> {
  const chat = getState().chats[chatId]
  if (chat === undefined) return
  const capability = checkCapability(chat, 'archive')
  if (!capability.allowed) {
    dispatch({ type: 'notice/shown', message: capability.notice })
    return
  }
  const archived = !chat.isArchived
  // Neighbour to land on, chosen from the list that still contains the target.
  const rows = selectInboxRows(getState())
  const index = rows.findIndex((r) => r.id === chatId)
  const nextId = index === -1 ? null : (rows[index + 1]?.id ?? rows[index - 1]?.id ?? null)

  // Apply the change up front — instant feedback.
  dispatch({ type: 'chats/upserted', chat: { ...chat, isArchived: archived } })
  dispatch({ type: 'chat/selected', chatId: nextId })
  dispatch({ type: 'focus/changed', focus: 'inbox' })
  dispatch({ type: 'notice/shown', message: archived ? 'Chat archived.' : 'Chat unarchived.' })

  try {
    await gateway.setArchived(chatId, archived)
  } catch (err) {
    // Roll back the optimistic flip and say why.
    const current = getState().chats[chatId] ?? chat
    dispatch({ type: 'chats/upserted', chat: { ...current, isArchived: chat.isArchived } })
    const error = normalizeError(err)
    dispatch({
      type: 'notice/shown',
      message: `Couldn't ${archived ? 'archive' : 'unarchive'} — ${error.message}`,
    })
  }
}

/**
 * Mute (for a duration, or forever) or unmute a chat from an explicit pick in the mute
 * menu. Beeper's mute is a boolean, so a timed mute also records when it lapses in
 * `muteUntil` and `expireMutes` lifts it. Applied optimistically; a rejection rolls the
 * chat and its timer back and says why (invariant 8).
 */
export async function muteChat(
  gateway: Gateway,
  dispatch: Dispatch,
  getState: () => AppState,
  chatId: string,
  option: MuteOption,
  now: number
): Promise<void> {
  const chat = getState().chats[chatId]
  if (chat === undefined) return
  const muted = option.id !== 'unmute'
  const until = muted && option.durationMs !== null ? now + option.durationMs : null
  const previousUntil = getState().muteUntil[chatId] ?? null

  dispatch({ type: 'chats/upserted', chat: { ...chat, isMuted: muted } })
  dispatch({ type: 'mute/expirySet', chatId, until })
  dispatch({
    type: 'notice/shown',
    message: !muted
      ? 'Chat unmuted.'
      : until === null
        ? 'Chat muted.'
        : `Chat muted for ${option.label}.`,
  })

  try {
    await gateway.setMuted(chatId, muted)
  } catch (err) {
    const current = getState().chats[chatId] ?? chat
    dispatch({ type: 'chats/upserted', chat: { ...current, isMuted: chat.isMuted } })
    dispatch({ type: 'mute/expirySet', chatId, until: previousUntil })
    const error = normalizeError(err)
    dispatch({
      type: 'notice/shown',
      message: `Couldn't ${muted ? 'mute' : 'unmute'} - ${error.message}`,
    })
  }
}

/**
 * Lift every timed mute whose time has come. A chat that is no longer muted (changed
 * elsewhere) just has its timer dropped, so we never unmute something the user
 * re-muted themselves.
 */
export async function expireMutes(
  gateway: Gateway,
  dispatch: Dispatch,
  getState: () => AppState,
  now: number
): Promise<void> {
  for (const [chatId, until] of Object.entries(getState().muteUntil)) {
    if (until > now) continue
    const chat = getState().chats[chatId]
    if (chat === undefined || !chat.isMuted) {
      dispatch({ type: 'mute/expirySet', chatId, until: null })
      continue
    }
    await muteChat(
      gateway,
      dispatch,
      getState,
      chatId,
      { id: 'unmute', label: 'Unmute', durationMs: null },
      now
    )
  }
}

/**
 * Add a reaction to a message — only ever from an explicit user pick in the
 * emoji picker (invariant 5). Capability-gated: a network that reports no
 * reaction support gets a named notice instead of a dead menu (invariant 8).
 * There's no optimistic display — the reaction count is read-only and reconciled
 * by the live update / next fetch — so success is claimed only after the call
 * resolves; a failure says why.
 */
export async function sendReaction(
  gateway: Gateway,
  dispatch: Dispatch,
  getState: () => AppState,
  chatId: string,
  messageId: string,
  reactionKey: string
): Promise<void> {
  const chat = getState().chats[chatId]
  if (chat === undefined) return
  const capability = checkCapability(chat, 'react')
  if (!capability.allowed) {
    dispatch({ type: 'notice/shown', message: capability.notice })
    return
  }
  try {
    await gateway.addReaction(chatId, messageId, reactionKey)
    dispatch({ type: 'message/reacted', chatId, messageId, reactionKey })
    dispatch({ type: 'notice/shown', message: `Reacted ${reactionKey}` })
  } catch (err) {
    const error = normalizeError(err)
    dispatch({ type: 'notice/shown', message: `Couldn't react — ${error.message}` })
  }
}

/** Submit an edit of your own message. Only ever called from an explicit send
 *  action in edit mode (invariant 5). Success updates the message in place;
 *  failure keeps the original and says so (invariant 8). */
export async function submitEdit(
  gateway: Gateway,
  dispatch: Dispatch,
  chatId: string,
  messageId: string,
  text: string
): Promise<void> {
  try {
    await gateway.editMessage(chatId, messageId, text)
    dispatch({ type: 'message/edited', chatId, messageId, text })
    dispatch({ type: 'notice/shown', message: 'Message edited' })
  } catch (err) {
    const error = normalizeError(err)
    dispatch({ type: 'edit/cancelled' })
    dispatch({ type: 'notice/shown', message: `Couldn't edit - ${error.message}` })
  }
}

// ── Attachments ─────────────────────────────────────────────────────────

/** Opens a local file with the OS handler. Injected so the runtime stays pure /
 *  testable; the launch layer supplies the real `open`/`xdg-open` implementation.
 *  The path is passed as a process argument, never logged (invariant 6). */
export type FileOpener = (localPath: string, hint?: OpenTypeHint) => Promise<void>

/** Copies a downloaded file into the user's Downloads dir, returning the saved
 *  path (for the notice's *filename*, never the full path). Injected like `FileOpener`. */
export type FileSaver = (localPath: string, fileName: string) => Promise<{ savedName: string }>

/** The first attachment of the currently-selected message, or a reason it can't
 *  be acted on. Pure — shared by open + save so their preconditions match. The
 *  narrowed return type carries the id guarantee, so callers never re-check. */
function selectableAttachment(
  getState: () => AppState
): { attachment: AttachmentSummary & { id: string } } | { reason: string } {
  const message = selectSelectedMessage(getState())
  const attachment = message?.attachments?.[0]
  if (attachment === undefined) return { reason: 'No attachment on the selected message.' }
  if (attachment.id === undefined) return { reason: "This attachment can't be opened." }
  return { attachment: { ...attachment, id: attachment.id } }
}

/**
 * Download the selected message's first attachment and open it in the OS viewer.
 * Progress + failure are surfaced as notices; a failure never fakes success
 * (invariant 8) and no attachment path is ever put in a notice or log
 * (invariant 6 — the notice names the file, not its location).
 */
export async function openAttachment(
  gateway: Gateway,
  dispatch: Dispatch,
  getState: () => AppState,
  opener: FileOpener,
  linkOpener?: UrlOpener
): Promise<void> {
  const picked = selectableAttachment(getState)
  if ('reason' in picked) {
    dispatch({ type: 'notice/shown', message: picked.reason })
    return
  }
  const { attachment } = picked
  // An attachment that is only a web link has nothing in Beeper to download: open the link.
  if (isLinkedAttachment(attachment) && linkOpener !== undefined) {
    await openLink(dispatch, attachment.id, linkOpener)
    return
  }
  dispatch({ type: 'notice/shown', message: 'Opening attachment…' })
  try {
    const { localPath } = await gateway.downloadAttachment(attachment.id)
    await opener(localPath, { fileName: attachment.fileName, mimeType: attachment.mimeType })
    dispatch({ type: 'notice/shown', message: 'Opened attachment.' })
  } catch (err) {
    const error = normalizeError(err)
    dispatch({ type: 'notice/shown', message: `Couldn't open attachment — ${error.message}` })
  }
}

export type VideoPlayerFn = (localPath: string, options?: { loop?: boolean }) => Promise<void>

/**
 * Download the selected message's video and play it in the terminal.
 * The player owns the terminal while it runs, so this resolves only once playback is over.
 * A failure (no player installed, file gone) is a named notice, never a silent no-op
 * (invariant 8), and no path ever reaches a notice (invariant 6).
 */
export async function playVideo(
  gateway: Gateway,
  dispatch: Dispatch,
  getState: () => AppState,
  player: VideoPlayerFn
): Promise<void> {
  const picked = selectableAttachment(getState)
  if ('reason' in picked) {
    dispatch({ type: 'notice/shown', message: picked.reason })
    return
  }
  // Beeper reports no byte progress for a download, so show what is known: the size and the
  // time spent. The notice is replaced as soon as playback starts, or by the failure.
  const { fileSize } = picked.attachment
  const size = fileSize !== undefined ? ` (${formatSize(fileSize)})` : ''
  const started = Date.now()
  const showWaiting = () =>
    dispatch({
      type: 'notice/shown',
      message: `Downloading ${isGifAttachment(picked.attachment) ? 'GIF' : 'video'}${size}… ${Math.round((Date.now() - started) / 1000)}s`,
    })
  showWaiting()
  const ticker = setInterval(showWaiting, 1000)
  try {
    const { localPath } = await gateway.downloadAttachment(picked.attachment.id)
    clearInterval(ticker)
    dispatch({ type: 'notice/cleared' })
    await player(localPath, { loop: isGifAttachment(picked.attachment) })
  } catch (err) {
    clearInterval(ticker)
    // A playback error carries its own plain-language reason (no path in it).
    const reason = err instanceof PlaybackError ? err.message : normalizeError(err).message
    dispatch({ type: 'notice/shown', message: `Couldn't play video — ${reason}` })
  }
}

/**
 * Play a video link from a message, only when the user asks (`v` on it).
 * The player (mpv) makes the request, as the browser does for `o`; the app fetches nothing
 * itself and never shows the URL in a notice (invariant 6).
 */
export async function playVideoLink(
  dispatch: Dispatch,
  url: string,
  player: VideoPlayerFn
): Promise<void> {
  if (!isVideoLink(url)) {
    dispatch({ type: 'notice/shown', message: "Couldn't play video — not a video link" })
    return
  }
  dispatch({ type: 'notice/shown', message: 'Playing video link… (Beeper is not involved)' })
  try {
    await player(url)
    dispatch({ type: 'notice/cleared' })
  } catch (err) {
    const reason = err instanceof PlaybackError ? err.message : normalizeError(err).message
    dispatch({ type: 'notice/shown', message: `Couldn't play video — ${reason}` })
  }
}

export type UrlOpener = (url: string) => Promise<void>

/** Open a link from a message in the browser. The notice never includes the URL (invariant 6). */
export async function openLink(dispatch: Dispatch, url: string, opener: UrlOpener): Promise<void> {
  try {
    await opener(url)
    dispatch({ type: 'notice/shown', message: 'Opened link in browser.' })
  } catch (err) {
    const error = normalizeError(err)
    dispatch({ type: 'notice/shown', message: `Couldn't open link — ${error.message}` })
  }
}

/**
 * Download the selected message's first attachment and copy it to Downloads.
 * Same honesty guarantees as `openAttachment`; the success notice names the
 * saved file, not the path.
 */
export async function saveAttachment(
  gateway: Gateway,
  dispatch: Dispatch,
  getState: () => AppState,
  saver: FileSaver
): Promise<void> {
  const picked = selectableAttachment(getState)
  if ('reason' in picked) {
    dispatch({ type: 'notice/shown', message: picked.reason })
    return
  }
  const { attachment } = picked
  dispatch({ type: 'notice/shown', message: 'Saving attachment…' })
  try {
    const { localPath } = await gateway.downloadAttachment(attachment.id)
    const { savedName } = await saver(localPath, attachment.fileName ?? attachment.kind)
    dispatch({ type: 'notice/shown', message: `Saved ${savedName} to Downloads.` })
  } catch (err) {
    const error = normalizeError(err)
    dispatch({ type: 'notice/shown', message: `Couldn't save attachment — ${error.message}` })
  }
}

// ── Live updates ────────────────────────────────────────────────────────

/** Map a watch socket status to the app connection state (null = leave as-is). */
export function watchStatusToConnection(status: WatchStatus): ConnectionState | null {
  switch (status) {
    case 'connecting':
      return 'connecting'
    case 'reconnecting':
      return 'unreachable'
    case 'connected':
      return 'connected'
    case 'closed':
      return null
  }
}

/**
 * Apply one parsed watch event to state. Inbound messages flow through
 * `message/received` (deduped by id in the reducer, so replays are safe and
 * never trigger a send). A `chat.upserted` carries no chat body, so we refetch
 * the one chat to refresh its inbox row.
 */
export async function applyWatchEvent(
  gateway: Gateway,
  dispatch: Dispatch,
  event: WatchEvent
): Promise<void> {
  switch (event.kind) {
    case 'messages':
      for (const message of event.messages) dispatch({ type: 'message/received', message })
      break
    case 'chat-upserted':
      try {
        dispatch({ type: 'chats/upserted', chat: await gateway.getChat(event.chatId) })
      } catch {
        // A failed single-chat refresh is non-fatal; the next resync catches up.
      }
      break
    default:
      // ready / subscribed / error / deletes / unknown — nothing to apply yet.
      break
  }
}

/**
 * Close the gap after a reconnect: refetch chat summaries and the active chat's
 * recent tail. Dedup by id in the reducer means replayed events can't duplicate
 * messages (CLAUDE.md invariant 5 — no send on replay).
 */
export async function resyncAfterReconnect(
  gateway: Gateway,
  dispatch: Dispatch,
  activeChatId: string | null
): Promise<void> {
  await refreshChats(gateway, dispatch)
  if (activeChatId === null) return
  try {
    const page = await gateway.listMessages(activeChatId)
    dispatch({
      type: 'messages/loaded',
      chatId: activeChatId,
      messages: page.messages,
      page: 'newer',
      hasMoreOlder: page.hasMore,
      olderCursor: page.cursor,
    })
  } catch {
    // Non-fatal; live events will fill in.
  }
}

/** Page one step further back in a chat's history using the stored cursor. */
export async function loadOlderMessages(
  gateway: Gateway,
  dispatch: Dispatch,
  chatId: string,
  cursor: string
): Promise<void> {
  try {
    const page = await gateway.listMessages(chatId, { cursor })
    dispatch({
      type: 'messages/loaded',
      chatId,
      messages: page.messages,
      page: 'older',
      hasMoreOlder: page.hasMore,
      olderCursor: page.cursor,
    })
  } catch (err) {
    const error = normalizeError(err)
    dispatch({ type: 'error/raised', kind: error.kind, message: error.message })
  }
}
