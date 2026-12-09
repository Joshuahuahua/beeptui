import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodeImage } from '@/tui/image-decode.ts'
import { createPosterSource, extractPoster, isDiscardable, posterArgs } from '@/tui/video-poster.ts'

const hasFfmpeg = Bun.which('ffmpeg') !== null

describe('posterArgs', () => {
  test('the path is a single argument after -i, and output goes to stdout', () => {
    const args = posterArgs('/tmp/a b.mov', '1')
    expect(args[args.indexOf('-i') + 1]).toBe('/tmp/a b.mov')
    expect(args.at(-1)).toBe('-')
  })
})

describe('extractPoster', () => {
  test('a missing file is null, not a throw', async () => {
    expect(await extractPoster('/nonexistent/clip.mov')).toBeNull()
  })

  test.skipIf(!hasFfmpeg)('a real (synthetic) clip yields a decodable PNG frame', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'beeptui-poster-'))
    try {
      const clip = join(dir, 'clip.mp4')
      const made = Bun.spawnSync([
        'ffmpeg',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=160x90:rate=10:duration=2',
        '-pix_fmt',
        'yuv420p',
        clip,
      ])
      expect(made.success).toBe(true)
      const bytes = await extractPoster(clip)
      expect(bytes).not.toBeNull()
      const decoded = decodeImage(bytes as Uint8Array)
      expect(decoded?.width).toBe(160)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('createPosterSource', () => {
  const frame = new Uint8Array([1, 2, 3])

  function source(over: { extract?: () => Promise<Uint8Array | null>; inUse?: boolean } = {}) {
    const calls = { download: 0, discarded: [] as string[] }
    const get = createPosterSource({
      download: async () => {
        calls.download += 1
        return { localPath: '/synthetic/video.bin' }
      },
      extract: over.extract ?? (async () => frame),
      discard: async (path) => {
        calls.discarded.push(path)
      },
      inUse: () => over.inUse === true,
      capacity: 2,
    })
    return { get, calls }
  }

  test('deletes the downloaded video once the frame is taken', async () => {
    const { get, calls } = source()
    expect(await get('mxc://beeper/a')).toBe(frame)
    expect(calls.discarded).toEqual(['/synthetic/video.bin'])
  })

  test('deletes the download even when no frame could be taken', async () => {
    const { get, calls } = source({ extract: async () => null })
    await expect(get('mxc://beeper/a')).rejects.toThrow('ffmpeg')
    expect(calls.discarded).toHaveLength(1)
  })

  test('never deletes a file that is being played', async () => {
    const { get, calls } = source({ inUse: true })
    await get('mxc://beeper/a')
    expect(calls.discarded).toEqual([])
  })

  test('never deletes a local file the user already had (localmxc)', async () => {
    const { get, calls } = source()
    await get('localmxc://beeper/a')
    expect(calls.discarded).toEqual([])
    expect(isDiscardable('localmxc://x')).toBe(false)
    expect(isDiscardable('mxc://x')).toBe(true)
  })

  test('a remembered poster is not downloaded again; a failure is retried', async () => {
    const { get, calls } = source()
    await get('mxc://beeper/a')
    await get('mxc://beeper/a')
    expect(calls.download).toBe(1)

    let ok = false
    const flaky = source({ extract: async () => (ok ? frame : null) })
    await expect(flaky.get('mxc://beeper/b')).rejects.toThrow('ffmpeg')
    ok = true
    expect(await flaky.get('mxc://beeper/b')).toBe(frame)
    expect(flaky.calls.download).toBe(2)
  })

  test('remembers a bounded number of posters', async () => {
    const { get, calls } = source()
    for (const id of ['a', 'b', 'c']) await get(`mxc://beeper/${id}`)
    await get('mxc://beeper/a')
    expect(calls.download).toBe(4)
  })
})
