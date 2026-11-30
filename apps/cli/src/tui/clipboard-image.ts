import type { PendingImage } from '@/state/types.ts'

/** Largest image we will upload. Keeps pasted bytes bounded in memory. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024

export type ClipboardImageResult = { ok: true; image: PendingImage } | { ok: false; reason: string }

/** Runs a command and returns its stdout bytes, or null on failure/empty output. */
export type RunCommand = (cmd: string[]) => Promise<Uint8Array | null>

const MIME_TYPES = ['image/png', 'image/jpeg'] as const
const EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg' }

export const defaultRunCommand: RunCommand = async (cmd) => {
  try {
    const proc = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'ignore', stdin: 'ignore' })
    const out = new Uint8Array(await new Response(proc.stdout).arrayBuffer())
    const code = await proc.exited
    return code === 0 && out.length > 0 ? out : null
  } catch {
    return null
  }
}

/** Candidate commands per platform, tried in order for each mime type. */
function commandsFor(platform: string, mime: string): string[][] {
  if (platform === 'linux') {
    return [
      ['wl-paste', '-t', mime],
      ['xclip', '-selection', 'clipboard', '-t', mime, '-o'],
    ]
  }
  return []
}

/** True when the bytes really look like the claimed image format. */
function looksLike(mime: string, b: Uint8Array): boolean {
  if (mime === 'image/png') return b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e
  return b.length > 3 && b[0] === 0xff && b[1] === 0xd8
}

/**
 * Read an image (PNG or JPEG) from the Linux clipboard (macOS later). Never throws; failures come
 * back as a named reason the UI can show (invariant 8). Bytes stay in memory only.
 */
export async function readClipboardImage(
  platform: string = process.platform,
  run: RunCommand = defaultRunCommand
): Promise<ClipboardImageResult> {
  if (platform !== 'linux') {
    return { ok: false, reason: 'Image paste is only supported on Linux for now' }
  }
  for (const mimeType of MIME_TYPES) {
    for (const cmd of commandsFor(platform, mimeType)) {
      const bytes = await run(cmd)
      if (bytes === null || !looksLike(mimeType, bytes)) continue
      if (bytes.length > MAX_IMAGE_BYTES) {
        return { ok: false, reason: 'Image is too large to send (limit 10 MB)' }
      }
      const fileName = `pasted-image.${EXTENSIONS[mimeType]}`
      return { ok: true, image: { mimeType, fileName, bytes } }
    }
  }
  return {
    ok: false,
    reason: 'No image on the clipboard (needs wl-paste or xclip)',
  }
}
