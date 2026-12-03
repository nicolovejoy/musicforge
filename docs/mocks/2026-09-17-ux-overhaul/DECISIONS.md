# Round 1 directions: the mock author's argument

Written by the Claude session that produced the mocks, 2026-09-17. This file argues a recommendation. Nico's rulings go in `docs/superpowers/specs/2026-09-17-ux-overhaul-rulings.md`, verbatim, and override anything here.

Canvas: https://claude.ai/artifact/PpQAM3Fb2tw9AuabGjGjSn
Working files: this directory. `BRIEF.md` is the shared content and format contract; re-seed the canvas from these files, never from the published page.

## The four directions

| | A Paper and Studio | B Studio throughout | C Stage | D Engraver |
|---|---|---|---|---|
| Shell ground | warm paper #F7F4EE | warm near-black #121110 | warm black #0E0C0A | ivory #FAF8F3 |
| Viewer ground | pinned dark #14110E | well #0D0C0B | black | ivory, light |
| Accent | ember #A84A20 on paper, #EE9468 on studio | ember #E9884D | molten ember #E8622C, flat blocks | oxblood #8C2B2B |
| Titles | Newsreader serif | Geist 500 | Big Shoulders Display caps | Cormorant Garamond |
| Interface | Instrument Sans | Geist | Barlow | Spectral SC |
| Labels | IBM Plex Mono | Geist Mono | display caps | small caps |
| Primary action | outlined ink | filled ember | ember block | solid ink |
| Dim-room viewer | yes | yes | yes | no |
| Leap from today | largest | smallest | large | largest |
| Token surface | two grounds, doubled pairs | one ground | one ground | one ground |

## Questions the mocks answer

1. **Does the viewer go dark?** Three of four say yes, and D's own author flags the light viewer as unsafe on a stand in a dim room. Recommendation: the viewer ground is dark in whatever direction wins. If D's look wins the shell, it takes A's studio viewer.
2. **Light shell or dark shell?** This is the real choice and it is a taste call: A and D against B and C. A light shell costs more to ship because the light tokens are unswept and about 100 raw black and white overlay utilities must be tokenized first. A dark shell ships on the tokens that exist.
3. **Serif titles?** A and D say yes. Song titles are the prose of this app, and a serif with a true italic separates content from controls without color.
4. **Where does ember go?** Every dark direction had to lighten #c45a2c to read, and A had to darken it to #A84A20 to pass 4.5:1 on paper. Whatever wins, the accent becomes a pair of tuned values, and body copy is never set in it.

## Findings worth keeping from any direction

- All four fixed #554 and #340 the same way: 48px toolbar and nav targets with real gaps, and a Follow badge in the gutter beside the page at 48 to 52px. That can ship under any direction.
- B's rule: a filled accent always means an action, a selected state is an accent outline. Removes an ambiguity the current app has.
- B and C both invented a "MY KEY" caption for the preferred-key marker. The current app shows it by color alone.
- A's page indicator in a reserved band costs about 4 percent of chart height. B overlays it in the page's bottom margin at no cost. Prefer B's.
- The flat sign ♭ is missing from every webfont tried. The system needs one deliberate fallback for ♭ and ♯, sized to match, in the key chip and key grid.
- C needed a danger color outside its palette, and D used its one mark for danger. The token set needs a danger pair regardless of direction.
- Three authors independently squared the toggle because only the key chip may be a pill. Keep that rule.

## Recommendation

**A as the system, with B as its dark appearance of the shell.** They share the same discipline: one warm neutral family, hairlines, no shadows, one tuned accent, mono micro-labels. A's studio viewer and B's viewer are nearly the same surface. Treat them as one token set with two shell appearances, ship B's dark shell first in phase 1 because it lands on the tokens that exist today, and add A's paper shell in phase 2 once the overlay sweep is done. The open sub-choice is the title face: Newsreader serif or Geist.

C is the most memorable and the right source for the Follow badge and the Home launcher's scale, but uppercase condensed titles slow scanning in a list of 832 songs. D is beautiful as an index and wrong for a stand.

Tradeoff of this recommendation: it is the restrained option, and the ask was "much sexier". If A and B read as too quiet on the canvas, the answer is C's scale and blocks applied to A's palette, which is a round 2 tie-breaker artboard, not a new direction.

## Verified

The assembled canvas was opened once in a browser on 2026-09-17: all twelve artboards lay out in four rows and render. Each direction's author also rendered their own three screens at exact size and reported no clipping.

## Round 2a: navigation variants of A (2026-09-17)

Ruling that prompted it is item 5 in the rulings file: A assumed, Browse folds into Home, Spin gains a source, bottom nav preferred on iPad. Canvas page "A navigation". Brief: `BRIEF-nav.md`.

| | A1 Top nav | A2 Bottom bar, one column | A3 Bottom bar with Spin, two panes |
|---|---|---|---|
| Browse | separate page | folded into Home | folded into Home |
| Destinations | 6, top | 5, bottom | 4 bottom, Settings top right |
| Spin | one source, in Browse | grouped control, two sources, in the action band | center of the bar, two sources, on every page |
| Catalog rows visible | 10 | 5 | 7 |
| Alphabet rail | full 24px pitch | compressed to 15px, scrub only | full 24px pitch |
| Portrait and phone | works as is | collapses cleanly | needs a separate one-column layout |
| Depends on setlists | no | lightly | heavily, the left pane is the last setlist |

What the drawing found:
- Folding Browse into Home costs catalog rows. A2 shows five, because search, the live row, and a 170px launcher band all sit above the list. The band should collapse or scroll away once the user starts scrolling the catalog; that is an interaction the static mock cannot show.
- A3's left pane is packed to the pixel at 400px. A fifth setlist or larger text does not fit. It wants either a wider pane or fewer sections.
- A3 moves Settings out of thumb reach. That is acceptable for a rarely used page, and it frees the bar for Spin.
- Both authors kept the Follow action as the one ember action on Home. A2 outlined it, A3 filled it. Pick one; B's round 1 rule says filled accent means action.

Recommendation: A2's model with A3's bar. One column is the layout that survives portrait, phone, and the bands rethink, and Spin in the bar's center with both sources is the strongest single idea in the round. Let the launcher band scroll away so the catalog gets its rows back. Keep A3's two-pane as the landscape enhancement to revisit after the rethink settles what a setlist is.
