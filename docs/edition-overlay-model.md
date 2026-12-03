# Edition + Overlay — the chart rendering model

Status: describes the Firestore-era model; superseded in direction by `docs/user-held-data.md` (2026-09-09).

**What holds today (2026-11-20, Nico; `docs/decisions.md`).** The reconcile described
below was never built: `frontend/src/utils/overlayReconcile.ts` is imported only by its
own test. It is also no longer needed for readers. Since 2026-09-17 a setlist belongs to
one person and only the owner changes its items (`canWriteItem: isOwner` in
`SetlistViewer.tsx`); a reader who wants changes makes a copy, and a copy is a new
setlist of their own with no book binding, so a revision of the original never reaches
it. No rule is needed for a reader's changes surviving a revision, because a reader has
none. The words Edition (what the publisher authored) and Overlay (what the owner
changed on an item) still describe how a chart is drawn. The sections from "The
staleness rule" to "Per-override decision" are kept as design history. Not covered
here: what a re-projection of a book does with settings its own owner put on an item.

How a user's personal chart changes survive Eric updating a book. Status: proposed
2026-06-18, pending Eric review. Generalizes the Placement + Offset split in
[`octave-model.md`](octave-model.md) from octave alone to every aspect of a chart
rendition. Supersedes the data-model half of the archived book-export design (see `docs/archive.md`).

## Vocabulary

- **Edition** — Eric's authored chart for a song: key, octave, lyrics language, chord
  set. Read-only; flows one way from his repo. A book is an ordered list of Editions.
  (This is `octave-model.md`'s *Placement*, widened from octave to every aspect.)
- **Overlay** — the user's personal layer sitting on top of the Edition: a sparse set
  of per-**aspect** **overrides**, each stored as a *delta* (`octave +1`,
  `language = French`), never a resolved absolute.
- **ChartOverlay** — the type that holds a song's Overlay (the rename of today's
  `ChartRendition`; see "What this does to ChartRendition" below).
- **Resolved chart** — what the user sees = Edition with the surviving Overlay
  applied, computed live.
- **basis** — the Edition values an override was made against (the staleness input).
- **reconcile** — the keep/drop sweep run when an Edition is revised.

> **Slogan:** Eric prints the Edition; you pencil in your Overlay. A new printing
> keeps your marks — unless he reprinted the very thing you marked.

## Setlist vs book

A book is a setlist of a particular kind (ruled 2026-09-27, `docs/decisions.md`; this
section used to call them different objects).

- **Setlist** — an ordered list of charts inside MusicForge for navigating songs; a
  Firestore doc; owned by one person, who edits it freely.
- **Book** — a published setlist, with editions and attribution: its owner issues it as
  a whole, readers cannot edit it, and a revision reaches everyone who holds it. The
  source of truth currently lives outside MusicForge (Eric's repo); that is a fact about
  today, not part of the definition. "Book" never names a file type: the file a book
  travels in is a **bundle**, and the single-file print export is a **book PDF**.

A book **projects into a setlist** for in-app navigation. Readers of that setlist
cannot change it; a reader who wants their own key or octave on a chart copies the
setlist, and the copy no longer follows the book.

## The intention (as proposed in June 2026; superseded, see the note at the top)

Books flow **one way**: Eric's repo → MusicForge, read-only. We do not edit books in
the app. The proposal was that when a user opens a book *as a setlist* and changes a
chart — octave, language, chord set — that change would **stick to that song** even
after Eric revises the book, *unless* Eric changed the very thing the user overrode.

## Two layers, never baked together

```
Resolved chart = Edition, with the surviving Overlay applied, computed live.
```

Octave is no longer special — it is the first instance of the pattern every personal
override follows. Overlays are keyed by **songID** so they stay glued to a song across
reorderings and renames.

## The staleness rule

An override survives an Edition revision **iff Eric didn't touch what it depends on.**

- **Eric changed the song's key** → the key is the *root* aspect (octave, voicing,
  chords are all authored relative to it). The whole Edition re-derives, so the
  **entire** Overlay for that song is dropped.
- **Eric changed some other single aspect** (chords, language) → **only that aspect's**
  override is dropped. Everything he didn't touch stays and keeps tracking him.
- **Octave is the exception**: it's a *relative* delta, not an absolute selection, so a
  re-authored octave just moves the base the delta sits on — the user's nudge **rides
  along** on top of the new octave. Octave therefore depends on **key only**; the only
  thing that ever clears an octave nudge is a key change. (Final decision, #190
  2026-06-18: one rule — "an octave nudge is relative; only a key change clears it" —
  matching Eric's preset/voice answer.)

Generalized: **key is a dependency of every override** — it's the root, so changing it
re-derives the whole Edition and clears the entire Overlay (that is why a key change
wipes everything, including a language override). Beyond key, an **absolute** aspect
also depends on **its own authored value** (the chords override on the authored chords,
the language override on the authored language); a **relative** aspect (octave) does
not — it tracks the new base. An override survives iff none of its dependencies — key
included — changed. "Key wipes all" is not a special case; it falls out of key being the
universal dependency.

### The mechanism: each override remembers its basis

When the user sets an override we record the Edition values it was made against (its
**basis**) — at minimum the **key**, plus the Edition value of each dependency. On an
Edition revision, **reconcile**:

1. Recompute Eric's fresh Edition for the song (resolved via songID).
2. Compare each override's basis to the fresh Edition on its dependencies.
3. Any dependency changed → drop the override (revert to Edition).
4. Else → keep it, and refresh its basis to the fresh Edition.

"Depends on" becomes a value comparison against a stored snapshot — no guessing about
intent.

### Pure function

The decision is pure and testable (the `*Logic.ts` extract-and-test pattern):

```
reconcile(basis, freshEdition, overlay) -> survivingOverlay
```

Cases to lock in tests: key-change-wipes-all, aspect-change-wipes-one,
untouched-survives, unmodeled-aspect-ignored.

### Graceful degradation

Aspects we don't model yet (language, chord set) simply aren't in the basis until they
exist; the same machinery picks them up when they do. Octave ships first and proves
the pattern.

## What this does to ChartRendition

`ChartRendition` today is one stored bundle on SetlistItem and HistoryEntry that
conflates three things this model separates:

- **Edition** — authored values; move *out* of the item, resolved from the catalog by
  songID, read-only.
- **Overlay** — owned per-aspect overrides; stay on the item. `octaveOffset` is
  *already* a delta, so the type is half-shaped for this.
- **Resolved chart** — Edition + Overlay; computed, not stored.

So `ChartRendition` is renamed to **`ChartOverlay`** and narrows to the owned override
layer. Two consequences:

- **`concertKey` becomes delta-shaped** — present only when the user transposed off
  the Edition's key (the one real migration; today it's stored absolute).
- **Setlist vs history fork, made explicit.** A **setlist item** stores a live Overlay
  and tracks the Edition (Eric's updates flow in). A **history entry** is a frozen log
  row — it stores a frozen **Resolved chart** so a later book revision can't rewrite
  what you saw. The single shipped type quietly served both; this model splits them,
  which is the safeguard that stops a revision from mutating history.

## Data flow

```mermaid
flowchart TD
    subgraph eric["Eric's repo (authoritative, read-only)"]
        wrappers["Book wrappers<br/>(per song: key, octave,<br/>language, chords)"]
    end
    subgraph app["MusicForge"]
        edition["Edition<br/>resolved by songID"]
        ov["ChartOverlay<br/>per-aspect overrides + basis<br/>(keyed by songID)"]
        render["Resolved chart"]
    end
    user(["User change<br/>octave / language / chords"])

    wrappers -->|"one-way projection"| edition
    edition --> render
    ov -->|"applied on top"| render
    user -->|"records delta + basis"| ov

    wrappers -.->|"Eric revises (new Edition)"| recon{{"reconcile:<br/>for each override"}}
    recon -->|"key changed?"| dropAll["drop the WHOLE Overlay<br/>for that song"]
    recon -->|"this aspect changed?"| dropOne["drop THIS override"]
    recon -->|"neither"| keep["keep + refresh basis"]
    dropAll --> ov
    dropOne --> ov
    keep --> ov
```

## Per-override decision

```mermaid
flowchart TD
    start(["Edition revised<br/>→ examine one override"]) --> k{"Eric changed<br/>the song's key?"}
    k -->|yes| drop["Drop override<br/>(revert to Edition)"]
    k -->|no| a{"Eric changed<br/>this aspect?"}
    a -->|yes| drop
    a -->|no| keep["Keep override<br/>refresh basis to new Edition"]
```

## Relation to octave-model.md

- **Edition** = `octave-model.md`'s Placement (anchors + nearest-pitch fill), widened
  to carry language and chord set alongside octave.
- **Overlay override** = `octave-model.md`'s Offset, widened to any aspect, each with
  a basis.
- Eric's answers on [#190](https://github.com/nicolovejoy/musicforge/issues/190):
  the offset is stored **per setlist item**, and a voice/preset change that keeps the
  key **carries the offset over**.
- "Reset all settings to default" (Eric's ask) = clear a song's Overlay → render the
  pure Edition. Same mechanism, free. Tracked as its own issue.

## Re-author-octave behavior — final: rides along

When Eric re-authors a song's **octave** (key unchanged), the user's octave nudge
**rides along** on top of his new octave — it is a relative delta, and the only thing
that ever clears it is a key change. Final decision, #190 2026-06-18 (Nico): one rule,
no special case for re-authoring, matching Eric's preset/voice answer. This is also
what the app already does — the Offset is derived (`prevOctave − Placement(prevKey)`),
so there is no stored octave basis to go stale. (Absolute aspects — language, chords —
still drop when Eric re-authors that aspect; only octave rides along.)

## Scope (what this is not)

- No editing books in the app. No sync of personal changes back to Eric's repo. An
  override has no representation in a wrapper; promoting one into the book would be
  Eric authoring, not a sync.
- Books are strictly a one-way projection. If Eric removes a song from a book, its
  Overlay is simply orphaned (harmless; may be garbage-collected later).
