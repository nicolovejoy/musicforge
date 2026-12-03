# What drawing the pages found

2026-09-17. Each round 2b page was drawn by reading the real component first and keeping its structure, functions and labels. These are the problems the authors found in today's pages and drew as is. They are input to phase 3 (restructure) and to the L10 walkthrough, not rulings. Each claim names its source file so it can be checked before anyone acts on it.

## Decisions the mocks made that need a yes or no

1. **Full width everywhere.** Setlists, Setlist detail, History and Settings are narrow centered columns today (`max-w-2xl`, 448px for Settings). The mocks run them full width like the Home list, with fixed right-hand columns so key, tempo and chips align.
2. **Color-coded states collapsed to ink.** Today's pages use green, orange, cyan, sky, amber and emerald for prefetched, tempo override up or down, octave offset, and rendition chip groups. Direction A has one accent, so these became ink versus faint, chevrons, and mono labels. Needs an explicit ruling before it becomes a kit convention.
3. **Filled ember for a selected option.** The key grid and the instrument picker fill the selection with ember. That conflicts with the round 1 rule that a filled accent always means an action. Pick one: selection is an ember outline, or the rule is dropped.
4. **The editor keeps the app frame.** Today the app hides its header and navigation while a Forge Songs draft is open. The mock shows the A2 strip and bar.
5. **History key moved to the right-hand key column**, and the item count moved from the list footer to the header.
6. **BarStock chart goes beyond a reskin.** Measure columns are chart-wide and widen for a mid-bar change, and split measures get a beat-tick rail. Neither exists in `useSpacingReflow` or the `.bs-*` CSS. With lyrics, pickups and uneven rows the column template may not hold.

## Product gaps, by page

Sign in (`SignIn.tsx`, `AuthMethods.tsx`)
- No links to terms, privacy, or how it works, though those public pages exist. No password reset anywhere.
- The tip "Using an iPad? Sign in with Apple for seamless sync." is advice from the iPad app era and steers Drive-allowlisted Google users away from Google.
- The "or" divider sits only between Apple and Google, so it reads as Apple, or everything else. Three buttons of equal weight, no clear primary.
- `WelcomeScreen.tsx` is never imported. Dead code.

First run (`OnboardingModal.tsx`)
- Group labels are spelled "Bb Instruments" and "Eb Instruments" in ASCII; `InstrumentPickerModal.tsx` uses the flat sign. The mock uses the flat sign.
- The question asks for an "instrument transposition" while the subtitle says "main instrument".

Setlists (`SetlistManager.tsx`)
- No page heading and no song counts, so Home says "14 songs, played yesterday" and this page cannot.
- Every setlist must belong to a band, so all rows carry the same band badge and it tells the user nothing. This is the rethink's territory.
- The pencil icon means rename here and Forge Songs in the tab bar.

Setlist detail (`SetlistViewer.tsx`)
- No visible back control and no add-songs control. On an iPad the Setlists tab is the only way back.
- A key override is invisible: the row shows the effective key with nothing marking that it differs from the chart's key.
- Four separate bands (name, Spin, filter, Sort) take 232px before the first song.
- "Remove from setlist" is a bare trash icon with no confirmation.

History (`HistoryView.tsx`)
- After 24 hours every entry reads "1d ago", so a whole rehearsal looks identical. Bigger type does not fix that; the format loses the information. No day grouping.
- "(2 hidden)" is unexplained. It means entries whose song left the catalog.
- "Clear" is the page's only control and erases everything. No per-row delete. Rows give no sign they are tappable.

Settings (`SettingsPage.tsx`, `ChartOptionsSheet.tsx`)
- The About and Account summaries read as lists of links but each is one button.
- "toolbar 2 of 4" is opaque without the sheet open. The sheet's toolbar toggles have no group heading, and the "Listen with" service picker sits next to a "Listen" toolbar toggle.

Forge Songs (`SongwriterView.tsx`)
- It is two screens, a draft list and an editor, never both. The editor has no delete, no new draft, and no way to switch drafts without Back.
- No button is labelled Publish. The action is "Add to Catalog", "Update in Catalog", "Save to my charts" or "Update my chart", and it appears only in full-width preview.
- Four names for one thing: the tab says "Forge Songs", the list heading says "Song Forge", the code says SongForge, the docs say Songwriter.
- The metronome start is a 20px dot inside the tempo badge, the inline chord "fix" link is 10px text, and the "Saved" status vanishes while unsaved with no dirty-state text.

BarStock viewer (`BarstockViewer.tsx`)
- It scrolls and has no pages, so a page indicator is fiction on this surface.
- Its toolbar has controls the engraved-chart viewer does not: zoom, Spacing, barlines, Lyrics only, Set as default, Sheet music, auto-scroll. The mock reused the engraved viewer's toolbar, so those are not placed yet.

Every webfont tried lacks the flat and sharp glyphs. The system needs one deliberate fallback for them, sized to match, wherever key names and chord symbols are set.

## Not drawn yet

- Forge Songs draft list, and full-width preview with the publish action.
- The join-by-invite landing screen, sign-up mode, error and loading states.
- Setlist create panel, empty states, offline-save states, set breaks, the band note editor.
- The BarStock viewer's own toolbar controls.
- Portrait and phone widths for every page.
