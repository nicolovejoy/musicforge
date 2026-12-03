# Round 2b brief: the remaining pages in direction A, navigation A2

Working choice (not final): direction A "Paper and Studio" with navigation variant A2. Static mockups. iPad landscape, root element exactly 1180x820 px unless your task says otherwise.

## Style sources: copy them exactly

Read these first and lift EXACT values: colors, the Google Fonts link, the three families and fallback stacks, sizes, weights, letter-spacing, row heights, hairlines, control borders, radii, icon stroke width, button styles, the preferred-key marker, the key column.
- `/Users/nico/src/musicforge-ux-overhaul/docs/mocks/2026-09-17-ux-overhaul/A2BottomBar.dc.html`: the page frame. Every paper-ground page reuses its top strip (wordmark left, "Show band join QR" button right) and its bottom tab bar (Home, Setlists, History, Forge Songs, Settings) exactly, changing only which tab is current.
- `AKit.dc.html`: the primitives. Buttons (primary is outlined ink, never filled; danger; ghost; disabled is a dotted border), inputs, badges (mono uppercase text, no fill, no pill), rows (rest, hover, selected), toggle (squared), the sheet, the toast.
- `AViewer.dc.html`: the studio ground, for any page that is a live playing surface.

Rules of the direction: warm paper ground, ink text, mids are ink mixed toward paper, 1px hairlines are the only separators, NO shadows, nearly square corners, lists are ruled rows and not cards, serif (Newsreader) for song titles, composer lines, setlist names and other prose, Instrument Sans for interface text, IBM Plex Mono 11px uppercase with 0.08em tracking for micro-labels. Ember is the one accent: wordmark, current-tab rule, and at most one primary live action per page. A filled ember button always means an action. Do not invent colors, faces, radii, or shadows.

## Reskin, not restructure

Read the real component source named in your task and inventory what the page does today: every control, label, state, and piece of data it shows. Draw that same structure and those same functions in the new style. Keep the app's real labels word for word, including the exact accessible names "Chart Options" (the per-song modal) and "Chart Viewing Options" (the Settings sheet). Do not add features, sections, stats, or copy that the page does not have. Do not remove functions. Where the current layout is clearly broken for touch, fix spacing and target size only. The band and setlist model is under separate review, so do not redesign how bands or sharing work; draw what exists.

## Shared sample data, use it consistently

- Signed-in user: Nico, instrument Trumpet. Band: "Friday Swing".
- Setlists, most recent first: "Friday Rehearsal" (14 songs, played yesterday), "Standards Book" (212 songs), "Sunday Brunch" (9 songs), "New Tunes" (6 songs).
- Friday Rehearsal, in order with keys: All of Me C, Blue Bossa Cm, Autumn Leaves Gm, Caravan Fm, Body and Soul D♭, Bye Bye Blackbird F, But Not for Me E♭, Alone Together Dm, Bernie's Tune Dm, All the Things You Are A♭, Days of Wine and Roses F, Fly Me to the Moon C, Georgia on My Mind F, Satin Doll C.
- Composers where needed: Gerald Marks and Seymour Simons; Kenny Dorham; Joseph Kosma; Juan Tizol and Duke Ellington; Johnny Green; Ray Henderson; George Gershwin; Arthur Schwartz; Bernie Miller; Jerome Kern; Henry Mancini; Bart Howard; Hoagy Carmichael; Duke Ellington and Billy Strayhorn.
- The catalog has 832 songs. Today is Thursday 17 September 2026.

## Format rules (Design Component files). Failures are silent, follow exactly.

- Same file shape as the style sources: doctype, head with exactly `<script src="./support.js"></script>`, body, `<x-dc>`, `<helmet>` with the one Google Fonts link and the small style block, then one root div. NO other script tag. No double curly braces anywhere, including visible text.
- Close every non-void element, double-quote every attribute. Style with inline `style` attributes, not classes.
- Every group laid out with flex or grid plus `gap`; grids as `repeat(N, minmax(0, 1fr))`. No spacing by sibling margins or whitespace.
- Root div exactly the stated size, `overflow: hidden`, explicit background. Add up the vertical rhythm so nothing clips except an intended last list row.
- Icons: inline SVG, stroke based, `stroke="currentColor"`, the stroke width the style sources use; reuse their icons for the same meanings. No emoji, no dingbats. ♭ and ♯ only inside key names and chord symbols.
- No fake device chrome. Hit targets at least 44px. Body text at least 4.5:1 on its ground; control labels on the studio ground at least 7:1.

## Working rules

Write only the files your task names, into `/Users/nico/src/musicforge-ux-overhaul/docs/mocks/2026-09-17-ux-overhaul/`. Absolute paths only, never change directory in Bash, no git, and never open secret or environment files. Do NOT use the shared Playwright browser tools; other agents are using them. If you want to check a render, copy your file to your scratchpad and run headless Chrome from the command line, for example:

    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless --disable-gpu --hide-scrollbars --window-size=1180,820 --screenshot=SCRATCH/x.png file://SCRATCH/x.html

then read the PNG and delete it. Leave `/Users/nico/src/musicforge` and the worktree free of stray files.

## Report

File paths; the inventory of functions you found in the source and where each lives in the mock; anything in the current page that you think is wrong or confusing and drew as is, flagged for the later restructure; two sentences on the main risk. No flattery.
