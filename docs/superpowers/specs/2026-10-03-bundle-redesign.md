# Bundle redesign — a zip that carries charts, setlists and Eric's Core files

**Status:** APPROVED 2026-10-03 (Nico, in chat: the four questions below answered, "do what you can SDD tonight"). **Web + Backend.** Supersedes the scope of #561 and the band-owned import in #574. Carries out `docs/decisions.md` 2026-10-03 ("redesign what a bundle is and it needs to be able to carry his Core files").

## The four rulings (Nico, 2026-10-03 evening)

1. **Publisher slug is claimed by an account.** `publishers/{slug}` → `{ uid, displayName, claimedAt }`, first come first served, one Settings field. No verification of zips at import.
2. **Includes travel — but see "Includes" below for the simplification taken tonight**: the zip carries Eric's Core files verbatim and records his repo commit; the server supplies `Include/` at its own pin. Nico asked "can we simplify, or ask him to? schema for includes?" — that section is the answer, and it is the one call in this spec Nico has not seen.
3. **Revisions replace + reconcile** by the Edition + Overlay rule (`docs/edition-overlay-model.md`).
4. **Import surface: the setlist manager's one Import button**, now accepting `.musicforge.zip` as well as the JSON. No "Open with" handler.

## Ruled in the brainstorm (2026-10-03, Nico)

- A bundle **is a zip**. UI may say "zip"; code and docs keep "bundle" (`docs/superpowers/specs/2026-09-27-book-bundle-nomenclature.md`).
- Contents: **zero or more setlists** plus **charts** in any mix of BarStock, LilyPond and PDF. Only BarStock and LilyPond charts get transposition and Chart Options; PDFs are fixed pages.
- Import **unpacks** the charts into the recipient's MusicForge Drive folder as individual files, each one theirs like any uploaded chart. The zip is a transport container, not a storage unit.
- **Every chart carries its bytes**, including charts that also exist in the catalog. Import never consults the catalog.
- **Chart identity is `publisher/song-id`**, canonical per publisher: Eric publishes Eric's charts, Nico publishes his BarStock compositions. The **content hash is the version**.
- The **catalog stays** and serves the **public-domain starter set** (a `public` flag on catalog songs, reaffirmed 2026-10-03). Everything else reaches people only by zip and lives in their Drive.
- **Rendering is decoupled from the format.** At launch a recipient's LilyPond chart is compiled by the backend from the bytes in their Drive (the existing `ly_source` route, diskless: compile, return, keep nothing). In-browser compile (#668, `docs/lilypond-on-device-feasibility.md`) is a later second renderer for the same bytes; no format change.
- **App-to-app transfer is out of scope** here (#555). The format is designed so that route carries the same zip later.

## Includes — the simplification (my call, for Nico's review)

How Eric's repo is laid out (`lilypond-data`, surveyed tonight): 844 `Core/<Title> - Ly Core - <Key>.ly` song files; every one starts with `\include "../Include/lead-sheets.ily"` and most add one layout include (`refrainonly.ily` and friends). `Include/` is 106 files, 556 KB, and its files include each other by bare name. `Wrappers/` are per-key/instrument files that `\include "../Core/…"` — our backend generates those itself (`generate_wrapper_content` in `app.py`) and never needs Eric's.

So a Core file has exactly one external dependency: **his `Include/` directory at some commit**. Three ways to satisfy it:

- **(A) Server-supplied Include, taken tonight.** The zip carries Core files verbatim and `manifest.lilypond.includesCommit` (the `lilypond-data` commit the publisher built from). The backend already holds `Include/` at its submodule pin and already compiles a lone Core against it (`compile_ly_to_pdf`, the `ly_source` route: writes the Core into `Core/`, generates a wrapper, runs LilyPond). An imported Eric chart compiles with **no new backend concept**. If the zip's commit is newer than the server pin and a compile fails, the error says so; a prod deploy moves the pin. Cost: a chart from a future Eric repo can break until we redeploy — the same coupling the catalog has today, and Eric's workflow already pushes the pin on his merges.
- **(B) Zip carries `Include/`.** Fully self-contained; backend compiles in a per-request temp root with the zip's Include. New backend concept (per-request include roots), 556 KB per zip, and a stranger's includes are arbitrary LilyPond — no worse than a Core file, which is already arbitrary, but a larger surface. Not needed while Eric is the only LilyPond publisher. The format reserves `includes/<publisher>/` for it; a manifest may list it; the launch importer ignores it.
- **(C) Ask Eric to flatten.** No. The includes are his stylesheets and macros; flattening 844 songs makes every style change a mass edit. Nothing to ask him.

**Schema for includes:** none per chart. A LilyPond chart's includes are "the publisher's Include directory at `includesCommit`", resolved by the renderer, not listed in the manifest. That keeps the manifest flat and matches how his files are actually written (`../Include/…`, relative to `Core/`).

## The zip

```
<name>.musicforge.zip
  manifest.json
  setlists/<slug>.json              zero or more, interchange v3 (items carry `chartId`)
  charts/<publisher>/<song-id>.ly   LilyPond Core file, verbatim
  charts/<publisher>/<song-id>.barstock
  charts/<publisher>/<song-id>.pdf
  includes/<publisher>/…            reserved (option B above); not written or read at launch
```

`manifest.json`:

```json
{
  "format": "musicforge-bundle/2",
  "exportedAt": "2026-10-03T21:00:00Z",
  "exportedBy": { "publisher": "eric", "displayName": "Eric …" },
  "lilypond": { "includesCommit": "<lilypond-data commit>" },
  "charts": [
    { "id": "eric/all-of-me", "title": "All of Me", "format": "lilypond",
      "path": "charts/eric/all-of-me.ly", "sha256": "…" }
  ],
  "setlists": [ { "path": "setlists/standards-book.json", "title": "Standards Book" } ]
}
```

- `format` is the Drive-held `StoredFormat`: `barstock`, `pdf-upload`, and new `lilypond` (`driveTypes.ts`). `standard`/`custom` from `format_registry.py` both become `lilypond` once the bytes are Drive-held — the distinction only ever meant "whose repo".
- Paths are the only place a chart's bytes are named; `id` is identity, `sha256` is version. Paths are derived from the id, never chosen freely: `charts/<publisher>/<song-id>.<ext>`, with the publisher as a real directory level. Id grammar (as built): publisher `[a-z0-9][a-z0-9-]{0,31}`, song-id `[a-z0-9][a-z0-9._-]{0,63}`, lowercase — the cap keeps `mfChartId` inside Drive's 124-byte appProperty limit. Slugs fold diacritics to ASCII (`Águas de Março` → `aguas-de-marco`).
- Setlist items reference charts by `id` (`eric/all-of-me`), never by Drive file id or zip path. Catalog items keep `songID` as today; a zip can mix both.
- A zip with no `setlists/` is valid. A zip whose setlist references an `id` not in `charts/` is valid: the item imports in the "missing chart" state.

## Identity on the recipient's side

- Each Drive-held chart carries `publisher/song-id` and `sha256` in its stored metadata (the Drive `appProperties` the storage layer already writes format and title into). The `drv:<fileId>` song id on setlist items stays as the *pointer* to the holder's copy; the canonical id is what the pointer is resolved *through*.
- Import plan, pure, per manifest chart: **same id + same hash held** → skip, resolve setlist items to the existing copy. **Same id + different hash** → revision (question 3). **Not held** → save bytes as a new Drive file, write metadata. Setlist `id` references are then rewritten to the recipient's `drv:` ids — the same rewrite `utils/bundle.ts` does today, keyed by canonical id instead of exporter file id.
- Groove Sync and history key on canonical id for Drive-held charts (follower resolves it in their own Drive; "you don't have this chart" if not). That rework is a follow-up issue, not this spec; here we only make sure the id is stored so it can be.
- Publishers: `publishers/{slug}` → `{ uid, displayName, claimedAt }` (question 1). Settings gets a "Publisher name" field; export writes the user's slug onto charts they authored (BarStock drafts, uploads) and preserves the original publisher on charts they re-share.

## Eric's Core bundle

Eric produces one zip from his repo: his `.ly` songs under `charts/eric/`, his shared includes under `includes/eric/`, and a setlist per book. That is the non-public-domain route (launch step four). The build-side tool is a script in `tools/` run against a checkout of his repo, dry-run by default like `seed_staging_barstock.py`; it needs nothing from Eric but the checkout.

The render path for an imported `.ly` chart: the web app reads the Core file from the user's Drive and posts it to a new backend route `POST /api/v2/render/lilypond` with `{ ly_source, key, clef, octave_offset, instrument }`; the backend writes it under a request-scoped name, generates the wrapper exactly as `compile_ly_to_pdf` does (which today hardcodes "Standard Key" — the route passes the rendition through, the same parameters `/api/v2/generate` takes for catalog songs), runs LilyPond against its own `Include/`, returns the PDF bytes, deletes the temp files. Nothing is written to S3 or Firestore, no `publishedSongs` doc. Transposition, clef and octave work because the wrapper carries them, same as catalog songs. The viewer for a Drive-held `lilypond` chart is `PDFViewer` fed by that route, with Chart Options enabled (key/clef/octave) and PDF-only aspects off.

## Scope of the build (three lanes, in order)

1. **Format + pure logic** (Web, no UI): manifest v2, zip layout, publisher-aware paths, `lilypond` StoredFormat, import planner with the three identity outcomes (skip / revise / add), exporter. Rewrite of `utils/bundle.ts` / `bundleZip.ts` / `setlistInterchange.ts` v2; tests first.
2. **Backend render route** (Backend): `POST /api/v2/render/lilypond`, diskless, rendition parameters through to the wrapper; tested with one real Eric Core file from the pinned `lilypond-data`.
3. **UI + Eric's zip tool** (Web + tools): the setlist manager's Import button takes zips; export from a setlist (owner) and "export charts" from the chart list; Drive-held `lilypond` charts open in `PDFViewer` via lane 2; `tools/build_eric_bundle.py` (dry-run by default); `publishers` collection + rules + Settings field.

Smoke, named device + account per the usual rule, lands in the PR bodies: primary exports Eric's zip from a repo checkout, the device-path smoke account imports it on the preview host, a LilyPond chart from it opens and transposes, a setlist from it lists with every item resolved.

## Out of scope, named so they are not picked up by mistake

- In-browser compile (#668). App-to-app transfer and verified publishers (#555). Removing the catalog (not ruled; the catalog stays for the starter set). Groove Sync keyed on canonical id (follow-up issue). Any iOS work.

## What this changes in the record

- #561 is rewritten to this spec; #574 is closed as superseded once lane 3 opens; #577's logic is the starting point for lane 1, not kept as is.
- Un-archives the "chart is the unit, per-owner title uniqueness" idea from `docs/archive.md` with the owner made explicit as the publisher; the "song identity = title string" line in CLAUDE.md becomes "canonical id = publisher/song-id for Drive-held charts, catalog songID for catalog songs".
- `docs/decisions.md` gets the rulings above once Nico approves this spec.
