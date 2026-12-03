# Octave audit rig (#520)

MIDI corpus diff between two lilypond-data trees, used on 2026-09-13 to
scope Eric's `relative-f'` normalization to three moved melodies. See
`report.md` for the findings and `results.csv` (910 songs) for the data.

Re-run (~3 min on the laptop, LilyPond 2.26.0 on PATH). `audit.py`
hardcodes its working folder as `ROOT = /Users/nico/src/musicforge-octave-audit`
with `old/`, `new/`, and `out/` beneath it; edit `ROOT` at the top of the
script if you use another location.

1. Create the two trees as worktrees of the `lilypond-data` submodule:
   `git -C lilypond-data worktree add <ROOT>/old <old-sha>` and the same
   for `new` with the new sha.
2. `python3 tools/octave-audit/audit.py --jobs 12` (flags: `--limit N`,
   `--only <title>` repeatable, `--out <csv>`; `midiparse.py` is its helper).
3. Compare the new `results.csv` against the committed one: the only rows
   expected to change are the three in the report's "moved melodies" list.
