# Book-style page back

**Goal:** paging back from the first page of a chart opens the previous chart on its last page, like a book. Today it opens on page one. Covers the pedal, the arrow keys (ArrowLeft, ArrowUp, PageUp) and swipe, in the PDF viewer and the BarStock viewer, from a setlist and when paging the catalog. Paging forward is unchanged (next song, first page). Asked by Nico and Eric, 2026-12-31.

**Spec:** none. This plan is the authority.

**For the supervisor:** an implementer needs the `## Global Constraints` section and the `**Shared names**` block along with its task. Each task restates the signatures it uses, but those two blocks are assumed.

**Deviations from the settled design:**
1. Rule 7 (a leader's arrival reaches followers through the page broadcast) holds for the PDF viewer only. A BarStock leader broadcasts no page at all (`barstockLeaderSong`, `frontend/src/utils/grooveSyncLeaderSongLogic.ts` about line 41: page 0, no page count; followers move by the playhead). So a BarStock leader who pages back lands on the last page and the followers stay at the top. Nothing new is designed for that.
2. Rule 3 (set the page in the commit that learns the count) is done that way in the PDF viewer. In the BarStock viewer the count arrives from the body in a passive effect, after paint, so the same result is reached another way: the page state holds a "last page" sentinel from the moment the song changes, and the body already clamps the page it draws. No flash in either viewer on the normal path.
3. Rule 9 (the toolbar stays hidden) holds when the song change stays in one viewer. A crossing between the two viewers mounts the other viewer, which opens with its toolbar up for 4 s. That is today's behaviour for any pedal song change across viewers and is not changed here.

**What is known (verified 2026-12-31 in the worktree at `bd13bf3`):**
- `frontend/src/components/pdfViewerLogic.ts`: `keyboardAction` (line 354) returns `{ action: 'prev-song' }` for ArrowLeft, ArrowUp and PageUp when `currentPage <= 1` and `hasSetlistNav && setlistIndex > 0` (lines 379 to 387). `computeNextPage` (line 99) clamps a forward turn to `total - pagesPerView + 1`. `pageForOrientation(currentPage, numPages, pagesPerView)` (line 118) is `max(1, min(currentPage, max(1, numPages - pagesPerView + 1)))`, so `pageForOrientation(numPages, numPages, pagesPerView)` is the left page of the last view, the page a forward turn ends on. `rangePageCount` (line 185) counts one song of a PDF with many songs.
- `frontend/src/components/PDFViewer.tsx`: `currentPage` is 1-based state (line 357). `numPages = rangePageCount(pageRange, docPages)` (line 180). Two effects reset the page to 1: on `pdfUrl` change (lines 485 to 491, which also zeroes `docPages`) and on a `pageRange` change (lines 494 to 496). `onDocumentLoadSuccess` (lines 811 to 827) sets `docPages` and `countedUrl` together. A rotation effect (lines 595 to 616) re-pins the page with `pageForOrientation` when `numPages` or `pagesPerView` changes. The key handler is at lines 738 to 802 (`prev-song` at line 772 calls `setlistNav?.onPrevSong()`); the swipe handler `onTouchEnd` calls `setlistNav.onPrevSong()` at line 1026. The leader broadcast is `pdfLeaderSong({... page: currentPage, pageCount: countedUrl === pdfUrl ? numPages : 0 ...})` (lines 1066 to 1069). The toolbar's song buttons get `songNav={... { onPrev: songPositionNav.onPrevSong, onNext: songPositionNav.onNextSong } ...}` (line 1327).
- `frontend/src/components/BarstockViewer.tsx`: `page` is 0-based state (line 253), `numPages` starts at 1 (line 256). A song change resets during render (lines 275 to 284): `setPage(0)`, `setNumPages(1)`, `setArmedMeasure(null)`, `setPagedMeasure(null)`. `countedSong` (line 272) is the song whose layout `numPages` counts; `handleNumPages` (lines 433 to 437) sets both. `handleEdgeSwipe` (lines 285 to 288) calls `setlistNav?.onPrevSong()`. The key handler (lines 903 to 950) passes `currentPage: page + 1` to `keyboardAction` and calls `setlistNav?.onPrevSong()` at line 946. `page` is read in three places only: the toast input (line 444), the key handler (line 917) and the phone indicator (line 1378, already through `clampPage`). The body is `<BarstockPagedBody key={songID ?? songTitle} page={page} onPageChange={setPage} onNumPages={handleNumPages} onEdgeSwipe={handleEdgeSwipe} …>` (lines 1316 to 1338), so it remounts for each song. The toolbar's song buttons are at line 1173.
- `frontend/src/components/BarstockPagedBody.tsx`: every use of the `page` prop goes through `clampPage` (lines 183, 288, 294) or `topRowOf`, which clamps. It reports the count from a `useEffect` (line 193), after paint. A swipe past an edge calls `onEdgeSwipe` (line 290); every other page change, the reader's swipe and its own re-layout request alike, goes through `onPageChange`.
- `frontend/src/components/barstockPagedLogic.ts`: `clampPage(page, numPages)` (line 43) returns 0 for a non-finite or negative page, else `min(page, numPages - 1)`.
- `frontend/src/types/app.ts`: `SetlistNavigation` (line 63) has `onPrevSong: () => void` and `onNextSong: () => void`.
- `frontend/src/hooks/useSongViewer.ts`: the setlist's callbacks sit in `setlistCallbacksRef` (line 441). `dispatchAction` (line 843) is the one funnel to the reducer and already calls `changesOpenChart(action)`. `openPdfUrl` (line 1225) and `openBarstock` (line 1272) read `setlistInfoRef.current` at call time. `navigateCatalog(newIndex)` (line 1636) dispatches `CATALOG_NAV_BARSTOCK` (one site) or `CATALOG_NAV_PDF` (three sites). `navigation` (lines 1730 to 1758) wraps the callbacks for setlist mode and calls `navigateCatalog` for catalog mode. `setSetlistNav(nav)` (line 1764) stores the callbacks and dispatches only when the values change.
- `frontend/src/hooks/songViewerReducer.ts`: a pure reducer. `SongViewerState` (line 89), `initialState` (line 99). `OPEN_PDF` and `OPEN_BARSTOCK` build the whole state object; `CATALOG_NAV_PDF` and `CATALOG_NAV_BARSTOCK` spread `...state`. `CLOSE` and `BROWSER_NAVIGATED_AWAY` return `initialState`.
- `frontend/src/hooks/useSongViewerHelpers.ts`: `changesOpenChart` (line 138) is true for the four opens, the two chart switches, `CLOSE` and `BROWSER_NAVIGATED_AWAY`.
- `frontend/src/components/SetlistViewer.tsx`: `buildSetlistNav` (line 1142) builds `onPrevSong` as `loadSongRef.current(orderedSongIndices[currentSongPosition - 1])`. `loadSong(index, canContinue)` (line 1169) is async. Every path that opens a chart calls `commitSelection()` (lines 1198 to 1203) on the line before its open callback, with no await between; `commitSelection` calls `onSetlistNav({...})`. A load that fails or is refused returns without calling it. The prop is `onSetlistNav: (nav: SetlistNavigation | null) => void` (line 213).
- `frontend/src/App.tsx`: `<PDFViewer … setlistNav={songViewer.navigation}` (line 1926) and `<BarstockViewer … setlistNav={songViewer.navigation}` (line 1981). Neither is keyed, so PDF to PDF and BarStock to BarStock keep the mounted viewer, and a crossing unmounts one and mounts the other. `onSetlistNav={songViewer.setSetlistNav}` (line 1814).
- `frontend/src/components/ViewerToolbar.tsx` line 144: a menu button is `onClick={c.onPress}`, so the click event reaches `songNav.onPrev` as its first argument.
- The page count toast (`frontend/src/hooks/usePageCountToast.ts`, `frontend/src/components/pageCountToastLogic.ts`, `pageCountToastCopy.ts`) says `Page 1 of N` whenever a chart opens with more pages than the view shows. It would say that on an arrival at the last page.
- Metronome. PDF viewer: a song title change calls `metronome.songChanged()` and stops a playing metronome (lines 513 to 518); nothing ties the page to it. BarStock viewer: the same stop (lines 718 to 723), and the armed row and playhead row are reset to null on a song change. The body turns pages to follow the dot only while `followMeasure` is not null (`BarstockPagedBody.tsx` lines 216 to 256). The preview on open (`useMetronomePreviewOnOpen`) does not set `isPlaying` (`metronomeReducer.ts` `START_PREVIEW`, line 595), so it puts no dot on the page. Nothing pulls a chart that has just opened back to page one. Pressing Play starts at the armed row or the top, and the body turns to the dot's page: from the last page that is a jump to page one, as it is today from any later page.
- Groove Sync, PDF leader: `pdfLeaderSong` sends page 0 and no count until `countedUrl === pdfUrl`, then the page through `pageForOrientation(page, pageCount, broadcastPages)`. With this plan the count and the last page land in one commit, so the broadcast for the new song is "first page, no count" and then "last view, count". A follower shows the new chart's first page while the leader's document loads, then the page the existing mapping gives (`computeFollowerPage`, `frontend/src/utils/grooveSyncHelpers.ts` line 15). The broadcast never says "page 1 of N" for that open.
- e2e: `frontend/e2e/pedal-key-sink.spec.ts` opens a four-page PDF (`frontend/e2e/fixtures/mock-4pages.pdf`) and a BarStock chart of three or more pages from `/browse` with all `/api` traffic mocked. Opening from the catalog gives catalog paging by key. The toolbar's previous-song button shows only from a setlist (`showsSongPosition`, `frontend/src/utils/viewerToolbarLogic.ts` line 287), and a setlist needs Firestore, so the button is proved in unit tests, not e2e.

**Design:**
- A viewer that pages back across a song boundary calls `setlistNav.onPrevSong({ arriveAtEnd: true })`. The toolbar's previous-song button calls `onPrevSong()` with nothing.
- `useSongViewer` owns the intent. For each such call it issues a numbered ticket. The ticket rides with that one load: in catalog mode as an argument to `navigateCatalog`; in setlist mode out to `SetlistViewer` in the options, and back in as the second argument of `onSetlistNav` when that load commits, on the line before its open. Only a load carrying the live ticket opens with `arriveAtEnd: true`. Any open, close or chart switch, a next-song call, a plain previous-song call and a page turn all void the live ticket. A load that fails never commits, so its ticket is never redeemed.
- The reducer state carries `arriveAtEnd: boolean`. Each of the four open actions sets it (false unless told). `SWITCH_TO_DERIVED_CHART`, `SWITCH_TO_SHEET`, close and the new `ARRIVAL_CONSUMED` clear it.
- App hands both viewers `arriveAtEnd` and `onArrivalConsumed`. The viewer applies it when the chart's page count is known, then calls `onArrivalConsumed()`. A follower consumes it without moving.
- The last view is `pageForOrientation(numPages, numPages, pagesPerView)`: portrait the last page, a landscape pair the same left page a forward turn ends on. For one song of a PDF with many songs `numPages` is already the range's count.
- The `Page 1 of N` toast does not show when the chart opens off its first page.

**Shared names (used by every task):**

```ts
// frontend/src/types/app.ts
export interface SongNavOptions {
  /** A page-back (key, pedal, swipe) crossed to the previous song: that chart opens on its last page. Set by a viewer. */
  arriveAtEnd?: boolean;
  /** The ticket useSongViewer issued for this page-back. Set by useSongViewer only; SetlistViewer hands it back. */
  arrivalTicket?: number;
}
// in SetlistNavigation:
onPrevSong: (opts?: SongNavOptions) => void;
onNextSong: () => void;
/** The reader turned a page. Set by useSongViewer only. */
onPageTurn?: () => void;
```

```ts
// frontend/src/components/pdfViewerLogic.ts
export function arrivalPage(input: { arriveAtEnd: boolean; isFollowing: boolean; numPages: number; pagesPerView: number }): number | null;
// frontend/src/components/barstockPagedLogic.ts
export const LAST_PAGE = Number.MAX_SAFE_INTEGER;
// viewer props, both viewers
arriveAtEnd?: boolean;
onArrivalConsumed?: () => void;
```

**Picks (each can be overruled; the cost is what changing it takes):**
1. The intent travels as a ticket through the navigation call and back through `onSetlistNav`, not as a module-level flag. Cost to change: Task 2 only.
2. Two page-backs pressed before the first one's chart has opened land on the previous chart's first page (the second press voids the first ticket, and the first open voids the second). Cost: a rule in `songArrivalLogic.ts` that keeps one ticket across repeats, plus care that the flag is not left set.
3. No `Page 1 of N` toast on an arrival at the end; the page indicator shows where the reader is. The other choice is a `Page N of N` toast: one copy function and one more hook input.
4. BarStock: Play pressed on the last page starts at the top and the page turns to page one, as today from any later page. Not changed.
5. A PDF document that fails to load with an error the reader sees drops the intent: Retry opens on page one. The silent recoveries (a fresh blob URL, the one automatic retry) keep it and arrive on the last page (changed in the final review, 2026-12-31).
6. A following user's own viewer never passes or applies the intent.
7. Any page change the BarStock body reports voids a ticket still in flight, its own re-layout request included (the viewer cannot tell that from a swipe). The PDF viewer voids only on the reader's turns.
8. When the intent reaches a chart whose page count is already known (the same chart opened twice), the viewer jumps to the end from an effect, so one frame of the earlier page may show. This path is not reached by ordinary paging.
9. The toolbar's previous-song button and the ⋯ menu's Previous song row open page one.
10. A crossing between the viewers still shows the incoming viewer's toolbar for 4 s (Deviation 3). Hiding it is a separate change to both viewers' opening state.
11. A BarStock leader's arrival at the end does not move followers (Deviation 1).

## Global Constraints

- Work only in the worktree `/Users/nico/src/musicforge-wt-page-back`, branch `web/book-style-page-back`. No `cd` in Bash: absolute paths, `git -C`, `npm --prefix`. One literal command per Bash call, no shell variables or loops.
- Run `npm --prefix /Users/nico/src/musicforge-wt-page-back/frontend ci` once before any test. Run long commands in the foreground.
- Gates, all four after every task: `npm --prefix /Users/nico/src/musicforge-wt-page-back/frontend test`, `npm --prefix /Users/nico/src/musicforge-wt-page-back/frontend run lint`, `/Users/nico/src/musicforge-wt-page-back/frontend/node_modules/.bin/tsc -b /Users/nico/src/musicforge-wt-page-back/frontend` (never `npm --prefix … exec`), `npm --prefix /Users/nico/src/musicforge-wt-page-back/frontend run build`. With `npm --prefix`, use `test --` to pass arguments, for example `npm --prefix /Users/nico/src/musicforge-wt-page-back/frontend test -- src/hooks/songArrivalLogic.test.ts`.
- Known failing test on a laptop, not a regression: `frontend/src/hooks/useIncludeStamp.import.test.tsx`.
- Browser tests run headless on Edge (`channel: 'msedge'`) with `--mute-audio`; never headed. Use port 5186 for this lane's dev server and e2e; never touch 5173 or 5180. The port is set with `env PLAYWRIGHT_PORT=5186` in front of the command. On WebKit locally: no video, `trace: { mode: 'retain-on-failure', screenshots: false }`.
- Reader-facing strings live in copy files, not components. This plan adds none. No element may take the accessible names "Chart Options" or "Chart Viewing Options".
- The PDF viewer and BarStock viewer share UX patterns: a change to one is made to the other.
- Pure decisions live in `*Logic.ts` files with unit tests; components are thin.
- An import of un-mocked `src/firebase.ts` in a unit test fails on CI; mock it as neighbouring tests do.
- Commit on the branch after each task; do not push, open a pull request, or merge.
- Never read `.env` files. Never touch `lilypond-data`.

## Task 1: the pure pieces (tickets, the arrival page, the reducer flag, the toast rule)

Nothing in the app changes behaviour after this task. Later tasks use these names exactly.

**Files:**
- edit `frontend/src/types/app.ts`
- new `frontend/src/hooks/songArrivalLogic.ts`, `frontend/src/hooks/songArrivalLogic.test.ts`
- edit `frontend/src/components/pdfViewerLogic.ts`, `frontend/src/components/pdfViewerLogic.test.ts`
- edit `frontend/src/components/barstockPagedLogic.ts`, `frontend/src/components/barstockPagedLogic.test.ts`
- edit `frontend/src/hooks/songViewerReducer.ts`, `frontend/src/hooks/songViewerReducer.test.ts`
- edit `frontend/src/components/pageCountToastLogic.ts`, `frontend/src/components/pageCountToastLogic.test.ts`, `frontend/src/hooks/usePageCountToast.ts`

**1. Types (`app.ts`).** Add `SongNavOptions` and change `SetlistNavigation` exactly as the Shared names block shows. Existing callers pass no argument and still compile.

**2. Tickets (`songArrivalLogic.ts`).**

```ts
/** The page-back whose chart has not opened yet. `live` is its ticket, or null. `last` is the last ticket issued. */
export interface ArrivalTickets { live: number | null; last: number }
export const NO_ARRIVAL: ArrivalTickets = { live: null, last: 0 };

/** A page-back crossed to the previous song: a new ticket, which replaces any live one. */
export function issueArrival(t: ArrivalTickets): { tickets: ArrivalTickets; ticket: number };
/** Nothing is live any more: an open, a close, another song change, a page turn. */
export function voidArrival(t: ArrivalTickets): ArrivalTickets;
/** A load is about to open its chart. True only for the live ticket, which is then spent. An undefined ticket is false and leaves `live` as it was. */
export function redeemArrival(t: ArrivalTickets, ticket: number | undefined): { tickets: ArrivalTickets; arriveAtEnd: boolean };
```

Rules:
1. `issueArrival` returns `ticket = t.last + 1` and `{ live: ticket, last: ticket }`.
2. `voidArrival` returns `{ ...t, live: null }`; when `live` is already null it returns `t` itself.
3. `redeemArrival(t, undefined)` returns `{ tickets: t, arriveAtEnd: false }`.
4. `redeemArrival(t, n)` with `n === t.live` returns `arriveAtEnd: true` and `live: null`. With any other number it returns `arriveAtEnd: false` and `t` unchanged.

Tests (`songArrivalLogic.test.ts`), one `it` each: a first ticket is 1 and live; a second issue replaces the first (the first no longer redeems); the live ticket redeems once and not twice; a voided ticket does not redeem; `undefined` never redeems and does not void a live ticket; a stale ticket does not void the live one; tickets never repeat after a void.

**3. The arrival page (`pdfViewerLogic.ts`).** Add below `pageForOrientation`:

```ts
/**
 * The page a chart opens on when a page-back arrived from the next song: the
 * left page (1-based) of its last view, the page a forward turn ends on. Null
 * when there is nothing to apply: no intent, a following user (the leader
 * sets the page), or no pages counted.
 */
export function arrivalPage(input: { arriveAtEnd: boolean; isFollowing: boolean; numPages: number; pagesPerView: number }): number | null {
  if (!input.arriveAtEnd || input.isFollowing || input.numPages <= 0) return null;
  return pageForOrientation(input.numPages, input.numPages, input.pagesPerView);
}
```

Tests: no intent is null; following is null; 0 pages is null; 1 page, one per view, is 1; 4 pages, one per view, is 4; 4 pages, two per view, is 3; 3 pages, two per view, is 2; 2 pages, two per view, is 1; 1 page, two per view, is 1; and for 2 to 6 pages at one and two per view the result equals what repeated `computeNextPage(…, 'forward')` from page 1 ends on.

**4. The sentinel (`barstockPagedLogic.ts`).** Add above `clampPage`:

```ts
/** A page number that means "the last page, whatever the count turns out to be". clampPage turns it into the real last page. */
export const LAST_PAGE = Number.MAX_SAFE_INTEGER;
```

Tests: `clampPage(LAST_PAGE, 3)` is 2; `clampPage(LAST_PAGE, 1)` is 0; `clampPage(LAST_PAGE, 0)` is 0; `topRowOf([[0, 1], [2], [3, 4]], LAST_PAGE)` is 3.

**5. The reducer (`songViewerReducer.ts`).**
1. `SongViewerState` gains `/** The open chart was reached by a page-back from the next song and has not yet been put on its last page. */ arriveAtEnd: boolean;`. `initialState.arriveAtEnd` is `false`.
2. The actions `OPEN_PDF`, `OPEN_BARSTOCK`, `CATALOG_NAV_PDF` and `CATALOG_NAV_BARSTOCK` each gain `arriveAtEnd?: boolean`. Each sets `arriveAtEnd: action.arriveAtEnd ?? false` in the state it returns. So every open that does not say otherwise clears it.
3. `SWITCH_TO_DERIVED_CHART` and `SWITCH_TO_SHEET` set `arriveAtEnd: false` in the state they return (not on their early "nothing to do" returns).
4. New action `{ type: 'ARRIVAL_CONSUMED' }`: when `state.arriveAtEnd` is false it returns `{ state, effects: [] }` with the same state object; otherwise `{ state: { ...state, arriveAtEnd: false }, effects: [] }`.
5. Every other action leaves the field alone (`PDF_REFRESHED`, `UPDATE_RENDITION`, `CATALOG_NAV_START`, `CATALOG_NAV_FAILED`, `SET_SETLIST_INFO` and the rest).
6. Do not add `ARRIVAL_CONSUMED` to `changesOpenChart` in `frontend/src/hooks/useSongViewerHelpers.ts`.

Tests (`songViewerReducer.test.ts`, a new `describe('arrive at the end')`): each of the four opens with `arriveAtEnd: true` sets it; each of the four without it clears a state that had it set; `ARRIVAL_CONSUMED` clears it and emits no effects; `ARRIVAL_CONSUMED` on a clear state returns the same object; `CLOSE` and `BROWSER_NAVIGATED_AWAY` clear it; `SWITCH_TO_DERIVED_CHART` then `SWITCH_TO_SHEET` both leave it false; `PDF_REFRESHED` and `UPDATE_RENDITION` keep it set. Fix any existing test or fixture that builds a `SongViewerState` literal by adding `arriveAtEnd: false`.

**6. The toast (`pageCountToastLogic.ts`, `usePageCountToast.ts`).** `PageCountInput` gains `/** The chart is on its first page. Default true. An arrival at the last page shows no "Page 1 of N". */ onFirstPage?: boolean;`. In `decidePageCountToast` the chart is still decided once when its count is first known (the memo is set the same way), and `show` becomes `numPages > visiblePages && (onFirstPage ?? true)`. In `usePageCountToast`, read `onFirstPage` from the input, pass it to `decidePageCountToast`, and leave the effect's dependency list as it is (the decision is made once, at the render where the count is first known). Neither viewer passes it yet.

Tests (`pageCountToastLogic.test.ts`): 3 pages, one visible, `onFirstPage: false` does not show and marks the chart decided; the same chart with `onFirstPage: true` afterwards does not show (already decided); omitted `onFirstPage` behaves as before.

Run the four gates. Commit: `Book-style page back, part 1: the pure pieces.`

## Task 2: the owner carries the intent (useSongViewer, SetlistViewer, App)

After this task `useSongViewer` exposes the intent and App hands it to both viewers, which accept it and do nothing with it yet. No behaviour changes in the app, because no viewer passes `{ arriveAtEnd: true }` yet.

Already in place from Task 1: `SongNavOptions` and the widened `SetlistNavigation` in `frontend/src/types/app.ts`; `NO_ARRIVAL`, `issueArrival`, `voidArrival`, `redeemArrival` in `frontend/src/hooks/songArrivalLogic.ts`; `arriveAtEnd` on `SongViewerState`, the optional `arriveAtEnd` on the four open actions and the `ARRIVAL_CONSUMED` action in `frontend/src/hooks/songViewerReducer.ts`.

**Files:**
- edit `frontend/src/hooks/useSongViewer.ts`
- edit `frontend/src/components/SetlistViewer.tsx`
- edit `frontend/src/App.tsx`
- edit `frontend/src/components/PDFViewer.tsx`, `frontend/src/components/BarstockViewer.tsx` (prop types only)
- new `frontend/src/hooks/useSongViewer.arrival.test.tsx`
- new `frontend/src/components/SetlistViewer.arrival.test.tsx`

**1. `useSongViewer.ts`.**
1. Two refs beside `setlistCallbacksRef` (about line 441): `const arrivalRef = useRef<ArrivalTickets>(NO_ARRIVAL);` and `const nextOpenArrivesRef = useRef(false);`.
2. Three small helpers, each a `useCallback` with no dependencies:
   - `beginPrevSong(opts?: SongNavOptions): number | null`. When `opts?.arriveAtEnd === true` (strictly: a toolbar button can pass a click event here), issue a ticket, store the new tickets in `arrivalRef`, return the ticket. Otherwise void `arrivalRef` and return null.
   - `redeemTicket(ticket: number | undefined): boolean`. Calls `redeemArrival`, stores the tickets, returns `arriveAtEnd`.
   - `voidTicket(): void`. Stores `voidArrival(arrivalRef.current)`.
3. In `dispatchAction` (about line 843), inside the existing `if (changesOpenChart(action))` block, call `voidTicket()`. Every open, close and chart switch ends a page-back still in flight. (A catalog open redeems its ticket while building the action, before this runs.)
4. `navigateCatalog(newIndex: number, arrivalTicket: number | null = null)` (about line 1636). At each of its four chart dispatches (`CATALOG_NAV_BARSTOCK` once, `CATALOG_NAV_PDF` three times) add `arriveAtEnd: redeemTicket(arrivalTicket ?? undefined)`. Redeem at the dispatch, after any await, never at the top of the function. The `CATALOG_NAV_START` and `CATALOG_NAV_FAILED` dispatches are unchanged.
5. `navigation` (about line 1730).
   - Setlist mode: `onPrevSong: (opts) => { const ticket = beginPrevSong(opts); setlistCallbacksRef.current?.onPrevSong(ticket !== null ? { arriveAtEnd: true, arrivalTicket: ticket } : undefined); }`, `onNextSong: () => { voidTicket(); setlistCallbacksRef.current?.onNextSong(); }`, `onPageTurn: voidTicket`.
   - Catalog mode: `onPrevSong: (opts) => navigateCatalog(state.catalogIndex! - 1, beginPrevSong(opts))`, `onNextSong: () => { voidTicket(); return navigateCatalog(state.catalogIndex! + 1); }`, `onPageTurn: voidTicket`. Keep returning the promise from both (an existing test awaits `onNextSong`).
   - Add the helpers to the memo's dependency list.
6. `setSetlistNav(nav: SetlistNavigation | null, opts?: SongNavOptions)` (about line 1764). First line of the function: `nextOpenArrivesRef.current = nav ? redeemTicket(opts?.arrivalTicket) : false;`. It must run before the value-equal early return. A call without `opts` (the keep-fresh emission `SetlistViewer` sends on every render) therefore sets the ref false and voids nothing. Update the `setlistCallbacksRef` type to `onPrevSong: (opts?: SongNavOptions) => void`.
7. `openPdfUrl` (about line 1225) and `openBarstock` (about line 1272): as the first statement, `const arriveAtEnd = nextOpenArrivesRef.current; nextOpenArrivesRef.current = false;`. Add `...(arriveAtEnd ? { arriveAtEnd: true } : {})` to the `OPEN_PDF` action, and to the `OPEN_BARSTOCK` action that `openBarstock` dispatches. `openBarstock`'s early `return false` (no chart text) comes after the read, so the ref is cleared there too. No other opener reads the ref.
8. `UseSongViewerReturn` (about line 328) and the returned object gain `arriveAtEnd: boolean` (from `state.arriveAtEnd`) and `consumeArrival: () => void` (a stable `useCallback` that dispatches `{ type: 'ARRIVAL_CONSUMED' }`). `setSetlistNav`'s declared type becomes `(nav: SetlistNavigation | null, opts?: SongNavOptions) => void`.

**2. `SetlistViewer.tsx`.**
1. The prop (about line 213): `onSetlistNav: (nav: SetlistNavigation | null, opts?: SongNavOptions) => void;`.
2. `loadSongRef` (about line 1125) and `loadSong` (about line 1169) take a third parameter `opts?: SongNavOptions`. Every existing caller passes one or two arguments and is unchanged.
3. `buildSetlistNav` (about line 1142): `onPrevSong: (opts) => { if (currentSongPosition > 0) loadSongRef.current(orderedSongIndices[currentSongPosition - 1], undefined, opts); }`. `onNextSong` is unchanged.
4. `commitSelection` inside `loadSong` (about line 1198): `onSetlistNav({ ...buildSetlistNav(index), canWriteItem: canWriteItemRef.current }, opts);`. This is the only place the options are handed back. Do not touch the open callbacks or the keep-fresh effect (about line 1580), which keeps calling `onSetlistNav(nav)` with one argument.
5. Also in `App.tsx`, the inner route component that forwards `onSetlistNav` to `SetlistViewer` (about line 289): widen its own `onSetlistNav` prop type the same way if the compiler asks.

**3. Viewer props.** In `PDFViewerProps` (`PDFViewer.tsx`, beside `setlistNav` about line 91) and in the BarStock viewer's props interface (`BarstockViewer.tsx`, beside `setlistNav` about line 137) declare, with a one-line comment each, `arriveAtEnd?: boolean;` and `onArrivalConsumed?: () => void;`. Do not destructure or use them in this task.

**4. `App.tsx`.** On `<PDFViewer` (about line 1926) and `<BarstockViewer` (about line 1981) add `arriveAtEnd={songViewer.arriveAtEnd}` and `onArrivalConsumed={songViewer.consumeArrival}`.

**5. Tests at the owner (`useSongViewer.arrival.test.tsx`).** Model the file on `frontend/src/hooks/useSongViewer.integration.test.tsx`: copy its `vi.mock` block (AuthContext, api, StorageContext, usageBeacon), its `useHarness` and its StrictMode wrapper. Use `renderHook` and `act`. A helper `setlistNavFor(itemId, currentIndex)` returns a `SetlistNavigation` with `setlistId: 's1'`, `totalSongs: 3` and `vi.fn()` callbacks. A helper `commitAndOpenPdf(itemId, index, opts?)` does what `SetlistViewer` does: `setSetlistNav(setlistNavFor(itemId, index), opts)` then `openPdfUrl('blob:' + itemId, metadataFor(itemId))`, in one `act`. Cases:
1. **PDF to PDF page-back.** Open item 2 as a PDF. Call `navigation.onPrevSong({ arriveAtEnd: true })`. The setlist's `onPrevSong` mock was called with `{ arriveAtEnd: true, arrivalTicket: <a number> }`. Commit and open item 1 with that same object as `opts`. `songViewer.arriveAtEnd` is true and the viewer shows item 1.
2. **The toolbar's previous-song button.** Open item 2. Call `navigation.onPrevSong()`. The mock was called with `undefined`. Commit and open item 1 with no `opts`. `arriveAtEnd` is false.
3. **A click event as the argument** (`navigation.onPrevSong({ type: 'click' } as never)`) is treated as case 2.
4. **Consumed once.** After case 1, `consumeArrival()` makes `arriveAtEnd` false; a second call changes nothing and does not re-render (compare a render count as the idempotence tests in the model file do).
5. **Another open kills it.** `onPrevSong({ arriveAtEnd: true })`, capture the options, then commit and open item 3 with no options (another open got there first), then commit and open item 1 with the captured options: `arriveAtEnd` is false both times.
6. **Next song kills it.** `onPrevSong({ arriveAtEnd: true })`, capture, `navigation.onNextSong()`, then commit and open item 1 with the captured options: false.
7. **A page turn kills it.** `onPrevSong({ arriveAtEnd: true })`, capture, `navigation.onPageTurn?.()`, then commit and open with the captured options: false.
8. **Close kills it.** After case 1, `close()`; open any chart from the catalog: `arriveAtEnd` is false. And: `onPrevSong({ arriveAtEnd: true })`, capture, `close()`, commit and open with the captured options: false.
9. **A failed load leaves nothing behind.** `onPrevSong({ arriveAtEnd: true })` and no open at all (the load failed). Then `navigation.onPrevSong()` and a commit and open with no options: false.
10. **The keep-fresh emission does not spend the ticket.** `onPrevSong({ arriveAtEnd: true })`, capture; `setSetlistNav(setlistNavFor('i2', 1))` with no options (the re-send); then commit and open item 1 with the captured options: true.
11. **A crossing, PDF to BarStock, paging the catalog.** A catalog of two songs: index 0 a BarStock song with `chart_content`, index 1 a standard song. Open index 1 with `openFromCatalog(1)`; the viewer is `pdf`. `await navigation.onPrevSong({ arriveAtEnd: true })`: the viewer is `barstock` and `arriveAtEnd` is true.
12. **A crossing, BarStock to PDF, paging the catalog.** Catalog: index 0 standard, index 1 BarStock. Open index 1, page back with the intent: the viewer is `pdf`, `arriveAtEnd` true. Then `await navigation.onNextSong()`: `barstock`, `arriveAtEnd` false.
13. **Catalog, plain previous song:** `await navigation.onPrevSong()` gives `arriveAtEnd` false.
14. **The chords view clears it.** With `arriveAtEnd` true on a PDF, `switchToDerivedChart(…)` (see how `frontend/src/hooks/useSongViewer.chartOptionsCurrentKey.test.tsx` or the reducer tests build a `DerivedChart`): false; `switchToSheet()`: still false.

**6. Test at SetlistViewer (`SetlistViewer.arrival.test.tsx`).** Model it on `frontend/src/components/SetlistViewer.driveLilypond.test.tsx` or `frontend/src/components/SetlistViewer.navReemission.test.tsx` (same mocks, a setlist of three songs that open). Cases:
1. Open the second row; take the nav from the last `onSetlistNav` call; `await act(async () => { nav.onPrevSong({ arriveAtEnd: true, arrivalTicket: 7 }); })`. The `onSetlistNav` call for the first item has `{ arriveAtEnd: true, arrivalTicket: 7 }` as its second argument, and it comes before the open callback's call (compare `mock.invocationCallOrder`).
2. `nav.onPrevSong()` with nothing: the committing `onSetlistNav` call has `undefined` as its second argument.
3. `nav.onNextSong()`: second argument `undefined`.
4. A row tap: second argument `undefined`.
5. A later re-render's keep-fresh `onSetlistNav` call has one argument.

Run the four gates. Commit: `Book-style page back, part 2: useSongViewer carries the intent to the viewers.`

## Task 3: the PDF viewer arrives at the end

**Already in place:** `arrivalPage({ arriveAtEnd, isFollowing, numPages, pagesPerView }): number | null` in `frontend/src/components/pdfViewerLogic.ts` (the 1-based left page of the last view, or null for no intent, a follower, or no pages). `SetlistNavigation.onPrevSong(opts?: { arriveAtEnd?: boolean })` and `SetlistNavigation.onPageTurn?: () => void` in `frontend/src/types/app.ts`. `PDFViewerProps` already declares `arriveAtEnd?: boolean` and `onArrivalConsumed?: () => void`, and App passes them: `arriveAtEnd` is true when this chart was reached by a page-back and has not been put on its last page yet; calling `onArrivalConsumed()` makes it false. `usePageCountToast` accepts `onFirstPage?: boolean`.

**Files:**
- edit `frontend/src/components/PDFViewer.tsx`
- new `frontend/src/components/PDFViewer.arriveAtEnd.test.tsx`
- edit `frontend/src/components/PDFViewer.navLinger.test.tsx` only if an assertion there needs the new argument

**Behaviour, as rules:**
1. Destructure `arriveAtEnd` and `onArrivalConsumed` in the component's parameter list (line 165). Keep both in refs refreshed every render (`arriveAtEndRef`, `onArrivalConsumedRef`), so a callback built in an earlier render reads today's value.
2. One local function, used by rules 3 and 4:

   ```ts
   const applyArrival = (count: number) => {
     const target = arrivalPage({ arriveAtEnd: true, isFollowing: !!isFollowing, numPages: count, pagesPerView });
     if (target !== null) setCurrentPage(target);
     onArrivalConsumedRef.current?.();
   };
   ```

3. **The normal path, no flash.** In `onDocumentLoadSuccess` (about line 811), after `setDocPages(numPages)` and `setCountedUrl(pdfUrl)`: `if (arriveAtEndRef.current) applyArrival(rangePageCount(pageRange, numPages));`. The page and the page count land in one commit, so page one of the new chart is never drawn. `rangePageCount` makes this the last page of the song's own range in a PDF with many songs.
4. **The count is already known** (the same document, opened again with the intent). An effect: when `arriveAtEnd` is true and `countedUrl === pdfUrl` and `docPages > 0`, call `applyArrival(numPages)`. Dependencies: `arriveAtEnd`, `countedUrl`, `pdfUrl`, `docPages`. After rule 3 has run the prop is false, so this does nothing on the normal path.
5. **A failed load drops it.** At the top of `onDocumentLoadError` (about line 829): `if (arriveAtEndRef.current) onArrivalConsumedRef.current?.();`.
6. Leave the two reset effects (lines 485 to 496) and the rotation effect (lines 595 to 616) as they are. The rotation effect's `pageForOrientation(currentPage, numPages, pagesPerView)` returns the same page `applyArrival` set, so it does not fight.
7. **A page-back records the intent.** In the key handler's `case 'prev-song':` (about line 772): `setlistNav?.onPrevSong({ arriveAtEnd: !isFollowing });`. In `onTouchEnd`, the swipe right at the first page (about line 1026): `setlistNav.onPrevSong({ arriveAtEnd: !isFollowing });`. Do not add `resetInactivityTimer()` or anything else that shows the toolbar: a song change by key or pedal leaves it hidden (the commit before this work removed those calls; `PDFViewer.navLinger.test.tsx` holds it).
8. **The toolbar's buttons do not.** At line 1327 pass `songNav={songPositionNav ? { onPrev: () => songPositionNav.onPrevSong(), onNext: () => songPositionNav.onNextSong() } : null}`, so the button's click event is not handed on as options.
9. **A page turn voids a page-back still loading.** Call `setlistNav?.onPageTurn?.()` in `case 'prev-page':` and `case 'next-page':` of the key handler, and in `onTouchEnd` on the two swipe page turns (about lines 1038 to 1044, inside each `if`). Not in `applyArrival`, not in the reset effects, not in the rotation effect.
10. **The toast.** Pass `onFirstPage: currentPage === 1` to `usePageCountToast` (about line 424).
11. Nothing changes for a chart of one page, for a forward song change, or for any open that is not a page-back: `arriveAtEnd` is false and none of the rules fire.

**Tests (`PDFViewer.arriveAtEnd.test.tsx`).** Model the mocks on `frontend/src/components/PDFViewer.pageRange.test.tsx` (its `react-pdf` mock reports a document through `onLoadSuccess` on a timer; make the page count settable per test) and the nav on `frontend/src/components/PDFViewer.navLinger.test.tsx`. Read the page from `screen.getByTestId('page-indicator')`. Use `rerender` to change `pdfUrl`, `metadata` and `arriveAtEnd` together, as App does. Cases:
1. Portrait, 4 pages, `arriveAtEnd`: the indicator's first text is `(page 4 of 4)`, and `(page 1 of 4)` is never shown (collect the indicator's text on every render with a `MutationObserver`, or assert right after the load callback fires inside one `act`). `onArrivalConsumed` was called once.
2. Landscape (`innerWidth > innerHeight`, wide enough for a pair), 4 pages: `(page 3 of 4)`. 3 pages: `(page 2 of 3)`. 2 pages: `(page 1 of 2)`.
3. One page: `(1 page)`, and `onArrivalConsumed` called once.
4. A song of a PDF with many songs: a 10-page document, `metadata.pageRange = { first: 3, last: 5 }`, `arriveAtEnd`: `(page 3 of 3)`.
5. Without `arriveAtEnd`: `(page 1 of 4)` and `onArrivalConsumed` not called.
6. Following (`isFollowing`) with `arriveAtEnd`: `(page 1 of 4)`, and `onArrivalConsumed` called once.
7. Mounted on chart A at page 1, then `rerender` with chart B's URL and `arriveAtEnd: true`: after B's document loads the indicator reads B's last page. Then `rerender` with `arriveAtEnd: false` and a new URL for B (a key change): the indicator reads page 1.
8. A load error with `arriveAtEnd`: `onArrivalConsumed` called once.
9. The count already known: mounted and loaded without the intent, turn to page 2, then `rerender` with `arriveAtEnd: true` and the same URL: the indicator reads the last page and `onArrivalConsumed` was called.
10. ArrowLeft on page 1 with a setlist nav at index 1: `onPrevSong` called once with `{ arriveAtEnd: true }`. The same while `isFollowing` (not covered): called with `{ arriveAtEnd: false }`.
11. A swipe right on page 1: `onPrevSong` called with `{ arriveAtEnd: true }`.
12. The toolbar's Previous song control (from a setlist nav with a `setlistId`): `onPrevSong` called with no arguments (`expect(onPrevSong).toHaveBeenCalledWith()`).
13. ArrowRight on page 1 of 4 calls `onPageTurn` once; a swipe page turn calls it once; arriving at the end (case 1) does not call it.
14. No `Page 1 of N` toast on an arrival (query what `frontend/src/components/PageCountToast.test.tsx` queries); it still shows on a plain open of 4 pages.
15. The toolbar stays hidden through case 7 (hide it first with the timer as `PDFViewer.navLinger.test.tsx` does; after the song change and the load it is still hidden).
16. Leading a Groove Sync session (model on `frontend/src/components/PDFViewer.grooveSyncLeader.test.tsx`): through case 7 no `shareSong` call carries a page count together with the first page; the call after the load carries the count and the last view's page.

Run the four gates. Commit: `Book-style page back, part 3: the PDF viewer opens the previous chart on its last page.`

## Task 4: the BarStock viewer arrives at the end

**Already in place:** `LAST_PAGE` (`Number.MAX_SAFE_INTEGER`) and `clampPage(page, numPages)` in `frontend/src/components/barstockPagedLogic.ts`: `clampPage(LAST_PAGE, n)` is `n - 1`. `arrivalPage({ arriveAtEnd, isFollowing, numPages, pagesPerView }): number | null` in `frontend/src/components/pdfViewerLogic.ts` (1-based; null for no intent, a follower, or no pages). `SetlistNavigation.onPrevSong(opts?: { arriveAtEnd?: boolean })` and `onPageTurn?: () => void`. The BarStock viewer's props already declare `arriveAtEnd?: boolean` and `onArrivalConsumed?: () => void`, and App passes them: `arriveAtEnd` is true when this chart was reached by a page-back and has not been put on its last page; `onArrivalConsumed()` makes it false. `usePageCountToast` accepts `onFirstPage?: boolean`. The PDF viewer already does all of this (Task 3); this task gives the BarStock viewer the same behaviour.

**Files:**
- edit `frontend/src/components/BarstockViewer.tsx`
- new `frontend/src/components/BarstockViewer.arriveAtEnd.test.tsx`
- `frontend/src/components/BarstockPagedBody.tsx` is not edited

**Why a sentinel:** the body reports its page count from a passive effect, after it has painted. Setting the page then would show page one for a frame. The body clamps the `page` prop everywhere it uses it, so a page state of `LAST_PAGE` draws the last page from the first layout on.

**Behaviour, as rules:**
1. Destructure `arriveAtEnd` and `onArrivalConsumed`. `const startsAtEnd = !!arriveAtEnd && !isFollowing;`.
2. The page state (line 253) starts as `useState(() => (startsAtEnd ? LAST_PAGE : 0))`: a crossing from the PDF viewer mounts this viewer with the intent already set.
3. In the reset during render on a song change (lines 275 to 284), `setPage(0)` becomes `setPage(startsAtEnd ? LAST_PAGE : 0)`. The other resets there are unchanged.
4. `const shownPage = clampPage(page, numPages);` just below. Use `shownPage` in place of `page` in the three readers: the toast input (line 444), the key handler's `currentPage: page + 1` (line 917, now `shownPage + 1`) and the phone indicator (line 1378). The body still gets the raw `page`. Before the count is known `numPages` is 1, so `shownPage` is 0 and a key behaves as it does today on a chart not yet laid out.
5. `handleNumPages(n)` (lines 433 to 437) also runs `setPage(p => (p === LAST_PAGE ? Math.max(0, n - 1) : p));`, so the sentinel never outlives the first count.
6. **Consume, and cover a count already known.** One effect:

   ```ts
   useEffect(() => {
     if (!arriveAtEnd || countedSong !== pageSongKey) return;
     const target = arrivalPage({ arriveAtEnd: true, isFollowing: !!isFollowing, numPages, pagesPerView: 1 });
     if (target !== null) setPage(target - 1);
     onArrivalConsumed?.();
   }, [arriveAtEnd, countedSong, pageSongKey, numPages]); // plus what the lint rule asks for; read onArrivalConsumed through a ref
   ```

   On the normal path the page already draws as the last page and this only turns the sentinel into the real number and clears the intent. A follower consumes without moving.
7. **A page-back records the intent.** The key handler's `case 'prev-song':` (about line 946): `setlistNav?.onPrevSong({ arriveAtEnd: !isFollowing });`. `handleEdgeSwipe` (lines 285 to 288), the backward branch: the same call; add `isFollowing` to its dependency list. Nothing here shows the toolbar.
8. **The toolbar's buttons do not.** At line 1173: `songNav={songPositionNav ? { onPrev: () => songPositionNav.onPrevSong(), onNext: () => songPositionNav.onNextSong() } : null}`.
9. **A page turn voids a page-back still loading.** In the key handler's `case 'prev-page': case 'next-page':` call `setlistNav?.onPageTurn?.()` before `setPage`. Give the body a stable callback in place of `setPage`: `const handleBodyPage = useCallback((p: number) => { onPageTurnRef.current?.(); setPage(p); }, []);` with `onPageTurnRef.current = setlistNav?.onPageTurn` refreshed every render, and pass `onPageChange={handleBodyPage}` (line 1323). The callback's identity must not change between renders: the body is memoised. Rules 5 and 6 call `setPage` directly and do not go through it.
10. **The toast.** Pass `onFirstPage: shownPage === 0` and `page: shownPage` to `usePageCountToast` (about line 440).
11. **The metronome is left alone.** A song change already stops a playing metronome and clears the armed row and the playhead row; the preview on open puts no dot on the page; so nothing pulls the new chart off its last page. Play pressed there starts at the top and the page follows the dot to page one, as it does today from any later page. Do not change `armedMeasure`, `pagedMeasure` or the play effects.

**Tests (`BarstockViewer.arriveAtEnd.test.tsx`).** Model the mocks, `renderChart`, `setViewport`, `setlistNav()`, `LONG_CHART` (three pages at 768 by 1024) and `indicator()` on `frontend/src/components/BarstockViewer.paged.test.tsx`. Cases:
1. Mounted with `arriveAtEnd` (the crossing from the PDF viewer): the indicator's first text once the pages are laid out is `(page 3 of 3)`; `(page 1 of 3)` is never shown. `onArrivalConsumed` called once.
2. Mounted on a one-page song, then `rerender` with `LONG_CHART` under another title and `arriveAtEnd: true` (BarStock to BarStock, the same mounted viewer): `(page 3 of 3)`, never `(page 1 of 3)`.
3. A one-page chart with `arriveAtEnd`: `(1 page)`, `onArrivalConsumed` called once.
4. Without `arriveAtEnd`: `(page 1 of 3)`, `onArrivalConsumed` not called.
5. Following with `arriveAtEnd`: `(page 1 of 3)`, `onArrivalConsumed` called once.
6. After case 1, with `arriveAtEnd` now false in a `rerender`: ArrowLeft reads `(page 2 of 3)`, ArrowRight twice reads `(page 3 of 3)` and then calls `onNextSong` once. The keys work from the real page number.
7. After case 1, a re-layout (change the viewport as the model file's rotation or text-size tests do) keeps the reader on the page that holds the same row; the indicator never shows a page past the count.
8. ArrowLeft on page 1 with a nav at index 1: `onPrevSong` called once with `{ arriveAtEnd: true }`; while following and not covered: `{ arriveAtEnd: false }`.
9. A swipe back on page 1 (the body's edge swipe): `onPrevSong` called with `{ arriveAtEnd: true }`.
10. The toolbar's Previous song control: `onPrevSong` called with no arguments.
11. ArrowRight on page 1 calls `onPageTurn` once; a swipe page turn calls it once; ArrowLeft on page 1 (a song change) does not.
12. No `Page 1 of N` toast on an arrival; it still shows on a plain open (the model file's toast tests show how to query it).
13. The toolbar stays hidden through case 2 (hide it first as the model file's "ArrowRight does not make a hidden toolbar visible" test does).
14. With `arriveAtEnd` and the metronome panel open, no row is marked armed or playing on arrival; pressing Play then turns to `(page 1 of 3)` (model on the file's "metronome dot" tests).
15. The count already known: mounted and laid out without the intent, then `rerender` with `arriveAtEnd: true` and the same song: `(page 3 of 3)` and `onArrivalConsumed` called.

Run the four gates. Also run `npm --prefix /Users/nico/src/musicforge-wt-page-back/frontend test -- src/components/BarstockViewer` and `npm --prefix /Users/nico/src/musicforge-wt-page-back/frontend test -- src/components/BarstockPagedBody` and read the output for anything about pages. Commit: `Book-style page back, part 4: the BarStock viewer opens the previous chart on its last page.`

## Task 5: e2e across the two viewers, and a written check of what the units cannot see

**Already in place:** paging back from the first page of a chart (ArrowLeft, ArrowUp, PageUp, a pedal, a swipe) opens the previous chart on its last page, in the PDF viewer and the BarStock viewer, in a setlist and when paging the catalog. Forward is unchanged.

**Files:**
- new `frontend/e2e/book-style-page-back.spec.ts`

**Harness:** `frontend/e2e/pedal-key-sink.spec.ts` is the model: `vite --mode e2e`, every `/api` call mocked, a chart opened from `/browse`. Reuse its PDF song shape, its BarStock song (three or more portrait pages at 768 by 1024, with the `Screen.prototype` pin and the `va.vercel-scripts.com` route), its `page-indicator` and `barstock-page-indicator` test ids, and `frontend/e2e/fixtures/mock-4pages.pdf`. Paging the catalog by key needs no setlist and no Firestore. The toolbar's previous-song button exists only from a setlist, so it is covered by the unit tests of Tasks 2 to 4 and not here; say so in a comment at the top of the spec.

**The catalog for every test:** three songs in this order in both mocked catalog routes: `Aa Page Back Barstock` (the BarStock song), `Bb Page Back PDF` and `Cc Page Back PDF` (two standard songs). Route `**/api/v2/generate` to a URL per song (read the title from the request body) so each PDF has its own URL, both served from `mock-4pages.pdf`. Viewport 768 by 1024 unless a test says otherwise. If the catalog's paging order turns out not to be the mocked order, find the order the app uses, adapt the titles, and say so in the report.

**Tests:**
1. **PDF to PDF.** Open `Cc Page Back PDF`; the indicator reads `(page 1 of 4)`. Press ArrowLeft. The title shown is `Bb Page Back PDF` and the indicator reads `(page 4 of 4)`. The indicator is never seen at `(page 1 of 4)` for that chart: install a `MutationObserver` on the indicator's parent before the key press that records every text the indicator takes, and assert the record holds no `(page 1 of 4)` after the song changed.
2. **Forward is unchanged.** From test 1's end state press ArrowRight: `Cc Page Back PDF`, `(page 1 of 4)`.
3. **PDF to BarStock.** Open `Bb Page Back PDF`, press ArrowLeft on page 1: the BarStock chart is up and `barstock-page-indicator` matches `(page N of N)` with N of 3 or more (parse both numbers and compare them).
4. **BarStock to PDF, forward.** From test 3's end state press ArrowRight on the last page: `Bb Page Back PDF`, `(page 1 of 4)`.
5. **BarStock is the destination's own last page after a page turn.** From test 3's end state press ArrowLeft: page N-1 of N. ArrowRight: page N of N.
6. **PageUp and ArrowUp** each do what ArrowLeft does in test 1.
7. **Landscape.** Viewport 1180 by 820, open `Cc Page Back PDF`, ArrowLeft: `Bb Page Back PDF` at `(page 3 of 4)` with two page canvases visible.
8. **A swipe.** In a context with `hasTouch: true`, open `Cc Page Back PDF` and swipe right across the chart (dispatch `touchstart`, `touchmove`, `touchend` as an existing spec does; `frontend/e2e/barstock-paged-viewer.spec.ts` and `frontend/e2e/barstock-phone-pages.spec.ts` have swipes): `Bb Page Back PDF` at `(page 4 of 4)`.
9. **The toolbar.** In test 1, wait past the toolbar's hide time before the key press (as `frontend/e2e/viewer-toolbar-tap-to-hide.spec.ts` does), then assert `pdf-toolbar` is still hidden after the arrival.
10. **No toast.** In test 1 there is no `Page 1 of 4` text on the page after the arrival.

Run: `env PLAYWRIGHT_PORT=5186 npm --prefix /Users/nico/src/musicforge-wt-page-back/frontend run test:e2e -- e2e/book-style-page-back.spec.ts`. Then the neighbours, one command each, same prefix: `e2e/pedal-key-sink.spec.ts`, `e2e/barstock-paged-viewer.spec.ts`, `e2e/barstock-phone-pages.spec.ts`, `e2e/barstock-paged-metronome.spec.ts`, `e2e/landscape-split-view.spec.ts`, `e2e/viewer-toolbar-tap-to-hide.spec.ts`, `e2e/viewer-note-mark.spec.ts`. A failure that also fails on `origin/main` is reported as there before this work, not fixed. A failure this work caused is fixed in the viewer it belongs to, with the fix made to both viewers when it is a shared pattern.

**Report, do not fix** (in the final message, each with file and line):
1. Whether the crossing in test 3 or 4 shows the incoming viewer's toolbar, and for how long.
2. Anything seen in the indicator record of test 1 other than the old chart's page and the new chart's last page.
3. Any place found that opens a chart and can be reached while a page-back is still loading, other than those Task 2 covers.

Run the four gates. Commit: `Book-style page back, part 5: e2e across the two viewers.`

## By-eye steps

For a person, after the deploy, signed in at https://www.musicforge.org. "Chart A" is any chart of two or more pages; "the next song" is the one after it. A setlist with a sheet-music chart of two or more pages followed by any other song is enough for steps 1 to 6; step 7 needs a chord chart of two or more pages followed by any other song.

1. Open https://www.musicforge.org, open a setlist, open the song that comes after Chart A. Press the left arrow key. Pass: Chart A opens on its last page, and the page indicator says so. Fail: Chart A opens on page 1, or page 1 shows for a moment first.
2. At https://www.musicforge.org, from the end of step 1, press the right arrow key. Pass: the next song opens on its first page. Fail: any other page.
3. At https://www.musicforge.org, open a setlist, open the song after Chart A, bring up the toolbar with a tap, and use its Previous song button (or Previous song in the ⋯ menu). Pass: Chart A opens on page 1. Fail: it opens on its last page.
4. At https://www.musicforge.org on an iPad, open a setlist, open the song after Chart A and swipe right. Pass: Chart A opens on its last page. Fail: page 1.
5. At https://www.musicforge.org on an iPad with a page-turner pedal, open a setlist, open the song after Chart A, wait until the toolbar has gone, and press the pedal's back button. Pass: Chart A opens on its last page and the toolbar does not appear over it. Fail: page 1, or the toolbar comes up. (If Chart A is a chord chart and the song after it is sheet music, or the reverse, the toolbar shows for four seconds; that is as before and not a fail.)
6. At https://www.musicforge.org on an iPad held in landscape, open a setlist, open the song after a sheet-music chart of three or more pages, and press the left arrow or the pedal's back button. Pass: the chart opens showing its last two pages side by side. Fail: its first two pages, or its last page alone.
7. At https://www.musicforge.org, open a setlist, open the song after a chord chart of two or more pages, and press the left arrow key. Pass: the chord chart opens on its last page. Then press Play on the metronome. Pass: the page goes to the top and the dot starts there. Fail: the chord chart opens on page 1.
8. At https://www.musicforge.org, open a chart from Home (not from a setlist) and press the left arrow key on its first page. Pass: the catalog's previous chart opens on its last page. Fail: page 1.
9. At https://www.musicforge.org, open a setlist, open a song that follows one song of a PDF holding many songs, and press the left arrow key. Pass: that song's own last page shows, and the indicator counts that song's pages only. Fail: the last page of the whole PDF, or page 1.
10. At https://www.musicforge.org with two accounts in one band, the leader sharing a sheet-music chart from a setlist: the leader opens the song after Chart A and presses the left arrow key. Pass: the follower's screen shows Chart A, first its first page, then the leader's last page once the leader's chart has loaded. Fail: the follower stays on page 1 after the leader's chart is up.
