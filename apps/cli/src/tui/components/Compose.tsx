import { useRef, useState } from 'react'
import { useKeyboard } from '@opentui/react'
import { applyComposeKey } from '@/tui/compose-editor.ts'
import { IMAGE_TOKEN } from '@/state/types.ts'
import { useTheme } from '@/tui/theme/context.tsx'

export interface ComposeProps {
  /** Initial text (the chat's persisted draft). Remount per chat via a `key`. */
  draft: string
  focused: boolean
  hasFailedSend: boolean
  /** Platform a merged chat will send to, shown in the title. Null for ordinary chats. */
  targetLabel?: string | null
  /** Colour for the platform name in the title while focused (the network's colour). */
  targetColor?: string | undefined
  /** Present when Tab is claimed by the app (merged chat): Compose then ignores Tab
   *  instead of blurring. */
  onTab?: (() => void) | undefined
  /** Reply context to show above the editor while replying, or null. */
  replyContext?: { sender: string; snippet: string } | null
  /** True while a pasted image is waiting to be sent (shown in the hint). */
  hasImage?: boolean
  /** Paste an image from the clipboard. Resolves what to insert, or null when nothing was pasted. */
  onPasteImage?: () => Promise<{ image: true } | { text: string } | null>
  onEdit: (text: string) => void
  onSend: (text: string) => void
  onBlur: () => void
  /** True while editing one of your own messages (the draft is that message's text). */
  editing?: boolean
  /** Abandon an in-progress edit (called when blurring while editing). */
  onCancelEdit?: () => void
  /** Cancel an in-progress reply (called when blurring while replying). */
  onCancelReply?: () => void
}

const CARET = '▏'

interface EditorState {
  text: string
  cursor: number
}

/**
 * The compose strip. Editing runs through the pure `applyComposeKey`; the
 * component owns the live editor state (in a ref so the keyboard handler never
 * reads a stale closure) and mirrors the text to the reducer draft for
 * persistence. Enter sends only a non-empty message — the single explicit send
 * trigger (invariant 5).
 */
export function Compose({
  draft,
  focused,
  hasFailedSend,
  targetLabel = null,
  targetColor,
  onTab,
  replyContext,
  hasImage = false,
  onPasteImage,
  onEdit,
  onSend,
  onBlur,
  onCancelReply,
  editing = false,
  onCancelEdit,
}: ComposeProps) {
  const theme = useTheme()
  const [editor, setEditor] = useState<EditorState>(() => ({ text: draft, cursor: draft.length }))
  const ref = useRef(editor)
  ref.current = editor

  function commit(next: EditorState): void {
    ref.current = next
    setEditor(next)
  }

  useKeyboard((key) => {
    if (!focused) return
    if (key.ctrl === true && key.name === 'v' && onPasteImage !== undefined) {
      // The clipboard read is async, so the token goes in at the cursor as it is
      // when the read finishes.
      void onPasteImage().then((pasted) => {
        if (pasted === null) return
        // An attached image inserts its token; otherwise the clipboard text goes in.
        const insert = 'text' in pasted ? pasted.text : IMAGE_TOKEN
        const { text: t, cursor: c } = ref.current
        const next = t.slice(0, c) + insert + t.slice(c)
        commit({ text: next, cursor: c + insert.length })
        onEdit(next)
      })
      return
    }
    if (key.ctrl === true && key.name === 'c') {
      // Ctrl+C clears the draft; it never quits from here.
      commit({ text: '', cursor: 0 })
      onEdit('')
      return
    }
    if (key.name === 'tab' && onTab !== undefined) return
    const { text, cursor } = ref.current
    const result = applyComposeKey(text, cursor, {
      name: key.name,
      shift: key.shift,
      ctrl: key.ctrl,
      meta: key.meta,
      sequence: key.sequence,
    })
    switch (result.type) {
      case 'edit':
        commit({ text: result.text, cursor: result.cursor })
        onEdit(result.text)
        break
      case 'send':
        if (text.trim().length > 0) {
          onSend(text)
          commit({ text: '', cursor: 0 })
        }
        break
      case 'blur':
        // Leaving compose abandons an in-progress reply so the quoted context
        // can't linger on the next message.
        if (replyContext) onCancelReply?.()
        if (editing) onCancelEdit?.()
        // Claim the key: the App's handler sees the new focus and would treat the
        // same Esc as "back" out of the conversation.
        key.preventDefault()
        onBlur()
        break
      case 'none':
        break
    }
  })

  const { text, cursor } = editor
  const shown = focused ? text.slice(0, cursor) + CARET + text.slice(cursor) : text
  const lines = shown.length > 0 ? shown.split('\n') : ['']
  const showPlaceholder = !focused && text.length === 0
  const mode = editing ? 'Editing message' : replyContext ? 'Replying in thread' : 'Compose'
  // A border title is one colour, so the platform name is repainted over it. The title
  // text starts two cells in (corner, rule); absolute offsets begin inside the border, and the name follows `<mode> → `.
  const targetOverlay =
    focused && targetLabel !== null && targetColor !== undefined ? (
      <text
        style={{ position: 'absolute', top: -1, left: 1 + `${mode} → `.length, fg: targetColor }}
      >
        {targetLabel}
      </text>
    ) : null

  return (
    <box
      // The title carries the mode: a reply in progress is a different thing
      // from a fresh message, and the quoted line alone was easy to miss.
      title={`${mode}${targetLabel !== null ? ` → ${targetLabel}` : ''}${focused ? ' ●' : ''}`}
      border
      borderColor={focused ? theme.borderFocused : theme.border}
      style={{
        flexShrink: 0,
        minHeight: 3,
        flexDirection: 'column',
        paddingLeft: 1,
        paddingRight: 1,
      }}
    >
      {targetOverlay}
      {editing ? (
        <text style={{ fg: theme.accent }}>
          {'✎ Editing your message  (⏎ to save, Esc to cancel)'}
        </text>
      ) : null}
      {replyContext ? (
        <text style={{ fg: theme.accent }}>
          {`↩ Replying to ${replyContext.sender}: ${replyContext.snippet}  (Esc to cancel)`}
        </text>
      ) : null}
      {showPlaceholder ? (
        <text style={{ fg: theme.muted }}>Press i to write a message…</text>
      ) : (
        lines.map((line, index) => <text key={index}>{line.length > 0 ? line : ' '}</text>)
      )}
      {hasImage ? (
        <text style={{ fg: theme.muted }}>📎 image attached - delete [Image] to remove</text>
      ) : null}
      {hasFailedSend ? (
        <text style={{ fg: theme.danger }}>⚠ a send failed — Esc, then R to retry</text>
      ) : null}
    </box>
  )
}
