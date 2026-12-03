// JS port of /page_start_passes.py. Keep the two in step: same names, same rules.
export const MAX_PASSES = 3
export const END_MARKER = 'end'
export const DONE = 'done'
export const RECOMPILE = 'recompile'
export const CAPPED = 'capped'
export const PRUNE = 'prune'
export const COVERED = 'covered'
export const REVERT = 'revert'

const INT = /^[+-]?\d+$/
const key = (location) => location.join(' ')

function sortLocations(list) {
  const unique = new Map(list.map((location) => [key(location), location]))
  return [...unique.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2])
}

export function parsePageStarts(text) {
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

  const starts = []
  for (const line of lines.slice(1)) {
    const fields = line.trim().split(/\s+/)
    if (fields.length !== 3) throw new Error(`malformed start line (expected 3 fields): ${line}`)
    if (!fields.every((field) => INT.test(field))) throw new Error(`invalid ints in start line: ${line}`)
    starts.push(fields.map(Number))
  }
  const maxStarts = Math.max(pages - 1, 0)
  if (starts.length > maxStarts)
    throw new Error(`${starts.length} start lines exceeds pages-1=${maxStarts} for pages=${pages}`)
  return { pages, starts }
}

function schemeString(value) {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

export function renderSettings(reportFile, locations, includePath) {
  const list = locations.map(([bar, num, den]) => `(${bar} ${num} . ${den})`).join(' ')
  return (
    `#(define page-start-report-file ${schemeString(reportFile)})\n` +
    `#(define page-start-locations '(${list}))\n` +
    `\\include ${schemeString(includePath)}\n`
  )
}

export function nextAction(passNumber, inputLocations, result, pruning = false) {
  const input = new Set(inputLocations.map(key))
  const reported = new Set(result.starts.map(key))
  const covered = [...reported].every((k) => input.has(k))

  if (covered && reported.size === input.size) return { kind: DONE, locations: [] }
  if (covered) {
    if (passNumber >= MAX_PASSES || reported.size === 0) return { kind: COVERED, locations: [] }
    return { kind: PRUNE, locations: sortLocations(result.starts) }
  }
  if (pruning) return { kind: REVERT, locations: [] }
  if (passNumber >= MAX_PASSES) return { kind: CAPPED, locations: [] }
  return { kind: RECOMPILE, locations: sortLocations([...inputLocations, ...result.starts]) }
}
