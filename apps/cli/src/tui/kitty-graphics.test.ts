import { describe, expect, test } from 'bun:test'
import {
  buildDelete,
  buildTransmit,
  imageIdColor,
  placeholderRow,
  ROW_COLUMN_DIACRITICS,
} from '@/tui/kitty-graphics.ts'
import { KittyImages } from '@/tui/kitty-images.ts'

const identity = (raw: Uint8Array) => raw

describe('kitty placeholders', () => {
  test('the diacritic table has the 297 entries kitty defines', () => {
    expect(ROW_COLUMN_DIACRITICS).toHaveLength(297)
    expect(new Set(ROW_COLUMN_DIACRITICS).size).toBe(297)
  })

  test('image id maps to the foreground colour channels', () => {
    expect(imageIdColor(0x010203)).toEqual({ r: 1, g: 2, b: 3 })
  })

  test('a row is one placeholder + row mark + column mark per cell', () => {
    const cells = [...placeholderRow(1, 3)]
    expect(cells).toHaveLength(9)
    expect(cells[0]).toBe('\u{10EEEE}')
    expect(cells[1]).toBe(String.fromCodePoint(ROW_COLUMN_DIACRITICS[1]!))
    expect(cells[2]).toBe(String.fromCodePoint(ROW_COLUMN_DIACRITICS[0]!))
    expect(cells[5]).toBe(String.fromCodePoint(ROW_COLUMN_DIACRITICS[1]!))
  })
})

describe('kitty escapes', () => {
  test('a small image is a single virtual-placement chunk', () => {
    const out = buildTransmit(
      { id: 7, rgba: new Uint8Array(16), width: 2, height: 2, cols: 4, rows: 2 },
      identity
    )
    expect(out.startsWith('\x1b_Ga=T,U=1,q=2,f=32,o=z,i=7,s=2,v=2,c=4,r=2,m=0;')).toBe(true)
    expect(out.endsWith('\x1b\\')).toBe(true)
  })

  test('a large image is split into 4096-byte chunks that only the first carries keys for', () => {
    const out = buildTransmit(
      { id: 1, rgba: new Uint8Array(20_000), width: 100, height: 50, cols: 10, rows: 5 },
      identity
    )
    const chunks = out.split('\x1b\\').filter((c) => c !== '')
    expect(chunks.length).toBeGreaterThan(2)
    expect(chunks[0]).toContain('a=T')
    expect(chunks[1]!.startsWith('\x1b_Gm=1;')).toBe(true)
    expect(chunks.at(-1)!.startsWith('\x1b_Gm=0;')).toBe(true)
    for (const chunk of chunks) expect(chunk.split(';')[1]!.length).toBeLessThanOrEqual(4096)
  })

  test('delete frees the image data', () => {
    expect(buildDelete(9)).toBe('\x1b_Ga=d,d=I,i=9,q=2\x1b\\')
  })
})

describe('KittyImages', () => {
  const make = (metrics: ReturnType<ConstructorParameters<typeof KittyImages>[0]['metrics']>) => {
    const writes: string[] = []
    const images = new KittyImages({
      enabled: () => true,
      metrics: () => metrics,
      write: (d) => writes.push(d),
    })
    return { images, writes }
  }

  test('cell size comes from the terminal pixel size, with a fallback', () => {
    expect(
      make({ pixelWidth: 1600, pixelHeight: 800, cols: 160, rows: 40 }).images.cellPixels()
    ).toEqual({
      width: 10,
      height: 20,
    })
    expect(make(null).images.cellPixels()).toEqual({ width: 10, height: 20 })
  })

  test('ids are unique, and release only deletes live images once', () => {
    const { images, writes } = make(null)
    const img = { rgba: new Uint8Array(4), width: 1, height: 1, cols: 1, rows: 1 }
    expect(images.transmit(img)).toBe(1)
    expect(images.transmit(img)).toBe(2)
    images.release(1)
    images.release(1)
    expect(writes.filter((w) => w.includes('a=d'))).toHaveLength(1)
  })
})

describe('KittyImages wrapping', () => {
  test('each escape is wrapped and written on its own', () => {
    const writes: string[] = []
    const images = new KittyImages({
      enabled: () => true,
      metrics: () => null,
      write: (d) => writes.push(d),
      wrap: (e) => `<${e}>`,
    })
    images.transmit({
      rgba: crypto.getRandomValues(new Uint8Array(40_000)),
      width: 100,
      height: 100,
      cols: 10,
      rows: 5,
    })
    expect(writes.length).toBeGreaterThan(1)
    for (const w of writes) expect(w.startsWith('<\x1b_G') && w.endsWith('\x1b\\>')).toBe(true)
  })
})
