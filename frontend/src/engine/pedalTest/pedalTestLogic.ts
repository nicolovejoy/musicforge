// The decisions of the pedal test page (frontend/engine/pedal-test.html, pedalTestPage.ts).
// Pure: no DOM, no clock.

/** What the page shows for a key part the browser left empty or did not send. */
export const MISSING = '(none)'

/** A pad's state at one frame: which buttons are down and where each axis sits. */
export interface PadSnapshot {
  buttons: boolean[]
  axes: number[]
}

export type GamepadEdge =
  | { type: 'buttondown'; index: number }
  | { type: 'buttonup'; index: number }
  /** An axis moved past +0.5 or -0.5 (from rest, or from the other side). */
  | { type: 'axis'; index: number; value: number }
  /** An axis came back inside +-0.5. */
  | { type: 'axisrest'; index: number; value: number }

/** The most lines the log keeps. */
export const LOG_CAP = 60

/** An axis counts as moved past this, either way. */
const AXIS_THRESHOLD = 0.5

/** `key / code / keyCode`, a placeholder for a part that is empty or missing, "(repeat)" on an auto-repeat. */
export function describeKey(e: { key?: string; code?: string; keyCode?: number; repeat?: boolean }): string {
  const key = e.key === ' ' ? '(space)' : e.key || MISSING
  const code = e.code || MISSING
  const keyCode = typeof e.keyCode === 'number' ? String(e.keyCode) : MISSING
  return `${key} / ${code} / ${keyCode}${e.repeat ? ' (repeat)' : ''}`
}

/** Which counter a keydown belongs to: a field (input, textarea, the focusable box) has focus, or the window does. */
export function keyBucket(activeTag: string, isFocusableBox: boolean): 'window' | 'field' {
  const tag = activeTag.toUpperCase()
  return tag === 'INPUT' || tag === 'TEXTAREA' || isFocusableBox ? 'field' : 'window'
}

function axisZone(value: number): -1 | 0 | 1 {
  if (value >= AXIS_THRESHOLD) return 1
  if (value <= -AXIS_THRESHOLD) return -1
  return 0
}

/**
 * The edges between two snapshots: a button down or up, an axis crossing +-0.5 (one event per crossing,
 * not one per frame while it is held) and its return to rest. A first snapshot (prev null) reports what
 * is already held. A button or axis the older snapshot lacks counts as up or at rest.
 */
export function diffGamepad(prev: PadSnapshot | null, next: PadSnapshot): GamepadEdge[] {
  const edges: GamepadEdge[] = []
  next.buttons.forEach((down, index) => {
    const was = prev?.buttons[index] ?? false
    if (down && !was) edges.push({ type: 'buttondown', index })
    else if (!down && was) edges.push({ type: 'buttonup', index })
  })
  // A button that vanished from the list was released.
  prev?.buttons.forEach((was, index) => {
    if (index >= next.buttons.length && was) edges.push({ type: 'buttonup', index })
  })
  next.axes.forEach((value, index) => {
    const before = axisZone(prev?.axes[index] ?? 0)
    const now = axisZone(value)
    if (now === before) return
    edges.push(now === 0 ? { type: 'axisrest', index, value } : { type: 'axis', index, value })
  })
  return edges
}

/** The "last seen" text for an edge: `button 14` or `axis 0 = -1.00`. */
export function gamepadLabel(edge: GamepadEdge): string {
  switch (edge.type) {
    case 'buttondown':
      return `button ${edge.index}`
    case 'buttonup':
      return `button ${edge.index} up`
    case 'axis':
      return `axis ${edge.index} = ${edge.value.toFixed(2)}`
    case 'axisrest':
      return `axis ${edge.index} = ${edge.value.toFixed(2)} (rest)`
  }
}

/** The Gamepad counter counts a press or a move, not a release or a return to rest. */
export function countsAsPress(edge: GamepadEdge): boolean {
  return edge.type === 'buttondown' || edge.type === 'axis'
}

/** A log line: seconds since load to one decimal, then the text. */
export function logLine(msSinceLoad: number, text: string): string {
  return `${(msSinceLoad / 1000).toFixed(1)} ${text}`
}

/** Newest first, kept to `cap` lines. Returns a new list. */
export function appendLog(lines: readonly string[], line: string, cap = LOG_CAP): string[] {
  return [line, ...lines].slice(0, cap)
}

/** The text Copy log writes: the environment, the counters with their last values, then the log. */
export function buildReport(parts: {
  environment: readonly (readonly [string, string])[]
  counters: readonly { label: string; count: number; last: string }[]
  logHeading: string
  lines: readonly string[]
}): string {
  return [
    ...parts.environment.map(([name, value]) => `${name}: ${value}`),
    '',
    ...parts.counters.map((c) => `${c.label}: ${c.count} (${c.last})`),
    '',
    parts.logHeading,
    ...parts.lines,
  ].join('\n')
}
