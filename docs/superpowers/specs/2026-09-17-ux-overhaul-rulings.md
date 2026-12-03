# Web UX overhaul: Nico's rulings, verbatim

Newest last. These override the spec and the mock author's `DECISIONS.md`.

## 2026-09-17

1. Scope: "a full overhaul, starting with mocks, new design system. much sexier. you can ask prntd about the work we did there and copy some of those concepts. and/or raconte"
2. Docs-only audit spec first, no code until directions are picked: "yes"
3. BarStock: "barstock rendering joins the new design system, but can be a P2, not necessary at launch, either way."
4. Timing, reskin before launch and restructure after, offered as option 1 of three: "go"
5. Direction and navigation, after seeing round 1: "let's assume A for now, but not final yet, now let's iterate on the A UX. give some options for nav. I think we subsume Browse in the home page, add all the functions from that page to the home page (including spin from all charts or spin from the most recent setlist used). I like bottom nav for ipads when doable. give me 3 variants of A with that in mind, including the one you have now as an option."

Read as: A is the working direction, not final. Browse folds into Home. Spin gains a source: all charts, or the most recently used setlist. Bottom navigation is preferred on iPad where it works.
6. Navigation, after seeing the three variants: "I'm thinking A2 as is. give me the other pages now"

Read as: working choice is A2, bottom bar with five destinations and Home in one column, exactly as drawn, without A3's center Spin. "Thinking" means not final. Draw the remaining pages in that style.
7. Typeface, after seeing the pages: "Plus Jakarta Sans  -- use that font and rework the canvas"

Read as: Plus Jakarta Sans replaces Instrument Sans as the interface face on every direction A screen. Whether it also replaces the Newsreader serif for titles was not stated; the canvas keeps the serif and carries one alternate Home with Jakarta throughout, for a ruling.
8. Typeface comparison. Nico pasted a typography recommendation he got from ChatGPT: Instrument Sans as one family for both the wordmark and the interface; wordmark 600 at -0.025em, headings 600, navigation and buttons 500, body 400, 700 only for rare emphasis; self-host via `@fontsource-variable/instrument-sans`; a typography-only trial through centralized font tokens; do not touch notation fonts, monospaced chord and lyric rendering, or imported PDFs. His ask: "give me a side by side of jakarta vs that for the iphone home page experience and 1 other iphone page that you think is a good one to choose by"

Note: Instrument Sans is the interface face direction A used before ruling 7. Not a ruling yet; the side by side is for choosing.
9. Face and serif, after seeing the phone side by side. Asked (1) Jakarta or Instrument and (2) serif titles or one sans everywhere: "1 instrumetn. 2 sans everywhere 3-6 let's discuss. go"

Read as: Instrument Sans is the interface face, superseding ruling 7. One sans family everywhere, so the Newsreader serif is dropped from titles, composers and setlist names; IBM Plex Mono stays for micro-labels. The type treatment is the one the phone mocks used (wordmark 600 at -0.025em, headings 600, titles, nav and buttons 500, body 400). Still open and under discussion: full-width pages, color-coded states collapsed to ink, how a selected option looks, the BarStock layout ideas.
10. Items 3 to 6, after reading the session's positions on each: "I love your pics and I'm happy to look at art boards. Just put them in front of me for anything that you want to see my eyeballs on. This is gonna be so great."

Read as: the positions are accepted as working choices. Full width for Setlists, Setlist detail and History with capped title columns; Settings stays a narrow left-aligned form. Color-coded states collapse to ink, mono labels and chevrons, keeping a danger color; the saved-offline state gets a distinct icon and is to be shown on an artboard. Filled ember stays reserved for actions; the selected-option treatment is chosen by eye from an artboard (ember fill, ember outline, ink fill). The BarStock column and beat-rail ideas are parked as a P2 exploration to test on three real charts; the launch reskin of BarStock is type, color and hairlines only.
11. Selected option and row states, after seeing the two decide-by-eye boards: "1 ember outline, lovely. 2 yeah, that's great. write the plan, /handoff"

Read as: a selected option is an ember outline (2px #A84A20 border, paper ground, ink text weight 600), overriding the session's ink-fill recommendation. Filled ember stays reserved for actions. The row-states board is accepted: color-coded states collapse to ink, icons and mono labels, one danger red #9B2C2C, the offline icon column as drawn, and the app's real offline labels. Next deliverable is the implementation plan.
12. Next job, before clearing context: "our next job is planning a phased approach to delivering both of these things ASAP as MVPs"

Read as: the next session plans one phased delivery that lands BOTH the web UX overhaul (this branch; phase 1 plan at `docs/archive.md`) and the bands/setlists rethink (PR #558, person-owned setlists, read-only shares, bundle file) as MVPs, as soon as possible. Inputs: the phase 1 plan, PR #558's problem statement and its "data architecture, then migration plan" sequence, and the coupling noted in the #558 review (read-only shared-setlist view is a new screen; #543, rules, rules tests and e2e all encode band-owned setlists; the Standards Book projection needs an owner).
