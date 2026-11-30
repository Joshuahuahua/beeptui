import { describe, expect, test } from 'bun:test'
import { writeClipboardText } from '@/tui/clipboard-text.ts'

describe('writeClipboardText', () => {
  test('tries tools in order and stops at the first that works', async () => {
    const tried: string[] = []
    const result = await writeClipboardText('hello', 'linux', async (cmd, text) => {
      tried.push(`${cmd[0]}:${text}`)
      return cmd[0] === 'xclip'
    })
    expect(result).toEqual({ ok: true })
    expect(tried).toEqual(['wl-copy:hello', 'xclip:hello'])
  })

  test('names the failure when no tool works or the platform is unsupported', async () => {
    const none = await writeClipboardText('x', 'linux', async () => false)
    expect(none.ok).toBe(false)
    const win = await writeClipboardText('x', 'win32', async () => true)
    expect(win).toEqual({ ok: false, reason: 'Copy is not supported on this platform.' })
  })
})
