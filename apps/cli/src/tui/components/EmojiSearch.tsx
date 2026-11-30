import { searchEmoji } from '@/state/emoji-data.ts'
import { useTheme } from '@/tui/theme/context.tsx'

export interface EmojiSearchProps {
  query: string
  cursor: number
}

const VISIBLE = 8

/**
 * Free emoji picker: type to search by name, or type/paste any emoji to use it
 * directly. Presentational - the App owns input.
 */
export function EmojiSearch({ query, cursor }: EmojiSearchProps) {
  const theme = useTheme()
  const bg = theme.menuBg
  const results = searchEmoji(query)
  const start = Math.max(0, Math.min(cursor - VISIBLE + 1, results.length - VISIBLE))
  const shown = results.slice(start, start + VISIBLE)
  return (
    <box
      title="Any emoji"
      border
      borderColor={theme.borderFocused}
      style={{ flexDirection: 'column', backgroundColor: bg, paddingLeft: 1, paddingRight: 1 }}
    >
      <text style={{ bg }}>{`Search: ${query}▏`}</text>
      {shown.length === 0 ? (
        <text style={{ fg: theme.muted, bg }}>No match - paste an emoji to use it</text>
      ) : (
        shown.map((entry, i) => (
          <text
            key={entry.emoji}
            style={start + i === cursor ? { bg: theme.selectionBg, fg: theme.selectionFg } : { bg }}
          >
            {` ${entry.emoji}  ${entry.name.split(' ').slice(0, 3).join(' ')} `}
          </text>
        ))
      )}
      <text style={{ fg: theme.muted, bg }}>⏎ react · ↑/↓ move · Esc back</text>
    </box>
  )
}
