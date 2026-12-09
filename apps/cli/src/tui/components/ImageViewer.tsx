import { useTerminalDimensions } from '@opentui/react'
import { useSyncExternalStore } from 'react'
import type { ImagePreviewCache } from '@/tui/image-preview-cache.ts'
import '@/tui/components/ImageSlice.tsx'
import { useTheme } from '@/tui/theme/context.tsx'

export interface ImageViewerProps {
  attachmentId: string
  fileName?: string | undefined
  /** A video: the popup shows its poster frame and offers to play it. */
  video?: boolean
  cache: ImagePreviewCache | null
}

/** Cells kept clear around the popup (columns each side, rows top/bottom). */
const MARGIN_COLS = 4
const MARGIN_ROWS = 2

/** The popup's size and the image block inside it (border takes 2, the footer line 1). */
export function viewerGeometry(width: number, height: number) {
  const boxWidth = Math.max(20, width - MARGIN_COLS * 2)
  const boxHeight = Math.max(8, height - MARGIN_ROWS * 2)
  return { boxWidth, boxHeight, blockCols: boxWidth - 2, blockRows: boxHeight - 3 }
}

/**
 * The enlarged-image popup (`v` on a message with an image): a bordered box centered
 * over the panes, holding the image scaled to fit it.
 * It reuses the inline preview pipeline at a larger block size, so decoding,
 * kitty pixels and the cell fallback all behave as they do in the conversation.
 * Loading and failed states are named, never a blank box (invariant 8).
 * Presentational: the App owns input (Esc / q / v / ⏎ close).
 */
export function ImageViewer({ attachmentId, fileName, video = false, cache }: ImageViewerProps) {
  const theme = useTheme()
  const { width, height } = useTerminalDimensions()
  useSyncExternalStore(
    (onChange) => cache?.subscribe(onChange) ?? (() => {}),
    () => cache?.version ?? 0
  )
  const { boxWidth, boxHeight, blockCols, blockRows } = viewerGeometry(width, height)
  const entry = cache?.get(attachmentId, blockCols, blockRows, true, video) ?? null
  const bg = theme.menuBg

  let body
  if (entry?.status === 'ready') {
    body = (
      <box style={{ flexDirection: 'column', width: entry.cols, height: entry.rows }}>
        {Array.from({ length: entry.rows }, (_, slice) => (
          <image-slice
            key={slice}
            attachmentId={attachmentId}
            slice={slice}
            of={blockRows}
            blockCols={blockCols}
            cache={cache}
            video={video}
            version={cache?.version ?? 0}
            style={{ height: 1, width: entry.cols }}
          />
        ))}
      </box>
    )
  } else {
    const message =
      entry === null || entry.status === 'failed'
        ? `${video ? 'Video' : 'Image'} preview unavailable${
            entry?.status === 'failed' && entry.reason !== undefined ? `: ${entry.reason}` : '.'
          }`
        : video
          ? 'Loading video …'
          : 'Loading image …'
    body = <text style={{ fg: theme.muted, bg }}>{message}</text>
  }

  return (
    <box
      title={fileName ?? (video ? 'Video' : 'Image')}
      border
      borderColor={theme.borderFocused}
      style={{
        position: 'absolute',
        top: MARGIN_ROWS,
        left: MARGIN_COLS,
        width: boxWidth,
        height: boxHeight,
        zIndex: 30,
        flexDirection: 'column',
        backgroundColor: bg,
      }}
    >
      <box
        style={{
          flexDirection: 'column',
          flexGrow: 1,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {body}
      </box>
      <text style={{ fg: theme.muted, bg }}>
        {video ? '⏎ · p play · Esc · q · v close · o open' : 'Esc · q · v · ⏎ close · o open'}
      </text>
    </box>
  )
}
