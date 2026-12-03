# Fixtures for the engine tests

## deed-i-do-c.midi

The MIDI that local LilyPond 2.26.0 wrote for `'Deed I Do` (`soakJobs.json`, chartId `neonscribe/deed-i-do`, public domain), concert key `c`, base octave 0, from `melodyWrapperContent` (`melodyMidiLogic.ts`): `lilypond --pdf -o <dir>/score <dir>/Generated/score.ly`. 2,245 bytes, format 1, 384 ticks per quarter, three tracks (tempo; chords, 187 notes; melody, 57 notes), 125 bpm, 128 quarters (32 bars of 4/4). Used by `midiFileLogic.test.ts` and `melodySpikeLogic.test.ts`.

## book-pass-one-6-songs.pdf

Real engine output, not a hand-written PDF: pass one (no blank pages) of a six-song book, compiled on 2026-11-21 by engine build `0.2.0-mf1` (LilyPond 2.26.0, Cairo) in headless Chromium 153 on Linux. 236,944 bytes, 9 pages. Used by `bookPageStarts.test.ts`, `bookOutline.test.ts` and `bookSpikeLogic.test.ts`.

The songs are `soakJobs.json` jobs 9 to 14, in order, as that file stood then (Eric's repo at `41fd25c`, 2026-09-27):

| Song | Title | Pages | Starts on |
| --- | --- | --- | --- |
| 0 | I Got Rhythm | 1 | 2 |
| 1 | I've Found a New Baby | 1 | 3 |
| 2 | Jesusita en Chihuahua | 2 | 4 |
| 3 | Look for the Silver Lining | 1 | 6 |
| 4 | Makin' Whoopee! | 1 | 7 |
| 5 | More Than You Know | 2 | 8 |

Page 1 is the contents page. `book_to_ly.py`'s own `extract_start_pages` (pypdf 6.17.0; the script was `lilybook.py` until 2026-11-21 and the function is unchanged) reads `[1, 2, 3, 4, 6, 7, 8]` and 9 pages from these bytes; the test holds the reader to that.

`soakJobs.json` was regenerated on 2026-11-22 from Eric's repo at `db6de6ff`. Jobs 9 to 14 are the same songs with newer Cores, so the recipe below now gives a different PDF: I've Found a New Baby and Makin' Whoopee! run to two pages too, and Jesusita's second page starts with the clef, the key and the repeat that this fixture lacks (#1044). The fixture is kept because the tests read its links and bookmarks, not its music; its bookmarks have the empty titles LilyPond's Cairo backend writes.

Jobs 9 to 14 were chosen because they held the only two songs of the 25 soak charts that ran to two pages. No soak chart runs to three pages, so the fixture proves nothing about three-page songs. Their left or right start is read from each Core's `bookFirstPageOrientation` and is tested on hand-built PDFs with excerpts of real Cores (`bookPdfTestHelpers.ts`).

## How it was made

1. `node frontend/scripts/lilypond-engine/fetch-engine.mjs` (fetches the engine from npm).
2. Start Vite on a free port with `frontend/vite.config.ts`, as `frontend/scripts/lilypond-engine/soak.mjs` does.
3. Open `/engine/book-spike.html` in headless Chromium with Playwright and run this in the page (`page.evaluate`), then write the bytes to the file:

```js
const { createLilyPondEngine } = await import('/src/engine/lilypond/lilypondEngineClient.ts')
const { bookSource, BOOK_FILE } = await import('/src/engine/lilypond/bookSpikeLogic.ts')
const list = (await import('/src/engine/lilypond/soakJobs.json')).default
const songs = list.jobs.slice(9, 15)
const files = {}
for (const [name, text] of Object.entries(list.includes)) files[`Include/${name}`] = text
for (const job of songs) files[`Core/${job.core}`] = job.coreText
const engine = createLilyPondEngine({ compileTimeoutMs: 20 * 60 * 1000 })
await engine.load()
const out = await engine.compile({ source: bookSource('Fixture Book', songs, new Set()), files, filename: BOOK_FILE })
engine.dispose()
return Array.from(out.pdf)
```

The page's Start button was not used: it takes the first N jobs in rotation, and the first two-page song was job 11, so a book that reaches it from job 0 is 349 KB.
