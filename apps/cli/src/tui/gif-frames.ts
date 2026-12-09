import { toLocalPath } from '@/tui/os-open.ts'

/** Frames per second the viewer animates at: low on purpose, each frame is re-sent to the terminal. */
export const ANIMATION_FPS = 8
/** Most frames kept, so a long clip loops its first few seconds instead of filling memory. */
export const MAX_ANIMATION_FRAMES = 40
const FRAME_WIDTH = 480
const TIMEOUT_MS = 30_000
const MAX_BYTES = 80 * 1024 * 1024

export function frameArgs(path: string): string[] {
  return [
    '-v',
    'error',
    '-i',
    path,
    '-vf',
    `fps=${ANIMATION_FPS},scale='min(${FRAME_WIDTH},iw)':-2`,
    '-frames:v',
    String(MAX_ANIMATION_FRAMES),
    '-f',
    'image2pipe',
    '-c:v',
    'png',
    '-compression_level',
    '1',
    '-',
  ]
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** Split ffmpeg's concatenated PNG stream into one buffer per image (walks the chunks to IEND). */
export function splitPngs(bytes: Uint8Array): Uint8Array[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out: Uint8Array[] = []
  let at = 0
  while (at + 8 <= bytes.length) {
    if (!PNG_SIGNATURE.every((b, i) => bytes[at + i] === b)) break
    let end = at + 8
    let done = false
    while (end + 12 <= bytes.length) {
      const length = view.getUint32(end)
      const type = String.fromCharCode(...bytes.subarray(end + 4, end + 8))
      end += 12 + length
      if (type === 'IEND') {
        done = true
        break
      }
    }
    if (!done || end > bytes.length) break
    out.push(bytes.slice(at, end))
    at = end
  }
  return out
}

/** The frames of a GIF or video as PNG bytes; empty when ffmpeg cannot read it. */
export async function extractFrames(localPath: string): Promise<Uint8Array[]> {
  try {
    const child = Bun.spawn(['ffmpeg', ...frameArgs(toLocalPath(localPath))], {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'ignore',
      timeout: TIMEOUT_MS,
    })
    const bytes = new Uint8Array(await new Response(child.stdout).arrayBuffer())
    const code = await child.exited
    if (code !== 0 || bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) return []
    return splitPngs(bytes)
  } catch {
    return []
  }
}
