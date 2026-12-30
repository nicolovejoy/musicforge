import { describe, expect, it } from 'vitest'
import {
  appendLog,
  buildReport,
  countsAsPress,
  describeKey,
  diffGamepad,
  gamepadLabel,
  keyBucket,
  logLine,
  MISSING,
  type PadSnapshot,
} from './pedalTestLogic'

const pad = (buttons: boolean[], axes: number[] = []): PadSnapshot => ({ buttons, axes })

describe('describeKey', () => {
  it('shows key / code / keyCode', () => {
    expect(describeKey({ key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 })).toBe('ArrowRight / ArrowRight / 39')
  })

  it('keeps an unnamed key as the browser reports it', () => {
    expect(describeKey({ key: 'Unidentified', code: '', keyCode: 39 })).toBe(`Unidentified / ${MISSING} / 39`)
  })

  it('shows a placeholder for a missing code and a missing keyCode', () => {
    expect(describeKey({ key: 'a' })).toBe(`a / ${MISSING} / ${MISSING}`)
  })

  it('names a space so it can be seen', () => {
    expect(describeKey({ key: ' ', code: 'Space', keyCode: 32 })).toBe('(space) / Space / 32')
  })

  it('marks an auto-repeat', () => {
    expect(describeKey({ key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37, repeat: true })).toBe('ArrowLeft / ArrowLeft / 37 (repeat)')
  })

  it('shows keyCode 0 as 0, not as missing', () => {
    expect(describeKey({ key: 'Unidentified', code: '', keyCode: 0 })).toBe(`Unidentified / ${MISSING} / 0`)
  })
})

describe('keyBucket', () => {
  it('is the window when the body has focus', () => {
    expect(keyBucket('BODY', false)).toBe('window')
  })

  it('is a field for an input or a textarea, whatever the case', () => {
    expect(keyBucket('INPUT', false)).toBe('field')
    expect(keyBucket('textarea', false)).toBe('field')
  })

  it('is a field for the focusable box', () => {
    expect(keyBucket('DIV', true)).toBe('field')
  })

  it('is the window for a focused button', () => {
    expect(keyBucket('BUTTON', false)).toBe('window')
  })
})

describe('diffGamepad', () => {
  it('reports a button going down and coming back up', () => {
    const idle = pad([false, false, true, false])
    const down = pad([false, false, true, true])
    expect(diffGamepad(idle, down)).toEqual([{ type: 'buttondown', index: 3 }])
    expect(diffGamepad(down, idle)).toEqual([{ type: 'buttonup', index: 3 }])
  })

  it('reports nothing when nothing changed', () => {
    expect(diffGamepad(pad([true, false], [0.7]), pad([true, false], [0.9]))).toEqual([])
  })

  it('reports buttons already held on the first snapshot', () => {
    expect(diffGamepad(null, pad([false, true, true]))).toEqual([
      { type: 'buttondown', index: 1 },
      { type: 'buttondown', index: 2 },
    ])
  })

  it('reports nothing for a first snapshot at rest', () => {
    expect(diffGamepad(null, pad([false, false], [0, 0.2]))).toEqual([])
  })

  it('reports an axis crossing 0.5 once, not once per frame', () => {
    const rest = pad([], [0])
    const half = pad([], [0.4])
    const out = pad([], [0.6])
    const further = pad([], [1])
    expect(diffGamepad(rest, half)).toEqual([])
    expect(diffGamepad(half, out)).toEqual([{ type: 'axis', index: 0, value: 0.6 }])
    expect(diffGamepad(out, further)).toEqual([])
    expect(diffGamepad(further, further)).toEqual([])
  })

  it('reports the negative direction and the return to rest', () => {
    const rest = pad([], [0, 0])
    const left = pad([], [0, -1])
    expect(diffGamepad(rest, left)).toEqual([{ type: 'axis', index: 1, value: -1 }])
    expect(diffGamepad(left, rest)).toEqual([{ type: 'axisrest', index: 1, value: 0 }])
  })

  it('reports a swing from one side to the other as one crossing', () => {
    expect(diffGamepad(pad([], [-0.9]), pad([], [0.9]))).toEqual([{ type: 'axis', index: 0, value: 0.9 }])
  })

  it('reports a button the pad stopped listing as released only if it was held', () => {
    expect(diffGamepad(pad([true, true, false]), pad([true]))).toEqual([{ type: 'buttonup', index: 1 }])
    expect(diffGamepad(pad([true, false]), pad([true]))).toEqual([])
  })

  it('reads a pad that gained buttons or axes as if the missing ones were at rest', () => {
    expect(diffGamepad(pad([true]), pad([true, true], [0, 0.8]))).toEqual([
      { type: 'buttondown', index: 1 },
      { type: 'axis', index: 1, value: 0.8 },
    ])
  })
})

describe('gamepadLabel and countsAsPress', () => {
  it('labels a button and an axis', () => {
    expect(gamepadLabel({ type: 'buttondown', index: 14 })).toBe('button 14')
    expect(gamepadLabel({ type: 'buttonup', index: 14 })).toBe('button 14 up')
    expect(gamepadLabel({ type: 'axis', index: 0, value: -1 })).toBe('axis 0 = -1.00')
    expect(gamepadLabel({ type: 'axisrest', index: 0, value: 0.03 })).toBe('axis 0 = 0.03 (rest)')
  })

  it('counts presses and moves, not releases', () => {
    expect(countsAsPress({ type: 'buttondown', index: 1 })).toBe(true)
    expect(countsAsPress({ type: 'axis', index: 1, value: 1 })).toBe(true)
    expect(countsAsPress({ type: 'buttonup', index: 1 })).toBe(false)
    expect(countsAsPress({ type: 'axisrest', index: 1, value: 0 })).toBe(false)
  })
})

describe('logLine', () => {
  it('starts with seconds since load to one decimal', () => {
    expect(logLine(0, 'keydown ArrowRight')).toBe('0.0 keydown ArrowRight')
    expect(logLine(12_345, 'focusin INPUT')).toBe('12.3 focusin INPUT')
  })
})

describe('appendLog', () => {
  it('puts the newest line first', () => {
    expect(appendLog(['a'], 'b')).toEqual(['b', 'a'])
  })

  it('does not change the list it was given', () => {
    const lines = ['a']
    appendLog(lines, 'b')
    expect(lines).toEqual(['a'])
  })

  it('drops the oldest lines past the cap', () => {
    const full = Array.from({ length: 60 }, (_, i) => `line ${59 - i}`)
    const next = appendLog(full, 'line 60')
    expect(next).toHaveLength(60)
    expect(next[0]).toBe('line 60')
    expect(next[59]).toBe('line 1')
  })

  it('takes a smaller cap', () => {
    expect(appendLog(['b', 'a'], 'c', 2)).toEqual(['c', 'b'])
  })
})

describe('buildReport', () => {
  it('puts the environment, then the counters with their last values, then the log', () => {
    const text = buildReport({
      environment: [
        ['Browser', 'Safari'],
        ['Build', 'abc123'],
      ],
      counters: [
        { label: 'Keys at the window', count: 2, last: 'ArrowRight / ArrowRight / 39' },
        { label: 'Gamepad', count: 0, last: 'nothing yet' },
      ],
      logHeading: 'Log, newest first',
      lines: ['0.2 keyup', '0.1 keydown'],
    })
    expect(text).toBe(
      [
        'Browser: Safari',
        'Build: abc123',
        '',
        'Keys at the window: 2 (ArrowRight / ArrowRight / 39)',
        'Gamepad: 0 (nothing yet)',
        '',
        'Log, newest first',
        '0.2 keyup',
        '0.1 keydown',
      ].join('\n'),
    )
  })
})
