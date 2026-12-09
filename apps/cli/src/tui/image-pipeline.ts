import { decodeImage } from '@/tui/image-decode.ts'
import { fitToBlock, scaleRgba } from '@/tui/image-scale.ts'

/**
 * The CPU-heavy half of the preview pipeline: bytes → decoded → fitted → scaled pixels.
 * Pure (no I/O), so it runs on the UI thread in tests and in a worker in the app,
 * where a big JPEG decode can't freeze the terminal.
 */

export interface PreviewJob {
  bytes: Uint8Array
  blockCols: number
  blockRows: number
  /** Pixel size of one terminal cell when real pixels are available, else null. */
  cell: { width: number; height: number } | null
  /** Largest block the terminal can number with placeholder cells. */
  maxPlaceholderCells: number
}

export interface PreviewPixels {
  cols: number
  rows: number
  rgba: Uint8Array
  /** True when `rgba` is at terminal-pixel size (to be transmitted), not the cell grid. */
  pixels: boolean
  /** Size of `rgba` in pixels when `pixels` is true (may be below the cell-grid size). */
  width?: number
  height?: number
}

/** Cap on transmitted pixels: huge payloads through tmux passthrough arrive damaged. */
export const MAX_TRANSMIT_PIXELS = 400_000

/** Null when the bytes cannot be decoded. */
export function buildPreviewPixels(job: PreviewJob): PreviewPixels | null {
  const decoded = decodeImage(job.bytes)
  if (decoded === null) return null
  const { cell } = job
  const fit = fitToBlock(
    decoded,
    job.blockCols,
    job.blockRows,
    cell === null ? undefined : cell.height / cell.width
  )
  if (cell !== null && fit.cols <= job.maxPlaceholderCells && fit.rows <= job.maxPlaceholderCells) {
    const full = fit.cols * cell.width * fit.rows * cell.height
    const shrink = Math.min(1, Math.sqrt(MAX_TRANSMIT_PIXELS / full))
    const width = Math.max(1, Math.round(fit.cols * cell.width * shrink))
    const height = Math.max(1, Math.round(fit.rows * cell.height * shrink))
    const rgba = scaleRgba(decoded.rgba, decoded.width, decoded.height, width, height)
    return { cols: fit.cols, rows: fit.rows, rgba, pixels: true, width, height }
  }
  const rgba = scaleRgba(decoded.rgba, decoded.width, decoded.height, fit.cols * 2, fit.rows * 2)
  return { cols: fit.cols, rows: fit.rows, rgba, pixels: false }
}
