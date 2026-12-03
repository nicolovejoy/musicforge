# Architecture: Songs, Metadata, and Data Model

Status: describes the Firestore-era model; superseded in direction by `docs/user-held-data.md` (2026-09-09).

## Song Formats

Four formats defined in `format_registry.py`:

- **standard** — LilyPond lead sheets from Eric's `neonscribe/lilypond-lead-sheets` repo. 760+ songs. Rebuilt on every push via `build_catalog.py`. Synced to Firestore on backend startup.
- **custom** — User-authored LilyPond `.ly` files in `custom-charts/`. Same wrapper system as standard. Source backed up to S3, restored on startup via `restore_custom_sources()`.
- **barstock** — MusicForge's plain-text chord chart format. Authored in SongForge, rendered in-browser. Transposition is instant (client-side). See `docs/song-formats.md` for syntax.
- **pdf-upload** — Static PDF upload (not yet implemented). No transposition.

## Data Model

### Firestore is the single runtime source of truth

All songs are served from the `publishedSongs` Firestore collection. `catalog.db` is a build artifact that gets synced to Firestore on backend startup via `sync_catalog_to_firestore()` (hash-checked, skipped if unchanged).

### publishedSongs document schema

```
publishedSongs/{id}
  title: string
  workTitle: string | null          # title as the composer/header gave it, pre-disambiguation; display-only, never a key
  titleQualifier: string | null     # disambiguating suffix builder appended to `title`, e.g. "Bass Line"; null when none
  format: 'standard' | 'custom' | 'barstock' | 'pdf-upload'
  ownerId: string | null           # Firebase UID; null for catalog-synced
  syncedFrom: 'catalog.db' | null  # non-null = catalog-synced, immutable via PATCH
  defaultKey: string               # LilyPond format ('c', 'ef', 'a')
  composer: string | null
  tempoBpm: number | null           # 20-400
  tempoStyle: string | null         # e.g. "Medium Swing" (LilyPond songs only)
  tempoSource: string | null        # e.g. "Billie Holiday 1937"
  tempoNoteValue: number | null     # 4 = quarter note
  timeSignature: string | null      # e.g. "4/4", "3/4"
  chartContent: string | null       # raw barstock chart text (barstock format only)
  audiences: string[]               # ['public']
  coreFiles: string[]
  coreModified: string              # ISO 8601
  updatedAt: timestamp
```

### Catalog API

`GET /api/v2/catalog` reads from Firestore `publishedSongs` and returns `SongSummary[]`. For barstock songs, includes `chart_content` so the frontend can render without a second request.

## Metadata Architecture

### Two kinds of metadata

**Structural** — baked into the song content, affects rendering:
- **Key**: determines what chords are written in. For barstock, the `Key:` header in `chartContent` is the source of truth. Firestore `defaultKey` mirrors it. Changing it requires rewriting every chord symbol — only done through SongForge.
- For LilyPond, key is embedded in the `.ly` source. Not editable through the app.

**Performance** — used by the metronome and display, doesn't affect content:
- **Tempo (BPM)**: the chart header `Tempo:` line is the author's value. Songwriter publish copies it to the Firestore `tempoBpm`; a Drive-held chart's summary reads it straight from the header. A tempo change made in a viewer is a rendition attribute on the setlist item, never a chart edit (decisions.md 2026-10-13, #723).
- **Time signature**: same pattern — the header `Time:` line is the author's value, copied to Firestore `timeSignature` on publish, read from the header for a Drive-held chart; a viewer change is a rendition attribute, never a chart edit.

### PATCH endpoint

`PATCH /api/v2/songwriter/metadata` updates performance metadata on a published song. Owner-only, requires Firebase auth.

Editable fields: `tempo_bpm`, `time_signature`. Does not touch `chartContent`. Since #723 no web client calls this route.

### Where each component reads metadata

| Component | Key | Tempo | Time sig |
|-----------|-----|-------|----------|
| Barstock viewer (rendering) | `chart.key` from parsed chartContent | n/a | n/a |
| Barstock viewer (metronome) | n/a | Firestore `tempoBpm` prop | Firestore `timeSignature` prop |
| Barstock viewer (transposition) | `chart.key` as fromKey | n/a | n/a |
| PDF viewer (metronome) | n/a | `PdfMetadata.tempoBpm` from catalog | `PdfMetadata.timeSignature` from catalog |
| Setlist items | `rendition.concertKey` (legacy: `params.whatKey`) | `rendition.tempoBpm` (legacy: `params.tempoBpm`) — Phase 2 dual-write | `rendition.timeSignature` (legacy: `params.timeSignature`) — Phase 2 dual-write |
| History entries | `chartRendition.concertKey` (legacy: flat `concertKey`) | `chartRendition.tempoBpm` (legacy: flat `tempoBpm`) — Phase 3 dual-write | `chartRendition.timeSignature` (legacy: flat `timeSignature`) — Phase 3 dual-write |

### Metronome BPM resolution (highest priority first)

1. Per-song user override (`metronomeSettings[songTitle].bpm` in Firestore user profile)
2. Firestore `tempoBpm` (catalog value)
3. Default 120 BPM

Same hierarchy for time signature (default 4/4).

### Key format conversions

Keys pass through three formats:

| Format | Example | Where used |
|--------|---------|------------|
| LilyPond | `ef`, `bf`, `cs`, `a` | Firestore storage, catalog API, backend |
| Display (ASCII) | `Eb`, `Bb`, `C#`, `Am` | Chart headers, chartParser output, transposition |
| Display (Unicode) | `E♭`, `B♭`, `C♯`, `Am` | UI rendering via `formatKey()` |

Conversion functions:
- `display_to_lily()` (`transpose_chart.py`) — Display → LilyPond
- `lily_to_display()` (`transpose_chart.py`) — LilyPond → Display
- `lilyToChartKey()` (`chartRendering.tsx`) — LilyPond → Display (ASCII)
- `formatKey()` (`catalog.ts`) — Any format → Unicode display. Handles minor suffix.

Note: Firestore stores `defaultKey` in LilyPond format but cannot distinguish major from minor (both `C` major and `C` minor map to `'c'`). The minor/major distinction is preserved only in the barstock chart `Key:` header (e.g., `Key: C minor` → parsed as `Cm`).

### Legacy tempo drift

A hosted chart whose `tempoBpm` was set by the pre-#723 inline edit may disagree with its header text until the owner's next Songwriter publish, which replaces it with the header's value.

## Setlists

Defined in `setlists/{id}` with items array. Each item stores:
- `songTitle`, `position`, `notes`, `isSetBreak`
- `rendition: ChartRendition` — canonical recipe (key, octave, tempo, time sig, lyrics language, options). Phase 2 dual-writes alongside legacy fields.
- Legacy (still written for back-compat with older clients): `octaveOffset`, `params.whatKey`, `params.tempoBpm`, `params.timeSignature`, `params.lyricsLanguage`, `params.barstockPrefs`, chart-option keys.

Setlist items store tempo and time signature as performance-context overrides since Phase 2 (`7c89f33`, 2026-05-07). Catalog inline edits no longer leak into setlists that captured their own value.

See `docs/INTERCHANGE_FORMAT.md` for the `.musicforge.json` import/export format.

## History

Last 100 viewed songs, stored in localStorage. Each entry captures `id` (UUID), `songTitle`, `concertKey`, `instrumentId`, `octaveOffset`, `timestamp`, `tempoBpm`, `timeSignature`, `lyricsLanguage`, and `chartRendition` (Phase 3 dual-write, `586c31e` 2026-05-09). `chartRendition` carries the full recipe at view time (including chart options); open-from-history prefers it over the flat fields so re-rendered charts match what was viewed.

See `docs/HISTORY.md` for the full spec.
