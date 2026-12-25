# MusicForge Song Formats

MusicForge works with two kinds of song documents with different rendering pipelines.

## BarStock (Chord Chart)

**BarStock** is MusicForge's plain-text chord chart format — the raw material that gets forged into a finished PDF. Chords and lyrics, no staff notation or melody. Written in the Songwriter editor or imported from elsewhere. This is a developing format. (Why not ChordPro? See `docs/why-not-chordpro.md`.) Today it includes:

### Headers

Any order. All optional except Title. Case-insensitive.

```
Title: Morning Coffee Blues
Author: Cab Caffaway
Key: Bb
Tempo: 120
Time: 4/4
```

Key accepts `Bb`, `C minor`, `F# major`, etc.

### Sections

Labeled with brackets. Names containing letters render as visible labels on the chart. Numeric-only names are structural — they organize the chart without producing output.

```
[Verse]     ← renders as a visible label
[Bridge]    ← renders as a visible label
[1]         ← structural only, no label
[2]         ← structural only, no label
```

Numbered sections are useful for jazz forms where the same changes repeat with different lyrics across passes.

**Chord inheritance:** `[1.1]` inherits chords from `[1]` if it has no bar lines of its own.

### Bar lines

Chords between pipes. Multiple chords per bar are space-separated. `%` repeats the chord sounding at the end of the bar before; an imported chart names that chord instead when the bar before has several chords and does not end on a no chord. `-` indicates no chord.

```
| Bb7 | Eb7 | Bb7 | Bb7 |
| Cm7 F7 | Bb7 | Eb7 | Bb7 |
```

### Lyrics

Plain text on its own line, paired with the bar line above it:

```
| Bb7 | Eb7 | Bb7 | Bb7 |
Woke up this morning with a cup of something strong
```

**Caret alignment** is optional. When present, `^` markers position lyrics directly under specific chords rather than distributing them evenly:

```
| Dm7 | G7 | Cmaj7 | % |
^Fly me ^to the ^moon
```

### Interludes

A bar line with no following lyrics line renders as a chord-only row. This is how interludes, turnarounds, and other instrumental passages work:

```
[Interlude]
| Bb | Eb7 | F7 Eb7 | Bb7 |
```

Sections can mix vocal and instrumental lines freely — each bar line pairs with the next lyrics line if one follows, otherwise renders chord-only.

### Comments

Lines starting with `#` are ignored by the parser and don't render on the chart. Useful for songwriter notes, draft annotations, or tool-generated metadata.

```
# take 2 — try a different melody here
[Verse]
| C | Am | F | G |
Some lyrics here
# confidence: low — words unclear
```

Note: `#` within a line (e.g., `C#m7`) is not a comment — only lines that start with `#`.

### Annotations

Performance instructions attached to chords:

```
| ^Cm7 F7 |    stop: hit and mute (^)
| >F7 |        push: anticipate the beat (>)
| *Bbmaj7 |    hold: sustain through the bar (*)
```

The `*` is the recommended input for hold. Diamond symbols `◇` and `◆` also work.

### Beat-level rhythm

```
| Cm7 / / F7 |     Cm7 for 3 beats, F7 for 1
```

Slashes (`/`) repeat the previous chord for one beat, giving beat-level control within a bar.

### Other syntax

- **Stanza break:** A lone `;` adds vertical space
- **Chord symbols:** Root (`A`-`G`), optional accidental (`b`/`#`), quality (`m7`, `maj7`, `dim`, `aug`, `sus4`, `7b9`, etc.), optional slash bass (`/E`). Chords follow the Brandt-Roemer standard. Accidentals render as unicode (flat/sharp). The parser validates qualities and suggests fixes for typos.
- **Transposition:** Shifts all chords and updates the Key header

### Example

```
Title: Morning Coffee Blues
Author: Cab Caffaway
Key: Bb
Tempo: 120
Time: 4/4

[Intro]
| Bb7 | Eb7 | Bb7 | F7 |

[1]
| Bb7 | Eb7 | Bb7 | Bb7 |
Woke up this morning with a cup of something strong
| Eb7 | Eb7 | Bb7 | Bb7 |
Poured another round before the day could go wrong

[Interlude]
| Bb7 | F7 | Bb7 | Bb7 |

[2]
| Bb7 | Eb7 | Bb7 | Bb7 |
Sat down at the piano, let the changes ring
| Eb7 | Eb7 | Bb7 | Bb7 |
Sometimes the simplest blues is the hardest thing

[Chorus]
| F7 | Eb7 | Bb7 | F7 |
Coffee and the blues, that's all I need
```

"Intro", "Interlude", and "Chorus" appear as visible labels. "Intro" and "Interlude" render chord-only (no lyrics follow). Sections "1" and "2" are structural — no visible label.

### Quick Reference

| Syntax | Meaning |
|--------|---------|
| `\| C \|` | One chord per bar |
| `\| C Am \|` | Two chords in one bar |
| `\| C / / G \|` | Beat-level division |
| `%` | Repeats the chord sounding at the end of the bar before; an imported chart names that chord instead when the bar before has several chords and does not end on a no chord |
| `-` | Silence |
| `/` | Repeat previous chord (one beat) |
| `^` before chord | Stop (choke) |
| `>` before chord | Push (anticipate) |
| `*` before chord | Hold (sustain) |
| `^` in lyrics | Align lyric to next chord |
| `;` | Stanza break |
| `#` | Comment |
| `[Name]` | Section label |

---

## Lead Sheet

A notated score with melody on a staff, chord symbols above, and optionally lyrics below. Authored in LilyPond.

- Melody on a treble clef staff (standard notation)
- Chord symbols above, lyrics below (when present)
- Key/time signatures, tempo, repeats, codas, segnos
- Optional parameters: lyrics language, alternate voicings, intro/no-intro

---

## Comparison

- **BarStock** — chords and lyrics, no melody. Authored by users in Songwriter. Good for quick charts, rehearsal sketches, and songs where the melody is known.
- **Lead Sheet** — melody on a staff with chords and lyrics. Authored by arrangers in LilyPond. The full notation for learning or performing a specific arrangement.
