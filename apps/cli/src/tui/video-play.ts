import { stat } from 'node:fs/promises'
import { wrapForTmux } from '@/tui/media-preview.ts'
import { toLocalPath } from '@/tui/os-open.ts'

/**
 * Plays a downloaded video in the terminal itself with `mpv --vo=kitty`, which draws frames
 * through the kitty graphics protocol (Ghostty, kitty and WezTerm speak it).
 * mpv owns the terminal while it runs, so the caller suspends the TUI around it.
 * The path goes as one process argument, never through a shell or a log line (invariant 6).
 */

/** Kitty graphics: delete every image and placement, and free their data. */
export const DELETE_ALL_IMAGES = '\x1b_Ga=d,d=A\x1b\\'

/** Terminal size mpv needs spelled out when its output goes through a pipe, not the terminal. */
export interface TerminalGeometry {
  cols: number
  rows: number
  pixelWidth: number
  pixelHeight: number
}

/**
 * Arguments for an in-terminal mpv run.
 * Kitty graphics with shared-memory transfer keeps frames off the pty.
 * Inside tmux, mpv's escapes only reach the terminal if we wrap them (see `createApcWrapper`),
 * which needs `tmuxKitty` (the geometry, known only when passthrough is on and the outer terminal
 * speaks kitty). Without it, tmux and screen get `tct` (truecolor half-blocks), the picture that
 * survives at much lower resolution.
 */
export function mpvArgs(
  source: string,
  env: Record<string, string | undefined> = process.env,
  tmuxKitty: TerminalGeometry | null = null,
  loop = false
): string[] {
  let output: string[]
  if (env.STY !== undefined) output = ['--vo=tct']
  else if (env.TMUX === undefined) output = ['--vo=kitty', '--vo-kitty-use-shm=yes']
  else if (tmuxKitty !== null) {
    // mpv cannot ask a pipe how big the terminal is.
    output = [
      '--vo=kitty',
      '--vo-kitty-use-shm=yes',
      `--vo-kitty-cols=${tmuxKitty.cols}`,
      `--vo-kitty-rows=${tmuxKitty.rows}`,
      `--vo-kitty-width=${tmuxKitty.pixelWidth}`,
      `--vo-kitty-height=${tmuxKitty.pixelHeight}`,
    ]
  } else output = ['--vo=tct']
  return [
    ...output,
    ...(loop ? ['--loop-file=inf'] : []),
    '--really-quiet',
    '--no-config',
    // mpv would otherwise hand web links to yt-dlp, which fetches pages and runs extractors.
    '--ytdl=no',
    '--',
    source,
  ]
}

/**
 * Wraps each kitty graphics escape (`ESC _ ... ESC \`) in tmux's passthrough envelope and
 * leaves every other byte alone. Streaming: an escape split across reads is held until it ends.
 * Works on latin1 strings so bytes survive unchanged.
 */
export function createApcWrapper(
  wrap: (escape: string) => string = wrapForTmux
): (chunk: string) => string {
  let pending = ''
  return (chunk) => {
    const data = pending + chunk
    pending = ''
    let out = ''
    let i = 0
    while (i < data.length) {
      const start = data.indexOf('\x1b_', i)
      if (start === -1) {
        // A lone ESC at the end might be the start of the next read's `ESC _`.
        if (data.endsWith('\x1b')) {
          out += data.slice(i, -1)
          pending = '\x1b'
        } else out += data.slice(i)
        return out
      }
      out += data.slice(i, start)
      const end = data.indexOf('\x1b\\', start + 2)
      if (end === -1) {
        pending = data.slice(start)
        return out
      }
      out += wrap(data.slice(start, end + 2))
      i = end + 2
    }
    return out
  }
}

/** A video link rather than a downloaded file: mpv streams it itself. */
export function isRemoteSource(source: string): boolean {
  return /^https?:\/\//i.test(source)
}

/** Files being played right now; the poster cleanup must not delete these. */
const playing = new Map<string, number>()
export function isPlaying(path: string): boolean {
  return (playing.get(path) ?? 0) > 0
}

/** Where mpv is, or null when it is not installed. */
export function findMpv(): string | null {
  return Bun.which('mpv')
}

/** `loop` repeats until the user quits (GIFs). */
export type VideoPlayer = (localPath: string, options?: { loop?: boolean }) => Promise<void>

/** Why a playback attempt could not happen or did not finish. */
export class PlaybackError extends Error {}

/**
 * Build a player. `around` runs the work with the TUI released from the terminal, e.g.
 * `renderer.suspend()` before and `renderer.resume()` after.
 */
export function createVideoPlayer(
  around: <T>(work: () => Promise<T>) => Promise<T>,
  which: () => string | null = findMpv,
  options: {
    /** tmux passthrough is on and the outer terminal speaks kitty: the geometry, else null. */
    tmuxKitty?: () => TerminalGeometry | null
    env?: Record<string, string | undefined>
    /** Where wrapped output goes; the real terminal by default. */
    write?: (data: Uint8Array) => void
  } = {}
): VideoPlayer {
  return async (localPath, playOptions = {}) => {
    const mpv = which()
    if (mpv === null) throw new PlaybackError('mpv is not installed (press o to open it instead)')
    const remote = isRemoteSource(localPath)
    const path = remote ? localPath : toLocalPath(localPath)
    if (!remote) {
      const info = await stat(path).catch(() => null)
      if (info === null || !info.isFile()) throw new PlaybackError('Video file not found on disk')
    }
    playing.set(path, (playing.get(path) ?? 0) + 1)
    const code = await around(async () => {
      const env = options.env ?? process.env
      const geometry = env.TMUX !== undefined ? (options.tmuxKitty?.() ?? null) : null
      const wrapped = env.TMUX !== undefined && geometry !== null
      const child = Bun.spawn([mpv, ...mpvArgs(path, env, geometry, playOptions.loop === true)], {
        stdin: 'inherit',
        stdout: wrapped ? 'pipe' : 'inherit',
        stderr: 'ignore',
      })
      if (wrapped && child.stdout instanceof ReadableStream) {
        const write = options.write ?? ((data: Uint8Array) => void process.stdout.write(data))
        const wrapEscapes = createApcWrapper()
        for await (const chunk of child.stdout) {
          write(Buffer.from(wrapEscapes(Buffer.from(chunk).toString('latin1')), 'latin1'))
        }
        // mpv's last frame lives in the outer terminal, which tmux's pane switches don't clear.
        write(Buffer.from(wrapForTmux(DELETE_ALL_IMAGES), 'latin1'))
      }
      return await child.exited
    }).finally(() => {
      const left = (playing.get(path) ?? 1) - 1
      if (left > 0) playing.set(path, left)
      else playing.delete(path)
    })
    if (code !== 0) throw new PlaybackError('mpv stopped with an error')
  }
}
