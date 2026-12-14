// Decisions of the range-read spike page (frontend/engine/range-read-spike.html, rangeReadSpikePage.ts):
// what a response says about ranges, and what the requests of one run add up to. No DOM, no pdf.js.

/** How the page opens the PDF. */
export type SpikeMode =
  /** pdf.js fetches by itself: `url` + `httpHeaders`, `disableAutoFetch`, `disableStream`. */
  | 'builtin'
  /** Our own `PDFDataRangeTransport`: we send every `Range` request and hand pdf.js the bytes. */
  | 'transport'
  /** Control: pdf.js fetches the whole file (`disableRange`). */
  | 'whole-stream'
  /** Control, what the app does today: fetch the whole file as a blob, hand pdf.js the bytes. */
  | 'whole-data'

export const SPIKE_MODES: readonly SpikeMode[] = ['transport', 'builtin', 'whole-stream', 'whole-data']

export const DEFAULT_CHUNK_BYTES = 65536

/** One request for the PDF's bytes (or its size), as the page saw it. Never holds the token. */
export interface RequestRecord {
  kind: 'bytes' | 'size'
  /** The `Range` header sent, or null. */
  range: string | null
  status: number
  /** Body bytes the page read (a cancelled body counts what was read before the cancel). */
  bytes: number
  /** Response headers as script may read them: null when absent or not exposed by CORS. */
  contentRange: string | null
  acceptRanges: string | null
  contentLength: string | null
  /** Milliseconds from the start of the run to the response's headers. */
  atMs: number
}

export interface ContentRange { start: number; end: number; total: number | null }

/** `bytes 0-65535/104857600` (or `/*`) as numbers; null for anything else. */
export function parseContentRange(value: string | null): ContentRange | null {
  const m = /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(value?.trim() ?? '')
  if (!m) return null
  const start = Number(m[1])
  const end = Number(m[2])
  if (end < start) return null
  return { start, end, total: m[3] === '*' ? null : Number(m[3]) }
}

/** A whole number of at least `min` from a text field, or null. */
export function parseWholeNumber(text: string, min = 1): number | null {
  const trimmed = text.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const n = Number(trimmed)
  return Number.isSafeInteger(n) && n >= min ? n : null
}

/**
 * The address that answers a Drive file's size as JSON (`{"size":"123"}`), from its `alt=media`
 * address; null when the address is not of that shape. Used only when `Content-Range` cannot be read.
 */
export function sizeUrlFor(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (!/\/drive\/v3\/files\/[^/]+$/.test(parsed.pathname) || parsed.searchParams.get('alt') !== 'media') return null
  parsed.searchParams.delete('alt')
  parsed.searchParams.set('fields', 'size')
  return parsed.toString()
}

export interface RequestTotals { requests: number; bytes: number; partial: number; whole: number }

/** Requests and body bytes of the first `count` records (all of them by default). */
export function totals(records: readonly RequestRecord[], count = records.length): RequestTotals {
  const out: RequestTotals = { requests: 0, bytes: 0, partial: 0, whole: 0 }
  for (const r of records.slice(0, count)) {
    out.requests += 1
    out.bytes += r.bytes
    if (r.kind === 'bytes' && r.status === 206) out.partial += 1
    if (r.kind === 'bytes' && r.status === 200) out.whole += 1
  }
  return out
}

/**
 * - `honoured`: a request with `Range` came back 206.
 * - `ignored`: a request with `Range` came back 200 (the server sent the whole file).
 * - `not-asked`: no request carried `Range`. In `builtin` mode that means pdf.js saw no
 *   `Accept-Ranges: bytes` on its first response (absent, or not exposed by CORS) and read the whole file.
 */
export type RangeVerdict = 'honoured' | 'ignored' | 'not-asked'

export function rangeVerdict(records: readonly RequestRecord[]): RangeVerdict {
  const ranged = records.filter((r) => r.kind === 'bytes' && r.range !== null)
  if (ranged.some((r) => r.status === 206)) return 'honoured'
  if (ranged.some((r) => r.status === 200)) return 'ignored'
  return 'not-asked'
}
