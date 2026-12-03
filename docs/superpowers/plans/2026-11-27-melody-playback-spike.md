# Melody playback spike (Web, #1105)

**Goal.** A no-sign-in spike page at `/engine/melody-spike.html`, beside the book spike, that plays a LilyPond chart's tune in the browser: pick a song and a concert key, Play and Stop, mute chords or melody, a tempo slider. It answers whether hearing the tune is useful and what it costs. It is a spike: nothing in the app links to it.

**Spec.** There is no separate spec. Issue #1105 and this plan are the authority.

**What is known (2026-11-27).**

- Eric's `Include/midi.ily` writes a MIDI file when `midiOnly` is true. `Include/lead-sheets.ily` sets `midiOnly` from the variable when it is already defined, else from the `-dmidi-only` option. `Include/refrain.ily` then includes `midi.ily` and skips the printed scores.
- The MIDI has three tracks: a tempo track, chords (named `drawbar organ`, up to four notes at once) and melody (named `overdriven guitar`, one note at a time). Tempo is the chart's. Swing is baked into the note times (`\tripletFeel 8`) unless the Core sets `straightEighths` or `bossaRhythm`. Notes are transposed by `\whatKey`.
- Local LilyPond (`/opt/homebrew/bin/lilypond`) wrote All of Me in C this way: 1,953 bytes, 384 ticks per quarter, 128 quarters at 110 bpm.
- The engine worker (`frontend/public/engine/lilypond/<build>/worker-logic.mjs`, `compiledReply`) always asks for a PDF, fails a compile that wrote no `score.pdf`, and returns every other file the score wrote to its output directory in `files`. The engine module is pinned and separately licensed: this spike does not change it.
- `frontend/src/engine/lilypond/soakJobs.json` holds 25 public-domain songs (`jobs[]`: `title`, `chartId`, `core`, `key`, `baseOctave`, `coreText`) and Eric's whole Include set (`includes`, `midi.ily` among them). The book spike and the soak page compile from it.

## Global Constraints

- Web only. No backend change, no change to `lilypond-data/`, to `frontend/engine/lilypond/` (the engine module's source) or to anything under `frontend/public/engine/`.
- No new npm dependency.
- Pure logic lives in `*Logic.ts` files with unit tests written first (red, then green); pages and Web Audio shells stay thin.
- Reader-facing text lives in a copy file (`melodySpikeCopy.ts`, as `bookSpikeCopy.ts` does), not inline in the page.
- Songs in tests and fixtures come from `soakJobs.json` only (public domain). All of Me and any other in-copyright tune is never committed.
- Playback is at concert pitch: the MIDI wrapper is built in the concert key the page shows, never a transposed written key.
- Commands: one literal command per Bash call; absolute paths; no `cd`, no `git -C`, no shell variables or loops. Unit tests: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/987-layout-phase-3/frontend test -- <file pattern>`. Lint: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/987-layout-phase-3/frontend run lint`. Types and build: `npm --prefix /Users/nico/src/musicforge/.claude/worktrees/987-layout-phase-3/frontend run build`.
- Browsers run headless, Edge (`channel: 'msedge'`), on the port the Playwright config already uses (5180). Never port 5173. No headed run, no `--ui`, no `--debug`.
- Commit subjects start with `Web:` and say what a person can now do or what the code now does. Each commit message ends with these two lines:
  `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`
  `Claude-Session: https://claude.ai/code/session_01Qbg5FxSzWB5LM2HgypRJbW`
- Commit on the current branch (`web/1105-melody-playback-spike`). Never push.
- Known failing test on this laptop, not yours to fix: `frontend/src/hooks/useIncludeStamp.import.test.tsx`.

### Task 1: A MIDI wrapper and the MIDI bytes from a compile

Files: create `frontend/src/engine/lilypond/melodyMidiLogic.ts` and `melodyMidiLogic.test.ts`.

The engine must hand back MIDI without a change to the engine module. The approach: build a wrapper that sets `midiOnly = ##t` before the Core include, so Eric's includes write the MIDI and skip the printed scores, and that adds one small printed thing after the include (for example a top-level `\markup`) so LilyPond still writes a `score.pdf` and the worker does not fail the compile. The MIDI then arrives in `CompileOutput.files`.

1. `melodyWrapperContent(input: { coreInclude: string; concertKey: string; renderOctave: number }): string`. Build it on `generateWrapperContent` from `wrapperLogic.ts` (treble clef, no params, no subtitle, no date) and add the `midiOnly` line before the `\include` of the Core and the small printed thing after it. Do not change `generateWrapperContent`'s output for its existing callers; its tests must stay green untouched.
2. `midiFromOutput(files: Readonly<Record<string, Uint8Array>>): Uint8Array | null`: the bytes of the MIDI file LilyPond wrote (`score.midi`; accept `score.mid` too), or null when there is none or it does not start with `MThd`.
3. Prove the wrapper with the local LilyPond before trusting it. Write the wrapper, one Core and the Include set from `soakJobs.json` into a scratch directory under `/private/tmp/claude-501/` laid out as the book spike lays them out for the engine (read `bookSpikePage.ts` and `bookSpikeLogic.ts` for the layout and for how `coreInclude` is formed), then run `/opt/homebrew/bin/lilypond --pdf -o <scratch>/score <scratch wrapper>`. Pass: exit 0, a `score.pdf` and a `score.midi` both exist, and the MIDI has a chord track and a melody track with notes. Put the exact command and its output in the report. If no small printed thing makes both files appear, stop and report BLOCKED with what you tried.
4. Run it a second time in a different concert key and confirm the melody's notes moved by the expected interval; record it in the report.
5. Unit tests (first): the wrapper contains the `midiOnly` line before the Core include and the printed thing after it; the key and octave reach `whatKey` as `generateWrapperContent` writes them; `midiFromOutput` returns the bytes for `score.midi`, for `score.mid`, null for none, null for bytes that are not MIDI.

### Task 2: Read a MIDI file into notes with times in seconds

Files: create `frontend/src/engine/lilypond/midiFileLogic.ts`, `midiFileLogic.test.ts`, and one fixture under `frontend/src/engine/lilypond/__fixtures__/`.

1. `parseMidi(bytes: Uint8Array): MidiFile` where `MidiFile` is `{ ticksPerQuarter: number; tempos: { tick: number; microsPerQuarter: number }[]; tracks: { name: string; notes: { pitch: number; startTick: number; endTick: number; velocity: number }[] }[] }`. Handle: format 0 and 1 headers, variable-length quantities, running status, note-on with velocity 0 as note-off, meta events (tempo `0x51`, track or instrument name `0x03` and `0x04`: keep the last one seen as `name`), sysex skipped, every other channel event skipped by its right length. A note still sounding at the end of its track ends at the track's last tick. Throw an `Error` with a plain message on a file that is not MIDI or is cut short; never loop forever or read past the end.
2. `notesInSeconds(file: MidiFile): TimedNote[]` with `TimedNote = { track: number; pitch: number; start: number; duration: number; velocity: number }`, sorted by start. Times follow the tempo map (a tempo change mid-file changes the rate from its tick on); with no tempo event the rate is 120 bpm.
3. `melodyParts(file: MidiFile): { chords: number | null; melody: number | null }`: the track indexes, found as Eric's `midi.ily` writes them. The melody is the track with notes that never has two notes sounding at once; the chord track is the other track with notes. When two tracks qualify as melody, the later one is the melody. Null where a part is absent.
4. Fixture: the MIDI that local LilyPond writes for one `soakJobs.json` song with the Task 1 wrapper (generate it the way Task 1 step 3 does; say in the report which song, key and command). Commit it as a `.midi` file or as base64 in a `.ts` file, whichever the test setup reads without new config.
5. Unit tests (first): hand-built byte arrays for each case in step 1 (running status, velocity-0 note-off, a tempo change, a multi-byte delta, a truncated file, a non-MIDI file, an unclosed note); `notesInSeconds` on a hand-built file with one tempo change, with the expected seconds worked out in the test's comment; the fixture parses to a chord track and a monophonic melody track, its total length in quarters is a whole number of bars, and `melodyParts` names the two tracks.

### Task 3: Play timed notes through Web Audio

Files: create `frontend/src/engine/lilypond/melodyPlayerLogic.ts`, `melodyPlayerLogic.test.ts`, `melodyPlayer.ts`, `melodyPlayer.test.ts`.

Read `frontend/src/lib/metronomeEngine.ts` first for how this codebase schedules ahead on the audio clock and unlocks audio on a user gesture; follow its pattern where it fits. Do not change the metronome.

1. Pure logic in `melodyPlayerLogic.ts`:
   - `pitchToFrequency(pitch: number): number` (A4 = pitch 69 = 440 Hz).
   - `scaleTempo(notes: readonly TimedNote[], percent: number): TimedNote[]`: 100 leaves the notes as they are, 50 doubles every start and duration, 200 halves them. Clamp `percent` to 25 to 200.
   - `notesStartingIn(notes: readonly TimedNote[], from: number, to: number): TimedNote[]`: the notes whose start is at or after `from` and before `to`, for the scheduling window.
   - `totalSeconds(notes: readonly TimedNote[]): number`: the end of the last note, 0 for none.
2. The shell `melodyPlayer.ts`: `createMelodyPlayer(deps?: { createContext?: () => AudioContext })` returning `{ play(notes, parts): Promise<void>; stop(): void; setMuted(part: 'chords' | 'melody', muted: boolean): void; readonly playing: boolean; onEnded: (() => void) | null }`.
   - One gain node per part into the destination, so a mute takes effect at once, also mid-play. The melody is louder than the chords; no clipping with four chord notes plus the melody sounding (keep the summed gain under 1).
   - Each note is one oscillator with a short attack and release so it does not click; the melody and the chords use different oscillator types so they can be told apart.
   - Notes are scheduled a short window ahead on the audio clock by a timer, not all at once; `stop()` silences what is sounding, cancels what is scheduled and stops the timer; playing to the end calls `onEnded` once. `play` while playing restarts from the top.
   - The context is created on the first `play` (a user gesture) and resumed if suspended.
3. Unit tests (first) for every function in step 1, edges included (empty list, a note exactly at `from` and at `to`, the clamp). Tests for the shell with a small hand-written fake `AudioContext` passed through `deps`: a mute sets that part's gain to 0 and unmute restores it; `stop()` stops the oscillators already started and schedules nothing more; `onEnded` fires once after the last note with fake timers; a second `play` does not leave the first run's notes sounding.

### Task 4: The spike page

Files: create `frontend/engine/melody-spike.html`, `frontend/src/engine/lilypond/melodySpikePage.ts`, `melodySpikeCopy.ts`, `melodySpikeLogic.ts`, `melodySpikeLogic.test.ts`, `frontend/e2e/engine-melody-spike-page.spec.ts`; edit `frontend/vite.config.ts` (one more input, `engine-melody-spike`, beside `engine-book-spike`).

Model the page on the book spike (`frontend/engine/book-spike.html`, `bookSpikePage.ts`, `bookSpikeCopy.ts`): same look, same way of loading `soakJobs.json`, creating the engine and reporting errors.

1. Controls: a song select (the 25 `soakJobs.json` titles), a concert key select (the song's own key first and selected, then the other eleven; use `keyArithmetic.ts` for key names if it offers them, else a plain list of the twelve LilyPond key names in the song's mode), a **Prepare** button, **Play** and **Stop**, two tick boxes **Chords** and **Melody** (both ticked; unticking mutes that part), and a tempo slider from 50 to 150 percent, step 5, starting at 100, with its value shown. Every control has a visible label. Play is disabled until a song is prepared; changing the song or key disables it again.
2. Prepare compiles the Task 1 wrapper for the chosen song and key through the engine, takes the MIDI with `midiFromOutput`, parses it (Task 2) and shows a results line: the engine's time for this compile in ms, the MIDI's size in bytes, the tempo in bpm, the length in bars and in seconds, and the note count of each part. A compile that wrote no MIDI, or a MIDI with no melody track, shows a plain message and leaves Play disabled.
3. Play scales the notes by the slider (Task 3 `scaleTempo`) and plays them; the slider's value is read at Play, and moving it mid-play changes nothing until the next Play (say so in the slider's hint text). The tick boxes mute at once. Stop stops. When the tune ends the page returns to its ready state.
4. A **Copy results** button puts JSON on the clipboard, as the book spike does: engine build, song, key, compile ms, MIDI bytes, bpm, bars, seconds, note counts. `body` carries a `data-melody` attribute with the page's state (`idle`, `preparing`, `ready`, `playing`, `failed`) for the e2e spec.
5. Pure parts (the key list for a song, the results line and JSON, bars from the MIDI's time signature and length) go in `melodySpikeLogic.ts` with unit tests first.
6. The e2e spec follows `frontend/e2e/engine-soak-page.spec.ts`: tagged `@engine`, skipped when the engine is absent. It opens `/engine/melody-spike.html`, checks Play is disabled, prepares the first song in its own key, waits for `data-melody="ready"`, checks the results line shows a melody note count above 0 and a chord note count above 0, prepares the same song in another key and checks it becomes ready again, clicks Play and sees `playing`, clicks Stop and sees `ready`, and checks there were no page errors. The engine for this build is not in this worktree yet: fetch it first with `node /Users/nico/src/musicforge/.claude/worktrees/987-layout-phase-3/frontend/scripts/lilypond-engine/fetch-engine.mjs` (read the script's header for its arguments; it downloads about 29 MiB into `frontend/public/engine/`, which is git-ignored). Run the spec headless in Edge and put the command and its output in the report.
7. If the engine in the browser does not hand back a `score.midi` with the Task 1 wrapper (the local LilyPond did), do not change the engine module: report BLOCKED with the compile's logs and the names of the files it returned.

### Task 5: What the spike shows

No code. Files: write the findings to the report file only; commit nothing.

With the page from Task 4 (headless Edge over the dev server the e2e config starts, or a small Playwright script kept in the scratch directory, not in the repo) and the local LilyPond, answer and record with numbers:

1. Repeats: find a `soakJobs.json` song whose Core has a `\repeat volta` and one whose Core has a coda. For each, compare the MIDI's length in bars with the bars a player plays reading the chart (count from the Core). Does the repeated section sound twice, do first and second endings both sound, does the coda jump happen? `midi.ily` has no `\unfoldRepeats`.
2. Feel: which `soakJobs.json` Cores set `straightEighths` and which set `bossaRhythm`. For one swung song, one straight and one bossa, measure from the melody's note starts where the off-beat eighth falls within the beat (as a fraction of the beat) and report the three numbers.
3. Cost: for five songs, the engine's time for the MIDI compile next to its time for a normal engrave of the same song and key in the same page session (the book spike or soak page reports engrave times), and the MIDI sizes.
4. Keys: for one song, prepare three keys and confirm the melody's lowest and highest pitch move by the right interval; say which way the octave goes when the key is far from the original (does a tune go up a seventh or down a second).
5. Anything that sounded wrong or failed: songs that would not prepare, a missing part, a melody track that is not monophonic.
