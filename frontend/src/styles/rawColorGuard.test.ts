// Why this exists: components that hardcode a Tailwind palette colour (or
// text-white/text-black) stop pairing with the appearance tokens when the
// appearance flips, and the text drops below AA (#788, #831, #840). This guard
// counts raw palette classes per file; the allowlist is a ratchet that only
// shrinks, so new raw colours fail and a fix must lower its entry.
//
// The matcher is textual, so a palette class named inside a comment counts too:
// describe the colour in words there instead.
//
// Lower the list after a fix: UPDATE_RAW_COLOR_ALLOWLIST=1 npm test -- src/styles/rawColorGuard
// Reseeding throws if any count would rise or a file is new. The only way past that is
// RAW_COLOR_ALLOWLIST_ALLOW_RAISE=1 as well, an exception that needs a reason in the commit message.
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findRawColors, findRaises } from './rawColorGuardLogic'

const SRC = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const ALLOWLIST_PATH = join(fileURLToPath(new URL('.', import.meta.url)), 'rawColorAllowlist.json')

function walk(dir: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...walk(p))
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p)
  }
  return out
}

function scan(): Record<string, string[]> {
  const found: Record<string, string[]> = {}
  for (const f of walk(SRC)) {
    const hits = findRawColors(readFileSync(f, 'utf8'))
    if (hits.length) found[`frontend/src/${relative(SRC, f).split(sep).join('/')}`] = hits
  }
  return found
}

const TOKENS = 'Use a token from frontend/src/styles/theme.css instead: text-ink-strong / text-ink / text-ink-muted / text-ink-dim / text-ink-faint, the accent and danger tokens, on-accent, panel-ink.'
const uniq = (a: string[]) => [...new Set(a)].join(', ')

describe('raw palette colours in components', () => {
  const found = scan()

  if (process.env.UPDATE_RAW_COLOR_ALLOWLIST === '1') {
    it('reseeds the allowlist (downward only)', () => {
      if (process.env.RAW_COLOR_ALLOWLIST_ALLOW_RAISE !== '1') {
        const old: Record<string, number> = JSON.parse(readFileSync(ALLOWLIST_PATH, 'utf8'))
        const raises = findRaises(old, found)
        if (raises.length) {
          throw new Error(
            'Refusing to raise the allowlist:\n' +
              raises.map((r) => `${r.file}: ${r.was} -> ${r.now} (${r.classes.join(', ')})`).join('\n') +
              '\nRemove those classes instead.',
          )
        }
      }
      const counts = Object.fromEntries(
        Object.entries(found).map(([f, h]): [string, number] => [f, h.length]).sort(([a], [b]) => a.localeCompare(b)),
      )
      writeFileSync(ALLOWLIST_PATH, JSON.stringify(counts, null, 2) + '\n')
    })
    return
  }

  const allow: Record<string, number> = JSON.parse(readFileSync(ALLOWLIST_PATH, 'utf8'))

  it('no file exceeds its allowance, and no new file has any', () => {
    const problems: string[] = []
    for (const [file, hits] of Object.entries(found)) {
      const allowed = allow[file] ?? 0
      if (hits.length > allowed) {
        problems.push(
          `${file}: ${hits.length} raw colour class(es), ${allowed} allowed. Found: ${uniq(hits)}. Remove the ones you added. ${TOKENS}`,
        )
      }
    }
    expect(problems, problems.join('\n')).toEqual([])
  })

  it('every allowance is still needed (the list only shrinks)', () => {
    const problems: string[] = []
    for (const [file, allowed] of Object.entries(allow)) {
      const hits = found[file] ?? []
      if (hits.length < allowed) {
        problems.push(
          `${file}: allowlist says ${allowed} but only ${hits.length} remain${hits.length ? ` (${uniq(hits)})` : ''}. Lower its entry in frontend/src/styles/rawColorAllowlist.json to ${hits.length}${hits.length ? '' : ' (delete the line)'}.`,
        )
      }
    }
    expect(problems, problems.join('\n')).toEqual([])
  })
})
