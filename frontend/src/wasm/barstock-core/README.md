# barstock-core

The canonical BarStock chart engine. One Rust implementation of chart parsing +
model (and, later, transpose / key normalization / placement), compiled to every
target — WASM (web) and a wheel via pyo3
(backend). Rendering stays in each consumer.

## Why it exists

MusicForge carried three hand-written BarStock parsers — TypeScript in the web
frontend, `ChartParser.swift` in the (since retired) iOS app, and a Python one in the backend. Three
implementations of one format drift: a chart that parses one way in the browser
parses another way on the iPad, and the bugs only surface as a rendering
difference between two devices in the same room. This crate is the single
implementation the web frontend and the backend bind to instead. MusicForge umbrella issue
#30 tracks the migration.

The format itself is specified in [`docs/song-formats.md`](docs/song-formats.md).

## Status

- **M1 — done.** `parse_chart()` at structural parity with the TypeScript
  reference parser.
- **M2 — done, live.** wasm-bindgen → web. The frontend parses via WASM, with
  the TypeScript parser retained as a fallback.
- **M3 — planned.** pyo3 → backend wheel.
- **M4 — dropped.** It was the iOS binding; the iOS app was retired 2026-11-12.
- **M5 — planned.** transpose.

Each binding cuts over after a corpus diff against the parser it replaces.

## Consuming it

Pinned git tag, no registries. Cargo and pip both take git
dependencies natively, so a tag is enough to pin both bindings to one
engine version — and one tag cuts all the bindings, so they cannot
silently sit on different versions.

```toml
[dependencies]
barstock-core = { git = "https://github.com/nicolovejoy/barstock-core", tag = "v0.1.0" }
```

Registry publishing (crates.io, npm, PyPI) waits until M3 and M5 stop
moving the API. Adding registries later does not move the repo.

## Develop

```
cargo test
cargo fmt
cargo clippy -- -D warnings
cargo build --target wasm32-unknown-unknown --features wasm
```

## Layout

- `src/ast.rs` — canonical AST types (the single source of truth for the model).
- `src/parser.rs` — `parse_chart`, `parse_slot`, header/section/inheritance logic.
- `src/lib.rs` — public API + unit tests.
- `src/wasm.rs` — the wasm-bindgen surface, behind the `wasm` feature.
- `src/bin/barstock_parse.rs` — dev CLI; reads a chart on stdin, writes JSON.
- `fixtures/` + `tests/corpus.rs` — conformance charts and the parity contract.

Fixtures are governed by a binding rule — see
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE).
