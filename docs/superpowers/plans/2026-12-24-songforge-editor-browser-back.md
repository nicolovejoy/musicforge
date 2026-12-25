# SongForge Editor Browser Back Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Browser Back from the SongForge editor saves and returns to the drafts list, and closing the tab with unwritten text raises the browser's leave prompt.

**Architecture:** Opening the editor pushes one history entry on the same address, marked in `location.state`. `SongwriterView` compares editor-open and entry-marked across renders through one pure decision function and pushes, pops, clears, or asks the editor to close. `DraftEditor` exposes its existing Back handler to the parent and adds a `beforeunload` listener while text is unwritten.

**Tech Stack:** React 19, react-router-dom 7.11.0 (`BrowserRouter`), Vitest + Testing Library, Playwright (Edge, headless).

**Spec:** `docs/superpowers/specs/2026-12-24-songforge-editor-browser-back-design.md`

## Global Constraints

- Web only. Work in the worktree `/Users/nico/src/musicforge/.claude/worktrees/songforge-editor-back`, branch `web/songforge-editor-back`. Never `cd`: use absolute paths, `git -C <worktree>`, `npm --prefix <worktree>/frontend`.
- One literal command per Bash call: no shell variables, no loops.
- Run `npm --prefix <worktree>/frontend ci` once before the first test if `node_modules` is missing or a symlink.
- Gates before every commit: `npm --prefix <worktree>/frontend test -- <files>`, `npm --prefix <worktree>/frontend run lint`, and `npx --prefix <worktree>/frontend tsc -b <worktree>/frontend`.
- Known laptop-only failure to ignore: `frontend/src/hooks/useIncludeStamp.import.test.tsx`.
- Dev and e2e use port 5180. Never touch port 5173. Playwright runs headless on Edge; never `--headed`, `--debug`, `--ui`.
- The address stays `/songforge`. The mark is exactly `{ songforgeEditor: true }` in `location.state`.
- No new reader-facing copy. No change to autosave timing or to `lazyDraftLogic.ts`.
- `useBlocker` is not available under `BrowserRouter`; use `useLocation` and `useNavigate`.
- Commit messages start with `Web:` and end with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. Browser Back pressed while a save is in flight: the editor closes once, the write is not lost, no double `onBack`.
2. Two quick Backs: the second leaves `/songforge`; the unmount flush still writes.
3. React StrictMode double effects: opening one draft pushes exactly one entry.
4. A draft opened through `?draft=Title`: the param is cleared with replace and exactly one entry is pushed.
5. A refused Back (first write failed): the entry is put back, and a later successful Back closes and leaves no stray entry.

---

### Task 1: History entry for the editor

**Files:**
- Create: `frontend/src/components/songwriterEditorHistoryLogic.ts`
- Create: `frontend/src/components/songwriterEditorHistoryLogic.test.ts`
- Create: `frontend/src/components/SongwriterView.browserBack.test.tsx`
- Modify: `frontend/src/components/SongwriterView.tsx` (`DraftEditor` props and `handleBack` near lines 390-560; the parent `SongwriterView` near lines 1130-1310)

**Interfaces:**
- Produces, in `songwriterEditorHistoryLogic.ts`:
  - `export const EDITOR_ENTRY_STATE = { songforgeEditor: true } as const`
  - `export function hasEditorEntry(state: unknown): boolean` (true only for an object whose `songforgeEditor === true`)
  - `export type EditorHistoryStep = 'push' | 'pop' | 'clear' | 'request-close' | 'none'`
  - `export function editorHistoryStep(a: { editing: boolean; wasEditing: boolean; marked: boolean; wasMarked: boolean }): EditorHistoryStep`
- Produces, on `DraftEditor`: a new optional prop `backRef?: React.MutableRefObject<(() => Promise<boolean>) | null>`. The editor assigns its Back handler to it in an effect and clears it on unmount. `handleBack` now returns `Promise<boolean>`: `true` when it called `onBack`, `false` when it stayed.

- [ ] **Step 1: Write the failing logic test** (`songwriterEditorHistoryLogic.test.ts`)

```ts
const s = (editing: boolean, wasEditing: boolean, marked: boolean, wasMarked: boolean) =>
  editorHistoryStep({ editing, wasEditing, marked, wasMarked });

it('hasEditorEntry reads only the exact mark', () => {
  expect(hasEditorEntry({ songforgeEditor: true })).toBe(true);
  expect(hasEditorEntry({ songforgeEditor: 'yes' })).toBe(false);
  expect(hasEditorEntry(null)).toBe(false);
  expect(hasEditorEntry(undefined)).toBe(false);
  expect(hasEditorEntry('x')).toBe(false);
});
it('opening the editor pushes an entry', () => expect(s(true, false, false, false)).toBe('push'));
it('opening on an already marked entry does nothing', () => expect(s(true, false, true, true)).toBe('none'));
it('browser Back from the editor asks it to close', () => expect(s(true, true, false, true)).toBe('request-close'));
it('an editor still waiting for its push does nothing', () => expect(s(true, true, false, false)).toBe('none'));
it('an open, marked editor does nothing', () => expect(s(true, true, true, true)).toBe('none'));
it('an in-app close pops the entry', () => expect(s(false, true, true, true)).toBe('pop'));
it('a close that followed browser Back does nothing', () => expect(s(false, true, false, false)).toBe('none'));
it('a marked entry with no editor is cleared', () => expect(s(false, false, true, true)).toBe('clear'));
it('a marked entry reached by Forward is cleared', () => expect(s(false, false, true, false)).toBe('clear'));
it('the plain drafts list does nothing', () => expect(s(false, false, false, false)).toBe('none'));
```

- [ ] **Step 2: Run it and see it fail** — `npm --prefix <worktree>/frontend test -- src/components/songwriterEditorHistoryLogic.test.ts`; expected: fails on the missing module.

- [ ] **Step 3: Implement `songwriterEditorHistoryLogic.ts`** to the signatures above. Run the test; expected: 11 pass.

- [ ] **Step 4: Write the failing component tests** (`SongwriterView.browserBack.test.tsx`). Copy the mocks and the `render(<BrowserRouter><SongwriterView /></BrowserRouter>)` setup from `SongwriterView.newDraft.test.tsx`. Before each test call `window.history.replaceState(null, '', '/songforge')`. A browser Back is `act(() => { window.history.back(); })` followed by `waitFor`. Cases, each asserting what the user sees plus `window.history.state?.usr`:
  1. Opening a stored draft from the list: `window.history.length` grows by exactly 1 and `history.state.usr` equals `{ songforgeEditor: true }`; the address is still `/songforge`.
  2. Browser Back from the editor after an edit: the drafts list shows, `updateContent` was called with the edited text, the address is `/songforge`, and `history.state.usr` is not marked.
  3. In-app Back: the drafts list shows and `history.state.usr` is not marked (the entry was popped, so `history.length` is unchanged but a following `history.back()` would leave; assert through the unmarked state).
  4. New Draft with typed text whose first write rejects: browser Back keeps the editor on screen with `DRAFT_SAVE_COPY.firstWriteFailed`, and `history.state.usr` is marked again.
  5. Rendering with `history.replaceState({ usr: { songforgeEditor: true }, key: 'k', idx: 0 }, '', '/songforge')` and no editor open: the drafts list shows and the mark is cleared.
  6. `/songforge?draft=<title>` of a stored draft: the editor opens, the address has no `draft` param, and `history.length` grew by exactly 1.

- [ ] **Step 5: Run them and see them fail** — `npm --prefix <worktree>/frontend test -- src/components/SongwriterView.browserBack.test.tsx`.

- [ ] **Step 6: Wire `SongwriterView.tsx`.**
  - `DraftEditor.handleBack` returns `false` where it returns early today and `true` after `onBack()`. Existing callers keep `void handleBack()`. Assign it to `backRef.current` in an effect; clear on cleanup.
  - In `SongwriterView`: `const location = useLocation(); const navigate = useNavigate();`, `marked = hasEditorEntry(location.state)`, refs holding the previous `isEditing` and `marked`, and one effect on `[isEditing, marked]` that computes `editorHistoryStep` and acts:
    - `push`: `navigate({ pathname: location.pathname, search: '' }, { state: EDITOR_ENTRY_STATE })`
    - `pop`: `navigate(-1)`
    - `clear`: `navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null })`
    - `request-close`: `const left = await editorBackRef.current?.()`; if it resolves `false` (or there is no handler while still editing), push the entry again as in `push`.
    - Update the previous-value refs after computing the step.
  - Pass `backRef={editorBackRef}` to both `DraftEditor` mounts.
  - The `?draft=` effect keeps its `setSearchParams({}, { replace: true })`.
  - Guard against a second `request-close` while one is awaiting (a ref flag); a StrictMode re-run of the effect must not push twice (the previous-value refs give `none` on the second run).

- [ ] **Step 7: Run the gates.** The two new test files plus every `src/components/SongwriterView.*.test.tsx`, then lint and `tsc -b`. Expected: all pass.

- [ ] **Step 8: Commit** — `Web: Opening a SongForge draft adds a history entry, so the browser's Back saves and returns to the drafts list.`

### Task 2: Leave prompt, end-to-end check, decision line

**Files:**
- Modify: `frontend/src/components/songwriterEditorHistoryLogic.ts`, `frontend/src/components/songwriterEditorHistoryLogic.test.ts`
- Modify: `frontend/src/components/SongwriterView.tsx` (`DraftEditor`)
- Modify: `frontend/src/components/SongwriterView.browserBack.test.tsx`
- Create: `frontend/e2e/songforge-browser-back.spec.ts`
- Modify: `docs/decisions.md` (one line, dated 2026-12-24)

**Interfaces:**
- Consumes: `SaveStatus` from `./lazyDraftLogic`; the Task 1 module.
- Produces: `export function needsLeavePrompt(status: SaveStatus): boolean` — `true` for `'unsaved'` and `'saving'`, `false` for every other member of `SaveStatus`.

- [ ] **Step 1: Failing logic test** — `needsLeavePrompt` returns `true` for `'unsaved'` and `'saving'`, `false` for `'saved'` and `'none'` (and for any other member `SaveStatus` has; read the type and list every member).

- [ ] **Step 2: Failing component tests**, added to `SongwriterView.browserBack.test.tsx`:
  1. After typing in a stored draft and before the autosave resolves, dispatching `new Event('beforeunload', { cancelable: true })` on `window` gives `event.defaultPrevented === true`.
  2. With an open, untouched stored draft the same event is not prevented.
  3. After the editor closes the event is not prevented.

- [ ] **Step 3: Implement.** `needsLeavePrompt`, then in `DraftEditor` an effect on `needsLeavePrompt(saveStatus)` that adds a `beforeunload` listener calling `e.preventDefault()` and setting `e.returnValue = ''`, removed on cleanup. Same shape as `frontend/src/hooks/useImportQueue.ts` lines 232-241.

- [ ] **Step 4: End-to-end spec** `frontend/e2e/songforge-browser-back.spec.ts`. Read `frontend/e2e/drive-reconnect.spec.ts` and one other spec that opens `/songforge` for the sign-in fixture and the mocked backend, and reuse them. One test: go to Home, then `/songforge`, tap New Draft, type a title line, `page.goBack()`; expect the address to end in `/songforge`, the drafts list to show the new title, and a second `page.goBack()` to land on Home. Run it: `npm --prefix <worktree>/frontend exec playwright test e2e/songforge-browser-back.spec.ts -- --project=chromium` is wrong under `--prefix` (cwd trap); use `npx --prefix <worktree>/frontend playwright test --config <worktree>/frontend/playwright.config.ts songforge-browser-back`. If the existing specs offer no way to reach a signed-in `/songforge`, report DONE_WITH_CONCERNS with what is missing; do not build a new fixture.

- [ ] **Step 5: `docs/decisions.md`** — add one line in the file's existing form: `2026-12-24: the SongForge editor takes one history entry on /songforge (no address per draft); browser Back saves and returns to the drafts; an unwritten edit raises the browser's own leave prompt.`

- [ ] **Step 6: Run the gates** as in Task 1 Step 7, plus the full `npm --prefix <worktree>/frontend test`. Expected: all pass but the known laptop-only failure.

- [ ] **Step 7: Commit** — `Web: Closing the tab with an unwritten SongForge edit asks before leaving.`
