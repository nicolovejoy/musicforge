# The chart library model

DRAFT, 2026-10-05. High-level summary. The full problem statement is `docs/superpowers/specs/2026-10-05-chart-reference-problem-statement.md`.

## Why

A setlist row has no single way to point at a chart. It carries a title, sometimes a catalog id, sometimes the location of a file in one person's Drive, and each feature reads those fields its own way. Every chart type we add makes this worse, and we want to add more: more ways in (MusicXML), more ways out.

## The model

MusicForge is a library system.

- **Chart**: a work, as one publisher issued it. Named `publisher/song-id`, for example `neonscribe/all-of-me`.
- **Version**: which printing. The hash of the chart's source.
- **Reference**: the name and version written down, like a call number on a slip. A setlist row is a slip. Shared; it says nothing about anyone's shelf.
- **Holding**: one person's copy: which store the bytes are in, what form, which version. Private.
- **Form**: what the bytes are: LilyPond score, BarStock score, PDF.
- **Store**: where holdings live. Today: hosted by MusicForge, or a person's own Drive.
- **Registry**: the union catalogue across everyone. Charts that exist, who publishes each, the latest version, where to get a copy. No bytes.

Each person is a library, each publisher is a press, and the charts MusicForge hosts are the public library everyone has a card to.

```mermaid
flowchart TB
  subgraph SHARED["Shared: the same for everyone"]
    USE["Setlist row, Groove Sync, bundle"]
    REF["Reference<br/>publisher/song-id and version"]
    REG["Registry<br/>charts that exist, their publisher,<br/>latest version, where to get one"]
    USE -->|carries| REF
    REF -.->|"not held: ask"| REG
  end

  IN["Ways in<br/>LilyPond file, BarStock text,<br/>PDF upload, MusicXML later"]

  subgraph MINE["Private: one person's"]
    HOLD["Holding<br/>my copy: which store,<br/>what form, which version"]
    PERS["My prefs, gig notes, history"]
  end

  STORES[("Stores<br/>hosted by MusicForge, my Drive")]
  OUT["Ways out<br/>viewer, bundle, book PDF"]

  REF -->|"resolve: do I hold it?"| HOLD
  IN -->|"import makes a holding"| HOLD
  PERS -.->|"keyed by"| REF
  HOLD -->|"bytes live in"| STORES
  HOLD -->|"form decides what is possible"| OUT
```

## Decided (Nico, 2026-10-05)

1. **One id space.** Every chart is `publisher/song-id`, catalog charts included.
2. **One source, many renderings.** A chart has one source form, chosen by its publisher. A PDF or print made from it is a rendering.
3. **Holdings stay with the person**, with a cache on each device. No index of anyone's shelf on our server.
4. **A kept rendering carries its render recipe.** A rendering is what you get by applying a render recipe to a chart. The recipe is the chart and version, the rendition (`ChartRendition`: key, octave, tempo, lyrics language, chart options), the reader's instrument and clef (`PersonalPresentation`), and the output type. `docs/data-model.md` already defines the first three as `render(chart source, ChartRendition, PersonalPresentation)`.
5. **One world, built in stages.** The catalog is the registry entries that have a hosted copy. Hosted charts first; entries for charts we do not host come later.

## Who sees what (proposal, not decided)

- **A shelf** is visible only to its owner.
- **A public chart** is browsable and searchable by every signed-in user, as the catalog is today. We host only what everyone may see.
- **Any other chart** is never listed or searchable. Its registry card (title, publisher, current version, never the music) can be read only by someone holding a reference to it, which means someone who was given a setlist or a bundle that names it. The card is reached by an unguessable key carried in the reference, not by the chart's name.
- **Only a publisher** writes cards under its own name.

Eric (email, 2026-10-05) expects his copyrighted charts to live only in a bundle he hands to a select few, visible only to them. That matches launch: a chart we do not host has no registry card at all. A card for such a chart is therefore the publisher's choice, and he need not opt in. Asked and unanswered: whether it is acceptable that a recipient who puts one of his charts in a shared setlist shows its title, and "Get this chart from neonscribe", to that band.

Ruled 2026-10-05: no opaque ids. Ids stay readable; when registry cards arrive the unguessable key is its own field on the reference.

## Build stages (draft)

1. **Rows and the resolver (Web).** A setlist row carries one reference. One resolver turns a reference into a holding or "not held". What each form can do is declared in one place. Existing rows keep working. This fixes the bug that started this: a setlist built by hand cannot export a bundle. **Built 2026-10-05 on `feat/chart-ref-stage-1`** (`ChartRef` in `types/chartRef.ts`, `Holding` and `resolveChart` in `utils/chartHolding.ts`, the capability table in `types/songFormat.ts`, `rowPointer` in `utils/chartRowPointer.ts`); the prod done-test is still to run.
2. **Catalog names (Backend + Web).** Every hosted chart gets its `publisher/song-id` name; old catalog ids stay valid as aliases. **Built 2026-10-08 on `feat/chart-ref-stage-2`** (`chart_ids.py`, `catalog/chart_ids.json`, `tools/seed_chart_ids.py`, `build_catalog.py --chart-ids`, `update-catalog.yml`, web `bundle.ts` / `bundleImport.ts` / `chartHolding.ts`).
3. **The other pointers (Web).** History, Groove Sync (#683), per-song prefs and gig notes use the same reference. **Groove Sync built 2026-10-11 on `feat/groove-sync-chart-ref`** (#683; design `docs/superpowers/specs/2026-10-11-groove-sync-chart-ref-design.md`): the session's song carries `chartId`, `version` and `userHeld`, every chart can be shared, each follower resolves the id on their own shelf through `resolveChart` and opens their own copy or is told "You don't have this chart" (`utils/grooveSyncFollowerLogic.ts`, `docs/GROOVE_SYNC.md` "Chart reference"). History, per-song prefs and gig notes are the rest of stage 3.
4. **Renderings.** A PDF made from a score carries its render recipe.
5. **Registry cards for charts we do not host.** Stale-copy detection (#681). Waits on the visibility answer above.
6. **A route to a copy.** In-app transfer between two people (#555).

**Where the map lives (ruled 2026-10-08).** `s3://musicforge-pdfs/chart_ids.json`, beside `catalog.db`, written only by `update-catalog.yml` (fetch → build with `--chart-ids`/`--write-chart-ids` → upload). `catalog/chart_ids.json` in this repo is the seed from `tools/seed_chart_ids.py` at Eric's pin and the no-S3 fallback for CI and local builds; it is refreshed from S3 by hand (`aws s3 cp s3://musicforge-pdfs/chart_ids.json catalog/chart_ids.json`) when a reviewer wants the current ids in git, never the other way round. Eric's stamp is the identity of his content; the map assigns the public name. He changes nothing and never touches the map; the one rule he keeps is that a stamp is permanent — a re-stamp reads as a new chart and orphans rows holding the old id.

Stages 1 and 2 are built. Stage 3 has its Groove Sync part built (#683); History, per-song prefs and gig notes on the reference are next.

## Stage 1 (built)

Start with a short design, then a task plan, then build by SDD. Web only.

Rulings to make first (recommendations will be brought):

1. What the reference and the holding are called in code.
2. How existing rows are read: title-only rows and catalog-id rows stay valid as legacy references through the one resolver; nothing is rewritten in Firestore in stage 1.
3. Opaque ids for non-public charts, yes or no. It changes how an id is minted on export, so it belongs before the first real bundle.

Ruled 2026-10-05: `ChartRef` and `Holding`; legacy rows read by a four-shape rule, nothing rewritten; ids stay readable (a card key becomes its own field in stage 5). See the stage 1 design.

Scope: one reference type on a setlist row; one resolver (reference plus the viewer's holdings gives held or not held); one web registry of what each form can do, replacing the scattered `drv:` checks (15 code lines using the `drv:` literal in 8 files, counted by `git grep` excluding tests and comment-only lines, plus about 30 sites making the same decision through `isUploadedPdfSong` / `isDriveLilypondSong` / `PdfMetadata.uploaded` / `driveLilypond`, at `ca999d38`; an earlier "30 sites in 12 files" could not be reproduced); every writer of rows goes through one function. The BarStock viewer's Add to Setlist (wrote a title-only row before stage 1) and Spin (skips Drive BarStock rows) are fixed as part of this, not separately.

Done when: a setlist built by hand from a Drive BarStock chart exports a `.musicforge.zip` on prod, imports on a second account, and a second import adds no duplicate chart.

Recorded 2026-10-07: since stage 1, a setlist whose title-only rows match the exporter's own Drive charts (likeliest: My Compositions) needs a publisher to export as a zip, and a successful export writes `mfChartId` / `mfSha256` onto those of them that have no chart id yet, best-effort; before stage 1 it exported as plain JSON with no publisher (see the stage 1 design, `docs/superpowers/specs/2026-10-05-chart-ref-stage-1-design.md`).
