# Home and Browse become one page (#1019)

**Web.** Plan of record, ruled by Nico 2026-11-27. Mocks: https://claude.ai/artifact/FGjvwL51onEctr4TFBj8hf (row 1 the phone, row 2 the wide screens; layout A is the one chosen).

## What was ruled

1. The menu has five tabs: Home, Setlists, History, Forge Songs, Settings. The Browse tab goes.
2. **Wide (1024 px and up: iPad landscape, desktop): two panes (mock A).** The launcher is on the left (search, recents, setlists, bands, the live Groove Sync row). The whole catalog is on the right, always open, with filter (All / Public domain), sort, Spin, Upload a PDF, "New setlist from these N songs" and the A–Z strip. The panes scroll on their own.
3. **Narrow (under 1024 px: phones, iPad portrait): stacked.** Search, recents, setlists and bands as today, then a Browse section. It is folded by default, showing a "Browse all N songs A–Z" bar with Spin and Upload a PDF under it. Unfolded, it shows the controls (pinned while the list scrolls) and the list. Once someone unfolds it, it stays unfolded on that device (localStorage).
4. **One search box.** Home's search filters the catalog; the floating type-ahead overlay goes. Narrow: typing hides recents, setlists and bands, and the filtered list sits under the box. Wide: typing filters the right pane and the left stays. Enter opens the first song shown. Clearing the box brings everything back.
5. **Upload a PDF always shows.** Tapped without Drive connected, it starts the Drive connect, then the upload (ruled 11-27, the yes or no owed from the walkthrough).
6. **`/browse` is an address, not a page.** It renders Home with the catalog in view: narrow, the Browse section unfolded and scrolled to; wide, Home as usual (the catalog is already open) with the search box focused. Bookmarks, "Search the whole catalog" from a setlist, the viewer's return path and the e2e specs that start at `/browse` keep working.

Taken without a ruling (an implementer may revisit, saying so in the PR): Browse's background image (`/images/browse-bg.jpg`) goes; the switch point is a Tailwind breakpoint at 1024 px (`lg`), read once per render, not a resize listener of our own.

## Where things are today

- Browse is inline JSX in `frontend/src/App.tsx` (the `/browse` route, about lines 1412 to 1515), fed by `useSongBrowser` (`frontend/src/hooks/useSongBrowser.ts`: search query, public-domain filter, sort). It has no infinite scroll: the whole list renders at once, and the page scrolls in `#root`, not the window.
- Home is `frontend/src/components/HomePage.tsx` (thin) and `homeLogic.ts` (ranking in `searchLauncher`, key handling in `getLauncherKeyAction`). Its footer has Spin and "Browse all N songs A–Z" (`onOpenBrowse`).
- `/browse` is named in `TopNav.tsx`, `topNavLayoutLogic.ts`, `searchOverlayLogic.ts` (the `f` search), `driveReconnectLogic.ts`, `songViewerReducer.ts` (a catalog-origin chart returns to `/browse`), `useSongViewer.ts` (three `navigate('/browse')`), `SetlistViewer.tsx` (Reconnect Google Drive to export), `routes/RouteHandlers.tsx`, and 36 e2e specs.
- Copy naming Browse: `frontend/src/content/features.json`.

## Phases

Each phase is its own PR, green on `npm test`, `npm run lint`, `tsc -b` and the touched e2e (headless Edge and WebKit, at 390, 820, 1180 and 1440 px wide), and goes to the preview host for a look before prod. Pure logic goes in `*Logic.ts` files with unit tests; components stay thin.

### Phase 1: lift Browse into a component (no visible change)

- Move the `/browse` route's JSX into `frontend/src/components/CatalogSection.tsx`, taking what it needs from `useSongBrowser` as props; `/browse` renders it unchanged.
- The A–Z jump takes a scroll root (the page today; a pane later), chosen in a logic file with unit tests. (Built 11-27: the infinite scroll this line first named never existed; its dead fields went.)
- Pass: every existing Browse e2e passes with no edits.

### Phase 2: wide Home, two panes

- At 1024 px and up, `HomePage` lays out the launcher (left, about 380 to 440 px) and `CatalogSection` (right). The right pane scrolls on its own, the A–Z strip jumps within it.
- Home's search drives the catalog filter. Settle one ranking: the list keeps Browse's filter and order, and Enter opens the first row shown; `searchLauncher`'s ranking is retired if nothing else uses it. A unit test pins what Enter opens for a typed query.
- The type-ahead overlay goes at this width. The Browse tab still exists in this phase.
- Pass: `home-launcher.spec.ts` updated; new e2e at 1180 and 1440 px: type a title, Enter opens it; Spin opens a song; the A–Z strip scrolls the pane, not the page.

### Phase 3: narrow Home, the folded Browse section

- Under 1024 px, `CatalogSection` sits under bands, folded by default; the fold state is stored per device (a key in localStorage, read through a small logic module). Spin and Upload a PDF show folded and unfolded. Controls pin while the list scrolls.
- Typing hides recents, setlists and bands and shows the filtered list under the box; the overlay goes at this width too.
- Pass: e2e at 390 and 820 px: folded on a fresh device, unfold, reload, still unfolded; type, Enter opens the first; clear, the sections return.

### Phase 4: the Browse tab goes, `/browse` becomes an address

- `TopNav` lists five tabs; `topNavLayoutLogic` drops the Browse case.
- `/browse` renders Home with the catalog in view (narrow: unfolded and scrolled to; wide: search focused). It does not change the stored fold state.
- The viewer's catalog origin returns to where the person was: `/` with the catalog in view. Update `songViewerReducer`, the three `navigate('/browse')` in `useSongViewer`, `driveReconnectLogic`, `searchOverlayLogic`, `SetlistViewer`'s reconnect link and `RouteHandlers` to the new home of each.
- Upload a PDF always shows; without Drive it starts the connect, then the upload.
- The background image on `/browse` goes.
- e2e: specs that start at `/browse` keep working through the address; specs that click the Browse tab move to Home.
- Pass: the full e2e suite on Edge; WebKit for the touched specs; no `Browse` tab in the nav at any width.

### Phase 5: Home's layout (added 11-28)

Ruled by Nico 2026-11-28: the box and Spin over a narrower two-column catalog on wide, recents as a grid, bands as one line, Upload a PDF in the menu bar. Spec `docs/superpowers/specs/2026-11-28-home-layout-and-lyrics-search-design.md`, plan `docs/superpowers/plans/2026-11-28-home-layout.md`. Search by lyrics is its own PR after it (`docs/superpowers/plans/2026-11-28-lyrics-search.md`).

### Phase 6: words and docs (was Phase 5)

- `features.json`, the How it works page and any help text that sends people to the Browse tab.
- The drafts of the rehearsal note and the first product email (both name Browse) are reworded if they go out after Phase 4.
- `docs/architecture.md` and `docs/technical-reference.md` where they describe Browse; close #1019.

## Not in scope

- #623 (Spin and Groove Sync as first-class Home actions) beyond where Spin sits.
- #1103 (SongForge on a phone), #1107 (the feedback button's label).
- Any change to what the catalog rows show.

## By eye, on the preview host (Nico)

- iPad landscape in Safari: the two panes, the right pane's scroll and A–Z strip by touch.
- A phone: the fold, the pinned controls, the search taking over the page.
- Desktop: the two panes at 1440 and in a narrower window either side of 1024 px.
