# Octave model — Placement + Offset

How the rendered octave is decided across browse, setlists, history, and Groove
Sync, on web. (Written for web and iOS; the iOS app was retired 2026-11-12.) Status: proposed 2026-06-17, pending Eric review. Refines the
per-key-map idea in #170 into something simpler and client-side.

> Generalized 2026-06-18: this Placement + Offset split is the octave instance of the
> **Edition + Overlay** model in [`edition-overlay-model.md`](edition-overlay-model.md)
> — Placement = the Edition's octave aspect; Offset = an Overlay override. Octave
> ships first and proves the pattern.

## Grammar

```
Octave (rendered) = Placement(song, key, voice) + Offset(scope)
```

Two terms, two owners:

- **Placement** — the book's natural staff placement. A pure function of the song,
  key, and voice. Eric owns it; immutable.
- **Offset** — the user's deliberate ± nudge from Placement (today's `octaveOffset`
  field). Changes only on an explicit nudge; the user owns it.

The two project givens are exactly these two properties: books never change ⇒
Placement is stable; objects/setlists stay put ⇒ Offset moves only on user action.

## Vocabulary

- **Placement** — book's natural octave for a (song, key, voice).
- **Anchor** — a key where Eric authored an INSTRUMENT wrapper: the default
  wrapper, a Standard Key preset, or an Alternate Key preset. A fixed point of
  the plain-key Placement curve. A singer-key preset (e.g. "Ella Fitzgerald
  Key") is never an anchor on this curve — tapping its preset button renders
  that wrapper verbatim (a different code path), but a plain piano-key tap
  must land on the instrument's staff register, not a vocalist's tessitura
  (#259). Singer presets anchor only their own voice's preset, never the
  plain-key curve.
- **Offset** — the user's nudge from Placement. The existing `octaveOffset` field.
- **Scope** — where an Offset is stored (per setlist item; optional per-song seed).
- **Standard key** — the anchor Eric designates as the song's default placement.

## Placement at keys Eric didn't author

- At an **anchor** → that wrapper's octave, verbatim.
- Between anchors → **nearest-pitch** transpose from the nearest anchor (minimal
  motion). Anchored to fixed points, so it is **path-independent**: C→D→E equals
  C→E.

This is the "go to the closest" rule, pinned so octaves stay predictable.

## Dimensions of octave change

Each change touches exactly one term:

- **Transpose (key)** → moves Placement (nearest-pitch). Offset rides along. No leaps.
- **Voice / preset** → moves Placement (a different anchor). Offset → 0? (open Q1).
- **User nudge** → the only thing that moves Offset (±1).
- **Context switch** (browse ↔ setlist ↔ history ↔ Groove Sync) → moves neither.
  Read-only.
- **Book revision** → would move Placement, never Offset. (Given: doesn't happen.)

## Scope of Offset — three models

- **A — Absolute.** Store the resolved octave; no Placement/Offset split. ≈ today.
  Can't do nearest-pitch, can't track the book. Rejected.
- **B — Per-song.** One Offset per song, applied in every key and setlist. Expresses
  taste, but a shared value fights "setlists stay put" unless items snapshot it.
- **C — Per-setlist-item.** Offset is local to the placement; each item opens at pure
  Placement and a local nudge stays with that item only. Satisfies "stays put" by
  construction; composes with nearest-pitch.

**Chosen: C, with an optional per-song seed** — a new setlist item seeds its Offset
from a per-song default, then freezes. "Remembers my taste" + "setlists stay put."

## Books ↔ setlists

A **book** is the Placement curve for its songs (anchors + nearest-pitch fill). A
**setlist from a book** is a list of references: `(song, key, voice, Offset)`.
Placement is recomputed from the immutable book, never copied — so a setlist can't
drift, and book→setlist needs no reconciliation. The only owned data is each item's
Offset. Promoting an Offset into the book is Eric authoring, not a sync.

## Open questions for Eric

1. On a voice/preset change, does Offset reset to 0 (you picked a hand-placed point)
   or ride along? (We lean reset.)
2. Per-song seed worth it, or start strict-C (every item at pure Placement, no global
   memory)?

## Givens

- Eric's book definitions are consistent, predictable, immutable.
- Objects and setlists stay put — octave never changes from side effects elsewhere.
