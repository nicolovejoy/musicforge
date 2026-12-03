# Key, Octave, and Clef

Eric's working model (confirmed 2026-04-29 in person): **key, octave, and clef are independent dimensions** of how a chart is rendered. The user can change any of them without affecting the others.

This doc captures the contract for LilyPond-rendered charts. BarStock is covered briefly at the bottom.

## Key (`whatKey`)

- **What it controls:** the concert key the chart is transposed to.
- **Sourced from:** the user's choice in the chart-options modal, or `params.whatKey` on a setlist item, or the song's default key from the wrapper.
- **Out of the Customizer system.** `whatKey` is part of the existing MusicForge UI — it is not declared in the per-Core Customizer block. It combines key + octave plus/minus.
- **No transposition implied by clef.** Choosing a non-treble clef does not change concert pitch.

## Octave

> Refined 2026-06-17 by the **Placement + Offset** model — see `octave-model.md` (review #190). Placement supersedes the static per-song `whatkey_octave` with per-key nearest-pitch from Eric's authored anchors; Offset is the user nudge described below.

- **Two stacked offsets.** The effective octave is `whatkey_octave + octave_offset`:
  - `whatkey_octave` is **per-song**, auto-extracted from each Core's static wrapper at catalog build time (`extract_whatkey_octave` in `build_catalog.py`). It encodes the natural octave of the melody (e.g. `c'` vs `c`). This is silent and not user-facing.
  - `octave_offset` is the **user's** ±1/±2 nudge from the modal.
- **Backend applies both.** `app.py` adds `whatkey_octave` to the user's `octave_offset` for treble-clef standard songs before rendering.
- **Persisted:** user octave nudge lives on the setlist item via the existing `octaveOffset` field.

## Clef (`whatClef`)

- **Default is treble, universally.** Songs do not advertise their own clef — anything non-treble is a user override.
- **Allowed values:** any standard LilyPond clef, optionally suffixed with an octave displacement. The full set:
  - **G clefs:** `treble`, `G`, `G2`, `violin`, `french`, `GG`, `tenorG`
  - **C clefs:** `soprano`, `mezzosoprano`, `alto`, `C`, `tenor`, `baritone`, `varC`, `altovarC`, `tenorvarC`, `baritonevarC`
  - **F clefs:** `varbaritone`, `baritonevarF`, `F`, `bass`, `subbass`
  - **Octave displacement** (notational only — does not change concert pitch):
    `_15` (−2 oct), `_8` (−1 oct), `^8` (+1 oct), `^15` (+2 oct)
  - References: <https://lilypond.org/doc/v2.24/Documentation/notation/clef-styles>, <https://lilypond.org/doc/v2.25/Documentation/notation/displaying-pitches>
- **Hidden in the modal by default.** Most users don't need to think about clef. Composers (and other power users) opt in via Settings → Notation → "Show clef option in chart modal."
- **User default clef** lives at `userProfile.defaultClef` (Firestore). When set to anything other than `treble`, every chart the user opens dispatches `whatClef` to the backend, regardless of whether the modal is visible.
- **Per-chart override** is persisted on the **setlist item** via `params.whatClef` (consistent with how `params.whatKey` works). It does not write back to the user's profile.
- **Not implied by clef.** A non-treble clef is purely visual; concert pitch is unchanged.

## Wrapper variants ("Alto Voice Book", etc.)

Eric's repo currently ships per-book wrapper variants (Standard, Alto Voice, Bass for Standard). Under the new model these are conceptually **redundant** — the user picks any clef directly in the modal — but they remain as packaged presets for now.

**Future work** (Eric, 2026-04-29): the alto-voice book and similar are really setlists with per-song settings baked in. They should eventually be ingested as MusicForge setlists with full per-item config. Tracked separately.

## BarStock

BarStock has **no concept of octave or clef.** Only key applies.

- The chart-options modal for a BarStock song shows the key control (and any Customizer toggles/choices Eric ships in BarStock sources, when that lands), but never the clef picker or octave nudger.
- BarStock chart content carries its own `Key:` header (the source of truth for that song).

## Open / TBD

These were deferred from the 2026-04-29 conversation:

- **Concert pitch / transposing instruments.** Eric confirmed clef never implies a transposition. But the broader question of how concert key interacts with transposing instrument selection (Bb, Eb) under the new chart-options system is still open.
- **Surfacing.** Whether to expose key/octave/clef in one screen vs. keeping the existing "transpose" UX with a separate clef control is not yet decided. (An old "Phase 4" rolled the modal to iOS; the iOS app is retired, so that phase is dropped.)

## Where this lives in code

- Profile fields: `frontend/src/types/userProfile.ts` — `defaultClef`, `showClefInModal`
- Profile setters: `frontend/src/services/userProfileService.ts` — `setDefaultClef`, `setShowClefInModal` (sparse-delete on default values)
- Modal: `frontend/src/components/ChartOptionsModal.tsx` (renders `WhatClefPicker` only when `showClefInModal === true`)
- Picker: `frontend/src/components/WhatClefPicker.tsx` + `whatClefLogic.ts`
- Setlist param wiring: `frontend/src/hooks/songViewerReducer.ts` (`PERSIST_SETLIST_KEY` carries optional `whatClef`)
- Settings UI: `frontend/src/App.tsx` — `NotationSettingsSection`
- Backend: `app.py` — `WHATCLEF_RE` validation + override in `generate_wrapper_content`
