import { describe, expect, test } from 'bun:test'
import { inboxCapacity, inboxWindow } from '@/state/inbox-window.ts'

describe('inboxCapacity', () => {
  test('subtracts border, padding and the status bar', () => {
    expect(inboxCapacity(20, 1)).toBe(15)
    expect(inboxCapacity(20, 0)).toBe(17)
  })
  test('never drops below one row', () => {
    expect(inboxCapacity(2, 1)).toBe(1)
  })
})

describe('inboxWindow', () => {
  test('everything fits → the whole list', () => {
    expect(inboxWindow(5, 3, 10)).toEqual({ start: 0, end: 5 })
  })
  test('selection near the top stays pinned to the top', () => {
    expect(inboxWindow(50, 1, 10)).toEqual({ start: 0, end: 10 })
  })
  test('selection in the middle is roughly centred', () => {
    expect(inboxWindow(50, 25, 10)).toEqual({ start: 20, end: 30 })
  })
  test('selection near the end stays pinned to the end', () => {
    expect(inboxWindow(50, 49, 10)).toEqual({ start: 40, end: 50 })
  })
  test('always contains the selected row, and never exceeds the capacity', () => {
    for (let sel = 0; sel < 50; sel++) {
      const { start, end } = inboxWindow(50, sel, 7)
      expect(sel).toBeGreaterThanOrEqual(start)
      expect(sel).toBeLessThan(end)
      expect(end - start).toBe(7)
    }
  })
  test('no selection (-1) shows the top', () => {
    expect(inboxWindow(50, -1, 10)).toEqual({ start: 0, end: 10 })
  })
})
