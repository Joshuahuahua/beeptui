import { describe, expect, test } from 'bun:test'
import {
  createApcWrapper,
  createVideoPlayer,
  isRemoteSource,
  mpvArgs,
  PlaybackError,
} from '@/tui/video-play.ts'

describe('mpvArgs', () => {
  test('draws through kitty graphics and passes the path last, after --', () => {
    const args = mpvArgs('/tmp/x.mov', {})
    expect(args).toContain('--vo=kitty')
    expect(args.slice(-2)).toEqual(['--', '/tmp/x.mov'])
  })
})

describe('mpvArgs in a multiplexer', () => {
  test('tmux and screen swallow kitty graphics, so mpv draws truecolor blocks instead', () => {
    for (const env of [{ TMUX: '/tmp/tmux-1000/default,1,0' }, { STY: '1.pts' }]) {
      const args = mpvArgs('/tmp/x.mov', env)
      expect(args).toContain('--vo=tct')
      expect(args.some((a) => a.startsWith('--vo=kitty'))).toBe(false)
    }
  })
})

describe('createVideoPlayer', () => {
  test('a missing mpv is a named error and never suspends the TUI', async () => {
    let around = 0
    const player = createVideoPlayer(
      async (work) => {
        around += 1
        return await work()
      },
      () => null
    )
    await expect(player(import.meta.path)).rejects.toThrow(PlaybackError)
    await expect(player(import.meta.path)).rejects.toThrow('mpv is not installed')
    expect(around).toBe(0)
  })

  test('a missing file is a named error and never suspends the TUI', async () => {
    let around = 0
    const player = createVideoPlayer(
      async (work) => {
        around += 1
        return await work()
      },
      () => '/bin/true'
    )
    await expect(player('/nonexistent/clip.mov')).rejects.toThrow('not found')
    expect(around).toBe(0)
  })

  test('runs the player inside `around`, and a non-zero exit is reported', async () => {
    const steps: string[] = []
    const ok = createVideoPlayer(
      async (work) => {
        steps.push('suspend')
        try {
          return await work()
        } finally {
          steps.push('resume')
        }
      },
      () => '/bin/true'
    )
    await ok(import.meta.path)
    expect(steps).toEqual(['suspend', 'resume'])
    const bad = createVideoPlayer(
      (work) => work(),
      () => '/bin/false'
    )
    await expect(bad(import.meta.path)).rejects.toThrow('mpv stopped with an error')
  })
})

describe('video links', () => {
  test('mpv is told not to hand a link to yt-dlp, and a link skips the file check', async () => {
    expect(mpvArgs('https://example.com/a.mp4', {})).toContain('--ytdl=no')
    expect(isRemoteSource('https://example.com/a.mp4')).toBe(true)
    expect(isRemoteSource('/tmp/a.mp4')).toBe(false)
    let ran = false
    const player = createVideoPlayer(
      async (work) => {
        ran = true
        return await work()
      },
      () => '/bin/true'
    )
    await player('https://example.com/a.mp4')
    expect(ran).toBe(true)
  })
})

describe('kitty video through tmux', () => {
  const geometry = { cols: 100, rows: 30, pixelWidth: 1000, pixelHeight: 600 }

  test('with passthrough, mpv draws kitty with the terminal size spelled out', () => {
    const args = mpvArgs('/tmp/x.mov', { TMUX: '1' }, geometry)
    expect(args).toContain('--vo=kitty')
    expect(args).toContain('--vo-kitty-cols=100')
    expect(args).toContain('--vo-kitty-height=600')
  })

  test('screen never gets kitty', () => {
    expect(mpvArgs('/tmp/x.mov', { STY: '1' }, geometry)).toContain('--vo=tct')
  })
})

describe('createApcWrapper', () => {
  const tag = (e: string) => `<${e.length}>`

  test('wraps each graphics escape and leaves the rest alone', () => {
    const wrap = createApcWrapper(tag)
    const apc = '\x1b_Ga=T;abc\x1b\\'
    expect(wrap(`\x1b[1;1H${apc}text${apc}`)).toBe(`\x1b[1;1H${tag(apc)}text${tag(apc)}`)
  })

  test('an escape split across reads is held until it ends', () => {
    const wrap = createApcWrapper(tag)
    const apc = '\x1b_Ga=T;abcdef\x1b\\'
    expect(wrap(`x${apc.slice(0, 6)}`)).toBe('x')
    expect(wrap(`${apc.slice(6)}y`)).toBe(`${tag(apc)}y`)
  })

  test('a lone ESC at the end of a read waits for the next one', () => {
    const wrap = createApcWrapper(tag)
    const apc = '\x1b_Gx\x1b\\'
    expect(wrap('a\x1b')).toBe('a')
    expect(wrap(`_Gx\x1b\\b`)).toBe(`${tag(apc)}b`)
  })
})

describe('looping', () => {
  test('a GIF loops until the user quits; a video does not', () => {
    expect(mpvArgs('/tmp/a.gif', {}, null, true)).toContain('--loop-file=inf')
    expect(mpvArgs('/tmp/a.mov', {})).not.toContain('--loop-file=inf')
  })
})
