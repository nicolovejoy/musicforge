# Round 2c brief: phone screens for a typeface comparison

Purpose: Nico is choosing between two interface typefaces, Plus Jakarta Sans and Instrument Sans. You draw ONE phone screen in Plus Jakarta Sans. The supervisor then makes the Instrument Sans copy by text substitution, so the two are identical except for the face. That only works if you follow the type rules below exactly.

Static mockup. iPhone portrait, root element exactly 390x844 px. No fake status bar, no home indicator, no browser chrome, no keyboard. Leave the top 12px of the root empty paper so content does not start at the very edge.

## Style source

Read `/Users/nico/src/musicforge-ux-overhaul/docs/mocks/2026-09-17-ux-overhaul/A2BottomBar.dc.html` (the iPad Home, direction A, navigation A2) and `AKit.dc.html`. Lift EXACT values for colors, hairlines, control borders, radii, icon stroke width and the icons themselves, button styles (primary is outlined ink, never filled; filled ember means an action, used only on Follow), row hover fill, the preferred-key marker, the key column, badges, the squared toggle. Warm paper ground, ink text, 1px hairlines as the only separators, no shadows, nearly square corners, ruled rows and never cards.

## Type rules for this round: ONE family, no serif

This round tests a single-family system. Do NOT use Newsreader or any serif. IBM Plex Mono stays for micro-labels only (11px, uppercase, 0.08em tracking, weight 500).

- The Google Fonts link must be exactly:
  `https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap`
- Every non-mono font-family declaration must be exactly this string, character for character:
  `font-family: 'Plus Jakarta Sans', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif`
- Weights: the "MusicForge" wordmark is 600 with `letter-spacing: -0.025em`, ember, upright, 22px. Page and section headings 600. Song titles and setlist names 500. Navigation labels and buttons 500. Body text, composer lines and ordinary metadata 400. Use 700 nowhere. No italics anywhere.
- Letter-spacing is `normal` everywhere except the wordmark and the mono micro-labels. Do not tune tracking or sizes to make this particular face fit; choose sizes that leave slack, because a second face with different widths will be dropped into the same layout.
- Sizes: song titles 17px on 22px lines; composer and metadata lines 13px on 18px; buttons and nav labels 14px (bottom tab labels 11px); headings 22px. Keys 15px weight 500.
- Long text must behave: song titles are single line with `white-space: nowrap; overflow: hidden; text-overflow: ellipsis` inside a flex child that has `min-width: 0`. Buttons never wrap: `white-space: nowrap`.

## Bottom tab bar (both screens)

Full width, 64px tall, paper ground, hairline on top, five equal destinations with a 24px icon above an 11px label: Home, Setlists, History, Forge Songs, Settings. Current tab marked by the 2px ember rule on the bar's top edge and ink label at weight 600; others muted. Reuse the iPad file's icons.

## Format rules (Design Component file). Failures are silent.

- Same file shape as the style source: doctype, head with exactly `<script src="./support.js"></script>`, body, `<x-dc>`, `<helmet>` with the one font link and the small style block (`body { margin: 0; }` and link colors), then one root div. NO other script tag. No double curly braces anywhere.
- Close every non-void element, double-quote every attribute, inline `style` attributes and no classes.
- Every group laid out with flex or grid plus `gap`; grids as `repeat(N, minmax(0, 1fr))`. No sibling margins.
- Root div exactly 390x844, `overflow: hidden`, explicit background. Add up the vertical rhythm so nothing clips except the intended last list row under the tab bar.
- Icons inline SVG, stroke based, `stroke="currentColor"`. No emoji or dingbats. The flat sign only inside key names.
- Hit targets at least 44px. Body text at least 4.5:1.

## Working rules

Write only the one file your task names, into `/Users/nico/src/musicforge-ux-overhaul/docs/mocks/2026-09-17-ux-overhaul/`. Absolute paths only, never change directory in Bash, no git, never open secret or environment files. Do NOT use the shared Playwright browser tools. To check a render, copy your file to your scratchpad and run headless Chrome from the command line:

    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless --disable-gpu --hide-scrollbars --window-size=390,844 --screenshot=SCRATCH/x.png file://SCRATCH/x.html

then read the PNG and delete it. Leave both checkouts free of stray files.

## Report

The file path, the vertical sums, how each function is reached, and any place where text is within about 10px of truncating or wrapping, since the second face will land in the same boxes. No flattery.
