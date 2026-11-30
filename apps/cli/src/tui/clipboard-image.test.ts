import { describe, expect, test } from 'bun:test'
import { MAX_IMAGE_BYTES, readClipboardImage, type RunCommand } from '@/tui/clipboard-image.ts'

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])

describe('readClipboardImage', () => {
  test('reads a PNG via the first working tool', async () => {
    const calls: string[] = []
    const run: RunCommand = async (cmd) => {
      calls.push(cmd[0]!)
      return cmd[0] === 'xclip' && cmd.includes('image/png') ? png : null
    }
    const result = await readClipboardImage('linux', run)
    expect(result).toMatchObject({ ok: true, image: { mimeType: 'image/png' } })
    expect(calls).toEqual(['wl-paste', 'xclip'])
  })

  test('falls back to JPEG when there is no PNG', async () => {
    const run: RunCommand = async (cmd) => (cmd.includes('image/jpeg') ? jpeg : null)
    const result = await readClipboardImage('linux', run)
    expect(result).toMatchObject({ ok: true, image: { fileName: 'pasted-image.jpg' } })
  })

  test('rejects bytes that are not really an image', async () => {
    const result = await readClipboardImage('linux', async () => new Uint8Array([104, 105, 1, 2]))
    expect(result.ok).toBe(false)
  })

  test('names the reason when nothing is on the clipboard', async () => {
    const result = await readClipboardImage('linux', async () => null)
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('No image') })
  })

  test('refuses oversized images visibly', async () => {
    const big = new Uint8Array(MAX_IMAGE_BYTES + 1)
    big.set(png)
    const result = await readClipboardImage('linux', async () => big)
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('too large') })
  })

  test('is honest on unsupported platforms', async () => {
    const result = await readClipboardImage('win32', async () => png)
    expect(result.ok).toBe(false)
  })
})
