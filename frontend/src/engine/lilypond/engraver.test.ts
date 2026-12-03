import { describe, expect, it, vi } from 'vitest'
import type { CropBounds } from '@/types/pdf'
import {
  PAGE_START_INCLUDE_NAME,
  REPORT_FILE,
  SETTINGS_NAME,
  WRAPPER_NAME,
  engraveWithPageStarts,
  type EngraveJob,
  type EngraveOptions,
} from './engraver'
import pin from '../../../engine/lilypond/engine-pin.json'
import { LilyPondEngineError, errorInfo, pageStartIncludeUrl, type CompileInput, type EngineErrorKind } from './lilypondEngineLogic'
import { renderSettings } from './pageStartPasses'

/** One scripted engine reply: a PDF (labelled, so a test can tell which pass shipped) or a thrown error. */
type Reply = { pdf: string; sidecar?: string; ms?: number } | { error: EngineErrorKind; ms?: number }

const encoder = new TextEncoder()
const bytes = (label: string) => encoder.encode(label)
const label = (pdf: Uint8Array) => new TextDecoder().decode(pdf)

const ONE_PAGE = 'pages 1\nend\n'
const job: EngraveJob = {
  wrapper: '\\include "../Core/song.ly"\n',
  files: { 'Include/a.ily': 'a', 'Core/song.ly': 'song', [PAGE_START_INCLUDE_NAME]: 'include' },
}

/** A fake engine whose compile answers from `replies` in order, advancing a fake clock by each reply's ms. */
function fakeEngine(replies: Reply[]) {
  const inputs: CompileInput[] = []
  let clock = 0
  const now = () => clock
  const engine = {
    compile: vi.fn(async (input: CompileInput) => {
      inputs.push(input)
      const reply = replies.shift()
      if (!reply) throw new Error('fake engine: no scripted reply left')
      clock += reply.ms ?? 1000
      if ('error' in reply) throw new LilyPondEngineError(errorInfo(reply.error, `${reply.error} failure`, [`log: ${reply.error}`]))
      const files: Record<string, Uint8Array> = reply.sidecar === undefined ? {} : { 'score.pagestarts': bytes(reply.sidecar) }
      return { pdf: bytes(reply.pdf), files, logs: [`log: ${reply.pdf}`], ms: reply.ms ?? 1000 }
    }),
  }
  return { engine, inputs, now }
}

const crop: CropBounds = { top: 1, bottom: 2, left: 3, right: 4 }

function run(replies: Reply[], opts: EngraveOptions = {}) {
  const fake = fakeEngine(replies)
  const measureCrop = vi.fn(async () => crop)
  const result = engraveWithPageStarts(fake.engine, job, { now: fake.now, measureCrop, ...opts })
  return { ...fake, measureCrop, result }
}

describe('engraveWithPageStarts', () => {
  it('single page: one pass, outcome single-page, ships pass 1', async () => {
    const { result, engine } = run([{ pdf: 'p1', sidecar: ONE_PAGE }])
    const out = await result
    expect(engine.compile).toHaveBeenCalledTimes(1)
    expect(out).toMatchObject({ outcome: 'single-page', passes: 1, shippedPass: 1, pages: 1, pageStarts: [], transient: false })
    expect(label(out.pdf)).toBe('p1')
    expect(out.logs).toEqual(['log: p1'])
  })

  it('two pages: pass 2 forces the reported start and converges; ships pass 2 with its locations', async () => {
    const { result, inputs } = run([
      { pdf: 'p1', sidecar: 'pages 2\n5 0 1\nend\n' },
      { pdf: 'p2', sidecar: 'pages 2\n5 0 1\nend\n' },
    ])
    const out = await result
    expect(out).toMatchObject({ outcome: 'converged', passes: 2, shippedPass: 2, pages: 2, pageStarts: [[5, 0, 1]], transient: false })
    expect(label(out.pdf)).toBe('p2')
    expect(inputs[1].files?.[SETTINGS_NAME]).toBe(
      renderSettings(REPORT_FILE, [[5, 0, 1]], `/input/${PAGE_START_INCLUDE_NAME}`),
    )
  })

  it('ships pass 1 when pass 2 throws a compile error (fell-back, not transient: a later pass with no PDF)', async () => {
    const out = await run([{ pdf: 'p1', sidecar: 'pages 2\n5 0 1\nend\n' }, { error: 'compile' }]).result
    expect(out).toMatchObject({ outcome: 'fell-back', passes: 2, shippedPass: 1, pages: 2, pageStarts: [], transient: false })
    expect(label(out.pdf)).toBe('p1')
    expect(out.detail).toMatch(/pass 2.*compile failure.*shipping pass 1/)
  })

  it.each(['timeout', 'crash', 'worker'] as const)('ships pass 1 when pass 2 fails with %s (fell-back, transient); the error does not propagate', async (kind) => {
    const out = await run([{ pdf: 'p1', sidecar: 'pages 2\n5 0 1\nend\n' }, { error: kind }]).result
    expect(out).toMatchObject({ outcome: 'fell-back', passes: 2, shippedPass: 1, transient: true })
    expect(label(out.pdf)).toBe('p1')
  })

  it('retries pass 1 without the include when pass 1 wrote no PDF (without-include)', async () => {
    const { result, inputs } = run([{ error: 'compile' }, { pdf: 'plain' }])
    const out = await result
    expect(out).toMatchObject({ outcome: 'without-include', passes: 1, shippedPass: 1, pages: null, pageStarts: [], transient: false })
    expect(label(out.pdf)).toBe('plain')
    expect(inputs).toHaveLength(2)
    expect(inputs[1].includeSettings).toBeUndefined()
    expect(inputs[1].files).not.toHaveProperty(SETTINGS_NAME)
    expect(inputs[1].source).toBe(job.wrapper)
  })

  it('propagates when the retry without the include fails too', async () => {
    const { result, engine } = run([{ error: 'compile' }, { error: 'compile' }])
    await expect(result).rejects.toMatchObject({ kind: 'compile' })
    expect(engine.compile).toHaveBeenCalledTimes(2)
  })

  it.each(['timeout', 'crash', 'worker'] as const)('propagates a pass-one %s without retrying', async (kind) => {
    const { result, engine } = run([{ error: kind }])
    await expect(result).rejects.toBeInstanceOf(LilyPondEngineError)
    await expect(result).rejects.toMatchObject({ kind })
    expect(engine.compile).toHaveBeenCalledTimes(1)
  })

  it('a prune pass with a bad sidecar ships the covering pass (converged-with-extras)', async () => {
    const { result, inputs } = run([
      { pdf: 'p1', sidecar: 'pages 3\n5 0 1\n9 0 1\nend\n' },
      { pdf: 'p2', sidecar: 'pages 2\n5 0 1\nend\n' },
      { pdf: 'p3', sidecar: 'pages 2\n5 0 1\n' },
    ])
    const out = await result
    expect(inputs[2].files?.[SETTINGS_NAME]).toContain("'((5 0 . 1)))")
    expect(out).toMatchObject({
      outcome: 'converged-with-extras', passes: 3, shippedPass: 2, pages: 2, pageStarts: [[5, 0, 1], [9, 0, 1]], transient: false,
    })
    expect(label(out.pdf)).toBe('p2')
  })

  it('a prune pass that uncovers a page start reverts to the covering pass (converged-with-extras)', async () => {
    const out = await run([
      { pdf: 'p1', sidecar: 'pages 3\n5 0 1\n9 0 1\nend\n' },
      { pdf: 'p2', sidecar: 'pages 2\n5 0 1\nend\n' },
      { pdf: 'p3', sidecar: 'pages 2\n7 0 1\nend\n' },
    ]).result
    expect(out).toMatchObject({ outcome: 'converged-with-extras', passes: 3, shippedPass: 2, transient: false })
    expect(label(out.pdf)).toBe('p2')
  })

  it('a third pass that still does not cover is capped', async () => {
    const out = await run([
      { pdf: 'p1', sidecar: 'pages 2\n5 0 1\nend\n' },
      { pdf: 'p2', sidecar: 'pages 2\n7 0 1\nend\n' },
      { pdf: 'p3', sidecar: 'pages 2\n8 0 1\nend\n' },
    ]).result
    expect(out).toMatchObject({ outcome: 'capped', passes: 3, shippedPass: 3, pageStarts: [[5, 0, 1], [7, 0, 1]], transient: false })
    expect(label(out.pdf)).toBe('p3')
  })

  it('a later pass with a missing sidecar ships its own PDF when no pass covers (fell-back, transient)', async () => {
    const out = await run([{ pdf: 'p1', sidecar: 'pages 2\n5 0 1\nend\n' }, { pdf: 'p2' }]).result
    expect(out).toMatchObject({ outcome: 'fell-back', passes: 2, shippedPass: 2, pages: null, pageStarts: [[5, 0, 1]], transient: true })
    expect(label(out.pdf)).toBe('p2')
  })

  it('a later pass with a malformed sidecar ships its own PDF (fell-back, not transient)', async () => {
    const out = await run([{ pdf: 'p1', sidecar: 'pages 2\n5 0 1\nend\n' }, { pdf: 'p2', sidecar: 'pages 2\n' }]).result
    expect(out).toMatchObject({ outcome: 'fell-back', passes: 2, shippedPass: 2, pages: null, transient: false })
  })

  it('a pass-one PDF with a malformed sidecar ships pass 1 (fell-back, not transient)', async () => {
    const { result, engine } = run([{ pdf: 'p1', sidecar: 'pages 2\n' }])
    const out = await result
    expect(engine.compile).toHaveBeenCalledTimes(1)
    expect(out).toMatchObject({ outcome: 'fell-back', passes: 1, shippedPass: 1, pages: null, transient: false })
  })

  it('a pass-one PDF with no sidecar ships pass 1 (fell-back, transient)', async () => {
    const out = await run([{ pdf: 'p1' }]).result
    expect(out).toMatchObject({ outcome: 'fell-back', passes: 1, shippedPass: 1, pages: null, transient: true })
  })

  it('skips a later pass when less than minPassMs of the budget is left and ships the last PDF', async () => {
    const { result, engine } = run([{ pdf: 'p1', sidecar: 'pages 2\n5 0 1\nend\n', ms: 86_000 }])
    const out = await result
    expect(engine.compile).toHaveBeenCalledTimes(1)
    expect(out).toMatchObject({ outcome: 'fell-back', passes: 1, shippedPass: 1, elapsedMs: 86_000, transient: true })
    expect(out.detail).toMatch(/budget/)
  })

  it('ships the covering pass as converged-with-extras when the budget runs out before a prune pass', async () => {
    const { result, engine } = run([
      { pdf: 'p1', sidecar: 'pages 3\n5 0 1\n9 0 1\nend\n', ms: 1000 },
      { pdf: 'p2', sidecar: 'pages 2\n5 0 1\nend\n', ms: 85_000 },
    ])
    const out = await result
    expect(engine.compile).toHaveBeenCalledTimes(2)
    expect(out).toMatchObject({
      outcome: 'converged-with-extras', passes: 2, shippedPass: 2, pages: 2, pageStarts: [[5, 0, 1], [9, 0, 1]], transient: false,
    })
    expect(label(out.pdf)).toBe('p2')
    expect(out.detail).toMatch(/pruning pass 3 unusable \(only .*budget.*\); shipping pass 2/)
  })

  it('passes the settings file as includeSettings and the sidecar report path as REPORT_FILE', async () => {
    const { result, inputs } = run([{ pdf: 'p1', sidecar: ONE_PAGE }])
    await result
    expect(inputs[0]).toEqual({
      source: job.wrapper,
      files: { ...job.files, [SETTINGS_NAME]: renderSettings(REPORT_FILE, [], `/input/${PAGE_START_INCLUDE_NAME}`) },
      filename: WRAPPER_NAME,
      includeSettings: SETTINGS_NAME,
    })
    expect(inputs[0].files?.[SETTINGS_NAME]).toContain('"/output/score.pagestarts"')
  })

  it('measures crop once, on the shipped PDF', async () => {
    const { result, measureCrop } = run([
      { pdf: 'p1', sidecar: 'pages 2\n5 0 1\nend\n' },
      { pdf: 'p2', sidecar: 'pages 2\n5 0 1\nend\n' },
    ])
    const out = await result
    expect(measureCrop).toHaveBeenCalledTimes(1)
    expect(label((measureCrop.mock.calls[0] as unknown as [Uint8Array])[0])).toBe('p2')
    expect(out.crop).toBe(crop)
  })

  it('ships the PDF with crop null when measureCrop throws', async () => {
    const measureCrop = vi.fn(async () => {
      throw new Error('pdf.js failed to load')
    })
    const out = await run([{ pdf: 'p1', sidecar: ONE_PAGE }], { measureCrop }).result
    expect(measureCrop).toHaveBeenCalledTimes(1)
    expect(out.crop).toBeNull()
    expect(label(out.pdf)).toBe('p1')
    expect(out.outcome).toBe('single-page')
  })
})

describe('the page-start include name', () => {
  it('is the one the engine pin serves and the one pageStartIncludeUrl fetches', () => {
    expect(pin.fromRepo[0].path).toBe(PAGE_START_INCLUDE_NAME)
    const basename = PAGE_START_INCLUDE_NAME.split('/').pop() as string
    expect(pageStartIncludeUrl().endsWith(`/${basename}`)).toBe(true)
  })
})
