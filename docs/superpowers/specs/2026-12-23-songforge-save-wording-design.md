# SongForge: say where a chart goes and who sees it (Web)

2026-12-23. Web only. Not ruled: every pick below is Claude's, built while Nico was away, to confirm on the pull request.

## Why

Bill lost a text chart in November. The SongForge button reads "Save to my charts" or "Add to Catalog" with no word on where the chart goes or who sees it, and nothing confirms the save. From the code (recon 2026-12-23):

- The label follows where the draft was first created. A draft made with Google Drive connected saves a chart file to the MusicForge folder in the author's Drive, and only the author sees it. A draft made without Drive is published to Firestore `publishedSongs` with `audiences: ['public']`: every signed-in user can find it, and it is added to the author's My Compositions setlist.
- After the click nothing is shown but the button's label changing.
- The editor's status reads "Saved" for a draft autosave, which reads as "my chart is saved".
- In the list, a Drive chart that was saved reads "In Catalog" and carries a "Remove from catalog" X that cannot work (the unpublish call 404s, and the follow-up write targets Firestore with a Drive file id).
- The button to open a saved chart reads "View in Catalog" for a Drive chart, which is in no catalog.

## What changes for a person using the app

1. **A line under the editor toolbar, whenever the save button shows**, says where the chart will go and who will see it, before the click.
2. **A confirmation after a save** says where it went and who sees it, and stays until dismissed, the chart is edited or the editor closes.
3. **The autosave status reads "Draft saved"**, not "Saved".
4. **A chart saved to Drive reads "In my charts"** in the list, has no "Remove from catalog" X, and its open button reads "Open chart".

The four button labels are unchanged ("Save to my charts", "Update my chart", "Add to Catalog", "Update in Catalog"). The Edit, Preview, Publish flow is unchanged: the save button still shows only in the full-width preview.

## Copy

All of it lives in a new `frontend/src/content/songforge.json`. The four button labels and their two in-flight labels move there unchanged.

- Where line, Drive draft, not yet saved: `Goes to the MusicForge folder in your Google Drive. Only you can see it.`
- Where line, Drive draft, already saved: `Updates the chart in your Google Drive. Only you can see it.`
- Where line, MusicForge draft, not yet saved: `Publishes to the MusicForge catalog. Everyone signed in can find it.`
- Where line, MusicForge draft, already saved: `Updates the chart in the MusicForge catalog. Everyone signed in can find it.`
- Confirmation, Drive: `Saved to your charts. It is in the MusicForge folder in your Google Drive, and only you can see it.`
- Confirmation, MusicForge, when the song was also filed in My Compositions (the account has a band): `Added to the catalog. Everyone signed in to MusicForge can find it, and it is in your My Compositions setlist.`
- Confirmation, MusicForge, otherwise: `Added to the catalog. Everyone signed in to MusicForge can find it.`
- Confirmation, MusicForge, update: `Updated in the catalog.`
- Confirmation, Drive, update: `Updated in your charts.`
- Confirmation dismiss button, accessible name: `Dismiss`
- Status: `Draft saved` (was `Saved`). `Unsaved changes` and `Saving…` unchanged.
- List badge on a saved Drive chart: `In my charts`. On a published one: `In Catalog` (unchanged).
- Open button in the editor: `Open chart` for a Drive draft, `View in Catalog` otherwise (unchanged).

## Behaviour

- The where line shows exactly when the save button shows (`previewOnly && hasContent`), directly under the toolbar row, small and muted, wrapping on a phone. It is plain text, not a status region.
- The confirmation is a `role="status"` banner in the same place as the error banners, in the live (not danger) tint, with a dismiss button. It shows only after a save that succeeded. A new save attempt clears it; an error replaces it. Leaving the editor clears it.
- "Update" versus first save in the confirmation is what the draft's `catalogStatus` was when the button was pressed.
- A saved Drive row in the draft list: badge `In my charts`, still a button that opens the chart; no unpublish X. A published MusicForge row is unchanged.

## Not in this change

- A PDF route for a chord chart other than Print (Bill's item b), and Share for a chart held in Drive. Both need a ruling.
- Renaming the button labels, or showing the save button outside the preview.
- The list heading "Published Compositions" over saved Drive charts.
- `content/features.json` still names both labels correctly and is not touched.

## Tests

Pure logic in `songwriterSaveLogic.ts` with unit tests; component tests at the mount site (`SongwriterView`). No new Playwright spec. Screenshots at 390 and 1280 wide of the preview with the where line and with the confirmation go to `~/.claude/state/musicforge-songforge-wording-2026-12-23/`.

## 2026-12-24: save always visible

Web only. Built after the 2026-12-23 smoke, in which the owner found it bad that Preview had to be pressed to save, that a double click on Preview landed on the save button standing where Preview had been, and that the where line was tiny grey text. Claude's picks, to confirm on the pull request. This replaces "showing the save button outside the preview" under "Not in this change", and "(`previewOnly && hasContent`)" under "Behaviour".

1. **The save button and the where line show in the editor and in the preview, at every width**, whenever the chart has content and the draft has been written at least once (`showSaveControls`, one predicate for both). A never-written draft shows neither.
2. **Nothing moves.** The right group of the toolbar keeps its order: status, version history, the Preview/Edit toggle, the Open chart / View in Catalog button, then the save button last, at the right end. Toggling Preview never puts the save button under the pointer.
3. **The where line is readable**: `text-sm` and `text-ink-muted` (an approved body-text tier in `themeContrast.test.ts`), directly under the toolbar's right end.
4. **The destination is known sooner.** For a never-written draft, the first change that makes the content differ from the template writes the draft at once, not after the 5-second autosave delay. Later edits keep the delay; if that first write fails, the next edit retries on the delay. Entering Preview still flushes.
5. **The first publish to the catalog asks to confirm** (`needsPublishConfirm`: the draft's source is `firestore` and it is not yet saved). "Add to Catalog" opens a confirm: "Publish to the catalog?", "Everyone signed in to MusicForge can find it.", Publish and Cancel (copy in `songforge.json`, `publishConfirm`); only Publish saves. "Save to my charts", "Update my chart" and "Update in Catalog" save with no confirm.
