import { useTheme } from '@/tui/theme/context.tsx'

export interface LinkMenuProps {
  links: readonly string[]
  /** Index of the highlighted link. */
  cursor: number
}

const MAX_WIDTH = 72

function clip(url: string): string {
  return url.length > MAX_WIDTH ? `${url.slice(0, MAX_WIDTH - 1)}…` : url
}

/**
 * The link picker opened with `o` on a message that contains several links.
 * Presentational - the App owns input (↑/↓ move, ⏎ opens in the browser, Esc closes).
 */
export function LinkMenu({ links, cursor }: LinkMenuProps) {
  const theme = useTheme()
  const bg = theme.menuBg
  return (
    <box
      title="Open link"
      border
      borderColor={theme.borderFocused}
      style={{ flexDirection: 'column', backgroundColor: bg, paddingLeft: 1, paddingRight: 1 }}
    >
      {links.map((link, index) => (
        <text
          key={link}
          style={index === cursor ? { bg: theme.selectionBg, fg: theme.selectionFg } : { bg }}
        >
          {`${index === cursor ? '›' : ' '} ${clip(link)}`}
        </text>
      ))}
      <text style={{ fg: theme.muted, bg }}>⏎ open · Esc close</text>
    </box>
  )
}
