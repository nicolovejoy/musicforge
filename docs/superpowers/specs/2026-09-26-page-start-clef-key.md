# Clef and key signature at the top of every page — two lanes

**Status:** DRAFT 1, 2026-09-26. Source: Eric's request (pasted to Nico 2026-09-26, quoted in
full at the end). Rulings so far (Nico, 2026-09-26): the second compile runs on the **prod
backend**; the memo is written for Eric first, with the LilyPond developers' list as its
eventual destination, likely posted by Eric.

## The ask, in one paragraph

Eric's charts hide the clef and key signature on every line but the first
(`Include/staff-settings.ily:6-7`, `break-visibility = #all-invisible` on `Score.Clef` and
`Score.KeySignature`). On a two- or three-page chart the reader loses them after a page turn.
Where a chart has an explicit `\pageBreak` Eric adds a `\once \override ... =
#begin-of-line-visible` by hand, which brings them back on the first line of the new page. He
wants that to happen automatically after *automatic* page breaks too, without changing any
existing chart, and proposes it as a new `break-visibility` value in LilyPond itself,
`begin-of-page-visible`, delivered as a merge request to https://gitlab.com/lilypond/lilypond.

## Mental model (why this is not one new constant)

LilyPond lays out in two stages. Stage one cuts the music into lines and spaces every line.
Stage two stacks the finished lines onto pages. `break-visibility` is consulted in stage one,
when the broken clef and key items are created and their widths feed the line's spacing. Which
line starts a page is only known in stage two, over lines whose stencils are already final. So
"visible only where a page starts" asks stage one to know stage two's answer, and the answer
depends on the question: a visible clef and key take horizontal space, which can move the line
end, which changes line count and heights, which move the page breaks.

Eric's manual recipe works because a forced `\pageBreak` fixes the page start before spacing.

**Evidence in Eric's own repo:** `Include/hide-key-and-clef.ily` (Eric, 2026-06-30 and
07-02, included by no chart) is a prior attempt at exactly this: `after-line-breaking`
callbacks on Clef and KeySignature that read the system's `page-break-rank`. It is commented
out. `after-line-breaking` runs before page breaking, so the rank is not set yet — the same
loop, met once already.

This is the claim the spike (lane B) must confirm or overturn against the source. It is a
structural argument, not yet a reading of the code.

## Lane A — two-pass compile in our backend (Codex)

Gives Eric the behaviour now, on every chart the app renders, with no change to any chart.
**Backend only.** Branch off `main`, PR into `main`.

### Design

1. **Pass one** is today's compile (`app.py:_handle_lilypond_generate`, the
   `subprocess.run(['lilypond', '-o', ..., wrapper])` call around line 2103, `cwd` =
   `LILYPOND_DATA_DIR`), plus one include of ours that installs a `page-post-process` hook in
   `\paper`. After page breaking, the hook writes a small file next to the PDF listing, for
   pages 2..n, the `rhythmic-location` (bar . beat) of each page's first column (walk each
   page's `lines` → the paper system's `system-grob` → `ly:spanner-bound LEFT` → the
   `Paper_column` → `rhythmic-location`). The hook is cheap and always on.
2. **Decision:** if the PDF has one page, done — no extra cost, which is most of the catalog.
3. **Pass two** (multi-page only): recompile the same wrapper with the page-start list defined
   (a Scheme variable written into the wrapper text by `generate_wrapper_content`, or a
   sidecar `.ily` the wrapper includes). Our include's engraver, added to `Score` via
   `\layout { \context { \Score \consists #... } }`, acknowledges every `Clef` and
   `KeySignature` grob and, when the grob's column's `rhythmic-location` is in the list, sets
   that grob's `break-visibility` to `begin-of-line-visible`. That is Eric's manual recipe,
   applied by data instead of by hand. The `page-post-process` hook runs again in pass two and
   compares the new page starts with the input list.
4. **Convergence:** the added clef and key widen one line per page, which can in rare cases
   move a page break. If pass two's page starts differ from pass one's, run pass three with
   the new list, and stop there (cap of three passes; log the chart's `file_base` if it still
   disagrees, and ship pass three's PDF). Measure how often this happens on the corpus and
   record it in the PR.
5. **Where the include lives:** in our repo (for example `lilypond/page-start-clef-key.ily`),
   never in `lilypond-data/Include/` — Eric's tarball overwrites that directory on every
   catalog run (`lilypond_sources.py`). Reference it with `-I <abs path>` on the `lilypond`
   command or by absolute `\include` in the wrapper. It must not change the behaviour of a
   chart with an explicit `\pageBreak` and Eric's `\once` overrides (`Core/I Will Wait for
   You - Ly Core - Dm.ly`): the manual override already yields `begin-of-line-visible`, so the
   engraver's set is a no-op there.
6. **Cost and limits:** both passes run inside the same `NATIVE_PDF_SEMAPHORE` hold and the
   same 60-second budget today; measure a three-page chart's two-pass wall time locally on
   LilyPond 2.26.0 (the pin in `Dockerfile` and on the laptop) and raise the timeout only if
   the measurement says so. The cache key (`file_base`) is unchanged: the output is
   deterministic, so the S3 cache and the mini prewarm rig get the new behaviour for free on
   their next miss or warm.
7. **Compatibility:** no chart, wrapper or Include file changes. Charts that never hit page two
   compile exactly once, as today.

### Gates

- Extract the pass decision (pages → next action, list comparison, cap) into a pure function
  with unit tests; keep the subprocess plumbing thin.
- A real-compile test, skipped when `lilypond` is absent, on three multi-page cores (verify
  page count first; candidates by length: `Last Thing I Needed - Ly Core - E.ly`, `While My
  Guitar Gently Weeps - Ly Core - Am.ly`, `It's All Right With Me - Ly Core - Eb.ly`) asserting
  a clef and key signature stencil exists at the top of page two, and on one single-page core
  asserting one compile.
- Backend tests: CI's explicit pytest file list on the system python3 3.10 (bare `pytest`
  dies on #620).
- PR body: the measured two-pass wall time, the convergence rate on the corpus sample, and a
  three-step smoke on prod after deploy (open a known three-page chart; pass = clef and key
  at the top of pages two and three; fail = missing, or the chart's line breaks changed).

### Follow-up, not in this lane

Offer the same include to Eric for his own build (a two-run make rule), so his printed books
match the app. That is his repo and his call.

## Lane B — the source spike and memo (Opus, fresh session, `~/src/lilypond-mod`)

Upstream LilyPond is cloned at `~/src/lilypond-mod/lilypond` (v2.27.3-26 at clone time,
2026-09-26). No build is needed for the memo. A build is needed only if the memo says a merge
request is worth writing; that step uses LilyPond's CI container images, not Homebrew.

### Kickoff prompt (paste into the fresh session)

> Spike, read-only, time-boxed to two hours. Working dir `~/src/lilypond-mod/lilypond`, a
> clean clone of upstream LilyPond. Absolute paths, no `cd` in Bash. Do not build. Goal: a
> memo answering one question with evidence from the source — can `break-visibility` gain a
> value meaning "invisible except on the first line of a page" as a small, upward-compatible
> change, or does it require the page breaker to feed back into line spacing?
>
> Read in this order and cite file:line for every claim: `lily/item.cc` (`Item::break_visible`
> and how broken pieces get visibility), `scm/output-lib.scm` (the predefined
> `break-visibility` vectors and any procedure form), `scm/define-grob-properties.scm` and
> `scm/define-grobs.scm` (property type and defaults for Clef and KeySignature),
> `lily/paper-score.cc` and `lily/constrained-breaking.cc` (when line breaking runs and when
> system stencils are fixed), `lily/page-breaking.cc` and `lily/optimal-page-breaking.cc`
> (what page breaking knows about each system, and whether anything is re-typeset after a
> page break is chosen), `lily/paper-book.cc` and `scm/paper-book.scm` (`page-post-process`,
> what pages carry), and `lily/page-turn-engraver.cc` plus `lily/page-turn-page-breaking.cc`
> (the one place page structure already talks to engravers). Also check the git log and
> `Documentation/en/changes.tely` for anything page-aware added since 2.24.
>
> The memo goes to `~/src/musicforge/docs/superpowers/specs/2026-09-26-page-start-clef-key-memo.md`
> with these sections: (1) the two-stage order, with the exact call sequence and where a
> Clef's visibility is decided; (2) whether any existing hook lets a grob learn its page
> position before its stencil is final; (3) the three candidate designs — new vector slot or
> symbol value plus an iterate-until-stable page breaker; the page breaker scoring each
> candidate first line with two widths; a documented two-pass idiom using
> `page-post-process` and an engraver, shipped in `ly/` as a snippet rather than a core
> change — each with size, risk, and what upstream reviewers will ask; (4) a recommendation
> and a draft of a short lilypond-devel post, written so Eric can send it. Verify or
> overturn the supervising session's claim that this is a breaking-architecture change; say
> which. Do not write LilyPond code.

## Reply to Eric (draft, three sentences)

The property is decided while LilyPond is still spacing lines, before it knows where pages
will break, so an automatic version is a change to how breaking works rather than a new
constant; we are confirming that against the source this week and, if it holds, will draft a
short design post for lilypond-devel for you to send. In the meantime we are adding a two-pass
compile to the app so every multi-page chart shows the clef and key at the top of each page,
with no change to any chart file. The same include can run in your own build if you want the
printed books to match.

## Eric's request, verbatim

(Pasted 2026-09-26.)

> The normal behavior in LilyPond, following the usual custom in sheet music, is to reiterate
> the current clef and key signature at the beginning of every line. Lead sheets usually only
> show the clef and key signature at the beginning of a chart, to give more space for other
> musical information that is not redundant. Many lead sheets fit on one page, so the clef and
> key signature at the beginning of a piece is always visible. Unfortunately, we also have
> many lead sheets that require two pages, and sometimes even three pages. Some, but not all,
> publishers of lead sheets reiterate the clef and key signature at the top of these
> subsequent pages. Our feeling is that this is desirable, because the initial clef and key
> signature may not be visible after a page turn.
>
> LilyPond has a property called break-visibility that allows us to suppress the usual
> reiteration of the clef and key signature at the beginning of each line. By default, this
> property is set to the value begin-of-line-visible for Clef and KeySignature layout
> objects. We override this by setting the property for these objects to all-invisible
> instead, using these lines:
>
> `\override Score.Clef.break-visibility = #all-invisible`
> `\override Score.KeySignature.break-visibility = #all-invisible`
>
> This removes the clef and key signature from the beginning of every line except the very
> first line in the chart. However, we would like to make them visible at the beginning of the
> first line following every page break. In some cases, we have explicit page breaks in our
> charts, and in these cases we also make a one-time exception to make the clef and key
> signature visible:
>
> `\once \override Score.Clef.break-visibility = #begin-of-line-visible`
> `\once \override Score.KeySignature.break-visibility = #begin-of-line-visible`
>
> Using this along with an explicit page break causes LilyPond to reiterate the clef and key
> signature, but only on the first line of the new page.
>
> We would like to find a way to automate this behavior, so that it can be obtained following
> automatic page breaks as well as manually inserted page breaks. This should be implemented
> in a way that is completely upward compatible, that is, existing LilyPond sheets should not
> require any changes to keep their current behavior.
>
> From our perspective, the simplest way to make this available would be to offer a new value
> setting for the break-visibility property that indicates "invisible except on the first line
> of a new page". I propose the name begin-of-page-visible for this setting. Any other setting
> would have the same behavior as it currently has in LilyPond.
>
> User documentation of this property for the current development version of LilyPond is
> found on this page: https://lilypond.org/doc/v2.27/Documentation/notation/visibility-of-objects
> in section 36.7.4
>
> LilyPond source code is hosted on GitLab (not GitHub) here:
> https://gitlab.com/lilypond/lilypond
>
> This feature should be implemented as a pull request on this repository. It should be a
> small, well-organized, documented and tested change that follows the existing code style.
