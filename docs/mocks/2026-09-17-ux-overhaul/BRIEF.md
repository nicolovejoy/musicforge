# Round 1 mock brief: shared content and format rules

Four directions draw the SAME three screens with the SAME content. Only the visual treatment varies. Static mockups, no working controls, no scripts.

MusicForge is a web app for browsing and playing lead sheets and chord charts. It is used on an iPad on a music stand at band rehearsals, often in dim rooms, and on laptops and phones. Full spec: `docs/superpowers/specs/2026-09-17-ux-overhaul-design.md`.

## Files per direction (X is the direction letter)

1. Browse, root element exactly 1180x820 px. File `XBrowse.dc.html` (direction A names this one `Main.dc.html`).
2. Viewer, root exactly 1180x820 px. File `XViewer.dc.html`.
3. Kit, root exactly 700x820 px. File `XKit.dc.html`.

Write them into `/Users/nico/src/musicforge-ux-overhaul/docs/mocks/2026-09-17-ux-overhaul/`. Write nothing else anywhere. Do not run git. Do not touch `canvas.json` or this brief.

## Screen 1: Browse (iPad landscape)

- Top navigation: wordmark "MusicForge", then six tabs with icon and label: Home, Browse (current), Setlists, History, Forge Songs, Settings. At the far right a small "Show band join QR" icon button. Tap targets at least 44px tall with real spacing between them. The current nav is filed as cramped and hard to tap (#554); fix that in the design.
- Below: a search field with placeholder "Search 832 songs", a "Spin" dice icon button, and an "Add chart" button.
- A song list of ruled or carded rows, and an alphabet rail A to Z down the right edge with "A" current.
- Each row: title, composer line, and at the right the chart key. Two rows also show a second "preferred key" marker, a small distinct label meaning the user's own saved key.
- Rows, in this order (title / composer / key):
  1. All of Me / Gerald Marks, Seymour Simons / C
  2. All the Things You Are / Jerome Kern / A♭  (preferred key: F)
  3. Alone Together / Arthur Schwartz / Dm
  4. Autumn Leaves / Joseph Kosma / Gm  (preferred key: Em)
  5. Bernie's Tune / Bernie Miller / Dm
  6. Blue Bossa / Kenny Dorham / Cm
  7. Body and Soul / Johnny Green / D♭
  8. But Not for Me / George Gershwin / E♭
  9. Bye Bye Blackbird / Ray Henderson / F
  10. Caravan / Juan Tizol, Duke Ellington / Fm
- Row 2 is drawn in its hover or pressed state. The rest are at rest. If rows do not all fit at your row height, show as many as fit and let the last one clip at the frame edge like a real scrolled list.

## Screen 2: Viewer chrome over a chart (iPad landscape)

This is the live surface on a music stand. The chart page is the content; chrome must be quiet and must not move.

- The chart page: a white or paper-white sheet, portrait proportions, centered, as tall as the frame allows under the toolbar. It is a placeholder for an engraved lead sheet that we do not restyle: title "All of Me" centered at top in a plain serif, "Gerald Marks, Seymour Simons" small at right, then 6 systems. Draw each system as five thin black staff lines with four barlines, and chord symbols above in a plain bold serif: system 1 "C6  |  F7  |  D7  |  Gm", system 2 "B7  |  Em  |  G7  |  Am7  D7", repeat the pair for the rest. No notes needed. The sheet stays black on white in EVERY direction.
- Toolbar across the top, left to right: Close (X icon); song title "All of Me"; a key chip reading "C" that is the "Chart Options" button; then icon buttons Metronome, Share with band, Add to Setlist, Note, Listen, Print, More options. Each at least 44px with clear spacing. The current toolbar overflows at iPad widths (#340); fit it cleanly.
- A Groove Sync join badge, prominent and easy to tap (the current one is filed as too small, #554): text "Eric is leading" with a "Follow" action. Place it where a player would see it without it covering the chart.
- A floating metronome control, bottom right: tempo "120", a play button, and four beat dots with beat 1 lit.
- A page indicator "1 / 2", bottom center.

## Screen 3: Kit (the primitives)

One sheet, labelled sections, this content:
- Buttons: Primary "Add to Setlist", Secondary "Cancel", Ghost "Skip", Danger "Delete draft", Disabled "Publish". Show Primary also in hover and in keyboard-focus states.
- Inputs: a text input labelled "Title" with value "Blue Bossa"; a search input with placeholder "Search 832 songs".
- Labels and badges: format badges "STANDARD", "BARSTOCK", "PDF"; a status badge "LIVE"; a key chip "C"; a preferred-key marker "F".
- List row: rest, hover, selected. Use "Autumn Leaves / Joseph Kosma / Gm".
- Toggle: on and off, label "Show lyrics".
- A sheet fragment titled exactly "Chart Options" with subtitle "All of Me": a row of twelve key buttons C D♭ D E♭ E F G♭ G A♭ A B♭ B with C selected; an "Octave" stepper showing 0 with minus and plus; the "Show lyrics" toggle; a "Done" primary button.
- A toast: "Added to Friday Rehearsal".
- A small swatch strip of the direction's palette with hex or oklch values written under each swatch, and the type pairing named.

## Format rules (Design Component files). Every failure here is silent, so follow exactly.

Each file is exactly this shape, with NO script tag other than the support.js line:

```html
<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=...&display=swap">
  <style>
    body { margin: 0; }
    a { color: inherit; } a:hover { color: inherit; }
  </style>
</helmet>
<div style="width: 1180px; height: 820px; overflow: hidden; ...">
  ...
</div>
</x-dc>
</body>
</html>
```

- Keep the `<script src="./support.js"></script>` line exactly. Add no other script. No `{{ }}` holes anywhere, including in visible text.
- Canonical HTML: close every non-void element, quote every attribute with double quotes.
- Style with inline `style="..."` attributes on the elements, not stylesheet classes. The `<style>` block holds only the body reset, link colors, and `@font-face`-level things.
- Lay out every group with `display: flex` or `display: grid` plus `gap`. Grids use `grid-template-columns: repeat(N, minmax(0, 1fr))`. Never space siblings with whitespace or per-element margins.
- The root div has the exact fixed width and height given above, `overflow: hidden`, and an explicit background. Add up your vertical rhythm so nothing clips except the intended last list row.
- Fonts: only Google Fonts through the one `<link>` in `<helmet>`, each with a close-metric fallback stack. At most three families. Never Inter, Roboto, Arial, or Fraunces.
- Icons: inline SVG only, stroke based, one consistent stroke width, 20 or 24 px, `stroke="currentColor"`. Never emoji, never dingbat glyphs, never icon fonts. Use the text characters ♭ and ♯ only inside key names.
- No fake device chrome: no status bar, no browser frame, no keyboard.
- No filler: no invented stats, no extra sections, no lorem ipsum. Only the content listed above.
- Avoid the stock AI look: no gradient backgrounds as decoration, no rounded card with a colored left border, no glassmorphism.
- Text contrast: body text at least 4.5:1 on its ground; on the dark viewer ground aim for 7:1 for control labels.
- Hit targets in the mock at least 44px.

## What to return

A short report: the three file paths, the palette with values, the type pairing, and two sentences on the main tradeoff of this direction. No flattery.
