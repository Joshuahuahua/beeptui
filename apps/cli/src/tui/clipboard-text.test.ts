import { describe, expect, test } from 'bun:test'
import { readClipboardText, writeClipboardText } from '@/tui/clipboard-text.ts'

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

describe('readClipboardText', () => {
  test('returns the first tool that yields text, normalising CRLF', async () => {
    const tried: string[] = []
    const out = await readClipboardText('linux', async (cmd) => {
      tried.push(cmd[0] ?? '')
      return cmd[0] === 'xclip' ? 'a\r\nb' : null
    })
    expect(out).toBe('a\nb')
    expect(tried).toEqual(['wl-paste', 'xclip'])
  })
  test('null when nothing is on the clipboard', async () => {
    expect(await readClipboardText('linux', async () => '')).toBeNull()
    expect(await readClipboardText('win32', async () => 'x')).toBeNull()
  })
})
