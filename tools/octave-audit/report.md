# #520 octave audit — MIDI corpus diff, 2026-09-13

Old tree `3558e905` vs new tree `88817253` (Eric's "all charts can be built from core directly"). LilyPond 2.26.0, `midiOnly = ##t` from Eric's includes (same `\transpose \midiKey \whatKey` as the page). 3640 compiles, zero failures on either tree. Produced by an Opus subagent; report text relayed by the supervising session.

## Headline: it is not the whole corpus

- **A (Eric's own standard wrappers):** 904/910 identical MIDI, 6 changed.
- **B (app-generated Eb-alto transposed wrapper, `octave_offset` 0 + old-tree `whatkey_octave`):** 896/910 unchanged; 7 at +12, 3 at −12, 4 mixed.

## Predictor of direction

`B_shift = 12 × (old_whatkey_octave − new_whatkey_octave)` holds for 904/910. Direction is set purely by whether Eric changed the octave tick on `whatKey` in that song's standard wrapper (`c'`→`c`, `ef,`→`ef`); he did so for 8 songs. It does not correlate with refrainKey/concert key, with the old `\relative` value (839/910 were already `f'`), or with the style include.

## Consequence

This is a stale-catalog artifact, not a tree artifact. Melody pitch and wrapper `whatKey` moved together, so once `catalog.db` is rebuilt from `88817253` the composite shift is 0 for 904/910. Local `catalog.db` reads `whatkey_octave = 0` for all six spot-checked songs, matching the new tree. Prod's copy was not verified by the agent (no API calls). If prod's catalog still held old values, these 10 would render an octave off:

- +12: Born to Be Blue, Cry Me a River, Do Nothin' Till You Hear From Me (F, G), Don't Get Around Much Anymore, Mood Indigo, Ain't Nothin' Like Christmas
- −12: Alright Okay You Win, There Will Never Be Another You, Here Comes the Bride

## A-differences (Eric's own charts changed)

Three look like real accidents:

- Ain't Nothin' Like Christmas (G): whole melody +12 (`\partial 2. e4`→`e'4`, `\relative f'` unchanged).
- Here Comes the Bride (Bb): whole melody −12 (`\relative f''`→`f'`, no first-note compensation).
- You Go To My Head (Eb): part of the melody −12 (`\relative g'`→`f'`, `bf'`→`bf`).

Deliberate, not octave: Just My Kind (rhythm edits, 120→121 notes); Love Is Here to Stay and 'Tis Autumn (switched `refrainonly.ily`→`verserefrain.ily`, verse now renders).

## Sanity check

Reproduced the issue's two measurements exactly: Don't Get Around Much Anymore +12, There Will Never Be Another You −12.

## Re-run

```
caffeinate -ims -t 14400 python3 /Users/nico/src/musicforge-octave-audit/scripts/audit.py --jobs 12
```

About 3 minutes. Worktrees: `old/` and `new/` under this directory, created from the `lilypond-data` submodule with `git worktree add --detach`. `results.csv` (910 rows), `sanity.csv`, `scripts/audit.py`, `scripts/midiparse.py`.

## Caveats

- 19 chords-only charts have no melody track (chord track measured, flagged in `notes`).
- B fixes `octave_offset = 0`, so `calculate_optimal_octave` and `range-data.txt` are untested.
- 910 wrappers = 827 titles vs the catalog's 834/842; the gap was not reconciled.
