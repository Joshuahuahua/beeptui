import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'
import { isLoopbackHost } from '@/beeper/config.ts'

/**
 * Start Beeper Desktop when the local endpoint isn't answering, so `beeptui` works from cold.
 * Only ever for a loopback endpoint: a remote server isn't ours to launch.
 * Best-effort: any failure falls through to the normal "unreachable" state (invariant 8).
 * This launches the app as an OS process; it never talks to or scrapes the `beeper` CLI.
 */

export interface DesktopLaunchDeps {
  /** True when the endpoint answers. */
  probe: () => Promise<boolean>
  /** Start the app, resolving false if no launcher could be started. */
  start: () => Promise<boolean>
  sleep: (ms: number) => Promise<void>
  /** Called once, just before launching. */
  onLaunching?: () => void
}

export function isLocalEndpoint(endpoint: string): boolean {
  try {
    return isLoopbackHost(new URL(endpoint).hostname)
  } catch {
    return false
  }
}

/** Returns true when the endpoint is reachable (possibly after launching the app). */
export async function ensureDesktopRunning(
  deps: DesktopLaunchDeps,
  { timeoutMs = 30_000, intervalMs = 500 } = {}
): Promise<boolean> {
  if (await deps.probe()) return true
  deps.onLaunching?.()
  if (!(await deps.start())) return false
  for (let waited = 0; waited < timeoutMs; waited += intervalMs) {
    await deps.sleep(intervalMs)
    if (await deps.probe()) return true
  }
  return false
}

function run(command: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const child = spawn(command, args, { stdio: 'ignore', detached: true })
      child.on('error', () => resolve(false))
      child.on('spawn', () => {
        child.unref()
        resolve(true)
      })
    } catch {
      resolve(false)
    }
  })
}

/** macOS: `open -a Beeper`. Linux: the desktop entry, else the AppImage in ~/Applications. */
export async function startBeeperDesktop(): Promise<boolean> {
  if (platform() === 'darwin') return run('open', ['-a', 'Beeper'])
  if (platform() !== 'linux') return false
  const appImage = join(homedir(), 'Applications', 'Beeper.AppImage')
  if (existsSync(appImage)) return run(appImage, ['--no-sandbox'])
  return run('gtk-launch', ['beeper'])
}
