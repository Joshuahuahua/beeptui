/**
 * Mute options offered by the chat mute menu. Pure data, kept out of the TUI so the
 * reducer can clamp the cursor against the list length.
 *
 * Beeper only has a boolean mute, so a timed mute is a client-side schedule: the app
 * mutes the chat, remembers when it should lapse, and unmutes it then (see the
 * runtime's `expireMutes`). A timed mute therefore only lapses while beeptui is running.
 */

export interface MuteOption {
  id: 'unmute' | '5m' | '15m' | '30m' | '1h' | '3h' | 'forever'
  label: string
  /** How long to mute for, ms. `null` = until manually unmuted (forever, or an unmute). */
  durationMs: number | null
}

const MINUTE = 60_000

const TIMED: readonly MuteOption[] = [
  { id: '5m', label: '5 minutes', durationMs: 5 * MINUTE },
  { id: '15m', label: '15 minutes', durationMs: 15 * MINUTE },
  { id: '30m', label: '30 minutes', durationMs: 30 * MINUTE },
  { id: '1h', label: '1 hour', durationMs: 60 * MINUTE },
  { id: '3h', label: '3 hours', durationMs: 180 * MINUTE },
  { id: 'forever', label: 'Forever', durationMs: null },
]

const UNMUTE: MuteOption = { id: 'unmute', label: 'Unmute', durationMs: null }

/** The menu for one chat: an Unmute entry leads when it is already muted. */
export function muteOptionsFor(isMuted: boolean): readonly MuteOption[] {
  return isMuted ? [UNMUTE, ...TIMED] : TIMED
}
