# SongForge editor: browser Back returns to the drafts (Web)

Date: 2026-12-24. Source: Tom Bemis's feedback item T5. Approach approved by Nico 12-24; the address pick ruled 12-24.

## Problem

Opening a draft in SongForge changes React state only. The browser's Back button therefore leaves `/songforge` for whatever page came before, and on a first visit leaves the app. The in-app Back button saves and returns to the drafts list; the browser's should do the same. Closing the tab with an unsaved edit loses up to one autosave delay of typing.

## Behaviour

1. Opening the editor (a row in the drafts list, New Draft, or the `?draft=` link) adds one history entry. The address stays `/songforge` (ruled: no address per draft). The entry is marked in `location.state` as `{ songforgeEditor: true }`.
2. Browser Back from the editor does what the in-app Back does: flush the save, then show the drafts list. The app stays on `/songforge`.
3. If the in-app Back would refuse to leave (a new draft whose first write was refused or failed, with text typed), browser Back also stays in the editor with the same notice, and the history entry is put back so the next Back is handled again.
4. In-app Back and Escape close the editor and also remove the editor's history entry (one step back), so the browser's Back after that leaves `/songforge` as it did before this change.
5. A marked entry with no editor open (browser Forward after a close, a reload, or returning from another page) has its mark cleared in place. It does not reopen a draft.
6. While the editor holds text that is not yet written (`saveStatus` is `unsaved` or `saving`), closing or reloading the tab raises the browser's own "Leave site?" prompt. No custom wording. No prompt when everything is saved or the draft is an untouched template.
7. Preview mode is unchanged: Escape and the in-app button leave Preview first. Browser Back from Preview closes the editor (it does not step out of Preview).

## Out of scope

- An address that names the open draft.
- Reopening a draft on browser Forward.
- Any change to autosave timing, the save wording or the drafts list.

## Constraints

- Pure decisions live in `frontend/src/components/songwriterEditorHistoryLogic.ts`; `SongwriterView.tsx` only wires them.
- The app uses `BrowserRouter` (react-router-dom 7.11.0), so `useBlocker` is not available. Use `useLocation` and `useNavigate`.
- No new reader-facing copy.
