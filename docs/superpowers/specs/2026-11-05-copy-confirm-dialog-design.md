# Copy and Duplicate confirm in a dialog, Duplicate for shared setlists

**Date:** 2026-11-05. **Supersedes** the two-tap arming in `docs/superpowers/specs/2026-11-04-setlist-key-update-design.md` (item 4). Prod smoke of #889 on 2026-11-05: the armed state ("Tap again to copy…" as row subtext, the live-coloured Duplicate icon) is too quiet to read, and Duplicate is missing on Shared with me rows, which are the ones a reader actually wants to duplicate.

## Rulings (Nico, 2026-11-05)

1. The second tap becomes a confirmation dialog, medium size, in both places. `ConfirmDialog` (#818) is the shell: title, body, Cancel, confirm button; its backdrop is z-[60], above the viewer and the Add to Setlist modal (both z-50).
2. Duplicate appears on every row of the setlists page, owned or shared. Rename and Delete stay owner-only. Duplicate uses `duplicateSetlist` from `SetlistContext`, which already copies any readable setlist to a new one the signed-in user owns (`copySetlist` + `copiedSetlistName`).
3. `useArmedAction` and its test are deleted; nothing else uses them.

## Copy (verbatim)

Add to Setlist, a `copy` row (a setlist you do not own), on tap:
- title: `Copy {setlist} and add {song}?`
- body: `You'll get your own setlist, "{setlist} (Copy)", with the same songs and keys plus {song} in the key shown now. {setlist} itself is not changed.`
- confirm: `Copy and add`; cancel: `Cancel`.
- The row subtext stays `Copy to add`.

Setlists page, Duplicate icon, on tap:
- title: `Duplicate {setlist}?`
- body, owned: `A new setlist, "{setlist} (Copy)", appears under Mine with the same songs and keys.`
- body, shared: `A new setlist, "{setlist} (Copy)", appears under Mine with the same songs and keys. It belongs to you; {setlist} is not changed.`
- confirm: `Duplicate`; cancel: `Cancel`.
- Icon: `PiCopyBold`, aria-label `Duplicate setlist`, title `Duplicate`, same on owned and shared rows.

Failure: the dialog stays open and shows the error under the body (ConfirmDialog's own behaviour). The Add to Setlist copy path throws `describeSetlistWriteFailure(err, 'copy')` as an Error message so the dialog shows the full sentence; the modal's own error line is no longer needed for the copy path.

Success: the dialog closes; Add to Setlist closes as before (`onClose` after the copy); the setlists page shows the new row under Mine from the live subscription, as today.

## Out of scope
Rename/Delete for shared rows; the setlist page's own Copy button (unchanged); the "Tap again" tests, which go with the hook.

## Tests
- `AddToSetlistModal.test.tsx`: tapping a copy row opens a dialog with the title above and does not call the copy service; Cancel closes it with no call; confirm calls the copy service once with the song, then `onClose`; a rejected copy keeps the dialog open with the failure sentence.
- `SetlistManager.test.tsx`: a shared row shows Duplicate and not Rename/Delete; tapping Duplicate opens the dialog with the shared body; confirm calls `duplicateSetlist` once with the id; Cancel calls nothing; an owned row's dialog uses the owned body.
- `useArmedAction.test.ts` removed with the hook.
