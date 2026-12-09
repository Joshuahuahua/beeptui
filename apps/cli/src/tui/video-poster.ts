import { rm } from 'node:fs/promises'
import { toLocalPath } from '@/tui/os-open.ts'

/**
 * The still frame that stands in for a video in the conversation.
 * `ffmpeg` decodes one frame to a PNG on stdout, which then goes through the same decode, fit and
 * transmit pipeline as any image.
 * The path is passed as a single process argument, never through a shell or a log line (invariant 6).
 * Everything fails to null: no ffmpeg, an unreadable file or a timeout all leave the text
 * placeholder, which is the honest state (invariant 8).
 */

/** The widest the poster is made; the pipeline scales it down to the block anyway. */
const POSTER_WIDTH = 960
/** Poster extraction gives up after this long. */
const POSTER_TIMEOUT_MS = 20_000
/** Refuse an absurd output rather than hold it in memory. */
const MAX_POSTER_BYTES = 8 * 1024 * 1024

/** Seek offsets to try: a little in (clips often open on black), then the very first frame. */
const SEEK_SECONDS = ['1', '0'] as const

export function posterArgs(path: string, seek: string): string[] {
  return [
    '-v',
    'error',
    '-ss',
    seek,
    '-i',
    path,
    '-frames:v',
    '1',
    '-vf',
    `scale='min(${POSTER_WIDTH},iw)':-2`,
    '-f',
    'image2pipe',
    '-c:v',
    'png',
    '-compression_level',
    '1',
    '-',
  ]
}

/** A poster could not be made, with a reason that is safe to show. */
export class PosterError extends Error {}

export type PosterExtractor = (localPath: string) => Promise<Uint8Array | null>

/** One ffmpeg run; null when it fails, times out, or writes nothing. */
async function runFfmpeg(path: string, seek: string): Promise<Uint8Array | null> {
  try {
    const child = Bun.spawn(['ffmpeg', ...posterArgs(path, seek)], {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'ignore',
      timeout: POSTER_TIMEOUT_MS,
    })
    const bytes = new Uint8Array(await new Response(child.stdout).arrayBuffer())
    const code = await child.exited
    if (code !== 0 || bytes.byteLength === 0 || bytes.byteLength > MAX_POSTER_BYTES) return null
    return bytes
  } catch {
    return null
  }
}

/** Extract a poster frame from a downloaded video, or null when that is not possible. */
export const extractPoster: PosterExtractor = async (localPath) => {
  const path = toLocalPath(localPath)
  for (const seek of SEEK_SECONDS) {
    const bytes = await runFfmpeg(path, seek)
    if (bytes !== null) return bytes
  }
  return null
}

export interface PosterSourceIo {
  /** `Gateway.downloadAttachment`. Beeper saves the file in its own cache and returns the path. */
  download(attachmentId: string): Promise<{ localPath: string }>
  /** Frame extraction; defaults to ffmpeg. */
  extract?: PosterExtractor
  /** Removes a downloaded video; defaults to deleting the file. */
  discard?: (path: string) => Promise<void>
  /** True while something else (playback) is using the file, so it must not be deleted. */
  inUse?: (path: string) => boolean
  /** Posters kept in memory, most recent last. */
  capacity?: number
}

const DEFAULT_POSTERS = 16

/** Only a file Beeper fetched from the network is ours to remove. A `localmxc://` id can point
 *  at a file the user already had on disk, which must never be deleted. */
export function isDiscardable(attachmentId: string): boolean {
  return attachmentId.startsWith('mxc://')
}

/**
 * Poster frames by attachment id. Each video is downloaded, one frame is taken, and then the
 * downloaded file is deleted, so thumbnails never leave large videos behind on disk.
 * Posters are remembered (bounded), so a second ask, like the viewer popup or a rebuild after
 * playback, does not download the video again. Failures are not remembered.
 */
export function createPosterSource(
  io: PosterSourceIo
): (attachmentId: string) => Promise<Uint8Array | null> {
  const extract = io.extract ?? extractPoster
  const discard = io.discard ?? ((path: string) => rm(path, { force: true }))
  const inUse = io.inUse ?? (() => false)
  const capacity = io.capacity ?? DEFAULT_POSTERS
  const posters = new Map<string, Promise<Uint8Array | null>>()

  const build = async (attachmentId: string): Promise<Uint8Array | null> => {
    const path = toLocalPath((await io.download(attachmentId)).localPath)
    try {
      const bytes = await extract(path)
      if (bytes === null) {
        throw new PosterError(
          Bun.which('ffmpeg') === null
            ? 'ffmpeg is not installed'
            : 'ffmpeg could not read the video'
        )
      }
      return bytes
    } finally {
      if (isDiscardable(attachmentId) && !inUse(path)) await discard(path).catch(() => {})
    }
  }

  return (attachmentId) => {
    const known = posters.get(attachmentId)
    if (known !== undefined) {
      posters.delete(attachmentId)
      posters.set(attachmentId, known)
      return known
    }
    const pending = build(attachmentId)
    posters.set(attachmentId, pending)
    const forget = () => {
      if (posters.get(attachmentId) === pending) posters.delete(attachmentId)
    }
    pending.then((bytes) => (bytes === null ? forget() : undefined), forget)
    while (posters.size > capacity) {
      const oldest = posters.keys().next().value
      if (oldest === undefined) break
      posters.delete(oldest)
    }
    return pending
  }
}
