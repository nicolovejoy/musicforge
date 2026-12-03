# Lane A Task 4: page-start clef+key measurements

## Headline numbers

**Wall time**, verified 3-page chart ("Jazz Blues Circle of Fifths - Ly Core - C.ly", key c, treble), 3 runs each, median of `elapsed_ms`:
- Pass one alone: **351 ms**
- Full compile (converged at pass 2): **703 ms** — 2.0x pass one, +352 ms

Context, "Last Thing I Needed - Ly Core - E.ly" (4 pages, key e), same method:
- Pass one alone: **623 ms**
- Full compile (converged at pass 2): **1,260 ms** — 2.0x pass one, +637 ms

**Convergence**, 90 random cores at each core's own filename key + treble clef (seed 42) — re-measured 2026-09-26 against the #650 code (versioned marker, `end`-terminated sidecar, subset-pruning convergence, `converged-with-extras` outcome); numbers are unchanged from the pre-#650 run, since this sample never hit any of the paths #650 changed:
- Of 41 multi-page charts: **40 converged at pass 2, 0 needed pass 3, 0 capped, 0 fell back, 0 converged-with-extras; 1 needed no second pass** because page 2 carried no music system, so pass one's empty location list already satisfied it
- 49/90 (54%) single-page; 41/90 (46%) multi-page, all 41 used as the corpus (≥ 20 required)
- 0/90 charts had pass one exit nonzero while still producing a PDF
- 0/41 multi-page charts had a mid-bar (moment != 0) page start in the shipped pass — the known "no forced clef on that page" limitation did not occur in this sample

Every chart in this sample converged by pass 2 at the very worst; pass 3, the cap, and `converged-with-extras` (#650 item 3's subset-pruning outcome) never fired. `tools/measure_page_start_passes.py`'s summarizer now has a dedicated `converged-with-extras` bucket and groups any outcome it doesn't recognize by name instead of dropping it, but this sample never exercised those paths — the pruning/revert behavior is covered by `test_page_start_passes.py`'s pure unit tests, not by this real-compile corpus.

## Method

Tool: `tools/measure_page_start_passes.py`. Two phases, run through Task 3's helper (`app.compile_lilypond_with_page_starts`) against a scratch sources tree (`Core/` and `Include/` read-only symlinks into `$MUSICFORGE_SOURCES_DIR`, a real `Generated/`), never writing into lilypond-data — same layout as `test_page_start_compile.py`'s `sources_tree` fixture.

**Pass-one-alone timing.** The helper itself, called with `include_path` pointed at a nonexistent file. That forces its documented without-include fallback: pass one then runs the exact pre-Lane-A command (`['lilypond', '-o', target, wrapper]`, timeout 60s), once. This measures "pass one alone" through the real code path rather than a hand-rolled subprocess call.

**Full-compile timing/convergence.** The helper called normally (real include, default budgets: 60s pass-one timeout, 90s total, 5s minimum for a later pass). `out_base` gets a fresh name per run so stale files never leak between runs; each pass's own `.pagestarts` sidecar is read directly off disk afterward (pass one's sidecar is `<out_base>.pass1.pagestarts`, independent of which pass ultimately shipped) to get pass one's *own* page count, separate from whatever the shipped pass reported — this is what "page count verified by pass one" means in the results.

**Per-core keys.** `wrapper_presets.core_filename_key` parses the Core filename's key label (`"X - Ly Core - Eb.ly"` -> `ef`, `"X - Ly Core - Am.ly"` -> `am`). `generate_wrapper_content`'s `target_key` argument is a bare LilyPond pitch (mode comes from the Core file itself), not the minor-suffixed form, so the tool strips a trailing `m` before calling it (`am` -> `a`, `efm` -> `ef`) — confirmed against `test_page_start_compile.py`'s `MULTI_PAGE` fixture, which drives "While My Guitar Gently Weeps - Ly Core - Am.ly" with key `'a'`.

**Pass-one exit code.** `app.subprocess.run` is wrapped for the duration of each call (records `(cmd, returncode)`, delegates unchanged) so pass one's own exit code and whether it produced a PDF (`<out_base>.pdf`, which always survives regardless of later passes per the Task 3 report) can be checked independently of the shipped pass's outcome.

**Sampling.** 90 of 844 Core files, `random.Random(42).shuffle` then take the first 90 (reproducible). All 90 were compiled: none was skipped (the tool skips a core whose filename has no parseable key) and none errored (a broken Core file is recorded as an error without aborting the run). Results are appended to a JSONL file one line per core, so a slow run can be split across invocations with `--resume`.

**Mid-bar check.** For each corpus chart, the shipped pass's own sidecar is parsed for its `(bar, moment_num, moment_den)` triples; a start counts as mid-bar when `moment_num != 0`.

## Commands

`--scratch` defaults to `musicforge-page-start-measure` under the system temp dir and `--results-json` to `results.jsonl` inside it (#650 item 8; no path under a session scratch dir is hard-coded). Pass either to put a run elsewhere, always outside `lilypond-data/`. The examples below pass both, one line each so they paste.

Corpus (convergence + page count):
```
USE_S3=false MUSICFORGE_SOURCES_DIR=/Users/nico/src/musicforge/lilypond-data DYLD_FALLBACK_LIBRARY_PATH=/opt/homebrew/lib /Library/Frameworks/Python.framework/Versions/3.10/bin/python3 tools/measure_page_start_passes.py --phase convergence --sample-size 90 --min-multipage 20 --seed 42 --scratch /tmp/i650-lane-a-measure --results-json /tmp/i650-lane-a-measure/results.jsonl
```

Wall time (reuses the corpus's verified 3-page chart, plus the 4-page context chart):
```
USE_S3=false MUSICFORGE_SOURCES_DIR=/Users/nico/src/musicforge/lilypond-data DYLD_FALLBACK_LIBRARY_PATH=/opt/homebrew/lib /Library/Frameworks/Python.framework/Versions/3.10/bin/python3 tools/measure_page_start_passes.py --phase timing --runs 3 --min-multipage 20 --scratch /tmp/i650-lane-a-measure --results-json /tmp/i650-lane-a-measure/results.jsonl
```

## Prod smoke text (for the PR body)

Use a render nobody has cached yet: a PDF already in the cache keeps its old render until the cache is re-staled, so opening a chart in its usual key proves nothing.

1. Open https://www.musicforge.org, search for "Jazz Blues Circle of Fifths" (verified 3 pages in the measurements) and open it.
2. Open Chart Options from the key chip and pick a key/clef combination nobody is likely to have opened before (for example an unusual transposition such as F# or B, or bass clef), then apply it so the chart re-renders.
3. Page through the PDF.

Pass: a clef and key signature appear at the top of pages two and three.
Fail: the clef or key signature is missing at the top of page 2 or 3, or a page start moved (a different bar begins page 2 or 3) compared with the pre-deploy render. Line breaks *within* a page may legitimately change — the added clef + key take width — that alone is not a failure.

## Anomalies / notes

- No chart in the 90-core sample needed pass 3, hit the cap, fell back, converged-with-extras, had a pass-one nonzero-exit-with-PDF, or had a mid-bar shipped start. This sample says those paths are rare on Eric's real catalog at default renders, not that they can't happen — Task 3's degradation tests exercise all of them directly with a scripted `FakeLilyPond`, and `test_page_start_passes.py` exercises the subset-pruning/`converged-with-extras` logic directly against `next_action`.
- Wall-time numbers (headline section) are kept from the original Task 4 run, not re-measured for #650 Task 3 — #650 did not touch the compile-loop's per-pass cost, only its cache-marker/sidecar/convergence bookkeeping, and the re-run corpus above shows identical pass counts and outcomes to before.
- Only 1 of 41 multi-page cores converged in a single pass (no second compile at all): "Detour - Ly Core - Eb.ly", where page 2 apparently carries no music system (e.g., a lyrics-only or blank continuation page), so pass one's empty location list was already sufficient.
- The two-pass cost is consistently ~2x pass one on both charts measured (351ms -> 703ms; 623ms -> 1,260ms), which tracks: every converged chart in the sample ran exactly 2 LilyPond invocations of comparable cost.
