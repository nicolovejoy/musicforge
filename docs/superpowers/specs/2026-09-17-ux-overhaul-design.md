# Web UX overhaul: new design system, mocks first

Status: DRAFT 1, 2026-09-17. Docs only. No code changes until Nico rules on the mocks.
Branch `design/ux-overhaul`, worktree `~/src/musicforge-ux-overhaul`. Platform: **Web**.

## Rulings so far (Nico, 2026-09-17, verbatim where quoted)

1. Scope: "a full overhaul, starting with mocks, new design system. much sexier."
2. Sources to borrow from: "you can ask prntd about the work we did there and copy some of those concepts. and/or raconte".
3. First deliverable is this docs-only audit spec, no code until directions are picked: "yes".
4. BarStock chart rendering: "joins the new design system, but can be a P2, not necessary at launch, either way."
5. Timing: reskin before launch, restructure after. Offered as option 1 of three, answered "go".
6. Runs in parallel with the bands/setlists rethink (`design/bands-setlists-rethink`, #551), on a separate branch. Codex is a candidate for the implementation lanes.

## What this is not

- Not a response to one walkthrough. #521 warns that one user's feedback is not a mandate; launch item L10 (walkthrough with real users) stays as written and its findings feed phase 3.
- Not a restructure of band, setlist, or sharing flows. Those wait on the rethink. L5 stays blocked there.
- Not a rename of the band / jam / group noun. That is roadmap open question 3.
- Not iOS. The SwiftUI app is frozen.

## Measured inventory (2026-09-17, main at 9cf12fc6)

Stack: Tailwind 3.4.18, PostCSS, no plugins, no `darkMode` key, zero `dark:` classes. Barlow via a Google Fonts link. Icons are `react-icons` Phosphor in 31 files plus 9 files of inline SVG. No component library, no `cn()` helper.

Tokens: about 40 `--mf-*` custom properties in `frontend/src/styles/theme.css`, exposed as Tailwind color names in `frontend/tailwind.config.js`. Token utilities appear 1,579 times; raw palette utilities 140 times. Residue: about 100 raw `black`/`white` opacity utilities on backdrops and print surfaces, and 43 hard-coded hex values in 7 files, of which the Google brand colors in `AuthMethods.tsx` are legitimate.

Theme: dark only in practice. A light token set exists in `theme.css` and is described there as unswept. `utils/theme.ts` can stamp `data-theme` but no UI calls it. The canvas sits on the slate ramp and the panels on the gray ramp, an inherited split the file itself calls out as a restyle job.

Primitives: five exist (`Modal`, `SettingsSheet`, `SettingsRow`, `ToggleSwitch`, `Tooltip`). There is no Button, Input, Card, Badge, Toast, Select, or Sheet. About 19 distinct modal or overlay implementations; five go through `Modal`.

Surface: 93 non-test `.tsx` files, 23,137 lines. Six files hold about 30 percent: `PDFViewer` 1674, `SetlistViewer` 1419, `BarstockViewer` 1393, `App` 1232, `GrooveSyncFollower` 1198, `SongwriterView` 1070.

Test coupling:
- `themeContrast.test.ts` parses `theme.css` and fails any text tier under 4.5:1. It gates every palette change, and it is the right gate.
- "Chart Options" is an exact accessible name in six e2e specs. "Chart Viewing Options" is its deliberately distinct Settings counterpart. Neither may change.
- The BarStock `.bs-*` classes are DOM contract: two e2e specs select on them and read computed font sizes.
- 58 unit assertions pin utility class names, for example `bg-accent-strong`, `bottom-4`, `max-h-[75vh]`, and one `querySelector('.absolute.bottom-4.right-4.z-40')`.
- Unit tests hold 398 `getByText`, 304 `getByRole`, 212 `getByLabelText`. Copy changes cost as much as class changes.

Known complaints already filed: #554 (Groove Sync join badge too small, top nav cramped and hard to tap), #340 (viewer toolbar overflow at iPad and phone widths), #19/#20 (dark mode and font size, to re-file as web-only), #131 (dark default on BarStock, invert for PDF charts), #383 (performance mode). The #268 freshen-up review listed nav naming, Settings grouping, modal inconsistency (`rounded-none` versus rounded), and background artwork legibility.

## The finding that shapes the plan

Because nearly every color already routes through `theme.css`, a new palette, radius set, and font reach **every** screen by rewriting one file plus the Tailwind font family. That includes the band and setlist screens, without touching their logic. So the rethink blocks **restructure** of those screens, not their **reskin**.

## What to borrow

From prntd ("Paper", `~/src/prntd/src/app/globals.css`, `~/src/prntd/docs/design-system.md`):
- Mids are ink mixed toward the ground, never a separate grey ramp.
- Hairline rules as the only separator. No shadows. Ruled rows in place of cards for lists.
- One reserved accent used in a counted number of places ("One Mark").
- Primary action is outlined ink, not a filled blob. Disabled is a dotted border, not faded opacity.
- The mono uppercase micro-label: 11px, 0.08em tracking.
- Ten dependency-free primitives with variants as plain const objects of class strings. No cva, no clsx.
- Contrast ratios computed and recorded per pair, AA binding.
- Process: persona and voice ruled first; several treatments of identical content on one canvas; decisions pasted inline as DECIDED; per-slice plans that cite the mock artboard as the spec.

From raconte ("ink and paper" plus "studio", `~/src/raconte/Raconte/Library/UI/InkSurface.swift`, `~/src/raconte/docs/mocks/2026-08-07-capture-landing/`):
- **Two grounds from one token set.** Warm paper for reading and browsing; a pinned near-black studio ground for the live surface, invariant to appearance. For MusicForge the studio ground is the viewer on a music stand and the Groove Sync follower.
- A higher contrast floor on the studio ground (raconte pins 7:1 there after 5.8:1 failed in the field).
- Serif for prose, sans for interface. For MusicForge, prose means song titles, composer lines, setlist names, and gig notes.
- Font and color applied together as one role, because the contrast floor belongs to the pair.
- Anti-motion on the live surface. Movement in peripheral vision is a defect while playing.
- Rule: darken a failing tone, never lower the floor.
- Process: mocks in HTML side by side; a `DECISIONS.md` by the mock author arguing a recommendation, paired with an owner-rulings file holding Nico's words verbatim; rulings restated at the top of each implementation spec.

Lessons both projects paid for: muted text tiers shipped under AA and had to be raised; a mock detail (toggle styling, a halo ring, icon-blue accent) was adopted and then dropped. Expect one round of reversal and keep rulings dated.

Not portable as files: prntd is Tailwind 4 CSS-first with Geist via `next/font`; MusicForge is Tailwind 3 with a JS config. The concepts port. Whether to move MusicForge to Tailwind 4 is its own decision, listed under open questions.

## Mock plan (phase 0)

Round 1 is drawn: canvas https://claude.ai/artifact/PpQAM3Fb2tw9AuabGjGjSn, working files and the author's argument in `docs/mocks/2026-09-17-ux-overhaul/` (`DECISIONS.md`). Rulings pending.

One Claude Design canvas, identical real content in every treatment, at two widths: iPad landscape 1180 wide, the music stand, and phone 390 wide.

Anchor screens, chosen to cover both grounds and the heaviest primitives:
1. Browse: song list, search, alphabet rail, top navigation.
2. Home: the performance launcher.
3. Viewer chrome over a chart: toolbar, key chip, Chart Options modal, metronome control, Groove Sync join badge. The PDF page itself is Eric's engraving and is shown as is.
4. Setlist detail: reskin only, current structure.
5. Settings with one sheet open.
6. Sign-in and first run.
7. One BarStock chart artboard, so the system is designed with the P2 in mind.
8. A primitives sheet: Button variants and states, Input, Badge, ruled row, Sheet, Modal, Toast, focus ring.

Treatments: three to four directions of the same DOM, then tie-breaker artboards that change one variable at a time (serif versus sans titles, accent hue, light versus dark default for the shell). Round 1 covers screens 1, 3, and 8 only, in every treatment, so a direction can be picked before the other screens are drawn once.

Round 1 directions:
- **A. Paper and Studio.** The raconte and prntd synthesis. Warm paper shell, pinned dark studio viewer, ink hairlines, serif titles, one accent.
- **B. Studio throughout.** Dark everywhere, same hairline and type discipline, warm near-black in place of today's slate and gray mix. The smallest leap from what testers know.
- **C. Stage.** Dark, higher drama: large display type, a single saturated accent carried from the forge orange, generous rows sized for a finger on an iPad.
- **D. Engraver.** Light, editorial, music-print heritage: serif forward, rule lines that echo staff paper, near-monochrome.

Each mock set ships with a `DECISIONS.md` that argues a recommendation. Nico's rulings go into `docs/superpowers/specs/2026-09-17-ux-overhaul-rulings.md`, verbatim.

## Phases after the ruling

- **Phase 1, before launch. Tokens and primitives.** Rewrite `theme.css` to the ruled palette on both grounds; extend `themeContrast.test.ts` to the new pairs and the studio floor; swap the font; add `frontend/src/components/ui/` with Button, Input, Badge, Row, Sheet, Toast on top of the existing `Modal`. No call-site changes beyond the token file, so every screen reskins at once.
- **Phase 2, before launch. Sweep.** Replace the raw black and white overlay utilities and stray hex with tokens. Move the 19 modal implementations onto `Modal` and `Sheet`. Adopt Button and Input at call sites, screen by screen, safe surfaces first. Fix #554 and #340 inside this sweep since both are tap-target and chrome problems. Wire the theme toggle if the ruling keeps two appearances (#19/#20).
- **Phase 3, after launch and after the rethink. Restructure.** Navigation, Home, Settings grouping, setlist and band screens, fed by the L10 walkthrough findings and the #551 outcome. Added 2026-09-17 from the #558 review: the read-only shared-setlist view with a Copy action (only the owner edits under the rethink), and the band badge on setlist rows becoming a "shared with" marker.
- **Phase P2. BarStock rendering** joins the system: chart typography, spacing, and color inside the `.bs-*` contract.

Each phase lands as small PRs to main. No long-lived code branch; `design/ux-overhaul` carries docs and mocks only.

## Safe and wait surfaces, for phase 2 adoption and phase 3

Not coupled to bands or setlists, safe to adopt primitives now: TopNav, Browse (`SongList`, `SongListItem`, `SearchBar`, `SearchOverlay`, `AlphabetSidebar`), History, SignIn, `AuthMethods`, Onboarding, `JoinLandingScreen`, About, How It Works, Terms, Privacy, What's New, Feedback, `InstrumentPickerModal`, `AddChartDialog`, `ChartOptionsModal`, `Metronome`, `PianoKeyGrid`, notes components, dashboard panels and person view, error fallbacks, and four of the five Settings sheets.

Coupled, reskin through tokens only until the rethink resolves: Home, `SetlistManager`, `SetlistViewer`, `AddToSetlistModal`, `GroupsSection`, `JoinBandModal`, the Bands sheet, `GrooveSyncFollower`, and the band-aware parts of `PDFViewer`, `BarstockViewer`, and `SongwriterView`.

## Codex lanes

Design judgment stays in the Claude session with Nico ruling by eye. Codex takes phase 1 and 2 implementation from briefs that cite the mock artboard as the spec. Every brief carries: the branch name under `codex/ux-`, the wait list above as files not to restructure, the two exact accessible names, the `.bs-*` contract, the full web gate (tests, `tsc -b`, lint, build), and the rule that a class-pinning unit test is rewritten to assert behavior or role, never deleted. Claude reviews each PR.

## Open questions

1. Light shell or dark shell as the default, or both with a toggle. The mocks answer this.
2. Typeface pair. Barlow stays, or a new sans plus a serif for titles. Self-host either way, replacing the Google Fonts link.
3. Tailwind 3 to 4. Not required for the reskin. Decide after phase 1.
4. Icon set. Stay on Phosphor through `react-icons`, or change.
5. Does the accent stay in the forge orange family.
6. Whether PDF charts get a dark invert on the studio ground (#131), which touches Eric's engraving and needs his view.
