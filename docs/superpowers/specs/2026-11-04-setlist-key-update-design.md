# Setlist key changes from the viewer: say what happened, update in place, two taps to copy

**Date:** 2026-11-04. **Issue:** #886. **Platform:** Web. **Status:** approved by Nico 2026-11-04 (items 1 to 3 of the proposal; "last opened" is #887; the copy-setlist action takes two deliberate taps).

## Problem

A song opened from a setlist carries `setlistInfo` (setlist id, item id, `bookBound`, `canWriteItem`). A rendition change in Chart Options (key, octave, tempo, options, lyrics language) then does one of three things, and all three are silent:

- owner, not book-bound: the item is patched at once (`PERSIST_SETLIST_RENDITION`), with no confirmation and errors only in the console;
- not the owner: the change is dropped for the item (`canWriteItem` false), with no message;
- book-bound: the key is withheld from the item and saved as the reader's own preference (#300), with no message.

Nico tests from several accounts and could not tell which of the three had happened. He then used Add to Setlist on the same setlist to "put the song in the new key", and for a setlist he did not own every row is "Copy to add", so one tap created a whole "(Copy)" setlist. For a setlist he does own, the add appends a second row for the same song.

Verified on prod 2026-11-04 on an owned setlist: the item did update (All of Me, C to F). So the owner path works and the gap is feedback plus the non-owner path.

## Design

### 1. One notice per rendition change on a setlist-opened chart

A toast in the viewer's existing toast dock (`Toast` + `TOAST_DOCK`, the print status pattern), shown about 4 s, replaced by the next one, cleared when the viewer closes or moves to another song. Copy, with `{song}` the chart title, `{setlist}` the setlist name, `{owner}` the owner's display name and `{me}` the signed-in display name (falls back to the email, then "you"):

- saved: `Updated {song} in {setlist}.`
- failed (the write rejected): `Couldn't update {song} in {setlist}: {reason}.` in the danger tone, reason from `describeSetlistWriteFailure`.
- read-only (not the owner): `Signed in as {me}. {setlist} belongs to {owner}, so this change is kept for this view only.`
- book-held (book-bound setlist, key changed): `{setlist} follows a book, so the key is kept as your own preference.`

The reducer decides read-only and book-held when it chooses not to persist (it already has the facts); saved and failed come from the executor after the write settles. Non-key fields on a book-bound setlist still persist as today and get the saved notice.

`SetlistInfo` and `SetlistNavigation` gain `setlistName` and `ownerName` so the copy can be built without another read. `SetlistViewer` already resolves `ownerName` for non-owners (`getUserDisplayNames`).

### 2. The setlist page says whose it is and who you are

The existing non-owner line "Shared by {owner}" becomes: `Shared by {owner}. You're signed in as {me}, so this setlist is read-only here.` The Copy button next to it stays.

### 3. Add to Setlist from a setlist-opened chart updates in place

Both viewers pass `currentSetlist: { setlistId, itemId }` (from `setlistNav`) to `AddToSetlistModal`. The row for that setlist:

- owner, not book-bound: reads the setlist name with the subtitle `Update {song} here`, and the tap patches the existing item's rendition (`updateItem` with the modal's projected rendition encoded by `encodeSetlistItemPatch`) instead of appending. `onAdded` fires with that setlist as today.
- otherwise: unchanged (Copy to add, or disabled when book-bound).

### 4. Copying a setlist takes two deliberate taps

A first tap arms the control; a second tap within 4 s on the same control performs the copy; any other tap, or the timeout, disarms it. Two places:

- `AddToSetlistModal` "Copy to add" rows: armed subtitle reads `Tap again to copy this setlist and add {song}`.
- `SetlistManager` "Duplicate setlist" button: armed `aria-label` and title read `Tap again to duplicate`, and the button takes the live colour while armed.

Touch has no double-click, so "double click" is two taps, not `dblclick`.

## Out of scope

- A modal asking before an owner's change is saved (Nico chose the toast).
- Dedupe when an owner adds a song already in the setlist from a chart opened elsewhere (#886 item 3 of the proposal is covered by the in-place update; a general dedupe is not asked for).
- "Last opened by" on delete (#887).
- Any change to what a `ChartRendition` carries or to the book-bound key rule (#300).

## Tests

Unit: the notice copy helper; the reducer emitting the notice effect for read-only and book-held (PDF and BarStock branches); the executor setting saved and failed; the modal's update-in-place row and the two-tap copy; the manager's two-tap duplicate; the setlist page's signed-in line. The existing e2e `add-to-setlist-tap-open.spec.ts` must still pass.
