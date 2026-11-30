import type { MuteOption } from '@/state/mute.ts'
import { useTheme } from '@/tui/theme/context.tsx'

export interface MuteMenuProps {
  options: readonly MuteOption[]
  /** Index of the highlighted option. */
  cursor: number
}

/**
 * The mute-duration popup opened with `m` from the chat list. Same shape as the
 * Settings flyout: a content-sized box the App positions over the panes.
 * Presentational - the App owns input (↑/↓ move, ⏎ choose, Esc close).
 */
export function MuteMenu({ options, cursor }: MuteMenuProps) {
  const theme = useTheme()
  const bg = theme.menuBg
  return (
    <box
      title="Mute chat"
      border
      borderColor={theme.borderFocused}
      style={{ flexDirection: 'column', backgroundColor: bg, paddingLeft: 1, paddingRight: 1 }}
    >
      {options.map((option, index) => (
        <text
          key={option.id}
          style={index === cursor ? { bg: theme.selectionBg, fg: theme.selectionFg } : { bg }}
        >
          {`${index === cursor ? '›' : ' '} ${option.label}`}
        </text>
      ))}
      <text style={{ fg: theme.muted, bg }}>⏎ · Esc</text>
    </box>
  )
}
