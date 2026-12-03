# Setlist Interchange Format

`.musicforge.json` files are the portable format for sharing setlists between MusicForge clients (web, CLI tools).

## Schema

```json
{
  "format": "musicforge-setlist",
  "version": 1,
  "name": "Friday Night Gig",
  "group": "Manine",
  "exportedAt": "2026-03-06T20:00:00.000Z",
  "songs": [...]
}
```

- `format` — always `"musicforge-setlist"`
- `version` — `1` (setlist only) or `2` (setlist plus Drive-held chart entries; see **Bundles** below). Both import.
- `name` — setlist name (required)
- `group` — band/group name (optional, for matching on import)
- `exportedAt` — ISO 8601 timestamp
- `songs` — array of song entries and set breaks

## Song Entries

Each song is an object. All fields except `title` are optional.

```json
{
  "title": "Autumn Leaves",
  "key": "Gm",
  "octave": -1,
  "notes": "Slow intro",
  "language": "french",
  "params": { "useAlternateChords": true, "whatClef": "alto" },
  "tempoBPM": 160,
  "tempoIndication": "Medium Swing"
}
```

### Field reference

| Field | Type | Description |
|-------|------|-------------|
| `title` | string | Song title (must match catalog). Required. |
| `songID` | string | Stable catalog song id (#88) — best-effort. Present when the setlist item was stamped at add-time; absent for pre-rollout items and unstamped charts. Join on it when present, fall back to title. |
| `key` | string | Concert key in ASCII notation: `Bb`, `F#`, `Ebm`. Not Unicode. |
| `octave` | number | Octave offset (-2 to +2). Omit if 0. |
| `notes` | string | Free-text performance notes. |
| `language` | string | Lyrics language: `"english"`, `"french"`, `"portuguese"`. |
| `params` | object | LilyPond variant params (see below). |
| `tempoBPM` | number | Effective tempo for this setlist copy: the per-item override when set, else the exporter's per-song metronome setting, else the song's catalog default. Consumers (e.g. split-recording) read it as the target BPM. Absent only when no tempo is known. |
| `tempoIndication` | string | Tempo style label (e.g. "Bossa Nova"). |
| `chart` | object | **Version 2 only.** The user-held chart whose bytes travel in the surrounding bundle zip. Present only on a `drv:` song. See **Bundles**. |

### Set breaks

```json
{ "break": true }
```

Renders as a visual divider between sets.

## Params Object

The `params` field carries LilyPond wrapper variables that select a specific variant of a song. Keys use the same names as LilyPond wrapper variables.

**Boolean params** — stored as `true` in JSON (not LilyPond's `##t`):

- Chord style (mutually exclusive): `useSimpleChords`, `useAlternateChords`, `useBillEvansChords`, `useFirehouseChords`, `useNOJamChords`, `useNicoChords`, `useDFBChords`, `useGilEvansChords`
- Singer voice: `femaleSinger`, `maleSinger`
- Lyrics gender: `objectGenderMale`, `objectGenderFemale`
- Other: `showLyrics`, `withPianoAndBass`, `useDFBVersion`, `noIntro`, `petulaLyrics`, `printNoteNames`
- Chart layout: `noManualBreaks`, `noManualPageBreaks`, `noSectionBreaks`. These are one setting in three keys, written and cleared together. Spacious (the default) has none of them set to `true`. Compact has `noManualBreaks` and `noManualPageBreaks` set to `true`. Extra compact has all three set to `true`. A reader that finds none of the keys has no choice recorded. Otherwise `noSectionBreaks` true is Extra compact, else `noManualBreaks` or `noManualPageBreaks` true is Compact, else Spacious. They apply to LilyPond scores only.

A boolean param may be `false`, and export and import keep it. An explicit `false` means "off on this chart whatever the person's preference", so it travels with the item: for the layout, three `false` keys are an explicit Spacious, and `"hideLyrics": false` is an explicit Show. A name that is absent means the reader's own preference applies. A person's Layout and Hide lyrics preferences are never exported.

**String params:**

- `instrument` — e.g. `"Peggy Lee Key"`
- `whatClef` — e.g. `"alto"`, `"treble_8"`
- `whatKey`, `bassKey`, `whatVerseKey`, `refrainKeyOverride` — LilyPond key notation
- `Title`, `TempoName`, `TempoBPM` — override wrappers

Note: `whatKey` and `lyricsLanguage` are promoted to top-level `key` and `language` in the interchange format. They do not appear inside `params` in the JSON file. The `params` object only carries additional variant parameters.

## Key Notation

The interchange format uses **ASCII key names** for readability in text editors:

```
C  C#  Db  D  Eb  E  F  F#  Gb  G  Ab  A  Bb  B
```

Minor keys append `m`: `Gm`, `Ebm`, `F#m`.

This differs from:
- **API keys** used internally: `bf`, `fs`, `efm` (lowercase, `f`=flat, `s`=sharp)
- **LilyPond keys** used in wrappers: `bes`, `fis`, `ees` (with optional octave marks `,` `'`)
- **Unicode display**: `B♭`, `F♯` (used in UI only)

## Examples

Minimal setlist:

```json
{
  "format": "musicforge-setlist",
  "version": 1,
  "name": "Jazz Standards",
  "exportedAt": "2026-03-06T20:00:00.000Z",
  "songs": [
    { "title": "All the Things You Are" },
    { "title": "Autumn Leaves", "key": "Gm" },
    { "break": true },
    { "title": "Blue Bossa", "key": "Cm", "tempoBPM": 140 }
  ]
}
```

With variant params:

```json
{
  "title": "Agua de Beber",
  "key": "Ab",
  "language": "portuguese",
  "params": { "femaleSinger": true, "useAlternateChords": true }
}
```


## Bundles (`.musicforge.zip`, version 2)

A catalog song needs nothing but its `songID`: both sides resolve it from the
same catalog. A **user-held** chart does not — the bytes live in their holder's
own Google Drive and our server never sees them (*bytes live with the user,
pointers live with us*, `docs/decisions.md` 2026-09-17). A **bundle** is how
those bytes travel: a zip carrying the interchange JSON and one file per
user-held chart.

### Layout

```
setlist.musicforge.json      the interchange JSON, version 2
charts/<drive file id>.pdf   one per pdf-upload chart
charts/<drive file id>.chart one per barstock chart (plain text)
```

The file name is `<slugged setlist name>.musicforge.zip`. A setlist with no
user-held charts still exports as a plain version 1 `.musicforge.json` — there
is nothing to bundle.

### The `chart` entry

```json
{
  "title": "My Tune",
  "songID": "drv:1AbCdEf",
  "chart": {
    "file": "charts/1AbCdEf.pdf",
    "sha256": "48e532a798de9cc5507e73a7381544b9bd5051bb9d61baf792f784418d628b19",
    "title": "My Tune",
    "format": "pdf-upload"
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `file` | string | Path inside the zip. Exactly one plain file directly under `charts/` — no nesting, no `..`, no leading slash, no backslash. A `chart` naming anything else is ignored and its item imports as missing. |
| `sha256` | string | Hex sha256 of exactly the bytes at `file`. Written lowercase; compared case-insensitively. |
| `title` | string | The chart's title as its exporter filed it. |
| `format` | string | `"barstock"` or `"pdf-upload"`. |

### The hash rule

`sha256` is over the bytes in the zip, nothing else — not the JSON, not the
Drive metadata. It exists so an import can tell "I already have this chart"
from "this is a different chart with the same name":

- **Same hash** as a chart the importer already holds → reuse that chart, save
  nothing. Re-importing the same bundle twice creates no duplicates.
- **Same title, different hash** → saved as a new chart under a suffixed title
  (`My Tune (2)`). Never an overwrite.
- Hashing every chart the importer holds would mean downloading their whole
  Drive folder, so only their **title-matching** charts are hashed. A chart
  they filed under a different name is saved again rather than reused.

The hash is also *checked*, at both ends. The export refuses to write a bundle
whose manifest does not describe the bytes going into it, and the import can
recompute every chart's hash over the bytes that actually arrived
(`verifyBundleHashes`). Without that, `sha256` would be an unverified claim by
whoever built the zip.

### Reading an untrusted bundle

A bundle arrives by hand from someone we know nothing about, so the reader is
bounded before it inflates anything: 128 MB compressed, 512 entries, 32 MB per
chart, 256 MB inflated in total. Entries that are not plain files under
`charts/` are dropped rather than returned.

A **version 2 JSON imported on its own** — unzipped out of a bundle and handed
to the plain `.musicforge.json` import — is refused. Its `drv:` ids belong to
the exporter's Drive and the bytes only exist inside the zip, so importing it
alone would write a setlist of pointers nobody can resolve. Version 1 files are
unaffected.

### Import

Every share is a **copy with a new id**. The importer saves each chart into
their own Drive folder and rewrites the setlist's `drv:` ids to their new
copies. An id that could not be resolved — a version 1 file, a chart the
exporter did not hold, a zip missing bytes it advertised — is left in place,
and that item renders as "Get this chart from <owner>" rather than as a blank
row. A partial failure keeps whatever was already saved; the import reports
which items were skipped.

## Usage

### Web
- **Export**: Setlist viewer > Export button. Downloads a `.musicforge.zip`
  bundle when the setlist points at charts held in the exporter's own Drive,
  otherwise the plain `.musicforge.json`. Bundle export is owner-only.
- **Import**: Setlist list > Import button (file picker). Accepts `.zip` and
  `.json`.

### CLI
- `json_to_tex.py` converts interchange files to LaTeX for printed setlists (planned)

## Backward Compatibility

- **Version 1 files** import unchanged; version 2 adds only the optional `chart` entry
- **Unknown `chart` shape**: a malformed chart entry is ignored rather than failing the import; the item lands as a missing chart
- **String shorthand**: `"Autumn Leaves - Gm"` is accepted on import (pre-v1 format) but never exported
- **Legacy params array**: `"params": ["useAlternateChords", "noIntro"]` (string array) is accepted on import and converted to `{ useAlternateChords: true, noIntro: true }`
- Songs without a `key` field use the catalog default key
