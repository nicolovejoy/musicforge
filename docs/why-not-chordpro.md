# Why BarStock Isn't ChordPro

Short answer to a question that keeps coming back: why didn't MusicForge adopt the open-source [ChordPro](https://www.chordpro.org/) format instead of its home-grown BarStock format?

Full analysis: `docs/archive.md` (2026-08, revised after Eric's #284 comments). This file is the durable summary.

## The structural reason

**BarStock is measure-first; ChordPro is lyric-first — and MusicForge's live features address charts by absolute measure index.**

- In BarStock, measures are first-class: every chord sits in a countable, addressable bar, and lyrics ride alongside, aligned to chords by `^` markers. The Groove Sync playhead (the follower's red dot), auto-scroll, and derived charts all resolve a broadcast measure number to a rendered line — on web and backend alike.
- In ChordPro, a chord's position is defined relative to a *character in a lyric string* (`Swing [D]low, sweet [G]chari[D]ot`). ChordPro does have a measure model — grids — but **a grid excludes lyrics by specification**. And while barlines *are* allowed in inline-chord lyric lines, they are purely visual: no measure identity, no beat count, nothing a playhead can address. (Earlier drafts called this "mutually exclusive by spec"; Eric's correction on #284 sharpened it — the exclusivity is **semantic, not syntactic**.)

So under ChordPro, the red dot would have to address a chord ordinal or a character offset — neither advances at a known rate, and neither survives a transposition or an edit that adds a passing chord. Grids preserve the addressing but cost the lyrics, which are the reason followers render charts natively at all.

## The cost reason

The grammar is not where the cost sits. The measure-first AST is ~60 lines of Rust in [barstock-core](https://github.com/nicolovejoy/barstock-core); what surrounds it is five parser implementations, four chord/lyric-alignment implementations, transposition in three languages, and ~600 tests across four languages guarding that model. **Changing the storage format means rewriting all of that — it removes one 506-line crate and leaves every renderer, every alignment implementation, and every test to be redone.**

Also: BarStock's key-aware enharmonic transposition is strictly better than ChordPro's (ChordPro picks sharps vs flats from the sign of the transpose amount; it does not analyze the target key).

## What we do instead

- **Keep BarStock as native storage.**
- **Build ChordPro import** — that's where the ecosystem value actually sits (files people bring from OnSong/SongbookPro are inline-chord lyrics, the lossy shape; import infers measures where it can).
- **Adopt Eric's strict ChordPro profile as the export dialect** — rendering-compatible, not meaning-compatible, so fine for output, wrong for storage.
- **Borrow the repeat/volta barline vocabulary** (`|:` `:|` `|1` `:|2`) — a gap BarStock has on its own terms; ChordPro just has good notation for it.
