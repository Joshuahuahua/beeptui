import { MERGED_NETWORK } from '@/beeper/types.ts'
import type { ChatSummary } from '@/beeper/types.ts'
import { MERGED_SCOPE_ID, RAIL_ARCHIVED_ID, RAIL_SETTINGS_ID } from '@/state/types.ts'
import type { AppState, ConnectionState, MergeSource, MessageEntity } from '@/state/types.ts'
import { htmlToPlainText } from '@/state/message-html.ts'

/**
 * Derived views over `AppState`. Pure functions — the UI reads these and never
 * reaches into raw state shape, so rendering stays decoupled from storage.
 */

export interface InboxRow {
  id: string
  title: string
  network: string
  unreadCount: number
  hasUnread: boolean
  isMuted: boolean
  isArchived: boolean
  isSelected: boolean
}

/** The rail scope a chat lives under: its account, or `merged` for merged chats
 *  (which Beeper files under its own `matrix` account, but the user sees as a network). */
export function chatScopeId(chat: ChatSummary): string {
  return chat.mergedChatIds !== undefined ? MERGED_SCOPE_ID : chat.accountId
}

/** The platform a merged chat currently sends to, or null for a non-merged chat
 *  (or one whose sources haven't loaded yet). */
/** Which source a merged chat sends to: the user's Tab choice, else the platform of the
 *  latest message in the merge (yours or theirs), else the first source. */
export function sendTargetIndex(state: AppState, chatId: string): number {
  const chosen = state.sendTargets[chatId]
  if (chosen !== undefined) return chosen
  const sources = state.mergeSources[chatId] ?? []
  const items = state.messagesByChat[chatId]?.items ?? []
  const last = items.findLast((m) => m.status !== 'failed')
  if (last === undefined) return 0
  const byChat = sources.findIndex((s) => s.chatId === last.chatId)
  if (byChat >= 0) return byChat
  const byAccount = sources.findIndex(
    (s) => s.accountId !== undefined && s.accountId === last.accountId
  )
  return Math.max(0, byAccount)
}

/** Maps a message to the platform of the merged-chat source it came from, or undefined
 *  when there are fewer than two sources or the message matches none. */
export function platformResolver(
  sources: readonly MergeSource[] | undefined
): ((message: MessageEntity) => string | undefined) | undefined {
  if (sources === undefined || sources.length < 2) return undefined
  return (message) =>
    (
      sources.find((s) => s.chatId === message.chatId) ??
      sources.find((s) => s.accountId !== undefined && s.accountId === message.accountId)
    )?.network
}

export function selectSendTarget(
  state: AppState,
  chatId: string
): { chatId: string; network: string; index: number; count: number } | null {
  const sources = state.mergeSources[chatId]
  if (sources === undefined || sources.length === 0) return null
  const index = Math.min(sendTargetIndex(state, chatId), sources.length - 1)
  const source = sources[index]
  if (source === undefined) return null
  return { chatId: source.chatId, network: source.network, index, count: sources.length }
}

/** Scope ids in rail order: 'all', then `merged` (only when a merged chat exists),
 *  then each account. */
export function selectScopeOrder(state: AppState): string[] {
  const hasMerged = Object.values(state.chats).some((c) => c.mergedChatIds !== undefined)
  return ['all', ...(hasMerged ? [MERGED_SCOPE_ID] : []), ...state.accountOrder]
}

/** Does a chat pass the current inbox filter (scope + archived + unreadOnly)?
 *  Exported for the reducer, which seeds the inbox cursor onto the first chat a
 *  user can actually see. */
export function matchesFilter(chat: ChatSummary, filter: AppState['filter']): boolean {
  if (filter.scope !== 'all' && chatScopeId(chat) !== filter.scope) return false
  if (chat.isArchived !== filter.archived) return false
  if (filter.unreadOnly && chat.unreadCount === 0) return false
  return true
}

export function selectInboxRows(state: AppState): InboxRow[] {
  const rows: InboxRow[] = []
  for (const id of state.chatOrder) {
    const chat = state.chats[id]
    if (!chat) continue
    if (!matchesFilter(chat, state.filter)) continue
    rows.push({
      id: chat.id,
      title: chat.title,
      network: chat.network,
      unreadCount: chat.unreadCount,
      hasUnread: chat.unreadCount > 0,
      isMuted: chat.isMuted,
      isArchived: chat.isArchived,
      isSelected: state.selectedChatId === chat.id,
    })
  }
  return rows
}

/** One entry in the leftmost network rail. */
export interface NetworkRailEntry {
  /** 'all', an account id, or 'archived' (the toggle entry). */
  id: string
  /** Display label: 'All', the network name, or 'Archived'. */
  label: string
  /** Network name for the marker, or null for the 'all'/'archived' entries. */
  network: string | null
  /** Unread total within the current archived view (ignores the unread-only toggle). */
  unreadCount: number
  /** True when this is the active scope (scope entries only). */
  isSelected: boolean
  /** True when the rail cursor rests on this entry. */
  isCursor: boolean
  /** A scope entry, the Archived toggle, or the Settings flyout opener. */
  kind: 'scope' | 'archived' | 'settings'
  /** For the Archived entry: whether the archived view is currently on. */
  active?: boolean
}

/**
 * The network rail: an 'All' entry followed by one per connected account, in
 * loaded order. Unread counts reflect the current archived view so the rail's
 * dots match the list the user would see — but ignore the unread-only toggle
 * (which is about the list, not the rail). Presentation (markers) is the
 * component's job; this stays free of any TUI import.
 */
export function selectNetworkRail(state: AppState): NetworkRailEntry[] {
  const unreadByAccount: Record<string, number> = {}
  let unreadAll = 0
  for (const id of state.chatOrder) {
    const chat = state.chats[id]
    if (!chat || chat.isArchived !== state.filter.archived) continue
    unreadAll += chat.unreadCount
    const scopeId = chatScopeId(chat)
    unreadByAccount[scopeId] = (unreadByAccount[scopeId] ?? 0) + chat.unreadCount
  }

  const entries: NetworkRailEntry[] = [
    {
      id: 'all',
      label: 'All',
      network: null,
      unreadCount: unreadAll,
      isSelected: state.filter.scope === 'all',
      isCursor: state.railCursor === 'all',
      kind: 'scope',
    },
  ]
  for (const accountId of selectScopeOrder(state).slice(1)) {
    if (accountId === MERGED_SCOPE_ID) {
      entries.push({
        id: MERGED_SCOPE_ID,
        label: MERGED_NETWORK,
        network: MERGED_NETWORK,
        unreadCount: unreadByAccount[MERGED_SCOPE_ID] ?? 0,
        isSelected: state.filter.scope === MERGED_SCOPE_ID,
        isCursor: state.railCursor === MERGED_SCOPE_ID,
        kind: 'scope',
      })
      continue
    }
    const account = state.accounts[accountId]
    if (!account) continue
    entries.push({
      id: accountId,
      label: account.network,
      network: account.network,
      unreadCount: unreadByAccount[accountId] ?? 0,
      isSelected: state.filter.scope === accountId,
      isCursor: state.railCursor === accountId,
      kind: 'scope',
    })
  }
  // The Archived toggle lives at the bottom of the rail — a per-scope toggle, not
  // a scope, so it's never `isSelected`.
  entries.push({
    id: RAIL_ARCHIVED_ID,
    label: 'Archived',
    network: null,
    unreadCount: 0,
    isSelected: false,
    isCursor: state.railCursor === RAIL_ARCHIVED_ID,
    kind: 'archived',
    active: state.filter.archived,
  })
  // Settings sits below Archived, pinned to the foot of the rail. Neither a
  // scope nor a toggle: ⏎ on it opens a flyout.
  entries.push({
    id: RAIL_SETTINGS_ID,
    label: 'Settings',
    network: null,
    unreadCount: 0,
    isSelected: false,
    isCursor: state.railCursor === RAIL_SETTINGS_ID,
    kind: 'settings',
  })
  return entries
}

/** Total unread across all non-archived, non-muted chats — the number behind the tmux /
 *  terminal status badge. Archived and muted chats don't count toward attention. */
export function selectTotalUnread(state: AppState): number {
  let total = 0
  for (const chat of Object.values(state.chats)) {
    if (!chat.isArchived && !chat.isMuted) total += chat.unreadCount
  }
  return total
}

export interface ActiveConversation {
  chat: ChatSummary | null
  /** The member platforms when the chat is merged. */
  sources?: readonly MergeSource[] | undefined
  messages: MessageEntity[]
  hasMoreOlder: boolean
  olderCursor: string | null
  scrollOffset: number
  newMessagesBelow: boolean
  /** Id of the message cursor (selection), or null when scrolling. */
  selectedMessageId: string | null
  /** Whether this chat's history has ever been fetched. A highlighted-but-
   *  unopened chat has none, which is not the same as a chat with no messages —
   *  saying "no messages yet" about the first would be a lie (invariant 8). */
  loaded: boolean
}

export function selectActiveConversation(state: AppState): ActiveConversation {
  const id = state.selectedChatId
  if (id === null) {
    return {
      chat: null,
      messages: [],
      hasMoreOlder: false,
      olderCursor: null,
      scrollOffset: 0,
      newMessagesBelow: false,
      selectedMessageId: null,
      loaded: false,
    }
  }
  const window = state.messagesByChat[id]
  return {
    chat: state.chats[id] ?? null,
    sources: state.mergeSources[id],
    messages: window?.items ?? [],
    hasMoreOlder: window?.hasMoreOlder ?? false,
    olderCursor: window?.olderCursor ?? null,
    scrollOffset: state.conversationOffset,
    newMessagesBelow: state.newMessagesBelow,
    selectedMessageId: state.selectedMessageId,
    loaded: window !== undefined,
  }
}

/** The message the cursor is on in the active conversation, or null. */
export function selectSelectedMessage(state: AppState): MessageEntity | null {
  const id = state.selectedChatId
  if (id === null || state.selectedMessageId === null) return null
  const items = state.messagesByChat[id]?.items ?? []
  return items.find((m) => m.id === state.selectedMessageId) ?? null
}

/** The own message being edited, or null. */
export function selectEditTarget(state: AppState): MessageEntity | null {
  const id = state.selectedChatId
  if (id === null || state.editing === null) return null
  return (state.messagesByChat[id]?.items ?? []).find((m) => m.id === state.editing) ?? null
}

/** Whether a message can be edited from here: your own, text-only (Beeper
 *  cannot edit messages with attachments), and already sent. */
export function isEditable(message: MessageEntity | null): message is MessageEntity {
  return (
    message !== null &&
    message.isSender === true &&
    message.status !== 'pending' &&
    message.status !== 'failed' &&
    (message.attachments?.length ?? 0) === 0 &&
    (message.text ?? '').trim().length > 0
  )
}

export interface ReplyContext {
  messageId: string
  sender: string
  snippet: string
}

/** Reply preview shown above the compose box while replying, or null when not
 *  replying (or the target message isn't loaded). Sender + a short text snippet
 *  the user recognizes — their own conversation, rendered in their own terminal. */
export function selectReplyContext(state: AppState): ReplyContext | null {
  const id = state.selectedChatId
  if (id === null || state.replyTo === null) return null
  const target = (state.messagesByChat[id]?.items ?? []).find((m) => m.id === state.replyTo)
  if (target === undefined) return null
  const sender = target.senderName ?? (target.isSender ? 'You' : target.senderId)
  const raw = target.text ?? (target.attachments?.length ? `[${target.attachments[0]?.kind}]` : '')
  // Strip HTML + flatten to one line so the reply preview shows clean text.
  const text = htmlToPlainText(raw).replace(/\s+/g, ' ').trim()
  const snippet = text.length > 60 ? `${text.slice(0, 57)}…` : text
  return { messageId: target.id, sender, snippet }
}

export interface ConnectionBanner {
  state: ConnectionState
  message: string
}

const BANNER_MESSAGE: Partial<Record<ConnectionState, string>> = {
  idle: 'Not connected.',
  connecting: 'Connecting to Beeper…',
  unreachable: 'Beeper Desktop is unreachable. Is it running?',
  unauthorized: 'Not authorized. Check your Beeper token (run `beeptui doctor`).',
}

/** A banner to show when the connection is anything other than healthy; null
 *  when connected so the UI shows no banner. */
export function selectConnectionBanner(state: AppState): ConnectionBanner | null {
  if (state.connection === 'connected') return null
  return { state: state.connection, message: BANNER_MESSAGE[state.connection] ?? '' }
}

export function selectDraft(state: AppState, chatId: string): string {
  return state.drafts[chatId] ?? ''
}

export interface FailedSend {
  clientId: string
  text: string
}

/** The most recent failed optimistic send in the active chat, for explicit
 *  retry. Null when there's nothing to retry. */
export function selectLastFailedSend(state: AppState): FailedSend | null {
  const id = state.selectedChatId
  if (id === null) return null
  const items = state.messagesByChat[id]?.items ?? []
  for (let i = items.length - 1; i >= 0; i--) {
    const message = items[i]
    if (message?.status === 'failed' && message.clientId !== undefined) {
      return { clientId: message.clientId, text: message.text ?? '' }
    }
  }
  return null
}
