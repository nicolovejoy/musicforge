// Pure matcher for the raw-colour guard (see rawColorGuard.test.ts).
// Textual on purpose: no JSX parsing, so class maps in .ts helpers count too.

// `forge` is the app's own literal ramp (tailwind.config.js): theme-independent,
// so it does not move with the appearance either.
const FAMILIES =
  'forge|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose'
const PREFIXES =
  'text|bg|from|via|to|border|ring|fill|stroke|outline|decoration|divide|placeholder|caret|accent'

// A class token starts after a non-identifier char (so a `hover:` variant
// prefix is fine, `my-text-gray-700` is not) and ends before [\w-].
const PALETTE = `(?:${PREFIXES})-(?:${FAMILIES})-(?:50|100|200|300|400|500|600|700|800|900|950)`
const PLAIN = '(?:text|bg)-(?:white|black)'
// An arbitrary-value colour: a colour prefix followed by a square-bracketed
// hex, rgb()/rgba() or hsl()/hsla() value. A bracketed var(--mf-…) is a token
// reference and is not counted, nor is a bracketed size such as 19px.
const ARBITRARY = `(?:${PREFIXES})-\\[(?:#|rgba?\\(|hsla?\\()[^\\]]*\\]`
const ALPHA = '(?:\\/(?:\\d+|\\[[^\\]\\s]*\\]))?'
const RE = new RegExp(`(?<![\\w-])(${PALETTE}|${PLAIN}|${ARBITRARY})${ALPHA}(?![\\w-])`, 'g')

/** Raw palette and arbitrary-value colour classes found in `source`, variant prefixes dropped, alpha kept.
 *  `bg-black/NN` and `bg-white/NN` scrims are allowed and not returned. */
export function findRawColors(source: string): string[] {
  const out: string[] = []
  for (const m of source.matchAll(RE)) {
    const cls = m[0]
    if (/^bg-(?:white|black)\//.test(cls)) continue
    out.push(cls)
  }
  return out
}

/** Files whose new count exceeds the old allowance (or that are new to the list).
 *  Used by the reseed path so the allowlist can only move down. */
export function findRaises(
  old: Record<string, number>,
  found: Record<string, string[]>,
): { file: string; was: number; now: number; classes: string[] }[] {
  const out: { file: string; was: number; now: number; classes: string[] }[] = []
  for (const [file, hits] of Object.entries(found)) {
    const was = old[file] ?? 0
    if (hits.length > was) out.push({ file, was, now: hits.length, classes: [...new Set(hits)] })
  }
  return out
}
