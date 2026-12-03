# Chart references: problem statement

DRAFT, 2026-10-05. Nico. Problem and three model rulings; no design.

## The problem

MusicForge takes charts in several forms (LilyPond score, BarStock score, PDF), holds them in several places (our catalog, a person's Drive), and puts them out in several ways (viewer, setlist, Groove Sync, bundle, book PDF). Nothing in the model says how one thing points at a chart. Each feature reads its own mix of fields.

Down the road we want many input formats (MusicXML, for instance) and many output formats, and a way to add one without touching every feature. That needs three things kept apart: the format a chart arrives in, the form we hold it in, and the format it leaves in.

A setlist row today carries three overlapping pointers: a title, a `songID` that is either a catalog id or a `drv:` file id in one person's Drive, and a `chartId` written only by bundle import. Which one counts depends on which are filled in. The web code decides that at 15 code lines that use the `drv:` literal, in 8 files (`git grep`, excluding tests and comment-only lines), and at about 30 more that make the same decision through format guards (counted at `ca999d38`; an earlier figure of 30 places in 12 files could not be reproduced). Each new chart type has added branches.

One field is answering three questions:

1. **Which chart is this?** The same answer for everyone.
2. **Where is my copy?** A different answer per person.
3. **What form is my copy in?** This decides what can be done with it.

The other pointers have the same shape with fewer cases. History entries, per-song prefs and gig notes store a title plus an optional `songID` and fall back to the title. Groove Sync sends the title alone.

## What it costs

- A setlist built by hand cannot export a bundle (found on prod 2026-10-05). The BarStock viewer adds rows by title only; export looked only for rows with a `drv:` id (and rows naming a chart nobody holds).
- A `drv:` id puts one person's file location in a document other people read, against the 2026-09-17 ruling that rows point at a chart id and content hash resolved to each person's own copy.
- The same chart is about to have two identities: a catalog id, and `neonscribe/...` from Eric's bundle.
- A title-only row resolves to the first chart with that title, so it can open a different chart than the one that was added.

## The model: a library

Working vocabulary, not final names.

- **Chart**: a work, as one publisher issued it. Named `publisher/song-id` (one id space, catalog charts included; ruled 2026-10-05).
- **Version**: which printing. Today, the content hash.
- **Reference**: the name and version written down somewhere, like a call number on a slip. Shared, and it says nothing about anyone's shelf. A setlist row is a slip.
- **Holding**: one person's copy of a chart. It records which store the bytes are in, what form they are in and which version. Private.
- **Form**: what the bytes are: LilyPond score, BarStock score, PDF.
- **Store**: a place holdings live. Today: hosted by MusicForge, or my Drive.
- **Registry**: the card catalogue. Charts that exist, who publishes each, the latest version, where to get a copy. No bytes.

Opening a row: read the slip, look on my shelf for a holding, and if there is none, ask the card catalogue.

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

Three things must each be extensible: **forms** (with their importers and exporters), **stores**, and **distribution** (how a chart gets from its publisher to a holder). The reference is the one fixed thing in the middle.

## What a solution must do

- **A shared reference and a private holding, as two objects.** The reference names a chart and a version and never stores a location. The holding carries the personal details. Nothing shared ever contains a holding.
- **One resolver joins them.** Given a reference and the viewer's holdings: held, where, in what form, at which version; or not held, and what the registry says about getting it.
- **Capabilities belong to the form, in one place.** Adding a form, an importer or an exporter is one entry, not a branch in every feature. `format_registry.py` is the backend precedent.
- **Every writer makes references the same way**, and every pointer uses them: setlist rows first, then history, Groove Sync, per-song prefs and gig notes.
- **The registry is part of the design.** "Not held" is where a chart's publisher, latest version and route to a copy must come from. `publishers/{slug}` (live 2026-10-04) is its first row.
- **Existing rows keep working** through a stated migration or alias rule.

## Unchanged

Edition + Overlay, bytes with the user and pointers with us, the bundle format.

## Out of scope for the first build

The mechanism for in-app chart transfer between two people (#555). The registry concept is in scope above.

## Ruled (Nico, 2026-10-05)

1. **One source, many renderings.** Each chart has one source form, chosen by its publisher, and the version is the hash of that source. Anything made from it (a PDF, a transposed print) is a rendering. A rendering kept as a file carries its **render recipe**: the chart and version, the rendition, the reader's instrument and clef, and the output type. A scan with no score behind it is a chart whose source form is PDF.
2. **The list of my holdings stays with me, plus a cache on each device.** Each file carries its own tag; the device remembers what it last saw. No index on our server. Sharing that cache across one account's devices is a later conversation, alongside the same question for history; start simple.
3. **One world as the model, built in stages.** Every chart has a registry entry, and the catalog is the entries with a hosted copy. Hosted charts come first, since the catalog already is that data. Registry entries for user-published charts come later and are opt-in.

## Open questions, for the design

1. What names do the reference and the holding get in code?
2. How do existing catalog ids and title-only rows map to `publisher/song-id`, and when?
3. Where is a kept rendering's render recipe stored? Proposal: inside the PDF, with a copy on the holding's tag.

Questions 1 and 2 were ruled 2026-10-05 in `docs/superpowers/specs/2026-10-05-chart-ref-stage-1-design.md`. Question 3 belongs to stage 4.
