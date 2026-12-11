import { expect, test } from 'bun:test'
import { ensureDesktopRunning, isLocalEndpoint } from '@/tui/desktop-launch.ts'

const sleep = async () => {}

test('does not launch when already reachable', async () => {
  let started = false
  const ok = await ensureDesktopRunning({
    probe: async () => true,
    start: async () => ((started = true), true),
    sleep,
  })
  expect(ok).toBe(true)
  expect(started).toBe(false)
})

test('launches then waits until reachable', async () => {
  let probes = 0
  const ok = await ensureDesktopRunning({
    probe: async () => ++probes > 3,
    start: async () => true,
    sleep,
  })
  expect(ok).toBe(true)
})

test('gives up when the launcher fails or it never comes up', async () => {
  expect(
    await ensureDesktopRunning({ probe: async () => false, start: async () => false, sleep })
  ).toBe(false)
  expect(
    await ensureDesktopRunning(
      { probe: async () => false, start: async () => true, sleep },
      { timeoutMs: 1000, intervalMs: 500 }
    )
  ).toBe(false)
})

test('only loopback endpoints are local', () => {
  expect(isLocalEndpoint('http://127.0.0.1:23373')).toBe(true)
  expect(isLocalEndpoint('http://localhost:23373')).toBe(true)
  expect(isLocalEndpoint('https://box.example.com')).toBe(false)
})
