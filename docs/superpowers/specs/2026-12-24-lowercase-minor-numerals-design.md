# Lowercase numerals for minor chords, a personal setting (Web)

Date: 2026-12-24. Source: Tom Bemis's feedback item T4. Ruled by Nico 12-24: a personal setting, default uppercase. It amends the 2026-11-26 ruling in `frontend/src/lib/chordNumerals.ts` ("minor stays a suffix, never lower case"), which stays the default.

## Behaviour

1. Settings, Chart Viewing Options, under Notation, gains one switch: "Lowercase numerals for minor chords". Off by default. It is account-wide and personal: stored on the user's profile as `barstockLowercaseMinorNumerals`, never in a `ChartRendition`, a setlist or a Groove Sync message.
2. The switch changes nothing unless a chart is showing numerals (the per-song Letters or Numerals choice in Chart Options, "Your view", is unchanged).
3. With the switch on, a chord whose quality is minor, diminished or half-diminished draws its numeral in lower case. The suffix is kept exactly as written: `Dm7` in C is `iim7`, `Bdim` is `viidim`, `Bm7b5` is `viim7♭5`, `Bbm` is `♭viim`. Every other chord keeps its upper-case numeral (`G7` is `V7`, `Cmaj7` is `Imaj7`).
4. A slash bass is a note, not a chord, and stays upper case: `Dm7/G` in C is `iim7/V`.
5. Everything else about numerals is unchanged: which key they count from, accidentals, charts with no key staying in letters.
6. A Groove Sync follower uses its own switch, like its own Letters or Numerals choice.
7. Print from the BarStock viewer follows the screen (same page model).

## Which qualities are lower case

Judged on the quality text after the root, first match wins:
- not minor: starts with `maj`, `Maj`, `M`, or `ma` followed by a digit or the end;
- minor: starts with `madd`, `min`, `mi`, `m`, or `-`;
- diminished: starts with `dim`, `°`, `ø`, or `o` followed by a digit or the end;
- anything else (empty, `7`, `sus4`, `aug`, `+`, `add9`, `alt`): not lower case.

## Out of scope

- Dropping the `m` after a lower-case numeral (`ii7`).
- A per-song or shared choice.
- The SongForge editor preview and the LilyPond (Score) charts, which have no numerals.

## Constraints

- Pure logic in `frontend/src/lib/chordNumerals.ts`; copy in `frontend/src/components/settings/chartViewingCopy.ts`.
- The new switch's accessible name is its label and must not equal "Chart Options" or "Chart Viewing Options".
- No Firestore rules change: `users/{uid}` is owner-writable with no field list.
