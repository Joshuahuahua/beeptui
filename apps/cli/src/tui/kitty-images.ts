import { appendFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import {
  buildDelete,
  buildTransmit,
  MAX_KITTY_IMAGE_ID,
  MAX_PLACEHOLDER_CELLS,
} from '@/tui/kitty-graphics.ts'

/** Pixels per cell used when the terminal does not report its size. */
const FALLBACK_CELL = { width: 10, height: 20 }
/** Cap so a huge display cannot make each transmit enormous. */
const MAX_CELL = { width: 24, height: 48 }

export interface KittyImagesOptions {
  /** Whether the terminal can show placeholder images right now (read on every use). */
  enabled(): boolean
  /** Whole-terminal pixel size and cell grid, or null when unknown. */
  metrics(): { pixelWidth: number; pixelHeight: number; cols: number; rows: number } | null
  /** Write raw bytes to the terminal in order with the renderer's own output. */
  write(data: string): void
  /** Rewrite each escape before writing, e.g. to wrap it for tmux passthrough. */
  wrap?(escape: string): string
}

/**
 * Owns the lifecycle of images transmitted to the terminal: id allocation, transmit, delete.
 * The terminal holds the pixels, so deleting on cache eviction is what keeps its image memory
 * bounded.
 * Nothing is deleted on exit: the terminal drops the alternate screen's images when we leave it.
 */
export class KittyImages {
  #opts: KittyImagesOptions
  #nextId = 1
  #live = new Set<number>()

  constructor(opts: KittyImagesOptions) {
    this.#opts = opts
  }

  get enabled(): boolean {
    return this.#opts.enabled()
  }

  /** Pixel size of one cell, so images are transmitted at the resolution they display at. */
  cellPixels(): { width: number; height: number } {
    const m = this.#opts.metrics()
    if (m === null || m.cols <= 0 || m.rows <= 0 || m.pixelWidth <= 0 || m.pixelHeight <= 0) {
      return FALLBACK_CELL
    }
    return {
      width: Math.min(Math.max(Math.round(m.pixelWidth / m.cols), 1), MAX_CELL.width),
      height: Math.min(Math.max(Math.round(m.pixelHeight / m.rows), 1), MAX_CELL.height),
    }
  }

  /** Whether a block this size can be numbered by the placeholder diacritics. */
  canShow(cols: number, rows: number): boolean {
    return cols <= MAX_PLACEHOLDER_CELLS && rows <= MAX_PLACEHOLDER_CELLS
  }

  /** Send the image to the terminal and return its id, or null when ids ran out. */
  transmit(image: {
    rgba: Uint8Array
    width: number
    height: number
    cols: number
    rows: number
  }): number | null {
    if (this.#nextId > MAX_KITTY_IMAGE_ID) return null
    const id = this.#nextId
    this.#nextId += 1
    this.#live.add(id)
    // TEMP DEBUG (remove): geometry only, no content.
    if (process.env.BEEPTUI_IMG_DEBUG !== undefined) {
      const m = this.#opts.metrics()
      appendFileSync(
        process.env.BEEPTUI_IMG_DEBUG,
        `transmit id=${id} px=${image.width}x${image.height} cells=${image.cols}x${image.rows} ` +
          `metrics=${JSON.stringify(m)} cell=${JSON.stringify(this.cellPixels())}\n`
      )
    }
    this.#send(buildTransmit({ id, ...image }, (raw) => deflateSync(raw)))
    return id
  }

  /** Build the escapes that replace image `id`'s pixels, to be sent later (animation frames). */
  prepareFrame(
    id: number,
    image: { rgba: Uint8Array; width: number; height: number; cols: number; rows: number }
  ): string {
    return buildTransmit({ id, ...image }, (raw) => deflateSync(raw))
  }

  /** Send escapes built by `prepareFrame`. */
  sendPrepared(data: string): void {
    this.#send(data)
  }

  release(id: number): void {
    if (!this.#live.delete(id)) return
    this.#send(buildDelete(id))
  }

  /** Write escapes one at a time, so each wrapped envelope stays small. */
  #send(data: string): void {
    const wrap = this.#opts.wrap
    if (wrap === undefined) return this.#opts.write(data)
    for (const escape of data.split('\x1b\\')) {
      if (escape !== '') this.#opts.write(wrap(`${escape}\x1b\\`))
    }
  }
}
