# Chart viewer toolbar and Chart Viewing Options rework — design

Date: 2026-11-02. Ruled by Nico from three mocks (Option A chosen; mocks at https://claude.ai/artifact/8BsN91x1zb5CYYdy29T11x). Platform: **Web** only. The backend needs no change (see "Keep low melodies").

## Intent

The chart viewer's toolbar and the Settings sheet "Chart Viewing Options" have grown by accretion: a per-user "which button goes where" switchboard, a zoom cluster that few use, and a clef pref that the manual octave in Chart Options now covers. Nico's ask (2026-11-01, confirmed 11-02): one coherent, simple toolbar for every chart in both viewers; drop the placement controls; keep Metronome, the key chip (Chart Options) and Print at one tap; hide zoom; group what remains of the Settings sheet.

## Goals

1. One fixed row, the same in the PDF viewer and the BarStock viewer, with no per-user placement preference.
2. Metronome, the key chip and Print are always one tap when the row has room for them.
3. The Settings sheet "Chart Viewing Options" reads as two groups: **Notation** and **Listen with**.
4. "Keep low melodies inside the staff" is removed from the product with its code.
5. Zoom buttons leave the viewer. Pinch and browser zoom still work. The zoom state and handlers stay in code.

## Non-goals

- No change to the per-song **Chart Options** modal or its "Your view" section (Option C, held for later).
- No change to which charts offer which controls (the capability table in `songFormat.ts` stays).
- No change to the Groove Sync Share, Return to session, Setlist note, Chord chart or Delete rules; they keep their presence gates.
- No Firestore migration. Old `viewerToolbar` and `clefDisplacement` fields on profiles are simply no longer read.
- No backend change. The backend's clef validation keeps accepting the `_8` suffix (stale clients).

## Anti-goals

- A chart that printed, played a metronome or opened Chart Options yesterday must do all three today with no more taps.
- No new preference of any kind. The whole point is fewer.

## The row

Both viewers draw, left to right, from the same priority order and the same width-fit function (`fitToolbarRow`, unchanged):

1. Return to session (only while following with the follower minimized)
2. Share with band (only when the chart can lead a Groove Sync session)
3. Key chip (Chart Options; always in the row, as today)
4. Metronome
5. Print
6. Add to setlist (when the chart's capability allows)
7. ⋯ (More options)
8. Close (always, outside the pill)

Everything that does not fit folds into ⋯ from the right, as today. The ⋯ menu lists, in this order:

- Listen (PDF viewer and BarStock viewer, as today)
- Setlist note (only when the song was opened from a setlist and the reader gate passes; its home is the menu, as today)
- Chord chart (LilyPond charts only, as today)
- a divider
- Fullscreen (PDF viewer only, as today)
- Download / Share (PDF viewer only, as today)
- Send feedback
- Delete chart (where offered, as today)

The menu uses the existing surface and row styles. No headings (Nico chose A; B's headings are out of scope).

### What changes in `viewerToolbarLogic.ts`

- `ToolbarItemKey`, `ViewerToolbarPrefs`, `ToolbarItemSpec`, `TOOLBAR_ITEMS`, `ToolbarVisibility`, `resolveToolbarVisibility` are deleted.
- `PDF_ITEM_PRIORITY` becomes `['returnToSession', 'share', 'metronome', 'print', 'addToSetlist', 'bandNote', 'chordChart', 'listen']`. `zoom` leaves the type and the list.
- `pdfToolbarLayout` loses its `visibility` input. `menuOnly` keeps exactly one rule: `bandNote` and `listen` and `chordChart` are menu-only. Metronome, Print and Add to setlist are row candidates.
- `BARSTOCK_ITEM_PRIORITY` becomes `['returnToSession', 'share', 'metronome', 'print', 'addToSetlist', 'bandNote', 'sheetMusic', 'listen', 'feedback', 'delete']`.
- `barstockToolbarLayout` loses its `visibility` input. `menuOnly` is `bandNote`, `listen`, `feedback`, `delete`, `sheetMusic` (the BarStock row today shows Metronome, Print and Add to setlist when they fit; the rest were already menu items by priority on most widths, and the spec makes that explicit so both viewers agree).
- `PDF_ROW_GEOMETRY.zoom` is deleted.

Today the BarStock row draws Share, Metronome, Add to setlist, Chord chart (`sheetMusic`), Listen and Print by width, and an iPad has room for all of them. Making Listen, Chord chart and Setlist note menu-only there is a visible change and the intended one: one row, the same in both viewers. Any test that reaches Chord chart or Listen from the BarStock row opens it from the menu instead.

### What changes in the viewers

- `PDFViewer.tsx`: the `inPill('zoom')` cluster and the `inMenu('zoom')` rows are removed; `handleZoomIn`, `handleZoomOut`, `scale`, pinch handling and `SCALE_BOOST` stay. The `row.overflow.some(item => item !== 'zoom')` guard simplifies to `row.overflow.length > 0`. The `visibility` argument to `pdfToolbarLayout` goes.
- `BarstockViewer.tsx`: the `visibility` argument goes. Nothing else should change in its JSX beyond what the new layout returns.
- `useUserProfile` loses `viewerToolbar` and `setViewerToolbarItem`; `userProfileService.ts` loses the toolbar writer; `userProfile.ts` loses the `viewerToolbar` field.

## Keep low melodies inside the staff

Removed end to end on the frontend:

- `ChartOptionsSheet.tsx` row and its test.
- `UserProfileContext.tsx`: `clefDisplacement` and `setClefDisplacement`; `userProfileService.ts` reader and writer; `userProfile.ts` field (both occurrences).
- `settingsPageLogic.ts` and `SettingsPage.tsx`: the "Melody 8vb" summary segment and the `toolbar n of 4` segment.
- Every `composeClef(instrument.clef, clefDisplacement)` call site passes the plain clef. `composeClef` and the `Displacement` type in `whatClefLogic.ts` stay if anything else uses them (the Chart Options modal may; builder checks). If nothing else does, delete them too.
- `lilypondRender.ts`: the `clefDisplacement` parameter and the `whatClef` composition from it.
- `useSongViewer.ts`, `App.tsx`, `SetlistViewer.tsx`, `setlistPrefetch.ts`, `GrooveSyncFollower.tsx`: the pref threads through as a parameter and a cache signature; remove it from each and from the fetch signatures. Cached PDF keys that embedded `treble_8` simply stop being requested.
- Tests named for it (`SetlistViewer.clefDisplacement.test.tsx`) are deleted; the others that mention it only as a fixture value drop the value.

Backend: `app.py` `CLEF_FIELD_RE` and `base_clef` stay. They accept and strip a suffix no current client sends; tightening them would 400 a stale tab. The manual octave is `octaveOffset`, a separate request field, untouched.

## The Settings sheet

`ChartOptionsSheet.tsx` renders:

- the account-only note (as today)
- group label **Notation** (small caps label, the same style the Settings page uses for section labels; builder picks the existing class)
  - Print note names above the staff
  - Show chord symbols only when the chord changes (with its subline)
  - Show chord charts in my instrument's key (transposing instruments only, as today)
- group label **Listen with**
  - the YouTube / Apple Music / Spotify radio row

The toolbar switches and their explanatory line are gone. The sheet's title stays "Chart Viewing Options" and nothing in it takes the accessible name "Chart Options" (the ruling of 2026-09-29 stands).

The Settings page summary for the sheet becomes the notation segments plus the listen service, with no toolbar count.

## Docs

- `CLAUDE.md` Design Decisions: the "Chart Viewing Options" sentence stays true. Add to `docs/decisions.md`: 2026-11-02, Nico, toolbar is fixed (no placement prefs), zoom buttons hidden, clef displacement pref removed; Option A of three mocks.
- `docs/data-model.md` or `technical-reference.md`: if either lists `viewerToolbar` or `clefDisplacement` on the profile, mark them retired (builder greps).

## Tests

- `viewerToolbarLogic.test.ts`: rewrite the visibility and zoom cases for the fixed priority; keep the width-fit cases.
- `PDFViewer.toolbarPrefs.test.tsx`: becomes a fixed-row test (Metronome, Print, Add to setlist in the pill at iPad width; Listen in the menu; no Zoom anywhere).
- `ChartOptionsSheet.test.tsx`, `SettingsPage.test.tsx`, `settingsPageLogic` tests: two groups, no toolbar rows, no clef row.
- e2e `viewer-toolbar-widths.spec.ts`: update expectations to the fixed order; any spec that toggled a toolbar pref in Settings to reach a button opens it from the menu or the row as the new layout gives it (`add-to-setlist-tap-open`, `metronome-autostart-countin`, `landscape-split-view`, `viewer-overlay-layering`, `viewer-toolbar-tap-to-hide`: builder reads each).
- Gates: `npm run lint`, `npx tsc -b`, `npm test`, the touched e2e specs headless on port 5180.

## Smoke (Nico, iPad and Mac)

https://musicforge.org, open You Can Depend on Me. Pass: the pill shows the key chip, Metronome, Print, Add to setlist, ⋯, and the orange Close; no zoom buttons; ⋯ opens Listen, Chord chart, Fullscreen, Download, Send feedback. Then Settings → Chart Viewing Options shows Notation (three rows, or two on a C instrument) and Listen with, nothing else. Then open a BarStock chart (Monday Comes too Early): same pill order. Fail: any zoom button, any toolbar switch in Settings, or a "Keep low melodies" row.

## Settled after the builder check

- **This supersedes the 2026-11-01 ask** in CLAUDE.md (three boxes with a Toolbar buttons box and an Add to setlist toggle). Nico chose Option A on 11-02 after seeing it mocked: no placement toggles at all. The CLAUDE.md note is updated in the same PR.
- **Phone width with Share present** (390px, a chart that can lead a Groove Sync session): the budget holds the key chip plus two slots, so Share and Metronome sit in the row and Print folds into ⋯. My call (not Nico's): Metronome stays above Print, because on a phone at a rehearsal the metronome is the one that gets tapped, and printing from a phone is rare. This is the single case where Print is one more tap than before. A width-fit test at 390px with Share present pins it.
- **Chord chart leaves the PDF pill** as well as the BarStock row. Intended: the chosen mock shows it in the menu.
- **`whatClefLogic.ts` is deleted** with its tests: after the removal `composeClef`, `parseClef`, `Displacement`, `DISPLACEMENTS` and `DISPLACEMENT_LABELS` have no non-test consumer. `api.ts` already takes the effective clef string; nothing expects a suffix.
- **Complete removal list for the toolbar prefs**: `ToolbarItemKey` import and the `viewerToolbar` reader in `userProfileService.ts`, the `viewerToolbar` field wherever `userProfile.ts` carries it, the #532 and #365 comments in `ChartOptionsSheet.tsx`, and `zoom` out of the `PdfToolbarItem` type and the `exists` record, not only the priority array.
- **BarStock today**: only Setlist note is menu-only; Listen, Chord chart, Send feedback and Delete are row candidates by width and usually fit on an iPad. All five become menu-only. The change is larger than "already menu items on most widths" and it is the intended one.

## Left to the builder

- Exact class for the group labels.
- Whether `composeClef` survives (see above).
- The order of edits; one PR, one lane.
