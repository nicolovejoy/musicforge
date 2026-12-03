# Chart library model, stage 1: rows and the resolver (design)

2026-10-05. Web only. Implements stage 1 of `docs/chart-library-model.md`; the problem is in `docs/superpowers/specs/2026-10-05-chart-reference-problem-statement.md`. Rulings below are Nico's, 2026-10-05.

## Goal

A setlist row carries one reference. One resolver turns a reference plus the viewer's holdings into "held" or "not held". What each kind of holding can do is declared in one table. Every writer of rows builds the row's pointer fields through one function. Existing rows keep working and nothing in Firestore is rewritten.

Done when: a setlist built by hand from a Drive BarStock chart exports a `.musicforge.zip` on prod, imports on a second account, and a second import adds no duplicate chart.

## Rulings

1. **Names.** The reference is `ChartRef`; the holding is `Holding`. `ChartRef` replaces `ResolvableRef` (`utils/catalogResolve.ts`), `Holding` replaces `HeldChart` (`utils/bundle.ts`). The form is `ChartForm = 'lilypond' | 'barstock' | 'pdf'`; the store is `'hosted' | 'drive'`. The Firestore row field stays `chartId`. `chartId` means the canonical `publisher/song-id` and nothing else: the TypeScript field `StoredDraft.chartId` (a Drive file id) is renamed, with any persisted key left as it is, and the unused `ChartRendition.chartId` is removed.
2. **Legacy rows.** Nothing is rewritten. A row is read into a `ChartRef` by the first shape that matches:
   1. `chartId` present: canonical. Resolved by chart id on the viewer's shelf, then by the row's `songID` if it names something the viewer has. Never falls back to the title.
   2. `songID` is a catalog id: a hosted chart, matched by id.
   3. `songID` starts `drv:`: matched against the viewer's own Drive charts by file id. No match means not held (never a title fallback, never "cacheable").
   4. Title only: the first exact title match in the viewer's merged catalog, as today.
3. **Ids stay readable.** No opaque ids. When registry cards arrive (stage 5) the unguessable card key is its own field on the reference. Stage 1 does not touch id minting.
4. **Drive rows keep `drv:`.** A new row for a Drive chart writes `songID: drv:<file id>` as today, plus `chartId` when the holding already has one. Ids are still minted at export. Minting at chart creation is stage 2.
5. **Uploaded PDF rows** stay unopenable from a setlist in stage 1. That is one cell in the capability table. (Reversed 2026-10-10, #708: an uploaded PDF goes into a setlist from its viewer and opens from the row, read from the holder's own Drive. Three cells: `opensFromSetlist`, `addToSetlistFromViewer`, `spin`.)

## Shape

- **`ChartRef`** (shared): a discriminated union over the four shapes above, each carrying the title. Built from a row by one function; no other code reads `songID`/`chartId` off a row to decide what it is.
- **`Holding`** (private, derived on the device): store, form, title, `chartId?`, `version?` (the sha256), and what is needed to open it (the merged-catalog entry; the Drive file id for a Drive holding). Hosted catalog songs and the viewer's Drive charts are both holdings. The merged catalog (`useCatalog`) is the shelf; if a Drive entry in it does not carry its `chartId`/`sha256` today, the merge adds them.
- **Resolver**: `resolveChart(ref, shelf)` returns `{ held: true, holding }` or `{ held: false, publisher? }`. It absorbs `resolveCatalogEntry`, `isMissingHeldChart` and `chartPublisher`; those names remain only as thin wrappers if removing them would bloat the diff.
- **Capabilities**: one table keyed by store and form (`hosted:lilypond`, `hosted:barstock`, `drive:lilypond`, `drive:barstock`, `drive:pdf`), living with `types/songFormat.ts` (which has no production callers today). Columns are the decisions the code makes now: how it opens (generate route, BarStock viewer, render route, Drive blob), opens from a setlist, Spin, prefetch, Groove Sync share, Add to Setlist from the viewer, bytes go in a bundle, counts for What's New, telemetry. Every `drv:` literal check and every `isUploadedPdfSong` / `isDriveLilypondSong` / `PdfMetadata.uploaded` / `driveLilypond` gate that is a capability decision reads this table instead. Parsing a file id out of a `drv:` id lives in one helper.
- **Row writer**: one function turns a holding (or merged-catalog entry) into the row's pointer fields `{ songTitle, songID?, chartId? }`. `AddSetlistItemInput` gains `chartId`. Callers: PDF viewer, BarStock viewer, search inside a setlist, My Compositions, Copy, JSON import, bundle import.

## Behaviour changes (everything else is identical)

- BarStock viewer Add to Setlist writes the chart's `songID` (and `chartId` when known). The test that pins `songID: null` is rewritten.
- Copy setlist keeps `chartId`.
- Spin inside a setlist includes Drive BarStock rows.
- Export decides "zip or JSON" and collects charts through the resolver, so a legacy title-only row that resolves to one of the viewer's Drive charts is exported with its bytes. Existing hand-built setlists start exporting without being rebuilt.
- A `drv:` row that is not on this device's shelf is "not held" everywhere, including prefetch (today it is queued and marked error).

A consequence of that export change, recorded 2026-10-07: a setlist whose title-only rows match the exporter's own Drive charts now needs a publisher to export, because each row resolves to its Drive holding and the zip carries that holding's bytes, and a successful export writes `mfChartId` / `mfSha256` onto those of them that have no chart id yet, best-effort, through `setChartIdentity`. The likeliest case is My Compositions. Before stage 1 that setlist exported as plain JSON with no publisher.

## Not in stage 1

History, Groove Sync payload, per-song prefs and gig notes (stage 3). A device cache of holdings. A version field on the row and stale-copy detection (#681, stage 5). Any change to minting, the bundle format, Firestore rules or data. Backend. iOS.

## Testing

Pure logic in `*Logic.ts`-style files with vitest, components thin. The resolver, the row reader, the capability table and the row writer each get table-driven unit tests covering all four legacy shapes against all five holding kinds. An integration test with `InMemoryChartStore` covers the done-test path: add a Drive BarStock chart to a setlist from the viewer, export a zip, import it into a second store, import again, assert one chart. Gates: `npm test`, `tsc -b`, `npm run lint`, `npm run build`, all run from `frontend/`.
