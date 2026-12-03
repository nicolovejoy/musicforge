// Reads the chart sources from disk into the { path: text } map render.mjs expects.
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

export const DATA = process.env.MF_LILYPOND_DATA ?? '/Users/nico/src/musicforge/lilypond-data'
const REPO = fileURLToPath(new URL('../../../', import.meta.url))

export async function loadSources(coreFiles) {
  const sources = {}
  for (const name of await readdir(join(DATA, 'Include'), { recursive: true })) {
    if (/\.(ily|ly)$/.test(name))
      sources[`Include/${name}`] = await readFile(join(DATA, 'Include', name), 'utf8')
  }
  for (const name of new Set(coreFiles))
    sources[`Core/${name}`] = await readFile(join(DATA, 'Core', name), 'utf8')
  sources['lilypond/page-start-clef-key.ily'] =
    await readFile(join(REPO, 'lilypond', 'page-start-clef-key.ily'), 'utf8')
  return sources
}
