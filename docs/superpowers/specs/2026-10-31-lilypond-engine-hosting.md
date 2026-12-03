# LilyPond engine hosting: design and plan

**Web.** 2026-10-31. Item 1 of #834 ("Engine hosting"), first half: host the engine ourselves with the WebAssembly module compiled once, behind a text-in, bytes-out worker protocol. Follows `docs/lilypond-on-device-feasibility.md` and the spike harness in `tools/spike/lilypond-wasm/`. Nothing here is wired into the app's UI or render path.

## What changed since the spike

Upstream fixed the bug the spike found, the day after it was found. `@sightread/lilypond-wasm` 0.2.0 (published 2026-10-02, tag `v0.2.0`, commit `c6f21637ef7e`) adds `loadWasm()` and a `wasmModule` option to `compile()`, and its own worker compiles the module once and passes it to every engine instance through Emscripten's `instantiateWasm` hook. That is the same change the spike made by patching one line into 0.1.2's `runtime.mjs`.

The engine binaries did not change. `dist/lilypond.wasm`, `dist/runtime.data.bin` and `dist/lilypond.mjs` have the same SHA-256 in every release from 0.1.0 to 0.2.0, so the bytes that passed gate 1 (25 of 25 renders pixel-identical to native Cairo) and gate 2 (320 compiles on the iPad, 0 failures, with the module compiled once) are the bytes 0.2.0 ships:

- `lilypond.wasm` `f267b453…5965137`, 15,266,329 bytes
- `runtime.data.bin` `2c823124…dd81117`, 15,914,502 bytes
- `lilypond.mjs` `3fe115d7…ec5388`, 189,241 bytes

Two consequences. There is no patch to a GPL file to carry: we use upstream's `src/runtime.mjs` unmodified. And the upstream report is no longer a bug report; the draft is a field report that confirms the fix on real iPad hardware and adds data to upstream issue #1 (below).

## Build route: vendor the pinned artifacts, do not rebuild yet

**Chosen:** serve upstream's published files unmodified, pinned by SHA-256 and by the npm tarball's integrity hash, assembled by a script from the npm registry (`frontend/scripts/lilypond-engine/fetch-engine.mjs`, pins in `frontend/engine/lilypond/engine-pin.json`). The binaries are not committed (about 31 MB).

**Rebuilding from source is ruled out for now**, for four reasons, none of which is "it takes too long":

1. Nothing needs it. The fix is in the JavaScript, not the binary, and it is upstream.
2. A rebuild cannot be checked against the published binary. Upstream's `build/build.sh` takes whatever `emcc` is on `PATH` (no version pin), the wasm carries no `producers` section that records one, and the data pack is copied from a native Homebrew LilyPond 2.26.0 install at packaging time. Our rebuild would be a different binary, not a verified copy, so it would need gates 1 and 2 again on its own.
3. The toolchain is not on the laptop (no `emcc`, `meson`, `ninja`, `cmake`, `autoconf` or `bun`; no container runtime). Upstream reports about 40 minutes on an M1 once installed. Not attempted.
4. The supply-chain concern the research raised ("rebuild from the script, not ship a binary from a one-star package") is narrower than it looked. The wasm's 72 imports are file-system syscalls into Emscripten's in-memory filesystem, clocks, `exit`, heap growth and libffi trampolines into the wasm function table. There is no `emscripten_run_script` or other JavaScript-eval import, so Scheme in a chart cannot reach the page, the network or the origin's storage. The JavaScript that does run with the origin's privileges is `lilypond.mjs` (Emscripten glue, 189 KB, no `eval` or `new Function`) and `runtime.mjs` (9.5 KB), both pinned and readable.

**When a rebuild becomes necessary** (lowering the 256 MB initial memory, a `wasm-opt` pass for WebKit's worker stack, a LilyPond or Guile bump): build in a container with a pinned `emsdk` version, record the `emcc` version in the manifest, and run gates 1 and 2 against the new hashes. Trimming the data pack does not need Emscripten: `runtime.data.bin` is a gzip of a JSON manifest plus file bytes (`build/package-runtime.mjs` upstream), so a trimmed pack is a Node-only repack of the same files minus unused Guile modules.

## Where the files are served from

**Same origin, versioned and immutable:** `/engine/lilypond/<build>/`, where `<build>` is upstream's version plus our worker's revision (`0.2.0-mf1`). Layout:

- `worker.mjs`, `worker-logic.mjs`, `COPYING`: ours, GPL-3.0-or-later
- `src/runtime.mjs`: upstream, unmodified (it finds the engine at `../dist/`). `src/dist-files.mjs`: upstream, with the `lilypond.wasm` line set to the optimized file's hash and size (build `0.2.0-mf2`)
- `dist/lilypond.mjs`, `dist/runtime.data.bin`: upstream engine, unmodified. `dist/lilypond.wasm`: upstream, passed through binaryen's `wasm-opt` at fetch time (build `0.2.0-mf2`, `optimize` in `engine-pin.json`: version, flags and the expected output hash; Safari 27.2 overflowed its worker stack in a few huge functions, and coalescing locals shrinks their frames; the engraved PDFs are unchanged)
- `LICENSE`, `licenses/`, `build/sources.json`: upstream license texts and pinned source list
- `index.html`: the source-offer page; `manifest.json`: every file with its SHA-256 and size

Why same origin rather than a separate bucket or host: a `Worker` script must be same-origin with the page, so a separate origin would still need a same-origin bootstrap worker importing cross-origin modules over CORS, plus CORS on the bucket, a CSP entry and a second TLS handshake on first load. It would buy independent versioning, not isolation: the code would still run in our origin's worker. If isolation is ever wanted, the route is a cross-origin iframe on its own host that owns the worker and relays messages; nothing in the protocol below would change.

**Size on the wire.** 30.1 MiB on disk across 21 files. The wasm compresses to 3.49 MB with brotli (4.88 MB gzip), measured 2026-10-31; `runtime.data.bin` is already gzip and does not shrink, so a first use moves about 19.6 MB with brotli. The data pack is the part worth trimming.

**Service worker.** The app's Workbox precache matches `**/*.{js,css,html,mjs,wasm}` up to 6 MiB per file. `lilypond.wasm` (14.56 MiB) and `runtime.data.bin` (15.18 MiB) both exceed it, and precaching 31 MB for every visitor would be wrong anyway. This slice adds `engine/**` to `globIgnores` so a local build with the engine assembled never precaches it. The next slice adds a Workbox `runtimeCaching` rule: `CacheFirst` for `/engine/lilypond/`, its own cache name, 200 responses only, old builds expired. CacheFirst is safe because every path is versioned. The rule must cover the JavaScript too (`worker.mjs`, `runtime.mjs`, `lilypond.mjs`): a module import can only be served offline by the service worker. The spike showed a dedicated worker's fetches do go through the service worker on WebKit, in the Home Screen app. The page-start include is our own file, copied from `lilypond/` at the repo root, so `engine-pin.json` pins it by SHA-256 and `fetch-engine.mjs` refuses a mismatch: an edit to it must bump `build`, which keeps the premise that every path is versioned. A 404 under `/engine/lilypond/` carries the immutable header too, so a client asking for a build absent from the deployment may cache that 404; Phase 2's fallback to the server compile covers it.

**Vercel.** Two `vercel.json` entries come with the deploy step: `Cache-Control: public, max-age=31536000, immutable` on `/engine/lilypond/(.*)`, and a rule that keeps `/engine/` out of the `/:path*` → `/index.html` fallback, so a missing engine file is a 404 rather than the app shell with status 200. Until then the worker's size check catches that case: it refuses a file whose size differs from the pin and quotes its first bytes (tested with an HTML page).

**Deploy step (not in this slice).** `scripts/vercel-build.mjs` runs `fetch-engine.mjs` before `vite build`. It downloads about 20 MB from the npm registry per build unless Vercel's build cache keeps `node_modules/.cache/lilypond-engine/`; the mirror below is the fallback source. Wire it when the engine first has a caller, not before: until then it is 31 MB per deploy for nothing.

## Worker protocol

The app never imports engine code. It starts `new Worker('/engine/lilypond/<build>/worker.mjs', { type: 'module' })` and exchanges these messages (`frontend/engine/lilypond/worker.mjs`, typed on the app side in `frontend/src/engine/lilypond/lilypondEngineLogic.ts`):

- Request `{ type: 'load', id }`. Reply `{ type: 'result', id, ok: true, ms, engine: { build, protocol, lilypond }, timings, bytes }`. The worker fetches both binaries, checks each against the pinned SHA-256 and size in upstream's `dist-files.mjs`, compiles the module once and unpacks the data once. The client checks `protocol`.
- Request `{ type: 'compile', id, source, files?, filename?, includePaths?, includeSettings? }`: the wrapper text plus include files as `{ relativePath: string | Uint8Array }`. Output is always PDF. Reply `{ type: 'result', id, ok: true, ms, pdf, files, logs }`, where `files` holds whatever else the score wrote, such as the page-start sidecar `score.pagestarts`. Output buffers are transferred, not copied.
- Any failure: `{ type: 'result', id, ok: false, ms, error: { kind, name, message, logs, exitCode?, stack? } }`. `kind` is `load` (missing or corrupt engine file), `compile` (LilyPond exited non-zero or wrote no PDF), `crash` (the engine threw: a trap or a stack overflow; name, message and stack kept apart because WebKit's stack omits the message), or `protocol` (malformed request).

The client (`lilypondEngineClient.ts`) adds three of its own: `timeout` (60 s per compile, 5 min for the load), `worker` (the worker failed to start or died) and `disposed`. It runs one request at a time. A `crash`, `timeout` or `worker` failure retires the worker and the next compile starts a fresh one; a `compile` failure is the score's fault and keeps it. A failed load is retried by the next request.

## Licensing

- Everything under `/engine/lilypond/<build>/` is the engine module and is GPL-3.0-or-later (fonts and libraries under their own terms, listed in upstream's `licenses/THIRD-PARTY-NOTICES.txt`). Our two worker files carry SPDX headers and `COPYING` (the GPL text); they are served unminified, so the served file is its own source.
- The app's code (`frontend/src/engine/lilypond/`) is not part of the module. It never imports from `frontend/engine/`, and the engine is never bundled by Vite: it is fetched separately at run time and driven only by the messages above. That is the configuration the research named as closest to the FSF's description of separate programs. No legal opinion was sought.
- **Source offer.** `index.html` in the served directory (generated from `frontend/engine/lilypond/source-offer.html`) names the upstream repository at the exact commit, the npm tarball with its integrity hash, and each of the 16 source archives with its SHA-256. **Owed before any user gets the engine:** a mirror we control. GPLv3 section 6(d) lets the source sit on a different server but leaves us responsible for keeping it available while we serve the object code, and today the page points at upstream's GitHub, npm and the archives' own hosts (ftp.gnu.org, SourceForge, GitLab). Mirror the tarball, the 16 archives and the PCRE2 archive GLib's build fetches into a bucket we own, and point the page there.

## What this slice built

- `frontend/engine/lilypond/`: `worker.mjs`, `worker-logic.mjs` (+ `worker-logic.test.mjs`), `COPYING`, `engine-pin.json`, `source-offer.html`.
- `frontend/src/engine/lilypond/`: `lilypondEngineLogic.ts` and `lilypondEngineClient.ts`, unit tested with a fake worker (one load and one worker across 320 compiles; serial order; crash, timeout and dead-worker recycling; load retry; bad input refused before posting). Not referenced by any component.
- `frontend/scripts/lilypond-engine/fetch-engine.mjs`: assembles the served directory into `frontend/public/engine/` (gitignored).
- `frontend/scripts/lilypond-engine/soak.mjs`: N sequential compiles of the 25 spike charts' first passes through the client in headless Edge, one page session; each PDF must start with `%PDF-`, carry the page-start sidecar and land within 2% of the native Cairo size in `baseline.json`. Reads chart sources from the lilypond-data checkout, read-only.

**Results, laptop (Apple M5 Pro), headless Edge 155, 2026-10-31:** 320 compiles, 0 failures, 0 outside 2% of native; median 422 ms per compile, p95 621 ms, max 924 ms; medians per round of 25 ran 434 down to 416 ms, flat. Engine load 141 ms from a warm local server (fetch and verify 52 ms, module compile 5 ms, unpack 84 ms). `lilypond.wasm` was requested once for the whole session. A second session of 1,000 compiles: 0 failures, 0 outside 2% of native, median 430 ms, p95 619 ms, max 900 ms; medians per round of 25 stayed between 416 and 464 ms with no trend; one worker, one engine load, `lilypond.wasm` requested once.

## Left for later

1. **Runtime caching** (the Workbox rule above) and the **deploy step** with the `vercel.json` entries, in one slice, when the engine gets its first caller.
2. **Source mirror** in a bucket we own; the source-offer page points there. Before any user gets the engine.
3. **WebKit gates.** Nothing in this slice ran on WebKit. Upstream issue #1 (2026-10-25) reports that in Playwright's WebKit on macOS a compile fails inside a Worker even for a one-note score, with the same `convert_assignment` recursion under `scm_memoize_expression` that the spike's iPad crashes showed, and works on the main thread; its stack probe reached 512 wasm frames in a WebKit worker against 6,655 on WebKit's main thread and about 10,500 in Chrome. The spike's iPad runs compiled in a worker without that failure (320 compiles with the module compiled once), so real iPadOS and Playwright's WebKit may differ, but a Safari tab on the oldest iPad in use is now the first gate, before the 1,000-compile iPad soak. If it fails, the options are a main-thread fallback (blocks the page while compiling), a `wasm-opt` pass to shrink frames (needs our own rebuild), or the server route.
4. **Data-pack trimming** (about 20 MB over the wire today; the research estimated 9 to 12 MB): repack `runtime.data.bin` without the Guile modules a compile never loads. Needs a list of what a compile opens (the research saw 81 of 344 module files) and a check of Guile's bytecode timestamp rule after a repack.
5. **Client port of the wrapper generation** (`render_lilypond.py`, `wrapper_presets.py`), **the pass loop** mirroring `app.py`'s fallback, and **crop measurement** with pdf.js: item 2 of #834.
6. **Fallback** to the server render route where the engine cannot load (Lockdown Mode turns WebAssembly off; iPadOS under 16.4 has no `DecompressionStream`): item 4 of #834.
7. **Upstream report.** A draft field report exists outside the repo. Nico decides whether and where it goes (a new issue, or a comment on issue #1).
