# SongForge save wording Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the SongForge editor a person is told where a chart goes and who sees it before the save, gets a confirmation after it, and a chart saved to Drive is no longer labelled as being in the catalog.

**Architecture:** Web only (`frontend/`). Copy lives in a new `frontend/src/content/songforge.json`. Every decision is a pure function in `frontend/src/components/songwriterSaveLogic.ts` with unit tests; `SongwriterView.tsx` only wires them. Tasks run in order: all three touch `SongwriterView.tsx`.

**Tech Stack:** React, TypeScript, Tailwind, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-23-songforge-save-wording-design.md`

## Global Constraints

- Worktree: `/Users/nico/src/musicforge/.claude/worktrees/songforge-save-wording`, branch `web/songforge-save-wording`. Never work in `/Users/nico/src/musicforge` itself.
- No `cd` in Bash, no shell variables or loops: one literal command per call, absolute paths, `git -C <worktree>`, `npm --prefix <worktree>/frontend test -- <file>`, `npm --prefix <worktree>/frontend run lint`, and for types `npx --prefix <worktree>/frontend tsc -b <worktree>/frontend`.
- If `frontend/node_modules` is missing in the worktree, run `npm --prefix <worktree>/frontend ci` once, in the foreground. Never background a build or a test run.
- Never touch port 5173. Dev and e2e use 5180. Browser runs headless on Edge (`channel: 'msedge'`); never `--headed`, `--debug`, `--ui`.
- Gates for every task: the task's tests, `npm test` for the whole frontend, lint, `tsc -b`. Known failure to ignore: `src/hooks/useIncludeStamp.import.test.tsx` (laptop only). `ImportPdfsDialog.test.tsx` case (g) is flaky.
- Every reader-facing string this plan adds or moves is read from `frontend/src/content/songforge.json`. The exact strings are in the spec's Copy section: use them verbatim, including the `…` character in `Saving…` and the three ASCII dots in `Publishing...`.
- The four button labels (`Save to my charts`, `Update my chart`, `Add to Catalog`, `Update in Catalog`) do not change. The save button still shows only when `previewOnly && hasContent`.
- TDD: write the failing test first, see it fail, then implement.
- Commit messages: `Web: <plain sentence of what changed>.` ending with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. Do not push.
- iOS is retired: no iOS work.

## Review Focus

1. The confirmation shows only after a save that succeeded: not after `cannotPublishUnsaved`, not after a Drive error caught inside the Drive branch, not after a thrown catalog save.
2. First save versus update is decided from the draft's `catalogStatus` at the moment of the click, not after the listener has flipped it.
3. The My Compositions clause appears only when the upsert was actually attempted (`user?.uid && groupId`).
4. No string from the spec's Copy section is inline in a component.
5. A saved Drive row can no longer reach `onUnpublish`.

---

### Task 1: The copy file, and the autosave status reads "Draft saved"

**Files:**
- Create: `frontend/src/content/songforge.json`
- Modify: `frontend/src/components/songwriterSaveLogic.ts`, `frontend/src/components/songwriterSaveLogic.test.ts`
- Modify: `frontend/src/components/lazyDraftLogic.ts`, `frontend/src/components/lazyDraftLogic.test.ts`
- Modify: `frontend/src/components/SongwriterView.newDraft.test.tsx` (the `'Saved'` assertions)

- [ ] Create `songforge.json` holding every string in the spec's Copy section, grouped: `saveButton` (drive: idle, update, saving; catalog: idle, update, saving), `whereLine` (drive: first, update; catalog: first, update), `confirmation` (drive: first, update; catalog: first, firstWithSetlist, update; dismiss), `status` (saved), `listBadge` (drive, catalog), `openButton` (drive, catalog). Follow the shape of `frontend/src/content/removeBook.json` and how `frontend/src/utils/removeBookLogic.ts` imports it.
- [ ] `saveButtonLabel` reads its six strings from the file. Its existing tests must pass unchanged.
- [ ] `DRAFT_SAVE_COPY.statusSaved` becomes `Draft saved`, read from the file. Update the tests that match `'Saved'` exactly (`lazyDraftLogic.test.ts`, `SongwriterView.newDraft.test.tsx`); search the frontend for any other exact `'Saved'` match on this indicator, including `frontend/e2e`.
- [ ] Gates, then commit.

### Task 2: The where line and the confirmation

**Files:**
- Modify: `frontend/src/components/songwriterSaveLogic.ts`, `frontend/src/components/songwriterSaveLogic.test.ts`
- Modify: `frontend/src/components/SongwriterView.tsx` (toolbar near line 813-864, `handleSaveToCatalog` near 552-607, banners near 866-884)
- Create: `frontend/src/components/SongwriterView.saveWording.test.tsx` (model it on `SongwriterView.myCompositions.test.tsx` and `SongwriterView.newDraft.test.tsx`)

- [ ] Pure functions in `songwriterSaveLogic.ts`, unit-tested for every branch:
  - `saveWhereLine(draft: Pick<SongwriterDraft, 'source' | 'catalogStatus'>): string` returns one of the four where lines.
  - `saveConfirmation(source: 'drive' | 'firestore', wasSaved: boolean, filedInSetlist: boolean): string` returns one of the five confirmations (`filedInSetlist` matters only for a first catalog save).
  - `openChartLabel(source): string` returns `Open chart` for drive, `View in Catalog` otherwise.
- [ ] In `SongwriterView.tsx`: directly under the toolbar row, when `previewOnly && hasContent`, render the where line as small muted text (`text-xs text-ink-dim`, right-aligned on wide screens, wrapping on a phone). Plain text, no `role`.
- [ ] `handleSaveToCatalog`: capture `wasSaved = draft.catalogStatus === 'saved'` and the source before the first await. On success of the Drive branch, and on success of the catalog branch, set a `saveConfirmationText` state from `saveConfirmation(...)`. Clear it at the start of every attempt and wherever `catalogError` is set. `filedInSetlist` is `Boolean(user?.uid && groupId)`.
- [ ] Render the confirmation where the error banners are: a `role="status"` banner in the live tint (`bg-live-tint`, a matching line colour, `text-ink-strong`), the text, and a dismiss button with `aria-label` from `confirmation.dismiss`. Clear it when the editor closes (the component unmounting covers this if the state lives in the editor component; check which component owns it).
- [ ] The existing `View in Catalog` button reads `openChartLabel(draft.source)`.
- [ ] Component tests at the mount site: the where line for a Drive draft and for a MusicForge draft appears in the preview and not in the split edit view; after a successful catalog save the confirmation with the setlist clause shows for an account with a band and without the clause for one without; after a failed save no confirmation shows; Dismiss removes it; a Drive draft that is saved shows `Open chart`.
- [ ] Screenshots: with a throwaway Playwright script outside the repo's spec folder (headless Edge, the dev server on port 5180), capture the preview with the where line, and with the confirmation, at 390 and 1280 wide, into `/Users/nico/.claude/state/musicforge-songforge-wording-2026-12-23/`. `frontend/e2e/notch-top-controls.spec.ts` shows how a spec reaches the editor through New Draft. If the confirmation cannot be reached in the e2e rig within about 20 minutes, capture the where line only and say so in the report. Do not commit the script.
- [ ] Gates, then commit.

### Task 3: A chart saved to Drive is not "In Catalog"

**Files:**
- Modify: `frontend/src/components/songwriterSaveLogic.ts`, `frontend/src/components/songwriterSaveLogic.test.ts`
- Modify: `frontend/src/components/SongwriterView.tsx` (the draft row near line 113-136)
- Modify: `frontend/src/components/SongwriterView.unpublish.test.tsx` or `SongwriterView.newDraft.test.tsx`

- [ ] First confirm by reading the code that a saved Drive draft row gets `catalogTitle` set (`frontend/src/contexts/songwriterDraftsLogic.ts`) and so renders the "Remove from catalog" X. Write a failing component test: a Drive draft with `catalogStatus: 'saved'` renders no button titled `Remove from catalog` and its badge reads `In my charts`.
- [ ] Pure functions: `savedBadgeLabel(source): string` (`In my charts` for drive, `In Catalog` otherwise) and `canUnpublishRow(draft: Pick<SongwriterDraft, 'source' | 'catalogStatus' | 'catalogTitle'>): boolean` (false for drive). Wire both into the row. The badge stays a button that opens the chart.
- [ ] A published MusicForge row is unchanged: its existing tests pass untouched.
- [ ] Gates, then commit.
