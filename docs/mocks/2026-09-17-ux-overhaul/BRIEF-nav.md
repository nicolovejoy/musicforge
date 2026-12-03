# Round 2a brief: navigation variants of direction A

Direction A ("Paper and Studio") is the working direction. This round varies NAVIGATION and the HOME page only. Static mockups. iPad landscape, root element exactly 1180x820 px.

Nico's ruling: Browse is subsumed into Home. Home gains every function Browse had. Spin gains a source: all charts, or the most recently used setlist. Bottom navigation is preferred on iPad.

## Style source: copy it exactly

Read `/Users/nico/src/musicforge-ux-overhaul/docs/mocks/2026-09-17-ux-overhaul/Main.dc.html` (direction A Browse) and `AKit.dc.html` (direction A primitives) first. Lift EXACT values from them: every color, the font link and the three families with their fallback stacks, font sizes, weights, letter-spacing, row height, hairline color, control borders, radii, icon stroke width, the wordmark treatment, the preferred-key marker, the key column, the alphabet rail, the search field, button styles (primary is outlined ink, never filled), hover row fill. Reuse the same inline SVG icons for the same meanings. Do not invent new colors, faces, radii, or shadows. There are no shadows in this direction; 1px hairlines are the only separators. Ember appears only on the wordmark, the current-tab marker, the Follow action, and at most one more place you must name in your report.

## Functions the merged Home must carry (all of them, no others)

From today's Home:
- The big search field, placeholder "Play something…". It searches all 832 songs.
- A live Groove Sync row, shown only when someone is leading: "Eric is leading · All of Me" with a "Follow" action. Draw it present.
- Recent songs, up to six: All of Me, Blue Bossa, Autumn Leaves, Caravan, Body and Soul, Bye Bye Blackbird.
- Setlists, up to four, most recent first, with an "All setlists" link: "Friday Rehearsal" (14 songs, played yesterday), "Standards Book" (212 songs), "Sunday Brunch" (9 songs), "New Tunes" (6 songs).
- A one-line what's-new link: "What's new: Show melody an octave higher".
From Browse:
- "Add chart" button.
- The full A to Z song list with the alphabet rail, same rows, same content and order as Main.dc.html (title / composer / key, preferred-key markers on rows 2 and 4). Show as many rows as fit; let the last one clip at the edge of its scroll area like a real list.
Spin, now with a source:
- "Spin" picks a random song. Two sources, both reachable in one tap each: "All charts" (832) and the most recently used setlist, "Friday Rehearsal". Draw both choices visible, not hidden in a closed menu.

Navigation destinations after the merge: Home, Setlists, History, Forge Songs, Settings. The "Show band join QR" icon button also survives somewhere reachable.

## Format rules (Design Component file). Failures are silent, follow exactly.

- Same file shape as Main.dc.html: the doctype, the head with exactly `<script src="./support.js"></script>`, body, `<x-dc>`, `<helmet>` with the one Google Fonts link and the small style block, then one root div. NO other script tag. No `{{` anywhere.
- Close every non-void element, double-quote every attribute. Style with inline `style` attributes, not classes.
- Every group laid out with flex or grid plus `gap`; grids as `repeat(N, minmax(0, 1fr))`. No spacing by margins between siblings or by whitespace.
- Root div exactly 1180x820, `overflow: hidden`, explicit background. Add up the vertical rhythm so nothing clips except the intended last list row.
- Icons: inline SVG, stroke based, `stroke="currentColor"`, the same stroke width Main.dc.html uses. No emoji, no dingbats. ♭ only inside key names.
- No fake device chrome. No filler content beyond the lists above. Hit targets at least 44px; bottom-bar targets at least 56px tall since they are thumb targets on a held iPad.
- Body text at least 4.5:1 on its ground.

Write only your one file. No git. If you render it to check it, save screenshots only under your scratchpad or delete them, and leave `/Users/nico/src/musicforge` clean.

## Report

The file path, how each listed function is reached, the one extra place ember appears if any, and two sentences on this variant's main tradeoff. No flattery.
