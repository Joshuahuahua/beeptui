import { ANIMATION_FPS } from '@/tui/gif-frames.ts'
import { MAX_PLACEHOLDER_CELLS } from '@/tui/kitty-graphics.ts'
import type { KittyImages } from '@/tui/kitty-images.ts'
import type { PreviewRunner } from '@/tui/image-worker-client.ts'

/** The image the viewer is showing right now, at the size it shows it. */
export interface AnimationTarget {
  attachmentId: string
  cols: number
  rows: number
}

export interface GifAnimatorIo {
  download(attachmentId: string): Promise<{ localPath: string }>
  /** PNG frames of the file, empty when it can't be read. */
  frames(localPath: string): Promise<Uint8Array[]>
  run: PreviewRunner
  kitty: KittyImages
  /** The viewer's ready entry (its kitty image id), or null while it is loading or not pixels. */
  shown(target: AnimationTarget): { id: number } | null
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

/** How many frames decode at once (each runs in its own worker). */
const BATCH = 4

/**
 * Animates the viewer's image by re-sending each frame to the terminal under the same kitty image
 * id, at a low frame rate. The placeholder cells are untouched, the terminal just swaps the pixels.
 * Frames are prepared once (decoded, scaled, compressed) and then only replayed.
 * Call `sync` whenever the viewer or its entry may have changed; `null` stops.
 * Only the viewer's image animates, never the inline thumbnails.
 */
export class GifAnimator {
  #io: GifAnimatorIo
  #key: string | null = null
  #generation = 0
  #preparing = false
  #timer: unknown = null
  #first: string | null = null

  constructor(io: GifAnimatorIo) {
    this.#io = io
  }

  sync(target: AnimationTarget | null): void {
    const key = target === null ? null : `${target.attachmentId}|${target.cols}|${target.rows}`
    if (key !== this.#key) {
      this.#stop()
      this.#key = key
    }
    if (target === null || this.#timer !== null || this.#preparing) return
    const shown = this.#io.shown(target)
    if (shown === null) return
    void this.#prepare(target, shown.id, this.#generation)
  }

  #stop(): void {
    this.#generation += 1
    this.#preparing = false
    if (this.#timer !== null) (this.#io.clearTimer ?? clearInterval)(this.#timer as never)
    this.#timer = null
    // Leave the first frame showing, as the thumbnail would.
    if (this.#first !== null) this.#io.kitty.sendPrepared(this.#first)
    this.#first = null
  }

  async #prepare(target: AnimationTarget, id: number, generation: number): Promise<void> {
    this.#preparing = true
    try {
      const { localPath } = await this.#io.download(target.attachmentId)
      const pngs = await this.#io.frames(localPath)
      if (generation !== this.#generation || pngs.length < 2) return
      const cell = this.#io.kitty.cellPixels()
      const prepared: string[] = []
      for (let at = 0; at < pngs.length; at += BATCH) {
        const batch = await Promise.all(
          pngs.slice(at, at + BATCH).map(
            (bytes) =>
              this.#io.run({
                bytes,
                blockCols: target.cols,
                blockRows: target.rows,
                cell,
                maxPlaceholderCells: MAX_PLACEHOLDER_CELLS,
              }).result
          )
        )
        if (generation !== this.#generation) return
        for (const out of batch) {
          if (out === null || !out.pixels || out.width === undefined || out.height === undefined) {
            return
          }
          prepared.push(
            this.#io.kitty.prepareFrame(id, {
              rgba: out.rgba,
              width: out.width,
              height: out.height,
              cols: out.cols,
              rows: out.rows,
            })
          )
        }
      }
      if (generation !== this.#generation) return
      let at = 0
      this.#first = prepared[0] ?? null
      this.#timer = (this.#io.setTimer ?? setInterval)(() => {
        at = (at + 1) % prepared.length
        const frame = prepared[at]
        if (frame !== undefined) this.#io.kitty.sendPrepared(frame)
      }, 1000 / ANIMATION_FPS)
    } catch {
      // The still preview stays; nothing animates.
    } finally {
      if (generation === this.#generation) this.#preparing = false
    }
  }
}
