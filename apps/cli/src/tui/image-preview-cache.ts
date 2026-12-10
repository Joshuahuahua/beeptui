/**
 * Fetch-decode-scale pipeline and cache for inline image previews.
 *
 * The renderable asks `get(attachmentId, blockCols, blockRows)` synchronously
 * every frame; the first ask kicks off the async pipeline (download via the
 * adapter → read the local file → decode → scale to the block's supersample
 * grid) and the entry stays `loading` until it lands. Subscribers are told
 * when any entry changes so the view can request a repaint.
 *
 * Honesty rules (invariant 8): failures park the entry as `failed` — the
 * placeholder stays forever, nothing retries in a loop. Bytes and paths are
 * never logged (invariant 6). Memory is bounded (invariant: bounded memory):
 * scaled pixels only, LRU-capped; decoded source pixels are dropped as soon
 * as the scale is done.
 */

import { BeeperError } from '@/beeper/errors.ts'
import { PosterError } from '@/tui/video-poster.ts'
import { buildPreviewPixels } from '@/tui/image-pipeline.ts'
import type { PreviewRun, PreviewRunner } from '@/tui/image-worker-client.ts'
import { oversizedReason } from '@/tui/image-decode.ts'
import { MAX_PLACEHOLDER_CELLS } from '@/tui/kitty-graphics.ts'
import type { KittyImages } from '@/tui/kitty-images.ts'
import { toLocalPath } from '@/tui/os-open.ts'

export type PreviewEntry =
  | { status: 'loading' }
  | {
      status: 'failed'
      /** Why, in words safe to show (never a path or a body). */
      reason?: string
    }
  | {
      status: 'ready'
      /** RGBA on the supersample grid: (2·cols) × (2·rows) pixels.
       *  Empty when `kitty` is set, because the terminal holds the pixels instead. */
      rgba: Uint8Array
      /** Set when the image lives in the terminal (kitty placeholders); this is its id. */
      kitty?: { id: number }
      /** Cells the image uses inside the block (≤ requested block size). */
      cols: number
      rows: number
    }

interface PreviewIo {
  /** `Gateway.downloadAttachment` — returns a local file path. */
  download(attachmentId: string): Promise<{ localPath: string }>
  /** Read a local file; default `Bun.file(...).bytes()`. */
  readFile?(path: string): Promise<Uint8Array>
  /** Max in-flight download+decode pipelines. */
  concurrency?: number
  /** Max cached entries (scaled thumbnails are ~10s of KB each). */
  capacity?: number
  /** When present and enabled, images are sent to the terminal as real pixels. */
  kitty?: KittyImages
  /** Where decode + scale run. Defaults to the calling thread (tests); the app passes a
   *  worker runner so a big image never freezes the UI. */
  run?: PreviewRunner
  /** Refuse files larger than this many bytes before decoding. */
  maxFileBytes?: number
  /** Downloads a video, takes one frame as PNG bytes, and cleans up the download; null when it
   *  cannot. Without it, videos stay a text placeholder. */
  poster?: (attachmentId: string) => Promise<Uint8Array | null>
  /** Turns a file the decoder can't read (GIF, WebP, ...) into one PNG frame, or null. */
  convert?: (localPath: string) => Promise<Uint8Array | null>
}

/** One unit of queued work, cancellable at any stage. */
interface Job {
  cancelled: boolean
  /** Entry key this job fills. */
  key: string
  /** Kills a running decode. */
  abort?: () => void
  run(): Promise<void>
}

const inlineRunner: PreviewRunner = (job) => {
  let result = null
  try {
    result = buildPreviewPixels(job)
  } catch {
    // fall through to a failed entry
  }
  return { result: Promise.resolve(result), cancel: () => {} } satisfies PreviewRun
}

/** A short reason that is safe to show: the adapter's normalized message, or a fixed phrase. */
function failureReason(err: unknown): string {
  if (err instanceof PosterError) return err.message
  if (err instanceof BeeperError) return err.message
  return 'the download or read failed'
}

/** PNG or JPEG: the two formats the decode worker reads. */
function isDecodable(b: Uint8Array): boolean {
  const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
  const jpeg = b[0] === 0xff && b[1] === 0xd8
  return png || jpeg
}

const DEFAULT_CONCURRENCY = 2
const DEFAULT_CAPACITY = 64
const DEFAULT_MAX_FILE_BYTES = 25 * 1024 * 1024

export class ImagePreviewCache {
  #io: Required<Omit<PreviewIo, 'kitty' | 'poster' | 'convert'>>
  #poster: ((attachmentId: string) => Promise<Uint8Array | null>) | null
  #convert: ((localPath: string) => Promise<Uint8Array | null>) | null
  /** Jobs by entry key while loading, so a priority entry can be cancelled. */
  #jobs = new Map<string, Job>()
  #priority = new Set<string>()
  #kitty: KittyImages | null
  /** Keyed by `${attachmentId}@${blockCols}x${blockRows}` — a resize changes
   *  the target grid, so each geometry is its own entry (LRU keeps it sane). */
  #entries = new Map<string, PreviewEntry>()
  #queue: Job[] = []
  #inFlight = 0
  #listeners = new Set<() => void>()
  #version = 0

  constructor(io: PreviewIo) {
    this.#kitty = io.kitty ?? null
    this.#poster = io.poster ?? null
    this.#convert = io.convert ?? null
    this.#io = {
      download: io.download,
      // The adapter hands back whatever Beeper reports — a plain path in
      // some builds, a file:// URL in others (same normalization as open/save).
      readFile:
        io.readFile ?? (async (path) => new Uint8Array(await Bun.file(toLocalPath(path)).bytes())),
      concurrency: io.concurrency ?? DEFAULT_CONCURRENCY,
      capacity: io.capacity ?? DEFAULT_CAPACITY,
      maxFileBytes: io.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES,
      run: io.run ?? inlineRunner,
    }
  }

  /** Current entry for this attachment at this block geometry, starting the
   *  pipeline on first ask. Synchronous — safe to call from a render pass. */
  get(
    attachmentId: string,
    blockCols: number,
    blockRows: number,
    /** Jump the queue and make the entry cancellable via `cancelPriority` (the viewer popup). */
    priority = false,
    /** A video: the entry is a poster frame taken from the downloaded file. */
    video = false
  ): PreviewEntry {
    const key = `${attachmentId}@${blockCols}x${blockRows}`
    const existing = this.#entries.get(key)
    if (existing !== undefined) {
      // LRU touch: re-insert at the tail.
      this.#entries.delete(key)
      this.#entries.set(key, existing)
      return existing
    }
    const entry: PreviewEntry = { status: 'loading' }
    this.#store(key, entry)
    const job: Job = {
      cancelled: false,
      key,
      run: async () => {
        const produced = await this.#produce(job, attachmentId, blockCols, blockRows, video)
        // Cancelled mid-flight: the entry is gone and nobody is waiting on it.
        if (job.cancelled) return
        this.#jobs.delete(key)
        this.#store(key, produced)
        this.#notify()
      },
    }
    this.#jobs.set(key, job)
    if (priority) this.#priority.add(key)
    this.#enqueue(job, priority)
    return entry
  }

  /** Monotonic change counter — pairs with `subscribe` for
   *  `useSyncExternalStore`, and doubles as a dirty-marker prop. */
  get version(): number {
    return this.#version
  }

  /** Drop every entry (freeing terminal images) so they are produced again, e.g. after the
   *  terminal turns out to support real pixels once its capability reply lands. */
  invalidate(): void {
    for (const key of [...this.#entries.keys()]) this.#drop(key)
    this.#notify()
  }

  /** Cancel every still-loading priority entry (the viewer was closed): kills a running
   *  decode, skips queued work, and forgets the entry so a later ask starts fresh. */
  cancelPriority(): void {
    for (const key of this.#priority) {
      const job = this.#jobs.get(key)
      if (job === undefined) continue
      job.cancelled = true
      job.abort?.()
      this.#jobs.delete(key)
      this.#drop(key)
    }
    this.#priority.clear()
  }

  /** Re-render hook; returns unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  async #produce(
    job: Job,
    attachmentId: string,
    blockCols: number,
    blockRows: number,
    video: boolean
  ): Promise<PreviewEntry> {
    try {
      let bytes: Uint8Array | null
      if (video) {
        // The video itself can be huge; only the extracted frame is held in memory.
        bytes = this.#poster === null ? null : await this.#poster(attachmentId)
        if (bytes === null) {
          return {
            status: 'failed',
            reason: this.#poster === null ? 'video previews are off' : 'no frame could be read',
          }
        }
        // The decode worker takes ownership of the bytes it is handed, and a remembered poster
        // is shared by every size of the same video, so each job works on its own copy.
        bytes = bytes.slice()
      } else {
        const { localPath } = await this.#io.download(attachmentId)
        if (job.cancelled) return { status: 'failed' }
        bytes = await this.#io.readFile(localPath)
        if (bytes.byteLength > this.#io.maxFileBytes) {
          return { status: 'failed', reason: 'file is too large to preview' }
        }
        if (!isDecodable(bytes)) {
          // A GIF or WebP: show its first frame, taken by ffmpeg.
          const frame = this.#convert === null ? null : await this.#convert(localPath)
          if (frame === null)
            return { status: 'failed', reason: 'this image format is not supported' }
          bytes = frame
        }
      }
      if (job.cancelled) return { status: 'failed' }
      const tooBig = oversizedReason(bytes) // read before the worker takes the bytes
      const kitty = this.#kitty
      // With real pixels the terminal's actual cell shape decides the fit, so the image
      // fills the block without being squashed or stretched.
      const cell = kitty !== null && kitty.enabled ? kitty.cellPixels() : null
      const running = this.#io.run({
        bytes,
        blockCols,
        blockRows,
        cell,
        maxPlaceholderCells: MAX_PLACEHOLDER_CELLS,
      })
      job.abort = running.cancel
      const out = await running.result
      if (job.cancelled) return { status: 'failed' }
      if (out === null)
        return { status: 'failed', reason: tooBig ?? 'the image could not be decoded' }
      if (out.pixels && kitty !== null && cell !== null) {
        const id = kitty.transmit({
          rgba: out.rgba,
          width: out.width ?? out.cols * cell.width,
          height: out.height ?? out.rows * cell.height,
          cols: out.cols,
          rows: out.rows,
        })
        if (id !== null) {
          return {
            status: 'ready',
            rgba: new Uint8Array(0),
            cols: out.cols,
            rows: out.rows,
            kitty: { id },
          }
        }
        // Ids ran out: fall back to cells (needs the cell-grid scale, so fail honestly).
        return { status: 'failed' }
      }
      return { status: 'ready', rgba: out.rgba, cols: out.cols, rows: out.rows }
    } catch (err) {
      // Download/read failed. The entry parks as failed; the placeholder is
      // the honest output and nothing spins on retries.
      return { status: 'failed', reason: failureReason(err) }
    }
  }

  #store(key: string, entry: PreviewEntry): void {
    this.#drop(key)
    this.#entries.set(key, entry)
    while (this.#entries.size > this.#io.capacity) {
      const oldest = this.#entries.keys().next().value
      if (oldest === undefined) break
      this.#drop(oldest)
    }
  }

  /** Remove an entry, freeing its terminal-side image if it has one. */
  #drop(key: string): void {
    const entry = this.#entries.get(key)
    this.#entries.delete(key)
    if (entry?.status === 'ready' && entry.kitty !== undefined) this.#kitty?.release(entry.kitty.id)
  }

  #enqueue(job: Job, priority: boolean): void {
    if (priority) this.#queue.unshift(job)
    else this.#queue.push(job)
    void this.#drain()
  }

  async #drain(): Promise<void> {
    if (this.#inFlight >= this.#io.concurrency) return
    const job = this.#queue.shift()
    if (job === undefined) return
    if (job.cancelled) {
      void this.#drain()
      return
    }
    this.#inFlight += 1
    try {
      await job.run()
    } finally {
      this.#inFlight -= 1
      void this.#drain()
    }
  }

  #notify(): void {
    this.#version += 1
    for (const listener of this.#listeners) listener()
  }
}
