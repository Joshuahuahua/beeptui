/**
 * Terminal inline-image support. Two protocols cover the common capable
 * terminals: Kitty's graphics protocol and iTerm2's inline-images protocol
 * (also spoken by WezTerm). Everything here is pure — detection from the
 * environment and escape-sequence construction — so it's fully unit-testable.
 *
 * NB: only detection lives here now. Images are drawn as kitty Unicode placeholders by
 * `kitty-graphics.ts` / `kitty-images.ts`; the raw-emit builders below are not used by the app.
 * Everywhere else the half-block cell renderer applies (docs/DECISIONS.md 2026-08-07).
 */

export type ImageProtocol = 'kitty' | 'iterm2'

/** Detect the terminal's inline-image protocol from the environment, or null
 *  when none is recognised. Recognises kitty and Ghostty (and terminals that export
 *  `KITTY_WINDOW_ID`), iTerm2, WezTerm, and `LC_TERMINAL=iTerm2`. */
export function detectImageProtocol(env: Record<string, string | undefined>): ImageProtocol | null {
  const term = env.TERM ?? ''
  const termProgram = env.TERM_PROGRAM ?? ''
  if (
    term.includes('kitty') ||
    term.includes('ghostty') ||
    termProgram === 'ghostty' ||
    env.KITTY_WINDOW_ID !== undefined
  ) {
    return 'kitty'
  }
  if (termProgram === 'iTerm.app' || termProgram === 'WezTerm' || env.LC_TERMINAL === 'iTerm2') {
    return 'iterm2'
  }
  return null
}

export { isImageAttachment } from '@/state/message-format.ts'

export interface ImageSequenceOptions {
  /** Original filename, surfaced to the terminal where the protocol supports it. */
  name?: string
  /** Payload size in bytes, when known (iTerm2 uses it for progress). */
  size?: number
  /** Kitty pixel format: 100 = PNG (default), 24 = RGB, 32 = RGBA. */
  kittyFormat?: 24 | 32 | 100
}

/** Kitty caps each escape's payload at 4096 base64 bytes; larger images are
 *  split across continuation chunks (`m=1` until the final `m=0`). */
const KITTY_CHUNK = 4096

/**
 * Build the terminal escape sequence that renders a base64-encoded image inline
 * for the given protocol. Pure string construction — no I/O, no stdout write —
 * so callers control when/whether it reaches the terminal.
 */
export function buildImageSequence(
  protocol: ImageProtocol,
  base64: string,
  options: ImageSequenceOptions = {}
): string {
  if (protocol === 'iterm2') {
    const params = ['inline=1']
    if (options.size !== undefined) params.push(`size=${options.size}`)
    if (options.name !== undefined) {
      params.push(`name=${Buffer.from(options.name, 'utf8').toString('base64')}`)
    }
    // OSC 1337 File=… : <base64> ST (BEL)
    return `\x1b]1337;File=${params.join(';')}:${base64}\x07`
  }

  // Kitty graphics protocol: a=T (transmit + display), f=<format>. The control
  // keys ride the first chunk; continuation chunks carry only the `m` flag.
  const format = options.kittyFormat ?? 100
  const chunks: string[] = []
  for (let i = 0; i < base64.length; i += KITTY_CHUNK) chunks.push(base64.slice(i, i + KITTY_CHUNK))
  if (chunks.length === 0) chunks.push('')
  return chunks
    .map((chunk, index) => {
      const isLast = index === chunks.length - 1
      const more = isLast ? 0 : 1
      const control = index === 0 ? `a=T,f=${format},m=${more}` : `m=${more}`
      return `\x1b_G${control};${chunk}\x1b\\`
    })
    .join('')
}

/** A one-line, human-readable summary of inline-image support, for `doctor`. */
export function describeImagePreview(env: Record<string, string | undefined>): string {
  const protocol = detectImageProtocol(env)
  if (protocol === 'kitty')
    return 'Supported — real pixels via the kitty graphics protocol (BEEPTUI_IMAGES=cells turns it off).'
  if (protocol === 'iterm2')
    return 'Not used — iTerm2 protocol detected, but attachments render as half-block thumbnails.'
  return 'Not detected — attachments render as half-block thumbnails; use o/s to open or save.'
}

/** What tmux says about the terminal it runs in (only relevant when `$TMUX` is set). */
export interface TmuxHost {
  /** `allow-passthrough` is `on` or `all`, so wrapped escapes reach the outer terminal. */
  passthrough: boolean
  /** The outer terminal's XTVERSION reply, e.g. "ghostty 1.3.1". Empty when unknown. */
  terminal: string
}

/** Pure parse of `show-options -Apv allow-passthrough` and `#{client_termtype}` output. */
export function parseTmuxHost(passthroughOut: string, termtypeOut: string): TmuxHost {
  const mode = passthroughOut.trim()
  return { passthrough: mode === 'on' || mode === 'all', terminal: termtypeOut.trim() }
}

/** Ask the running tmux about passthrough and the outer terminal; null when it cannot be asked. */
export function queryTmuxHost(): TmuxHost | null {
  try {
    const run = (args: string[]) => {
      const result = Bun.spawnSync(['tmux', ...args], {
        stdout: 'pipe',
        stderr: 'ignore',
        timeout: 1000,
      })
      if (!result.success) throw new Error('tmux failed')
      return result.stdout.toString()
    }
    return parseTmuxHost(
      run(['show-options', '-Apv', 'allow-passthrough']),
      run(['display-message', '-p', '#{client_termtype}'])
    )
  } catch {
    return null
  }
}

/** Wrap an escape sequence so tmux forwards it to the outer terminal (ESC is doubled). */
export function wrapForTmux(data: string): string {
  return `\x1bPtmux;${data.replaceAll('\x1b', '\x1b\x1b')}\x1b\\`
}

/**
 * Whether inline images should be sent as real pixels (kitty placeholders).
 * `BEEPTUI_IMAGES=cells` forces the half-block fallback, `BEEPTUI_IMAGES=kitty` skips detection.
 * Inside tmux it needs `allow-passthrough` and an outer terminal known to speak kitty graphics.
 * GNU screen has no passthrough, so it stays on cells there.
 */
export function shouldUseKittyImages(
  env: Record<string, string | undefined>,
  caps: { kitty_graphics: boolean } | null,
  tmux: TmuxHost | null = null
): boolean {
  const setting = env.BEEPTUI_IMAGES
  if (setting === 'cells') return false
  if (env.STY !== undefined) return false
  if (env.TMUX !== undefined) {
    if (tmux === null || !tmux.passthrough) return false
    return setting === 'kitty' || /ghostty|kitty|wezterm/i.test(tmux.terminal)
  }
  if (setting === 'kitty') return true
  // The terminal's own reply arrives asynchronously after launch, so a kitty-family
  // TERM/TERM_PROGRAM counts too; that way the very first images already use pixels.
  return caps?.kitty_graphics === true || detectImageProtocol(env) === 'kitty'
}
