# Core form logs

Recorded logs of `lilypond/core-form.ily` (the form engravers) for five Cores of
Eric's `lilypond-data/Core`, so the form-file builder's tests run on CI, where
there is no LilyPond. Recorded 2026-11-29 with GNU LilyPond 2.26.0 (Guile 3.0),
`/opt/homebrew/bin/lilypond`.

`manilove` was recorded 2026-12-02 the same way (with `-dno-print-pages`), in
place of All of Me (1931, in copyright): The Man I Love is from 1924.

Files: `canthelp`, `howlong`, `manilove`, `rhythm`, `stlouis`, each `<slug>.form.tsv`.
The columns and kinds are documented in the header of `lilypond/core-form.ily`.

| slug | Core | key |
| --- | --- | --- |
| canthelp | `Can't Help Lovin' Dat Man - Ly Core - Eb.ly` | `ef` |
| howlong | `How Long Has This Been Going On - Ly Core - G.ly` | `g` |
| manilove | `The Man I Love - Ly Core - Eb.ly` | `ef` |
| rhythm | `I Got Rhythm - Ly Core - Bb.ly` | `bf` |
| stlouis | `St Louis Blues - Ly Core - G.ly` | `g` |

## How to re-record

In a temp folder (never inside `lilypond-data`), make symlinks `Core` and
`Include` to `lilypond-data/Core` and `lilypond-data/Include`, and a folder
`forms/` beside them. Per Core, write `forms/<slug>.ly` in exactly this shape
(the key is the Core's own, a minor key without the `m`):

```
\version "2.26.0"
\include "english.ly"
subtitle = "Standard Key"
whatKey = ef
whatClef = "treble"
\include "/absolute/path/to/lilypond/core-form.ily"
\include "../Core/Can't Help Lovin' Dat Man - Ly Core - Eb.ly"
```

Then run, with `forms/` as the working directory:

```
lilypond -o canthelp canthelp.ly
```

The log is written to `forms/<slug>.form.tsv`, named from `-o`.

## Compile flags decision (Task 4 reads this)

`canthelp` was compiled a second time with `-dno-print-pages`
(`lilypond -dno-print-pages -o canthelp canthelp.ly`). The TSV was identical
byte for byte with the one from the plain compile (9619 bytes both, `cmp` clean),
and no PDF was written.

**Decision: compile with `-dno-print-pages`.** The engravers still run, the log
is the same, and no PDF is produced.

## Reading the logs

- Each log ends with a final `bar` line at the same moment as the `end` line:
  it opens a bar that does not exist (e.g. `manilove`: bar 33 at `32/1`, with 32
  real bars). A raw `grep -c` of `bar` lines is the real bar count plus one, and
  plus the pickup line in `stlouis`.
- `stlouis` starts with a pickup: the first `bar` line has measurePosition
  `-3/8`, then a `bar` line at `3/8` (still bar number 1) opens the first full bar.
- Volta events (`repeat-start`, `repeat-end`, `alternative`) appear twice, as
  exact duplicate lines.
- A `chord` line ends with three space-separated per-note fields in the same
  order: pitches, flags, octavations. An inversion (`bf2:7/d`, flags `i- - - -`)
  moves the inverted note and the chord tones above it that would still sit
  below the root down an octave, so the logged notes are not in written order
  (`0.1.0 0.3.0 0.5.-1/2 0.6.-1/2`, octavations `-1 -1 -1 0`). The pitch as
  written is the logged octave minus the octavation, and the lowest such pitch
  among the notes not flagged `b` is the root. The octavations field was added
  later the same day, and all five logs were re-recorded: with that field
  stripped, each log is byte-identical to the first recording.
