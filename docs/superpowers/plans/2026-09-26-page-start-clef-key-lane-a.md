# Lane A — two-pass compile: clef + key at the top of every page (Backend)

**Spec:** `docs/superpowers/specs/2026-09-26-page-start-clef-key.md` ("Lane A"). The spec is the authority.

## Global Constraints

- Backend only. Do not touch `lilypond-data/` (submodule, Eric's), any `Include/` file, `frontend/`, `MusicForge/`, or `~/src/lilypond-mod`.
- No chart, wrapper, or Include file changes. `generate_wrapper_content` output is unchanged.
- The include lives in our repo at `lilypond/page-start-clef-key.ily` and is loaded via LilyPond's `-dinclude-settings=<abs path>` on a per-compile settings file (below), never via `lilypond-data/Include/`.
- Cap: at most **three** LilyPond passes per chart. Single-page charts compile **exactly once**.
- The cache key (`file_base`, `s3_key`) does not change.
- Graceful degradation: nothing about pass two or three may turn a request that succeeds today into a failure. Any pass-2/3 failure (timeout, nonzero exit, missing PDF, missing/unparseable sidecar) → ship the best PDF already produced and log a one-line warning with `file_base`.
- Budget: each pass runs inside the same `NATIVE_PDF_SEMAPHORE` hold as today; each `subprocess.run` keeps `timeout=60` for pass one. Passes two and three get the time remaining of a 90-second total (pass-one elapsed subtracted), and are skipped if under 5 s remain. (Ruled by controller; gunicorn `--timeout` does not bound gthread requests, per Dockerfile note.)
- LilyPond 2.26.0 is on PATH at `/opt/homebrew/bin/lilypond`; the Docker pin is 2.26.0.
- Bash: absolute paths only, never `cd`, use `git -C`. Worktree: `/Users/nico/src/musicforge-wt-pagestart`, branch `feat/page-start-clef-key`. Its `lilypond-data/` submodule is EMPTY: for real compiles use the main checkout's sources via `MUSICFORGE_SOURCES_DIR=/Users/nico/src/musicforge/lilypond-data` (read-only; never write into it — outputs go to a temp dir).
- Backend tests: `/Library/Frameworks/Python.framework/Versions/3.10/bin/python3 -m pytest -q <files>` with `USE_S3=false`; never bare `pytest`.

## Sidecar contract (shared by Tasks 1–3)

Per compile, Python writes `<outdir>/<name>.pagestart-settings.ly`:

```
#(define page-start-report-file "<absolute path to <outdir>/<name>.pagestarts>")
#(define page-start-locations '((BAR NUM . DEN) ...))   ; empty list '() on pass one
\include "<absolute path to lilypond/page-start-clef-key.ily>"
```

and runs `lilypond -dinclude-settings=<abs settings path> -o <out> <wrapper>`. (If `-dinclude-settings` proves unusable in 2.26, Task 1 picks the nearest working mechanism that needs no wrapper change, and documents it in the .ily header; later tasks follow Task 1's report.)

The include's `page-post-process` hook writes `<name>.pagestarts`, plain text:

```
pages N
BAR NUM DEN        ; one line per page 2..N, in order: rhythmic-location of that page's first column (bar number, moment as rational)
none               ; in place of BAR NUM DEN for a page 2..N with no music system (so a complete file always has exactly N-1 of these lines; ruled 2026-10-22, #650 item 4)
end                ; always last (#650 item 4; written to <name>.pagestarts.tmp and renamed into place)
```

A one-page chart writes `pages 1` and then `end`, no other lines.

## Task 1: The LilyPond include

**Files:** create `lilypond/page-start-clef-key.ily`; create `tools/page_start_manual_check.sh` (optional helper) — nothing else.

1. Install a `page-post-process` procedure in `\paper` that walks the pages (each page's `lines` → paper system → `system-grob` → `ly:spanner-bound` LEFT → Paper_column → `rhythmic-location`) and writes the sidecar per the contract to `page-start-report-file`. Verify the hook exists and fires in 2.26.0 (read `/opt/homebrew/share/lilypond/2.26.0/scm/` sources as needed). If `page-post-process` is not the right name in 2.26, find the correct hook in the installed scm and use it.
2. Add a Scheme engraver to `Score` (`\layout { \context { \Score \consists #... } }`) that acknowledges `clef-interface` and `key-signature-interface` grobs and, when the grob's column's `rhythmic-location` equals an entry of `page-start-locations`, sets `break-visibility` to `begin-of-line-visible`. Must be a no-op when the list is empty. Prior art: `/Users/nico/src/musicforge/lilypond-data/Include/hide-key-and-clef.ily` (read-only; a failed after-line-breaking attempt) and `Include/staff-settings.ily:6-7`.
3. Must not interfere with the chart's own `\paper`/`\layout` settings, and must be a no-op on `Core/I Will Wait for You - Ly Core - Dm.ly` (explicit `\pageBreak` + `\once` overrides).
4. Verify by hand, in a temp dir outside the repo, with a wrapper produced the way the app produces it (take one from `/Users/nico/src/musicforge/lilypond-data/Wrappers/` or generate via `generate_wrapper_content` with `MUSICFORGE_SOURCES_DIR` set): pass one on each candidate (`Last Thing I Needed - Ly Core - E.ly`, `While My Guitar Gently Weeps - Ly Core - Am.ly`, `It's All Right With Me - Ly Core - Eb.ly`) — record actual page counts (replace any candidate that is not multi-page with one that is, and say so); pass two with the list — confirm with PyMuPDF text/drawing extraction or a PNG render (`-dbackend=... --png`) that page 2's first system now starts with a clef + key signature, and that pass two's sidecar matches its input on these charts. Record page counts, before/after evidence, and convergence in the report.

## Task 2: Pure pass-decision logic

**Files:** create `page_start_passes.py`, `test_page_start_passes.py`.

Pure functions, no subprocess, no LilyPond:
- `parse_page_starts(text) -> PageStarts` (`pages: int`, `starts: tuple[tuple[int,int,int], ...]`); raises `ValueError` on malformed input (missing `pages` line, bad ints, any number of page lines other than exactly pages-1 — a page with no music system writes `none` in its slot, so a short file can only be a report cut short and is a failed pass, not a converged one (ruled 2026-10-22); a final `end` line is required, written by the include via temp file + rename so a partial write is never visible under the final name — its absence, or more than one, is also malformed; #650 item 4).
- `render_settings(report_file, locations, include_path) -> str` — exact text per the sidecar contract; Scheme list form `((BAR NUM . DEN) ...)`, `'()` when empty; paths quoted safely for Scheme strings (escape `\` and `"`).
- `next_action(pass_number, input_locations, result, pruning=False) -> Action`. Convergence is **not** equality — it is union-of-seen-starts with one confirming prune, amended by #650 Task 2 (item 3): a pass exactly reproducing its input is `DONE`; a pass reporting a strict *subset* of its input (some forced location was never a page start) gets one `PRUNE` pass run with exactly the reported starts — if that pruned pass reports no new start it ships (`COVERED`, outcome `converged-with-extras`), otherwise it is untrustworthy and the *previous* covered pass ships instead (`REVERT`, outcome `converged-with-extras`); a pass reporting anything beyond its input (new starts found) recompiles with the **union** of input and reported starts (the union rule — a start once seen stays forced, which is what stops page-break oscillation) via `RECOMPILE(locations)`, or is `CAPPED` at `MAX_PASSES = 3` if none is left. The `PRUNE` pass only ever follows pass two, so the cap still holds. Read `page_start_passes.py`'s `next_action` docstring as the source of truth for the shipped rule; do not "fix" this back to plain equality convergence. (The pages-1 line count IS strict since 2026-10-22, with `none` standing in for a page without music; do not loosen it back.)
Unit tests cover: one-page → DONE after pass 1; multi-page → RECOMPILE with pass-1 starts; converged at pass 2 → DONE; diverged at 2 → RECOMPILE; diverged at 3 → CAPPED; parse errors; settings text golden incl. empty list and a path with a quote.

## Task 3: Wire into the compile path

**Files:** modify `app.py` (`_handle_lilypond_generate` only — Songwriter preview path `~2670` stays single-pass, controller ruling), `Dockerfile` (COPY `page_start_passes.py` and `lilypond/page-start-clef-key.ily` to a path the app resolves, e.g. `/app/lilypond/`), `.github/workflows/ci.yml` (add `test_page_start_passes.py` and the new real-compile test file to the backend pytest list), `_cleanup_compile_artifacts` if needed so `.pagestarts` / settings / per-pass PDFs are removed. Create `test_page_start_compile.py`.

- Keep the subprocess plumbing thin: one helper (e.g. `_compile_lilypond_with_page_starts(...)`) that loops passes using Task 2's functions, writes each pass to a distinct output name (so an earlier PDF survives as fallback), and returns the chosen PDF path + the stderr of the pass that produced it. The existing error response when pass one produces no PDF is unchanged. Crop detection and S3 upload run on the chosen PDF.
- Global Constraints' budget and degradation rules apply exactly.
- Log one line per multi-page compile: `file_base`, passes run, outcome (converged / capped / fell back), total ms.
- `test_page_start_compile.py`: real-compile tests, `pytest.mark.skipif(shutil.which('lilypond') is None)` and skipped when the sources dir lacks `Core/`; use `MUSICFORGE_SOURCES_DIR`-style resolution or a fixture pointing at `/Users/nico/src/musicforge/lilypond-data` only via env (CI has the submodule checked out at `lilypond-data`). Three multi-page cores (from Task 1's verified list): assert a clef and key signature appear at the top of page two (method from Task 1's report). One single-page core: assert exactly one LilyPond invocation. Plus mocked-subprocess unit tests for the fallback paths (pass 2 timeout → pass-1 PDF shipped; bad sidecar → pass-1 PDF shipped).
- Verify: `test_page_start_passes.py test_page_start_compile.py test_generate_endpoint.py` and the full CI list on python3 3.10.

## Task 4: Measurement for the PR body

**Files:** create `tools/measure_page_start_passes.py`; write results to `docs/superpowers/specs/2026-09-26-page-start-clef-key-measurements.md`.

- Wall time: on a verified three-page chart, time pass one alone vs the full two-pass (or more) compile via the Task 3 helper, 3 runs each, report median.
- Convergence: pick ≥ 20 multi-page cores from `/Users/nico/src/musicforge/lilypond-data/Core` (page count verified by pass one), run the helper on each at its default key/treble clef, record passes run and outcome per chart; report converged-at-2 / needed-3 / capped counts and the rate. Also note how many of a larger sample were single-page (skip the long tail if slow; say what fraction was sampled).
- Include the three-step prod smoke text for the PR body (open a known three-page chart at https://www.musicforge.org; pass = clef and key at the top of pages two and three; fail = missing, or line breaks changed vs the pre-deploy render).
