// TypeScript port of /page_start_passes.py (the source of truth; the spike JS port is
// tools/spike/lilypond-wasm/passes.mjs). Keep the two in step: same names, same rules.
export const MAX_PASSES = 3

const END_MARKER = 'end'
// A page 2..N with no music system writes this in its slot: no location, but counted.
const NO_MUSIC_LINE = 'none'

/** One rhythmic location: bar number, moment numerator, moment denominator. */
export type Location = readonly [bar: number, num: number, den: number]
export interface PageStarts {
  pages: number
  starts: readonly Location[]
}
export type ActionKind = 'done' | 'recompile' | 'capped' | 'prune' | 'covered' | 'revert'
export interface Action {
  kind: ActionKind
  locations: readonly Location[]
}

const INT = /^[+-]?\d+$/
const key = (location: Location): string => location.join(' ')

function sortLocations(list: readonly Location[]): Location[] {
  const unique = new Map(list.map((location) => [key(location), location]))
  return [...unique.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2])
}

export function parsePageStarts(text: string): PageStarts {
  let lines = text.split(/\r?\n/).filter((line) => line.trim())
  if (lines.length === 0) throw new Error('empty page-starts sidecar: no pages line')
  if (lines[lines.length - 1].trim() !== END_MARKER)
    throw new Error(`page-starts sidecar has no final '${END_MARKER}' line (truncated?)`)
  if (lines.filter((line) => line.trim() === END_MARKER).length !== 1)
    throw new Error(`page-starts sidecar has more than one '${END_MARKER}' line`)
  lines = lines.slice(0, -1)

  const header = lines[0].trim().split(/\s+/)
  if (header.length !== 2 || header[0] !== 'pages') throw new Error(`malformed pages line: ${lines[0]}`)
  if (!INT.test(header[1])) throw new Error(`invalid page count: ${header[1]}`)
  const pages = Number(header[1])

  const starts: Location[] = []
  for (const line of lines.slice(1)) {
    const fields = line.trim().split(/\s+/)
    if (fields.length === 1 && fields[0] === NO_MUSIC_LINE) continue
    if (fields.length !== 3) throw new Error(`malformed start line (expected 3 fields): ${line}`)
    if (!fields.every((field) => INT.test(field))) throw new Error(`invalid ints in start line: ${line}`)
    starts.push([Number(fields[0]), Number(fields[1]), Number(fields[2])])
  }

  const pageLines = lines.length - 1
  const expected = Math.max(pages - 1, 0)
  if (pageLines > expected)
    throw new Error(`${pageLines} page lines exceeds pages-1=${expected} for pages=${pages}`)
  if (pageLines < expected)
    throw new Error(
      `${pageLines} page lines is fewer than pages-1=${expected} for pages=${pages} (report cut short?)`,
    )
  return { pages, starts }
}

function schemeString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

export function renderSettings(reportFile: string, locations: readonly Location[], includePath: string): string {
  const list = locations.map(([bar, num, den]) => `(${bar} ${num} . ${den})`).join(' ')
  return (
    `#(define page-start-report-file ${schemeString(reportFile)})\n` +
    `#(define page-start-locations '(${list}))\n` +
    `\\include ${schemeString(includePath)}\n`
  )
}

export function nextAction(
  passNumber: number,
  inputLocations: readonly Location[],
  result: PageStarts,
  pruning = false,
): Action {
  const input = new Set(inputLocations.map(key))
  const reported = new Set(result.starts.map(key))
  const covered = [...reported].every((k) => input.has(k))

  if (covered && reported.size === input.size) return { kind: 'done', locations: [] }
  if (covered) {
    if (passNumber >= MAX_PASSES || reported.size === 0) return { kind: 'covered', locations: [] }
    return { kind: 'prune', locations: sortLocations(result.starts) }
  }
  if (pruning) return { kind: 'revert', locations: [] }
  if (passNumber >= MAX_PASSES) return { kind: 'capped', locations: [] }
  return { kind: 'recompile', locations: sortLocations([...inputLocations, ...result.starts]) }
}
