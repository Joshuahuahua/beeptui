import { describe, expect, test } from 'bun:test'
import { GifAnimator } from '@/tui/gif-animator.ts'
import { frameArgs, splitPngs } from '@/tui/gif-frames.ts'
import { PNG } from 'pngjs'

function png(w: number, h: number): Uint8Array {
  const p = new PNG({ width: w, height: h })
  p.data = Buffer.from(new Uint8Array(w * h * 4).fill(9))
  return new Uint8Array(PNG.sync.write(p))
}

describe('splitPngs', () => {
  test('splits concatenated PNGs and drops a truncated tail', () => {
    const a = png(4, 4)
    const b = png(6, 2)
    const joined = new Uint8Array([...a, ...b, ...b.slice(0, 20)])
    const out = splitPngs(joined)
    expect(out).toHaveLength(2)
    expect(out[0]).toEqual(a)
    expect(out[1]).toEqual(b)
  })

  test('ffmpeg is asked for a low frame rate and a frame cap', () => {
    const args = frameArgs('/tmp/x.gif').join(' ')
    expect(args).toContain('fps=8')
    expect(args).toContain('-frames:v 40')
  })
})

describe('GifAnimator', () => {
  function setup() {
    const sent: string[] = []
    const timers: { fn: () => void; cleared: boolean }[] = []
    let ready: { id: number } | null = { id: 7 }
    const kitty = {
      cellPixels: () => ({ width: 10, height: 20 }),
      prepareFrame: (id: number, img: { width: number }) =>
        `frame-${id}-${img.width}-${sent.length}`,
      sendPrepared: (d: string) => void sent.push(d),
    }
    let n = 0
    const animator = new GifAnimator({
      download: async () => ({ localPath: '/x.gif' }),
      frames: async () => [png(2, 2), png(2, 2), png(2, 2)],
      run: () => ({
        result: Promise.resolve({
          cols: 2,
          rows: 1,
          rgba: new Uint8Array(4),
          pixels: true,
          width: 20 + n++,
          height: 20,
        }),
        cancel: () => {},
      }),
      kitty: kitty as never,
      shown: () => ready,
      setTimer: (fn) => {
        const t = { fn, cleared: false }
        timers.push(t)
        return t
      },
      clearTimer: (h) => void ((h as { cleared: boolean }).cleared = true),
    })
    return { animator, sent, timers, setReady: (r: { id: number } | null) => (ready = r) }
  }
  const target = { attachmentId: 'a', cols: 10, rows: 5 }
  const flush = () => new Promise((r) => setTimeout(r, 20))

  test('waits for the viewer image, then replays prepared frames in a loop', async () => {
    const { animator, sent, timers, setReady } = setup()
    setReady(null)
    animator.sync(target)
    await flush()
    expect(timers).toHaveLength(0)
    setReady({ id: 7 })
    animator.sync(target)
    await flush()
    expect(timers).toHaveLength(1)
    timers[0]?.fn()
    timers[0]?.fn()
    timers[0]?.fn()
    expect(sent).toHaveLength(3)
  })

  test('stopping clears the timer and puts the first frame back', async () => {
    const { animator, sent, timers } = setup()
    animator.sync(target)
    await flush()
    animator.sync(null)
    expect(timers[0]?.cleared).toBe(true)
    expect(sent).toHaveLength(1)
  })
})
