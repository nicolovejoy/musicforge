# LilyPond WebAssembly spike

Throwaway test harness for `docs/lilypond-on-device-feasibility.md` (gates 1 and 2).
Not part of the app. Nothing here is imported by `frontend/`.

The engine is `@sightread/lilypond-wasm` 0.1.2, GPL-3.0-or-later.
Source: https://github.com/sightread/lilypond-wasm/tree/v0.1.2

Run order (absolute paths, any working directory):

1. `npm install --prefix <this dir>`
2. `python3 -B native_baseline.py` — native Cairo run, writes `out/native/` and `baseline.json`
3. `node run-node.mjs` — wasm run in Node, writes `out/wasm/`
4. `python3 -B compare.py` — gate 1 verdict
5. `node build-site.mjs` then `node serve.mjs` — browser page on http://localhost:5190

## Desktop Chrome, 2026-10-01

Browser: Playwright-driven Chrome, userAgent `Chrome/154.0.0.0` on macOS (Intel-style UA string), served from http://localhost:5190.

Summary line: 25 renders, 40 compiles. Full render: median 968 ms, max 2189 ms. One pass: median 523 ms. Not matching native: 0. Engine load: 646 ms.

- Load engine: "Engine ready (646 ms)."
- Run 25: 25 rows, 25 of 25 "yes" under Matches native.
- Reload mid-run (second Run 25, reloaded at 35 rows): status "Not loaded. Results from the previous session are in the box below."; the box held valid JSON with 35 rows.
- Console: only 404s for favicon.ico and sw.js (the service worker template does not exist until Task 7).

## Changes needed to run in a browser

None for gate 2 as first run: the engine imported from `./vendor/lilypond-wasm/src/index.mjs` with no bundler and no extra headers.

Since the follow-up experiment (below) the page no longer uses the package's `index.mjs` or its worker. It runs the package's `compile()` from `src/runtime.mjs` in its own worker (`engine-worker.mjs`, driven by `engine.mjs`), and `build-site.mjs` adds one line to the site's copy of `runtime.mjs`: `instantiateWasm: globalThis.spikeInstantiateWasm` in the `createLilyPond()` options, marked with a comment. With the global unset the engine behaves as published. The build fails if the line it anchors on has moved. `run-node.mjs` (gate 1) still uses the unmodified package.

## Service worker

`sw.js` is stamped per build: the page HTML is network-first, everything else is cache-first, and a new build installs a new cache and deletes the old ones on activate. A reload after a redeploy therefore gets the new page HTML with the OLD cached scripts until the new worker takes control. `spike.mjs` carries the stamped `CODE_BUILD`; when it differs from the page's build meta tag the page disables Load engine, says an update is installing, and reloads itself once when the new worker controls it (a `sessionStorage` key stops a second reload; then it asks the user to close and reopen the page). A stale-code session never writes stored results. If the worker changes under a page whose builds match, `workerChanged: true` is recorded in the results. Results carry `build` (the code that ran) and `pageBuild` (the HTML's build).

## What "Matches native" means

In the browser page, "Matches native" means pass and page-start metadata (locations in, sidecar pages and starts, final action, shipped pass) equal the native baseline AND every pass's PDF byte size is within 2% of the native pass's size (same pass count, no empty PDF). It is not a pixel comparison. `row.matchDetail = { passes, bytes }` says which half failed.

Evidence fields: session has `maxTouchPoints`, `screen`, `devicePixelRatio`, `onLineAtLoad`, `swControlled` (iPad Safari sends a Mac user agent); every row has `onLine`.

## iPad, 2026-10-01 (gate 2): FAILED on engine degradation

Deployed by Nico to https://lilypond-spike-site.vercel.app (build `20261001T210244`, Vercel project `lilypond-spike-site`, GitHub link removed). Device: Nico's iPad, model not stated, screen 1024×1366, iPadOS 26.7 per the Chrome user agent. Nico uses Chrome on the iPad, not Safari; Safari itself was not run. The Home Screen app reports a Safari 26.6.2 user agent. Raw results are in `ipad-results/`.

| Run | File | Renders / compiles | Not matching native | Full render, matching rows | Three-pass chart |
| --- | --- | --- | --- | --- | --- |
| Chrome tab: Run 25 then Soak 4 × 25 | `2026-10-01-chrome-tab-soak-125.json` | 125 / 199 | 1 | median 1,778 ms | about 3.2 s |
| Home Screen app, rendered in Airplane Mode (page loaded online) | `2026-10-01-home-screen-offline-25.json` | 25 / 40 | 0 | median 1,811 ms, max 3,460 ms | 3,460 ms |
| Home Screen app, cold start in Airplane Mode (`onLineAtLoad: false`, `swControlled: true`), then Run 25 and Soak twice | `2026-10-01-home-screen-cold-offline-200.json` | 200 / 245 | 124 | median 1,154 ms | about 3.2 to 3.5 s |

Passed: no tab kill or reload in any run; times inside the thresholds (2 s median, 5 s three-pass) while the engine is healthy; offline cold start from the Home Screen.

Failed: the engine degrades within one page session until every compile crashes.

- Home Screen session, failures per round of 25: 0, 0, 8, 17, 24, 25, 25, 25. The first crash is the 89th compile of the session (round 3, `04-all-right-w-me`, pass 2).
- Chrome tab session: one crash, the 143rd compile (round 4, `14-misty`, pass 1); that round also ran about 8% slow, and round 5 recovered.
- Every crash is `exitCode -1` with no PDF, so it fails loudly. A crash on pass 2 ships pass 1 (`fell-back`), which is a valid PDF with pass-one page breaks.
- The stack is always deep recursion: Guile's `convert_assignment` under `scm_memoize_expression` (wasm function 5470), and in round 5 also `interpret_stencil_expression` under `ly_cairo_output_stencils` (function 1505). The recursion depth at the crash shrinks over the session (22 frames, then 18, then 14), and both crashing and successful compiles slow down (a failing compile goes from about 0.3 s to over 2 s; a successful pass from about 0.9 s to 2 to 3 s).
- The 42,483 ms row in the Chrome tab session (round 5, `02-lush-life`) is the iPad sleeping mid-compile. It resumed and matched native; sleep is harmless.
- `render.mjs` records `error.message`, which on WebKit held only the stack. The error name and message (stack overflow versus memory fault) are unknown.

Hypothesis, not confirmed: `vendor/lilypond-wasm/src/runtime.mjs` calls `createLilyPond()` for every compile and never passes `instantiateWasm`, so the 15 MB module is recompiled and a new 256 MB instance made each time. WebKit does not release the old ones fast enough, runs out of JIT code space, and falls back to an interpreter tier that is slower and uses more native stack per wasm call, so Guile's recursion overflows.

Correction (2026-10-01, later session): the first version of this paragraph said the engine ran on the main thread. It does not. `createReusableCompiler()` in the package's `src/index.mjs` starts one Web Worker and keeps it for the whole session, so the gate-2 runs above were already in a worker, and "run it in a worker" is not a fix by itself. The package's worker (`src/worker-body.mjs`) also reports a crash as `String(error.stack || error)`, which is why the error name and message were lost on WebKit.

### Follow-up experiment (approved by Nico 2026-10-01; built the same day, iPad run pending)

Goal: find out whether the degradation goes away with a different way of hosting the engine, so the spike ends in "dead end" or "works with a known fix".

What was built (`engine.mjs`, `engine-worker.mjs`, a mode switch on the page):

1. The real error is recorded per failed pass: `errorName`, `errorHead` (first 300 characters of the message), `errorStack` (first 2,000 characters), next to the existing `error`.
2. Two independent switches, because the engine was already in a worker (see the correction above), so there are four modes, not three:

| Mode | Module | Worker |
| --- | --- | --- |
| `current` (the control; same hosting as the failed gate-2 run) | recompiled every compile | one for the session |
| `reuse-module` | compiled once on the page (`WebAssembly.compileStreaming`), posted to the worker, handed to every `createLilyPond()` through Emscripten's `instantiateWasm` hook | one for the session |
| `recycle-worker` | recompiled every compile | terminated and replaced every 25 compiles |
| `reuse-and-recycle` | compiled once | replaced every 25 compiles |

3. The mode is chosen before Load engine and is fixed for that page session. The results JSON carries `engineMode`, `reuseModule`, `recycleEvery`, `moduleCompileMs`, `spawns` (each worker start: which compile it preceded and how long it took) and, per row, `worker` and `compilesSoFar`. A new worker unpacks the runtime again; that time is inside the `ms` of the first pass after a recycle and is listed in `spawns`.

Desktop Chrome, 2026-10-01, build `20261001T215300`, Playwright-driven, http://localhost:5190, Run 25 twice per mode (50 renders, 80 compiles):

| Mode | Not matching native | Full render median | One pass median | Workers |
| --- | --- | --- | --- | --- |
| `current` | 0 of 50 | 969 ms | 554 ms | 1 |
| `reuse-module` | 0 of 50 | 921 ms | 513 ms | 1 |
| `recycle-worker` | 0 of 50 | 947 ms | 538 ms | 4 (about 110 ms each to start) |
| `reuse-and-recycle` | 0 of 50 | 891 ms | 515 ms | 4 |

Module reuse is real: over Load plus Run 25 the page requested `lilypond.wasm` 41 times in `current` and once in `reuse-module`. Not exercised in a browser: the crash-reporting path (no compile crashed on desktop; a deliberately runaway Scheme recursion is caught by Guile and exits 1 with a log). It is covered by `engine.test.mjs` and `render.test.mjs` only.

iPad, Home Screen app, online, 2026-10-01, same build (files in `ipad-results/`):

| Mode | File | Renders / compiles | Not matching native | Full render median | One pass median by round |
| --- | --- | --- | --- | --- | --- |
| `current` | `2026-10-01-home-screen-current.json` | 100 / 158 | 7 (rounds 3 and 4; first at compile 95) | 1,585 ms | 948, 971, 1,017, 1,004 ms |
| `reuse-module` | `2026-10-01-home-screen-reuse-module-200.json` | 200 / 320 | 0 | 1,128 ms | 629 to 639 ms |
| `reuse-and-recycle` | `2026-10-01-home-screen-reuse-and-recycle-200.json` | 200 / 320 | 0 | 1,199 ms | 654 to 691 ms |

- The crash is `RangeError: Maximum call stack size exceeded.` in all 7 failures, 22 frames of wasm function 5470 at the top of each stack.
- Compiling the module once is the fix; recycling the worker is not needed. `recycle-worker` alone was not run.
- An earlier `current` attempt was abandoned mid-soak and its rows were lost: the Home Screen app was closed before Copy results, and the stored results did not survive. Copy results before closing the app.
- Airplane Mode with the module compiled once: Home Screen app opened offline, `reuse-module`, Load engine then Run 25, 25 renders and 0 not matching native (Nico's report of the summary line; no JSON saved).
- Not run with the module compiled once: a Safari tab.

Still to do: `vercel remove lilypond-spike-site --yes` (Nico runs it). The write-up is in `docs/lilypond-on-device-feasibility.md`, "Spike results".
