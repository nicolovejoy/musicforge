// Shell of the pedal test page (public issue 156, frontend/engine/pedal-test.html). It listens for what a
// page-turner pedal delivers (keydown and keyup at the window, keys and caret moves in a focused field,
// the Gamepad API polled every frame) and shows counters and a log for one screenshot. It never calls
// preventDefault, so it reports what the platform does unaided. Nothing here imports from the app.
// The decisions are in pedalTestLogic.ts, the strings in pedalTestCopy.ts.
import { PEDAL_TEST_COPY as COPY } from './pedalTestCopy'
import {
  appendLog,
  buildReport,
  countsAsPress,
  describeKey,
  diffGamepad,
  gamepadLabel,
  keyBucket,
  logLine,
  type PadSnapshot,
} from './pedalTestLogic'

declare const __BUILD_ID__: string

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const input = byId<HTMLInputElement>('pt-input')
const noneField = byId<HTMLInputElement>('pt-none')
const readonlyField = byId<HTMLInputElement>('pt-readonly')
/** The three text fields: each logs its keys and caret under its own name. */
const textFields = [input, noneField, readonlyField]
const box = byId<HTMLDivElement>('pt-box')
const logEl = byId<HTMLPreElement>('pt-log')
const statusEl = byId<HTMLParagraphElement>('pt-status')
const fallback = byId<HTMLTextAreaElement>('pt-fallback')
const envEl = byId<HTMLDListElement>('pt-env')

interface Counter {
  count: HTMLElement
  last: HTMLElement
  pad?: HTMLElement
  n: number
}

function counter(id: string, label: string): Counter {
  const root = byId(id)
  root.querySelector('h2')!.textContent = label
  const count = root.querySelector<HTMLElement>('.count')!
  const last = root.querySelector<HTMLElement>('.last')!
  last.textContent = COPY.none
  return { count, last, pad: root.querySelector<HTMLElement>('.pad') ?? undefined, n: 0 }
}

const windowKeys = counter('pt-window', COPY.windowLabel)
const fieldKeys = counter('pt-field', COPY.fieldLabel)
const padKeys = counter('pt-gamepad', COPY.gamepadLabel)
padKeys.pad!.textContent = COPY.noPad

function bump(c: Counter, last: string) {
  c.n += 1
  c.count.textContent = String(c.n)
  c.last.textContent = last
}

let lines: string[] = []
const startedAt = performance.now()

function log(text: string) {
  lines = appendLog(lines, logLine(performance.now() - startedAt, text))
  logEl.textContent = lines.join('\n')
}

// --- Static text -----------------------------------------------------------------------------------

document.title = COPY.title
byId('pt-title').textContent = COPY.title
byId('pt-steps').replaceChildren(
  ...COPY.steps.map((step) => {
    const li = document.createElement('li')
    li.textContent = step
    return li
  }),
)
for (const field of textFields) field.value = COPY.inputValue
byId('pt-input-label').textContent = COPY.inputLabel
byId('pt-none-label').textContent = COPY.noneLabel
byId('pt-readonly-label').textContent = COPY.readonlyLabel
box.textContent = COPY.boxLabel
byId('pt-log-heading').textContent = COPY.logHeading
byId('pt-copy').textContent = COPY.copyLog
byId('pt-clear').textContent = COPY.clear

const standalone =
  window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
const environment: [string, string][] = [
  [COPY.envUserAgent, navigator.userAgent],
  [COPY.envMode, standalone ? COPY.envModeInstalled : COPY.envModeTab],
  [COPY.envGamepadApi, 'getGamepads' in navigator ? COPY.envGamepadApiYes : COPY.envGamepadApiNo],
  [COPY.envBuild, __BUILD_ID__],
]
envEl.replaceChildren(
  ...environment.flatMap(([name, value]) => {
    const dt = document.createElement('dt')
    dt.textContent = name
    const dd = document.createElement('dd')
    dd.textContent = value
    return [dt, dd]
  }),
)

// --- Keys ------------------------------------------------------------------------------------------

function elementName(el: Element | null): string {
  if (el === input) return COPY.fieldName.input
  if (el === noneField) return COPY.fieldName.none
  if (el === readonlyField) return COPY.fieldName.readonly
  if (el === box) return COPY.fieldName.box
  if (el === fallback) return COPY.fieldName.textarea
  return COPY.fieldName.other
}

/** Keys whose auto-repeat has been logged since they went down, so a held key logs "repeat" once. */
const repeatLogged = new Set<string>()
const heldId = (e: KeyboardEvent) => e.code || e.key || String(e.keyCode)

window.addEventListener(
  'keydown',
  (e) => {
    const active = document.activeElement
    const tag = active?.tagName ?? 'BODY'
    const bucket = keyBucket(tag, active === box)
    const described = describeKey(e)
    const where = bucket === 'field' ? COPY.inField(elementName(active)) : tag === 'BODY' ? '' : COPY.inElement(tag)
    if (e.repeat) {
      const id = heldId(e)
      if (repeatLogged.has(id)) return
      repeatLogged.add(id)
      log(COPY.logKeydown(described, where))
      return
    }
    log(COPY.logKeydown(described, where))
    if (bucket === 'field') bump(fieldKeys, `${described} ${where}`)
    else bump(windowKeys, described)
  },
  true,
)

window.addEventListener(
  'keyup',
  (e) => {
    repeatLogged.delete(heldId(e))
    log(COPY.logKeyup(describeKey({ key: e.key, code: e.code, keyCode: e.keyCode })))
  },
  true,
)

document.addEventListener('focusin', (e) => {
  const target = e.target as Element | null
  log(COPY.logFocusin(target ? `${target.tagName}${target.id ? `#${target.id}` : ''}` : COPY.noTarget))
})

// The caret moving with no key event shows as its own line. The event fires on the document in every
// browser; it counts when the text field has focus.
document.addEventListener('selectionchange', () => {
  const active = textFields.find((field) => field === document.activeElement)
  if (!active) return
  log(COPY.logSelection(elementName(active), active.selectionStart))
})

document.addEventListener('focusout', (e) => {
  const target = e.target as Element | null
  log(COPY.logFocusout(target ? `${target.tagName}${target.id ? `#${target.id}` : ''}` : COPY.noTarget))
})

// The on-screen keyboard coming up shrinks the visible height; each new height is one line.
let lastHeight = Math.round(window.visualViewport?.height ?? window.innerHeight)
window.visualViewport?.addEventListener('resize', () => {
  const height = Math.round(window.visualViewport!.height)
  if (height === lastHeight) return
  lastHeight = height
  log(COPY.logViewport(height))
})

// Step 1: the no-keyboard field takes focus by code, with no tap, so a press before any touch shows
// whether a field focused this way receives the pedal's keys.
noneField.focus({ preventScroll: true })
log(COPY.logCodeFocus(document.activeElement === noneField))

// --- Gamepad ---------------------------------------------------------------------------------------

/** The last snapshot of each pad, by index, to read edges against. */
const previous = new Map<number, PadSnapshot>()

window.addEventListener('gamepadconnected', (e) => {
  log(COPY.logPadConnected(e.gamepad.index, e.gamepad.id, e.gamepad.mapping))
  showPad(e.gamepad)
})
window.addEventListener('gamepaddisconnected', (e) => {
  log(COPY.logPadDisconnected(e.gamepad.index, e.gamepad.id))
  previous.delete(e.gamepad.index)
})

function showPad(pad: Gamepad) {
  padKeys.pad!.textContent = COPY.padLine(pad.id, pad.mapping)
}

function snapshot(pad: Gamepad): PadSnapshot {
  return { buttons: pad.buttons.map((b) => b.pressed), axes: Array.from(pad.axes) }
}

let polling = false

function poll() {
  if (document.hidden) {
    polling = false
    return
  }
  // The API polled from page load: some browsers announce a pad only after its first press, some never.
  const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : []
  for (const pad of pads) {
    if (!pad) continue
    showPad(pad)
    const next = snapshot(pad)
    for (const edge of diffGamepad(previous.get(pad.index) ?? null, next)) {
      const label = gamepadLabel(edge)
      log(COPY.logPadEdge(label))
      if (countsAsPress(edge)) bump(padKeys, label)
    }
    previous.set(pad.index, next)
  }
  requestAnimationFrame(poll)
}

function startPolling() {
  if (polling || document.hidden) return
  polling = true
  requestAnimationFrame(poll)
}

// A pad's state from before the page was hidden is stale: forget it, so nothing logs as an edge on return.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) previous.clear()
  startPolling()
})
startPolling()

// --- Copy and clear --------------------------------------------------------------------------------

function reportText(): string {
  const counters = [
    { label: COPY.windowLabel, c: windowKeys },
    { label: COPY.fieldLabel, c: fieldKeys },
    { label: COPY.gamepadLabel, c: padKeys },
  ].map(({ label, c }) => ({ label, count: c.n, last: c.last.textContent ?? '' }))
  return buildReport({ environment, counters, logHeading: COPY.logHeading, lines })
}

byId('pt-copy').addEventListener('click', async () => {
  const text = reportText()
  try {
    await navigator.clipboard.writeText(text)
    fallback.hidden = true
    statusEl.textContent = COPY.copied
  } catch {
    fallback.hidden = false
    fallback.value = text
    // iOS Safari ignores select() on a read-only textarea unless it is focused and given a range.
    fallback.focus()
    fallback.select()
    fallback.setSelectionRange(0, text.length)
    statusEl.textContent = COPY.copyFailed
  }
})

byId('pt-clear').addEventListener('click', () => {
  lines = []
  logEl.textContent = ''
  for (const c of [windowKeys, fieldKeys, padKeys]) {
    c.n = 0
    c.count.textContent = '0'
    c.last.textContent = COPY.none
  }
  fallback.hidden = true
  statusEl.textContent = COPY.cleared
})
