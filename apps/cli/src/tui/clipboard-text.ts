/** Writes `text` to a command's stdin; true on a clean exit. */
export type WriteCommand = (cmd: string[], text: string) => Promise<boolean>

export const defaultWriteCommand: WriteCommand = async (cmd, text) => {
  try {
    // Text goes over stdin, never argv: message content must not appear in shell
    // arguments (invariant 6).
    const proc = Bun.spawn(cmd, { stdin: 'pipe', stdout: 'ignore', stderr: 'ignore' })
    proc.stdin.write(text)
    await proc.stdin.end()
    return (await proc.exited) === 0
  } catch {
    return false
  }
}

/** Candidate copy commands per platform, tried in order. */
function commandsFor(platform: string): string[][] {
  if (platform === 'linux') {
    return [['wl-copy'], ['xclip', '-selection', 'clipboard'], ['xsel', '--clipboard', '--input']]
  }
  if (platform === 'darwin') return [['pbcopy']]
  return []
}

/**
 * Copy text to the system clipboard. Never throws; failure comes back as a named
 * reason the UI can show (invariant 8).
 */
export async function writeClipboardText(
  text: string,
  platform: string = process.platform,
  run: WriteCommand = defaultWriteCommand
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const commands = commandsFor(platform)
  if (commands.length === 0) return { ok: false, reason: 'Copy is not supported on this platform.' }
  for (const cmd of commands) {
    if (await run(cmd, text)) return { ok: true }
  }
  return { ok: false, reason: 'No clipboard tool worked (install wl-clipboard or xclip).' }
}
