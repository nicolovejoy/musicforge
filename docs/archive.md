# Archive

Everything listed here was deleted from the tree on 2026-09-22; the files are in git history — `git show fcd22360:<path>` recovers any of them (all were last present at that commit). One line per file: what it was, why it is gone.

## docs/archive/ — pre-existing (archived before 2026-09-09)

- `docs/archive/README.md` — the archive index this file replaces — retired, most of its one-liners are reused verbatim below.

- `2026-06-01-laptop-phases-roadmap-design.md` — laptop-only work roadmap while iOS compilation was blocked (no Xcode access) — historical.
- `2026-06-05-book-builder-verso-parity.md` — implementation plan for the book builder's verso-parity handling (#141 Phase 2) — shipped.
- `2026-06-05-cloud-phase2-bootstrap.md` — cloud-session bootstrap notes for #141 book export Phase 2 — historical.
- `barstock-cheatsheet.md` — BarStock format cheat sheet — superseded reference copy (see `docs/song-formats.md`).
- `book-builder-porting-notes.md` — developer notes for Eric porting the book-builder technique into his own repo — historical handoff.
- `book-export-design.md` — original books/setlists/book-PDF-export design — superseded by the shipped book builder.
- `claude-md-archive-2026-05-31.md` — rotated CLAUDE.md activity log, pre-2026-06 — session-specific.
- `claude-md-archive-2026-08-25.md` — rotated CLAUDE.md activity log, 2026-07-12 through 2026-08-24 — session-specific.
- `claude-md-archive-2026-09-03.md` — rotated CLAUDE.md activity log, pre-2026-09-02 entries — session-specific.
- `claude-md-archive-2026-09-10.md` — rotated CLAUDE.md "Active work" log, 2026-09-02 through 2026-09-09 — session-specific.
- `claude-md-archive-2026-09-11.md` — rotated CLAUDE.md "NEXT" log, 2026-09-10 — session-specific.
- `claude-md-archive-2026-09-13.md` — rotated CLAUDE.md "Currently active" log, 2026-09-11 through 2026-09-13 — session-specific.
- `claude-md-archive-2026-09-17.md` — rotated CLAUDE.md "Currently active" log, 2026-09-14 through 2026-09-16 — session-specific.
- `claude-md-archive-2026-09-18.md` — rotated CLAUDE.md log, 2026-09-17 — session-specific.
- `claude-md-archive-2026-09-19.md` — rotated CLAUDE.md log, 2026-09-18 — session-specific.
- `routing-plan.md` — URL routing plan for state-driven → react-router navigation — shipped.
- `song-data-model.md` — song data model challenges/options predating the current architecture — superseded by `docs/architecture.md` and `docs/data-model.md`.
- `2026-09-13-octave-audit-520.md` — #520 octave audit, MIDI corpus diff against Eric's melodies (2026-09-13); found three affected songs — findings actioned, Eric's fixes pushed, historical.

## docs/archive/ — 2026-09-09 pass (direction change to user-held data)

Archived when the project's storage model changed 2026-09-09 (see `docs/purpose.md`, `docs/user-held-data.md`, `docs/user-held-data-flows.md`): every Firestore/band/entitlement design doc below is either a shipped-feature historical record, a superseded proposal, or an event-specific runbook whose event has passed.

- `auth-domain-migration.md` — Apple sign-in auth-domain fix (jazz-picker.firebaseapp.com → www.musicforge.org) — code built 2026-08-08, historical.
- `band-setlist-authorization-model.md` — bands/setlists Firestore data model + authorization design — adopted and shipped 2026-09-06, superseded in direction.
- `barstock-core-design.md` — proposal to unify the chart engine (TS/Swift/Python) into one shared core — accepted 2026-06-25, build never started, stale.
- `camp-assumptions.md` — SAM Camp 2026-08-30 device/platform assumptions — camp is over.
- `docs/camp-instruction-card.html` — printable SAM Camp instruction card (HTML, 2026-08-25) — camp is over; removed 2026-09-22 in the sweep follow-up.
- `docs/camp-qr-card.html` — printable SAM Camp QR card (HTML, 2026-08-25) — camp is over; removed 2026-09-22.
- `docs/chart-options.schema.json` — JSON Schema companion to the never-adopted 2026-04 chart-options strawman; unreferenced by any code — removed 2026-09-22.
- `camp-offline-web.md` — offline/PWA design for camp (#256) — camp is over.
- `camp-readiness.md` — camp working roadmap/status tracker — camp is over.
- `camp-runbook.md` — camp day-of runbook — camp is over.
- `camp-smoke-tests-2026-08-28.md` — pre-camp smoke checklist — camp is over, checks completed.
- `chart-ingestion-problem.md` — problem statement for chart ingestion, no design — superseded by the 2026-09-09 import-path rethink.
- `chart-ingestion-reframe.md` — companion reframe of the ingestion problem — same reason.
- `chart-options-schema.md` — strawman parameter-system schema, dated 2026-04-18 — never adopted.
- `chord-docx-evaluation.md` — long format survey + converter spike for chord-docx ingestion — historical evaluation, tooling it describes has shipped.
- `chord-symbol-convention.md` — Brandt–Roemer chord-symbol spec for barstock — settled 2026-08-05 but unimplemented and untouched since, historical record.
- `chordpro-evaluation.md` — full ChordPro-vs-BarStock analysis — durable summary lives on in `docs/why-not-chordpro.md`.
- `chordpro-memo-for-eric.md` — memo to Eric summarizing the ChordPro evaluation — superseded by `docs/why-not-chordpro.md`.
- `cloud-queue-2026-09-04.md` — one-off queue of cloud-session prompts from 2026-09-04 — ephemeral, actioned.
- `deep-review-2026-07-12.md` — 38-agent deep review + #229 repro from 2026-07-12 — historical review record, findings actioned.
- `discussion-books-into-setlists.md` — books-into-setlists projection decision, DECIDED 2026-07-04 — shipped, Firestore-era mechanism.
- `follower-chart-latency.md` — follower chart-load latency investigation — shipped 2026-09-03 (timing telemetry), historical.
- `gig-notes-design.md` — band gig-notes design (per-song-in-setlist shared notes) — v1 scope agreed 2026-08-09, historical design record.
- `groove-sync-params-propagation-189.md` — chord-set propagation bug (#189) — fixed + merged 2026-06-22.
- `key-signature-page2-approaches.md` — untracked working note on book build pipeline layout resolution, 2026-07-01 — session-specific.
- `lilypond-cache.md` — description of the S3 read-through PDF cache — implementation detail, storage model changed under the new direction.
- `lilypond-to-barstock.md` — design for deriving barstock charts from LilyPond songs — shipped ahead of camp.
- `ly-to-barstock-qa-baseline.md` — QA baseline measurement run before #267 hardening — historical data point.
- `metronome-av-sync-plan.md` — metronome A/V sync design (#221) — phases 1-3 shipped 2026-07-11, remaining phase deprioritized.
- `mockups/camp-flyer/COPY.md` — camp flyer marketing copy — camp is over.
- `page-break-introspection-note.md` — untracked working note, companion to key-signature-page2-approaches.md, 2026-07-01 — session-specific.
- `param-gating-fix.md` — per-song param gating bug fix — SHIPPED 2026-08-02.
- `pdf-cache-contract.md` — cross-platform PDF cache identity contract (#163) — implementation detail, storage model changed under the new direction.
- `scroll-follow-leader-broadcast-silent.md` — Groove Sync leader-goes-silent bug investigation — root cause fixed 2026-08-17.
- `song-annotations-design.md` — per-user song annotations design (#288) — phase 1 shipped both platforms, Firestore-era storage.
- `song-chart-prefs-design.md` — Song/Chart split + per-song preference store proposal — DRAFT, no code depends on it, superseded by the direction change.
- `song-notes-design.md` — shared song-notes design — explicitly REVERTED, kept as design history.
- `staging-environment-plan.md` — staging-environment isolation proposal, 2026-06-15 — local-emulator piece shipped, rest never built.

## docs/archive/ — 2026-09-14 pass (roadmap draft 3)

Archived as part of the pruning pass called for at the end of `docs/roadmap.md` draft 3 (2026-09-14).

- `roadmap-public-launch.md` — the previous launch roadmap (four tracks) — superseded by `docs/roadmap.md`, 2026-09-14.
- `chart-ownership-and-audience.md` — DRAFT owner/audience model (Public / Bands / Private, no curator role) — superseded by `docs/user-held-data.md`, 2026-09-14.
- `data-sharing-model.md` — origin/ownership/audience layers (Curated / Mine / My-bands / Public-domain-UGC) — superseded by `docs/user-held-data.md`, 2026-09-14.

## docs/archive/superpowers/plans/ — SDD implementation plans (archived 2026-09-09)

Task briefs and implementation plans from shipped feature work; none referenced live from CLAUDE.md's `## Docs` index.

- `2026-08-16-scroll-follow-rebuild.md` — Groove Sync scroll-follow rebuild implementation plan — shipped, merged 2026-08-16/17.
- `2026-08-17-follower-convergence-controller.md` — follower convergence controller implementation plan (scroll-follow apply layer rebuild) — shipped, merged, Build 73 up.
- `2026-08-24-pre-freeze-b-builds.md` — pre-freeze B-builds task list, 2026-08-24 — camp is over.
- `2026-08-25-claude-md-cleanup.md` — CLAUDE.md bloat cleanup implementation plan — shipped; this is the practice that produced the rotation files this sweep now retires.
- `2026-09-04-ios-loop-feedback.md` — iOS in-app feedback via Loop (#402) — iOS decommissioned.
- `2026-09-04-key-canonicalization-arc.md` — key-form canonicalization arc implementation plan (#240, #397) — shipped, arc PRs 1-4 merged, #240 closed.
- `2026-09-04-key-picker-phone-layout.md` — key picker phone-width layout + stale-key capsule guard (#396) implementation plan — shipped, #396 closed.
- `2026-09-04-key-picker-targets-and-confirmation.md` — key picker targets + "Changing key" confirmation (#389) implementation plan — shipped, Build 86.
- `2026-09-04-loop-feedback-v1.md` — in-app feedback via Loop v1 (Web) implementation plan — shipped.
- `2026-09-04-mailing-list-resend.md` — mailing list on Resend (#398) implementation plan — shipped, #398 closed.
- `2026-09-05-410-settings-a1-web.md` — #410 Settings regroup variant A1 (Web) implementation plan — shipped.
- `2026-09-05-416-modal-chrome-a11y.md` — #416/#417/#418/#421 modal chrome a11y, Escape stack, badge layering, focus ring (Web) implementation plan — shipped, PR #425.
- `2026-09-05-419-ios-settings-parity.md` — #419 iOS Settings parity (A1 six rows) + #411 implementation plan — shipped, Build 88; iOS decommissioned.
- `2026-09-06-band-followups-440-442.md` — band ownership follow-ups: #440 rate limit + #442 stale band id — shipped as part of the band ownership arc.
- `2026-09-06-band-ownership-cross-user-writes.md` — band ownership and authorization plan — shipped 2026-09-06, rules deployed, Build 89.
- `2026-09-06-band-ownership-sdd-tasks.md` — band ownership SDD task plan (steps 2-5 + owner UI) — shipped, same arc.
- `2026-09-07-433-409-442-both.md` — #433 + #409 + #442 third leg implementation plan — shipped, PR #445.
- `2026-09-08-447-reset-charts-copy-and-list.md` — reset-all-charts copy + affected list (#447) implementation plan — shipped both platforms.
- `2026-09-08-449-draft-delete-visible-confirm.md` — SongForge draft delete visible two-tap confirm (#449) implementation plan — shipped.
- `2026-09-08-452-chart-open-key-capsule-ios.md` — chart-open key capsule, iOS half (#452) implementation plan — shipped, Build 90/91; iOS decommissioned.
- `2026-09-08-452-chart-open-key-capsule-web.md` — chart-open key capsule, Web half (#452) implementation plan — shipped.
- `2026-09-08-462-reset-charts-gate-and-list.md` — reset charts: disable gate + always-list confirm (#462) implementation plan — shipped, #463 #464.
- `2026-09-08-web-followups-chart-key-reset.md` — web follow-ups: stale-PDF guard, regenerate telemetry source, barstock key normalization, reset count implementation plan — shipped as #460/#461.

## docs/archive/superpowers/specs/ — SDD specs and design docs (archived 2026-09-09)

- `2026-08-07-cloud-chord-docx-assignment.md` — cloud assignment: chord-docx ingestion prep + auth-domain fix, 2026-08-07 — historical, actioned.
- `2026-08-07-cloud-travel-assignment.md` — cloud travel assignment brief, 2026-08-07 (container constraints) — historical.
- `RESULTS.md` — aggregate results log for the 2026-08-07 cloud travel assignment — historical.
- `2026-08-12-camp-sharing-design.md` — camp MVP sharing design (teaser page, funnel events, printed card) — camp is over.
- `2026-08-13-alignment-agreement.md` — caret-alignment agreement for docx-to-barstock conversion — historical, corpus numbers superseded; its JSON fixtures (`2026-08-13-alignment-after-anchoring.json`, `2026-08-13-alignment-after-bold.json`, `2026-08-13-alignment-after-widths-and-marker-guard.json`, `2026-08-13-alignment-baseline.json`) were unread by any test or script and deleted alongside it.
- `2026-08-13-ingestion-fidelity-plan.md` — ingestion fidelity implementation plan — historical, its baseline JSON deleted with it.
- `2026-08-15-pre-camp-roadmap.md` — pre-camp roadmap, 2026-08-15 — camp is over.
- `2026-08-15-roadmap-revised.md` — pre-camp roadmap revised, 2026-08-15 evening — camp is over.
- `2026-08-16-scroll-follow-redesign-design.md` — Groove Sync scroll-follow redesign design (#271/#280) — shipped, companion to the plan above.
- `2026-08-17-follower-convergence-controller.md` — follower convergence controller design — shipped, companion to the plan above.
- `2026-08-24-camp-prewarm-plan.md` — camp prewarm problem statement + plan — camp is over.
- `2026-08-24-rendition-recall-design.md` — rendition recall ("this song also lives elsewhere, in your key") design — agreed direction, build deprioritized post-camp, never built.
- `2026-08-26-landscape-fixes-plan.md` — landscape fixes (#343 web two-page follow, #317 iOS barstock width) implementation plan — shipped.
- `2026-08-29-camp-telemetry-dashboard-plan.md` — camp telemetry beacon + adoption dashboard implementation plan — shipped.
- `2026-08-29-groove-sync-telemetry-plan.md` — Groove Sync + app-open telemetry implementation plan — shipped.
- `2026-08-29-ios-telemetry-parity-plan.md` — iOS telemetry beacon parity implementation plan (#354) — shipped, Build 81; iOS decommissioned.
- `2026-08-31-dashboard-error-visibility-plan.md` — dashboard error visibility plan (#358 + #360 + #363) — shipped.
- `2026-08-31-multi-leader-groove-sync-ios-plan.md` — multi-leader Groove Sync, iOS plan — shipped for camp day 2; iOS decommissioned.
- `2026-08-31-multi-leader-groove-sync-plan.md` — multi-leader Groove Sync, followers pick a leader (Web) — shipped for camp day 2.
- `2026-09-03-dashboard-activity-panel-plan.md` — dashboard "Activity" panel (users and song opens over 24h/7d) — shipped.
- `2026-09-03-ios-parity-build-83-plan.md` — iOS parity Build 83 implementation plan — shipped; iOS decommissioned.
- `2026-09-03-pdf-load-timing-plan.md` — success-path chart load timing (`pdf_load_ok`) plan — shipped.
- `2026-09-04-follower-chart-cache-plan.md` — option B, in-memory follower chart cache — design only, gated on first `follow` telemetry rows, never built.
- `2026-09-04-follower-history-and-timing-followups-plan.md` — follower history (#367) + timing follow-ups plan — shipped.
- `2026-09-04-groove-sync-join-badge-plan.md` — Groove Sync join badge (#382) implementation plan — shipped.
- `2026-09-04-key-canonicalization-arc-design.md` — key-form canonicalization arc design (#240 remaining work + #397) — shipped, companion to the plan above.
- `2026-09-04-key-picker-phone-layout-design.md` — key picker phone-width layout design (#396) — shipped, companion to the plan above.
- `2026-09-04-key-picker-targets-and-confirmation-design.md` — key picker targets + confirmation design (#389) — shipped, companion to the plan above.
- `2026-09-04-loop-feedback-v1-design.md` — in-app feedback via Loop v1 design (#391) — shipped, companion to the plan above.
- `2026-09-04-mailing-list-resend-design.md` — mailing list on Resend design (#398) — shipped, companion to the plan above.
- `2026-09-05-416-modal-chrome-a11y-brief.md` — modal chrome a11y brief — shipped, companion to the plan above.
- `2026-09-05-419-ios-settings-parity-design.md` — iOS Settings parity design (#419) — shipped; iOS decommissioned.
- `2026-09-05-ios-settings-perf-investigation.md` — iOS Settings performance investigation (#411) — folded into the #419 fix; iOS decommissioned.
- `2026-09-05-settings-a1-spec.md` — Settings variant A1 spec (#410) — shipped.
- `2026-09-05-settings-about-nav-review.md` — Settings tidy, About page, nav review proposal (#410) — folded into the A1 spec above.
- `2026-09-05-song-corpus-export-automation-design.md` — song corpus export automation design — shipped, live end to end with split-recording.
- `2026-09-07-240-repair-key-forms-cloud-brief.md` — Arc PR 3 (`tools/repair_key_forms.py`, #240) cloud brief — shipped, #240 closed.
- `2026-09-07-396-cloud-brief.md` — key picker phone-width layout (#396) cloud brief — shipped.
- `2026-09-07-mailing-list-parity-and-leave-band-design.md` — mailing-list cleanup + iOS parity + leave-band stale id design — shipped, #443/#444.
- `2026-09-09-pdf-viewer-hide-timers-investigation.md` — PDF viewer hide-timers investigation — folded into the Sonnet hide-timer fix (#469).

## Top-level docs

- `docs/google-oauth-consent-screen.md` — Google OAuth consent-screen publish checklist — done, consent screen published 2026-09-14 (see `docs/launch-plan.md` §19).
- `docs/usage-dashboard.md` — usage dashboard platform note — shipped across #507/#519/#542/#544/#549, unreferenced.
- `docs/barstock-meta.md` — barstock engine rethink (Rust core M1-M5, chord-symbol conventions, format gaps) — superseded by the 2026-09-09 direction change; most surveyed work is shipped, stale, or overtaken.
- `docs/drive-launch-and-migration-plan.md` — Drive launch & migration plan (high-level), DRAFT 2026-09-12 — superseded by `docs/launch-plan.md`.

## docs/eric/ — past meeting agendas

Outcomes from both calls are recorded in `docs/decisions.md`.

- `docs/eric/2026-09-09-agenda.md` — Eric + Nico, 2026-09-09, ownership/audience/identity proposal — outcome recorded in `docs/decisions.md`.
- `docs/eric/2026-09-15-agenda.md` — Eric call, 2026-09-15 — outcome recorded in `docs/decisions.md`.

## docs/reviews/ — point-in-time review and handoff notes

Eight point-in-time review/handoff records for shipped or superseded work. `2026-09-20-591-public-domain-candidates.tsv` was moved (not deleted) to `docs/data/2026-09-20-591-public-domain-candidates.tsv` — it is data awaiting review, not a design record.

- `2026-09-13-517-fix-wave-1.md` — PR #517 fix wave 1 review notes — shipped.
- `2026-09-13-arrangement-integration-handoff.md` — web arrangement fixes integration handoff — shipped.
- `2026-09-13-backend-usage-design.md` — backend render-usage design proposal — unshipped, dropped; no schema/retention/quota was approved.
- `2026-09-13-drive-oauth-pr-body.md` — server-side Drive OAuth PR body draft — shipped as part of #506.
- `2026-09-13-drive-oauth-wave3.md` — Drive OAuth wave 3 / #512 implementation review — shipped as part of #506.
- `2026-09-13-ipad-web-smoke-agenda.md` — iPad web smoke agenda for a since-completed session — session-specific, actioned.
- `2026-09-13-lane-a-chart-options-current-key.md` — Lane A handoff: Chart Options uses the open arrangement key — shipped.
- `2026-09-13-setlist-spin-arrangement-lane-b-handoff.md` — Lane B handoff: saved setlist arrangement through Spin — shipped.

## docs/superpowers/specs/ and docs/superpowers/plans/ — later SDD records (deleted 2026-09-22)

Shipped-to-main, superseded, or session-specific SDD specs and plans from the live `docs/superpowers/` directories (distinct from the wholesale-archived set above, which was already moved under `docs/archive/superpowers/` back on 2026-09-09).

- `specs/2026-09-09-drive-storage-slice-1-design.md` — Drive storage slice 1 design — shipped (#475).
- `specs/2026-09-10-398-resend-sync-design.md` — mailing list on Resend sync design — shipped, Resend live end to end.
- `specs/2026-09-10-466-ios-barstock-defaults-design.md` — iOS barstock defaults design — iOS decommissioned.
- `specs/2026-09-10-481-drive-reconnect-design.md` — Drive silent-disconnect reconnect design (#481) — shipped.
- `specs/2026-09-11-eric-book-drive-publish.md` — Eric's book-to-Drive publish spec — shipped, `tools/publish_book_to_drive.py` in production use.
- `specs/2026-09-11-sonnet-light-lanes-plan.md` — Sonnet light-lanes session plan, 2026-09-11 — session-specific, actioned.
- `specs/2026-09-12-506-fix-wave-2.md` — #506 (server-side Drive OAuth) fix wave 2 — shipped.
- `specs/2026-09-12-privacy-page-consent-screen.md` — privacy page + consent screen brief — shipped (#508/#509).
- `specs/2026-09-13-506-fix-wave-3.md` — #506 fix wave 3 — shipped.
- `specs/2026-09-13-517-fix-wave-1.md` — #517 fix wave 1 brief — shipped.
- `specs/2026-09-13-codex-autonomy-charter.md` — Codex autonomy charter for cloud lanes — session-policy document, superseded by current lane-brief conventions.
- `specs/2026-09-13-codex-lanes-513-507.md` — Codex lanes #513 + #507 brief — shipped.
- `specs/2026-09-13-render-cost-per-user.md` — per-user render cost tracking proposal — unshipped, dropped.
- `specs/2026-09-14-524-multi-measure-chords-brief.md` — multi-measure chords brief (#524) — shipped.
- `specs/2026-09-15-drive-rollout-readiness.md` — Drive rollout readiness gate — shipped, Drive opened to all after 2026-09-21.
- `specs/2026-09-16-bands-setlists-rethink.md` — bands/setlists rethink seed doc — superseded by the DRAFT 9 problem statement (`2026-09-16-bands-setlists-problem-statement.md`, kept).
- `specs/2026-09-17-lane-brief-ux-phase-1.md` — UX overhaul phase 1 lane brief — shipped (#567/#570/#572).
- `specs/2026-09-17-lane-brief-rethink-3.md` — bands/setlists rethink lane 3 brief — shipped (#577).
- `specs/2026-09-18-lane-brief-ux-phase-1-hygiene.md` — UX phase 1 hygiene follow-up brief — its two items shipped (bg-live-tint in TopNav/SongwriterView, font imports in main.tsx); #568 stays open for its remaining items.
- `specs/2026-09-19-566-adversarial-review-brief.md` — #566 adversarial review brief — findings folded into the merge-day plan as B11-B15 + D1.
- `specs/2026-09-19-lane-brief-setlist-row-title-and-lyrics.md` — setlist row title + lyricsLanguage lane brief — shipped (#584).
- `specs/2026-09-20-b10-server-band-membership-brief.md` — B10 server-side band membership brief — shipped (#602).
- `specs/2026-09-20-cutover-write-fence-brief.md` — merge-day cutover write-fence brief — shipped, fence PR merged.
- `plans/2026-09-09-drive-storage-slice-1.md` — Drive storage slice 1 implementation plan — shipped (#475).
- `plans/2026-09-10-398-resend-sync.md` — mailing list on Resend implementation plan — shipped.
- `plans/2026-09-10-466-ios-barstock-defaults.md` — iOS barstock defaults implementation plan — iOS decommissioned.
- `plans/2026-09-10-481-drive-reconnect.md` — Drive reconnect implementation plan — shipped.
- `plans/2026-09-10-drive-polish-477-476.md` — Drive polish items #477 + #476 implementation plan — shipped (PR #478).
- `plans/2026-09-14-queue-531-532-pruning.md` — #531/#532 queue + doc pruning plan — shipped (PR #533).
- `plans/2026-09-15-dashboard-people-panel.md` — dashboard people panel implementation plan — shipped.
- `plans/2026-09-17-ux-overhaul-phase-1.md` — UX overhaul phase 1 implementation plan — shipped.
- `plans/2026-09-19-backlog-grooming.md` — backlog grooming plan, draft — never run, superseded by `docs/roadmap.md` and `docs/launch-plan.md`.
- `plans/2026-09-22-607-same-composer-collision.md` — implementation plan for preserving distinct Core arrangements on title collision (#607) — shipped, merged as PR #615.

## docs/superpowers/plans/ and docs/superpowers/specs/ — SDD records through 2026-10-31 (deleted 2026-11-13)

Plans, briefs and designs dated 2026-10-31 or earlier that no tracked file outside this list refers to (checked by file name with `git grep`). The work each one drove is in git history and the PRs; `git show 83e508e8:<path>` recovers any of them. Kept: every record still named by `CLAUDE.md`, `docs/decisions.md`, another live doc or a code comment, and the PostHog spec (its issue #510 is open).

- `plans/2026-09-24-626-round3-and-2b-ux-batch.md` — Plan: #626 round 3 + the 2b viewer UX batch — implementation plan, historical.
- `plans/2026-09-24-ux-main-safe-batch.md` — Plan: pre-launch UX polish that is safe on main — implementation plan, historical.
- `plans/2026-09-25-viewer-chrome-2b.md` — Viewer chrome lane: see-through PDF toolbar, silent page turns, roomier Barstock toolbar — implementation plan, historical.
- `plans/2026-10-01-lilypond-wasm-spike.md` — LilyPond WebAssembly Spike (gates 1 and 2) Implementation Plan — implementation plan, historical.
- `plans/2026-10-05-chart-ref-stage-1.md` — Chart Library Model Stage 1 (Rows and the Resolver) Implementation Plan — implementation plan, historical.
- `plans/2026-10-07-chart-ref-stage-1-minors.md` — Chart library stage 1 - review Minors 1–5 (Web) — implementation plan, historical.
- `plans/2026-10-08-chart-ref-stage-2.md` — Chart Library Stage 2 - Catalog Names Implementation Plan — implementation plan, historical.
- `plans/2026-10-13-drive-barstock-header-edit-rework.md` — 723 rework: the viewer never writes a chart's tempo - Implementation Plan — implementation plan, historical.
- `plans/2026-10-13-drive-barstock-header-edit.md` — A Drive BarStock chart's inline tempo and time-signature edits write to its own file (#721) - Implementation Plan — implementation plan, historical.
- `plans/2026-10-13-drive-chart-delete.md` — Delete a Drive-held chart from its viewer (#718) - Implementation Plan — implementation plan, historical.
- `plans/2026-10-16-735-metronome-space-follow-ups.md` — 735 - metronome Space follow-ups from the #732 review — implementation plan, historical.
- `plans/2026-10-16-737-barstock-key-chip-in-toolbar.md` — 737 - paged BarStock viewer: move the key chip (Chart Options opener) into the toolbar's button row — implementation plan, historical.
- `plans/2026-10-16-739-paged-viewer-space-escape.md` — Plan: #739 - Space and Escape dead in the paged BarStock viewer — implementation plan, historical.
- `plans/2026-10-16-740-paged-viewer-footer-rotation-chord.md` — 740 - paged BarStock viewer: footer over the page pill, rotation lands on the last page, wide chord overruns the barline — implementation plan, historical.
- `plans/2026-10-16-741-songforge-saved-before-first-write.md` — 741 - SongForge New Draft shows "Saved" before the first write — implementation plan, historical.
- `plans/2026-10-17-746-747-paged-viewer-follow-ups.md` — 746 + #747 - paged BarStock viewer follow-ups from the #740 review — implementation plan, historical.
- `plans/2026-10-17-751-space-closes-and-toggles.md` — 751 - Space with Chart Options or the ⋯ menu open closes it and toggles the metronome — implementation plan, historical.
- `plans/2026-10-17-752-docked-chart-tap-closes.md` — 752 - docked Chart Options: a tap on the chart closes the panel — implementation plan, historical.
- `plans/2026-10-17-753-print-one-tap.md` — 753 - Print opens the print dialog in one tap, both viewers — implementation plan, historical.
- `plans/2026-10-17-754-setlist-spin-sticky.md` — 754 - setlist Spin reachable from any scroll position — implementation plan, historical.
- `plans/2026-10-17-760-756-chart-options-focus-and-setlist-title-row.md` — 760 + #756 - Chart Options traps focus; setlist title row fits 390px — implementation plan, historical.
- `plans/2026-10-17-761-pdf-key-row-accidentals.md` — 761 - PDF viewer Chart Options key row: no double or triple accidentals — implementation plan, historical.
- `plans/2026-10-17-763-764-range-staff.md` — 763 + #764 - Chart Options range staff: nothing clips, accidentals spell by key — implementation plan, historical.
- `plans/2026-10-17-769-stale-in-catalog-draft.md` — 769 - a deleted Drive chart leaves its SongForge draft editable, not In Catalog — implementation plan, historical.
- `plans/2026-10-17-print-watch.md` — Print watch - report where a slow or gesture-less print spends its time — implementation plan, historical.
- `plans/2026-10-28-822-823-825-lanes.md` — Build plan: #822, #823, #825 as three lanes; #824 designed first — implementation plan, historical.
- `plans/2026-10-29-readability-sweep.md` — Readability sweep, 2026-10-29: find every unreadable text, stop new ones, fix today's — implementation plan, historical.
- `plans/2026-10-29-reliability-queue.md` — Reliability queue, 2026-10-29: #829, #830, #831 — implementation plan, historical.
- `plans/2026-10-31-barstock-print-as-page-images.md` — BarStock print as page images (#856, #857) — implementation plan, historical.
- `plans/2026-10-31-print-fixes-and-swipe-close.md` — Print fixes and swipe-down close (#856, #857, #858) — implementation plan, historical.
- `specs/2026-09-19-lane-a-migration-admin-tools-brief.md` — Brief - Lane A: the migration and Admin tools (B4, B8, B11, B15) — lane brief, historical.
- `specs/2026-09-21-607-same-composer-collision-brief.md` — 607 - a same-title collision must not make a chart vanish — lane brief, historical.
- `specs/2026-09-21-b1-owner-only-writes-brief.md` — B1 - only the owner writes (viewer overrides, gig notes, Add to Setlist) — lane brief, historical.
- `specs/2026-09-21-b2-no-cascade-group-delete-brief.md` — B2 - deleting a group deletes no setlists (no-cascade + an authoritative preview) — lane brief, historical.
- `specs/2026-09-22-611-overflow-setlist-note-inert-brief.md` — 611 - the ⋯ menu's "Setlist note" item opens nothing — lane brief, historical.
- `specs/2026-09-23-624-viewer-overlay-layering-brief.md` — 624 - metronome overlay under the ⋯ panel, and both opaque over the chart — lane brief, historical.
- `specs/2026-09-24-ux-low-hanging-before-launch.md` — Low-hanging web UX issues before launch - survey 2026-09-24 — spec, historical.
- `specs/2026-10-13-drive-barstock-header-edit-design.md` — A Drive BarStock chart's tempo and time signature: the viewer reads them, never writes them (#721, #723) — design, historical.
- `specs/2026-10-13-drive-chart-delete-design.md` — Delete a Drive-held chart from its viewer (#718) — design, historical.
- `specs/2026-10-17-ios-print-delay-research.md` — MusicForge iOS print delay - WebKit investigation — research note, historical.
- `specs/2026-10-23-three-lane-cloud-brief.md` — Three lanes, one cloud session: render base octave (#684), Settings appearance + cache (#563, #528), dashboard drill-down (#399) — cloud-session brief, historical.
- `specs/2026-10-24-metronome-control-and-mac-notice-cloud-brief.md` — Two cloud sessions, one lane each: the metronome floating control (#710); the macOS "Data Access Blocked" notice (#537) — cloud-session brief, historical.
- `specs/2026-10-24-two-lane-cloud-brief.md` — Two lanes, one cloud session: band join codes from the band name (#420); Settings cache and appearance follow-ups from the #810 review — cloud-session brief, historical.
- `specs/2026-10-24-two-session-cloud-brief.md` — Two cloud sessions, one lane each: redirect sign-in in the installed app (#372); the people panel's remainder (#479) — cloud-session brief, historical.
- `specs/2026-10-26-band-delete-and-signin-stream-cloud-brief.md` — Two cloud sessions, one lane each: the band Delete flow (#818); sign-in events in the dashboard stream (#815) — cloud-session brief, historical.
- `specs/2026-10-26-barstock-written-key-research.md` — BarStock in written pitch: code facts for the brief (research, 2026-10-26) — research note, historical.
- `specs/2026-10-26-barstock-written-pitch-cloud-brief.md` — One cloud session, one lane: BarStock chords in the player's written pitch (#197) — cloud-session brief, historical.
- `specs/2026-10-31-barstock-print-images-smoke.md` — BarStock print as page images: smoke (#856, #857) — smoke script, historical.

## docs/superpowers/ — November SDD records whose PRs merged (deleted 2026-11-13)

Each was checked against its merged PR and is named by no tracked file outside this list; `git show 83e508e8:docs/superpowers/<path>` recovers any of them.

- `plans/2026-11-01-print-cleanup-pagination-toolbar-note.md` — Four independent web lanes: pagination spill (#864), dead print code + one runner (#862), Setlist note toolbar pref (#863), and the handoff cleanup (#862 part 3) — merged as #874.
- `plans/2026-11-02-chart-viewing-options-rework.md` — Chart Viewing Options Rework Implementation Plan — merged as #870.
- `plans/2026-11-04-setlist-key-update.md` — Setlist key update from the viewer - Implementation Plan — merged as #889.
- `plans/2026-11-05-copy-confirm-dialog.md` — Copy/Duplicate confirm dialog Implementation Plan — merged as #890.
- `plans/2026-11-06-catalog-recently-added.md` — Catalog sorted by recently added (#882) — merged as #904.
- `plans/2026-11-06-ci-minutes.md` — CI: fewer billed Actions minutes (nightly weekly, push-to-main gated by changed paths) — merged as #898.
- `plans/2026-11-06-drive-won-title.md` — Drive-won rows show the catalog title (render on device, Gate B item c) — merged as #901.
- `plans/2026-11-06-faster-bundle-import.md` — Faster bundle import (#907, items 1 to 3 of the 2026-11-06 analysis) — merged as #909.
- `plans/2026-11-06-offline-key-change-notice.md` — Offline key change on a setlist-opened chart shows a notice (#888) — merged as #899.
- `plans/2026-11-06-one-core-two-rows.md` — One Core, two rows: the second row survives Drive-wins (render on device, Gate B item d) — merged as #905.
- `plans/2026-11-06-prefetch-skip-unresolved.md` — Setlist neighbour prefetch never asks the server for a chart it cannot resolve (#876) — merged as #897.
- `plans/2026-11-06-render-crumbs.md` — Render-on-device crumbs (telemetry + console) - plan — merged as #914.
- `plans/2026-11-06-setlist-search-catalog.md` — Setlist search widens to the catalog, with Add from the results (#884) — merged as #900.
- `plans/2026-11-07-fresh-device-fill.md` — Fresh-device fill: the release zip fills the mirror before the Drive sync (Web) — merged as #921.
- `plans/2026-11-09-admin-unpublish.md` — Admin unpublish for any published chart: route + dry-run CLI (Backend) — merged as #919.
- `plans/2026-11-09-import-box-done-state.md` — Library import box: a real done state, and the file fallback only after a failure (Web) — merged as #918.
- `plans/2026-11-12-standard-variant-subtitle.md` — A Standard variant's label is engraved as the chart subtitle (Web) — merged as #933.
- `specs/2026-11-10-retire-fly-design-brief.md` — Cloud brief: design for retiring the Fly backend, 2026-11-10 — merged as #926.

## docs/superpowers/ and docs/data/ — records of merged work (deleted 2026-11-16)

A wider rule than the 2026-11-13 pass: a plan, brief or evidence file goes once its work is merged and nothing is owed from it, even where `docs/decisions.md` or a kept spec still names it (a missing path named there is in this list). Kept: anything a code comment names, anything with an owed step (retire-Fly lane 2, one row per Core, render on device), and every design spec that code or `docs/decisions.md` names. `git show a24fdad7:<path>` recovers any of them.

- `plans/2026-09-17-combined-mvp-delivery.md` — Combined MVP delivery: web UX overhaul + bands/setlists rethink, five waves — merge day done 2026-09-27; its merge-day order was already superseded by the 2026-09-19 stack review (kept).
- `plans/2026-09-25-rendition-propagation-fixes.md` — Rendition Propagation Fixes Implementation Plan (174 KB) — shipped; the review it worked from is kept.
- `plans/2026-09-25-tempo-in-chart-options-and-metronome-preview.md` — Tempo in Chart Options + Metronome Preview on Chart Open, Implementation Plan (137 KB) — shipped.
- `plans/2026-09-29-barstock-paged-viewer-session-1.md` — BarStock Paged Viewer, Session 1 (Pages) Implementation Plan — shipped; the spec is kept.
- `plans/2026-10-02-barstock-barlines-fit-and-session-2.md` — BarStock Paged Viewer: Barline Style, Rotation-Stable Fit, Session 2 (Metronome) Implementation Plan — shipped.
- `plans/2026-10-03-bundle-redesign.md` — Bundle Redesign Implementation Plan — shipped 2026-10-04 (#680); the spec is kept.
- `plans/2026-10-11-groove-sync-chart-ref.md` — Groove Sync on the chart reference, implementation plan — shipped (#683); the design is kept.
- `plans/2026-11-06-library-onboarding.md` — Library onboarding: one-tap import, Drive connect in the offer, second device engraves — merged as #915.
- `plans/2026-11-11-retire-fly-lane-1-backend.md` — Retire Fly, lane 1 (Backend): sync module, `catalogMeta/current`, sync tool — merged, deployed and checked.
- `plans/2026-11-11-retire-fly-lane-4-zip-bucket.md` — Retire Fly, lane 4: the release zip from a public bucket — merged, deployed and checked.
- `plans/2026-11-12-docs-web-only.md` — The docs say one thing: MusicForge is a web app — merged as #934.
- `plans/2026-11-13-settings-declutter-and-public-pages.md` — Settings Declutter and Public Pages Implementation Plan — merged as #951, prod smoke passed 2026-11-13; parked minors are in the PR body.
- `plans/2026-11-14-device-library-phase-1-files-by-hash.md` — Device library, Phase 1: files by hash in the bucket — merged as #957.
- `plans/2026-11-15-barstock-song-corpus.md` — BarStock songs in split-recording's song corpus — merged as #967.
- `plans/2026-11-15-remote-off-switch.md` — The Remote Off Switch Implementation Plan — merged as #960, prod smoke passed 2026-11-16; the design is kept.
- `plans/2026-11-15-setlist-rendition-reaches-the-viewer.md` — A setlist item's rendition reaches the viewer — merged as #966, prod smoke passed 2026-11-16.
- `plans/2026-11-16-direct-link-waits-for-the-render-switch.md` — A direct link waits for the render switch — merged as #973, prod smoke passed 2026-11-16.
- `specs/2026-09-17-lane-brief-rethink-2a.md` — Lane brief: rethink 2a, rules, migration, backend, service — shipped with person-owned setlists (#578).
- `specs/2026-09-17-lane-brief-rethink-2b.md` — Lane brief: rethink 2b, the screens — shipped with #578.
- `specs/2026-09-20-591-public-domain-starter-set-brief.md` — Brief, #591 step 1: read-only public-domain candidate selection script — run; the candidate list and its review stay in `docs/data/` (20 more charts turn public on 2027-01-01).
- `specs/2026-09-25-rendition-propagation-review-brief.md` — Brief: rendition propagation deep dive — the review it asked for is kept.
- `specs/2026-11-10-four-lane-cloud-brief.md` — Four-lane cloud brief, 2026-11-10 — the four lanes ran and their PRs merged.
- `docs/data/2026-09-20-596-fix-round.md` and `docs/data/lane_a_596_emulator_probe.py` — fix-round evidence and an emulator probe for PR #596 — merged 2026-09; named by no tracked file except a stale path in the 2026-09-19 stack review.

- `docs/launch-plan.md` — Launch plan, DRAFT 3 (2026-09-23), 21 steps in four phases — steps 1 to 17 done; the rest (consent gate, allowlist, walkthrough, three outside users) and its open questions are in `docs/roadmap.md` DRAFT 8; deleted 2026-11-16, `git show 1ec38da8:docs/launch-plan.md`. Two kept specs still name it.

## docs/superpowers/ — executed records (deleted 2026-11-20)

The rule of this pass: a record goes once its work is done, CLAUDE.md "Active work" names no owed step for it, and no tracked file outside this list names it (checked by file name with `git grep`). All 8 plans and 31 of the 32 specs stay: each is named by `CLAUDE.md`, `docs/decisions.md`, another live doc, a kept spec or plan, or a code comment, or its work is not built (the PostHog spec, #510 open), or it has owed steps (the 2026-11-18 cloud brief). `git show b3d9b3f8:<path>` recovers the file below.

- `docs/superpowers/specs/2026-10-28-resync-and-roadmap-review.md` — the record of the 2026-10-28 deep resync and the long-term roadmap review (shipped-but-open issues, duplicate pairs, the two directions: a public-domain-only catalog and LilyPond compiled in the browser) — done: the eleven issues in its paste block are closed, its docs edits landed, the first direction is in `docs/roadmap.md` (#833) and the second is live as render on device (#834); deleted 2026-11-20, `git show b3d9b3f8:docs/superpowers/specs/2026-10-28-resync-and-roadmap-review.md`. The 2026-10-28 line under "CLAUDE.md rotations" still names it.

## docs/superpowers/plans/ — build plans of shipped work (deleted 2026-12-18)

The rule of this pass: a build plan goes once every file, function or test it names is on `main` (checked against the tree and `git log`, not the plan's own word) and no code comment or test names it. Where a kept doc, spec or `docs/decisions.md` named one, the sentence now points here. Kept: every plan with work not built (the toolbar pill, retire Fly lane 5, the public repo move, render on device, the chart layout setting's Phase 4, the 12-07 rulings' one Lyrics heading, search by lyrics, MusicXML import's MuseScore lead sheet, chart import's larger size limit) and every plan a code comment or test names. `git show 4413c815:docs/superpowers/<path>` recovers any of them.

- `plans/2026-11-12-retire-fly-lane-2-web.md` — Retire Fly, lane 2 (Web): the catalog from Firestore behind the `VITE_CATALOG_SOURCE` setting, and the flip — shipped; the default is `firestore` (`frontend/src/services/catalogSourceSetting.ts`).
- `plans/2026-11-16-580-consent-gate.md` — Sign-up consent gate (#580): the blocking terms screen and the create-only consent record — shipped (`frontend/src/components/ConsentGate.tsx`, `rules-tests/consents.rules.test.ts`).
- `plans/2026-11-23-groove-sync-follower-load-state.md` — Groove Sync follower: one load state, one load at a time (#1073, steps 1 and 2) — shipped (`frontend/src/utils/followerLoadLogic.ts`).
- `plans/2026-11-24-groove-sync-leader-one-writer.md` — Groove Sync leader: one writer, and the playhead carries the song counter (#1073, steps 3 and 4) — shipped (`frontend/src/contexts/GrooveSyncContext.leaderWriter.test.tsx`).
- `plans/2026-11-26-email-confirmation.md` — Email confirmation at sign-up (#1097) — shipped (`frontend/src/components/EmailConfirmScreen.tsx`).
- `plans/2026-11-27-home-browse-merge-phase-1.md` — Home and Browse merge, Phase 1: Browse lifted into `CatalogSection` (#1019) — shipped; the spec is kept.
- `plans/2026-11-27-home-browse-merge-phase-2.md` — Home and Browse merge, Phase 2: wide Home in two panes (#1019) — shipped (`frontend/src/hooks/useWideLayout.ts`).
- `plans/2026-11-27-home-browse-merge-phase-3.md` — Home and Browse merge, Phase 3: narrow Home with the folded Browse section (#1019) — shipped (`frontend/src/components/homeCatalogFoldLogic.ts`).
- `plans/2026-11-27-home-browse-merge-phase-4.md` — Home and Browse merge, Phase 4: the Browse tab goes and `/browse` becomes an address (#1019) — shipped (`frontend/src/routes/HomeRoute.tsx`).
- `plans/2026-11-27-melody-playback-spike.md` — Melody playback spike page at `/engine/melody-spike.html` (#1105) — shipped (`frontend/engine/melody-spike.html`); what follows it is not planned here.
- `plans/2026-11-28-home-layout.md` — Home and Browse merge, Phase 5: Home's layout (#1019) — shipped (`frontend/src/components/homeFrameLogic.ts`); the spec is kept.
- `plans/2026-11-29-chords-view-fit.md` — Chords view fit: square rows, four bars to a row, type as large as fits — shipped (`frontend/src/lib/chordsViewFit.ts`).
- `plans/2026-11-29-chords-view-phase-2.md` — Chords view, Phase 2: the chords view of Eric's charts, projected from the form file — shipped (`frontend/src/lib/formProjectionLogic.ts`).
- `plans/2026-11-29-chords-view-phase-3-offline-sync.md` — Chords view, Phase 3: Lyrics per account, offline forms, the Groove Sync follower — shipped (`frontend/src/services/coreFormSource.ts`).
- `plans/2026-11-29-core-form-files-phase-1.md` — Core form files, Phase 1 (Backend): the catalog workflow writes one form file per Core — shipped (`tools/core_form_builder.py`, `lilypond/core-form.ily`).
- `plans/2026-11-30-chart-import-phase-1.md` — Chart import, Phase 1: details on an uploaded PDF, Edit details, a chart id, a copy kept on the device — shipped (`frontend/src/components/EditPdfDetailsDialog.tsx`); its two open questions were built as uploaded PDFs offline.
- `plans/2026-12-01-chart-import-phase-3.md` — Chart import, Phase 3: song and versions, and Part B, the stand-in chart — shipped (`frontend/src/utils/songVersionsLogic.ts`, `frontend/src/utils/standInLogic.ts`); its rulings are in `docs/decisions.md` 2026-11-30 and 2026-12-01.
- `plans/2026-12-05-chart-import-books-pr-notes.md` — notes for the pull request of a PDF with many songs, Phase 1 — merged as #86; the plan itself is kept.
- `plans/2026-12-05-chords-view-landscape-four-bars.md` — Chords view: four bars a row on a landscape page — merged as #81.
- `plans/2026-12-05-import-polish-musescore-derivedcharts.md` — Import list copy, the MuseScore MusicXML check, `derivedCharts` retired — merged as #76, #79 and #77.
- `plans/2026-12-08-import-copy.md` — Import copy follow-ups: "Import setlist" and an Import dialog that names MusicXML — merged as #94.
- `plans/2026-12-08-uploaded-pdfs-offline.md` — Uploaded PDFs offline: the kept listing and Save offline keeping a setlist's PDFs — merged as #99 and #101; the spec is kept.
- `plans/2026-12-11-chart-import-contents-editor.md` — Chart import: the contents editor, marking the songs of a PDF by hand — merged as #112.
- `plans/2026-12-13-chart-import-text-guesser.md` — Chart import: the text guesser that pre-fills the contents editor — merged as #115.

## docs/superpowers/plans/ — build plans a code comment or test named (deleted 2026-12-20)

The six plans the 2026-12-18 pass kept only because a code comment or a test named them. Each shipped by that pass's rule (every file, function and test it names is on `main`), and each citing comment now says in its own words what the reader needs, with no path. Where a kept doc, spec or `docs/decisions.md` named one, the sentence now points here. Kept: `plans/2026-12-01-public-repo-move.md`, which code also names and whose work is not built. `git show 65c6681f:docs/superpowers/<path>` recovers any of them.

- `plans/2026-09-19-mvp-stack-review-and-revised-merge-day.md` — The MVP stack review, the revised merge-day order with its write fence, and rulings 1 to 4 on groups, `users` and Groove Sync rules — the setlist ownership cutover ran on a simpler sequence on 2026-09-27 (`docs/decisions.md`), and the rules gaps it lists are closed in `firestore.rules`; the fence it designed was not used that day and is still in the code (`tools/build_fence_rules.py`, `rules-tests/fence.rules.test.ts`).
- `plans/2026-09-26-page-start-clef-key-lane-a.md` — Page-start clef and key, Lane A (Backend): the two-pass compile — shipped (`page_start_passes.py`, `lilypond/page-start-clef-key.ily`); the spec is kept.
- `plans/2026-11-11-one-row-per-core.md` — One catalog row per Core file (Backend), and the read-only count of setlist items naming a dropped title — shipped (`CoreTitleCollisions.by_core` in `build_catalog.py`, `tools/count_dropped_title_refs.py`).
- `plans/2026-11-14-device-library-phase-2-the-device-loop.md` — Device library, Phase 2: the device loop that keeps Eric's Cores on the device, behind the render switch — shipped (`frontend/src/hooks/useDeviceLibrary.ts`, `frontend/src/utils/deviceLibraryPass.ts`); the spec is kept.
- `plans/2026-11-21-device-library-phase-3.md` — Device library, Phase 3: the render switch defaults on, with a one-time notice — shipped (`OWN_SWITCH_DEFAULT` in `frontend/src/contexts/globalSwitchLogic.ts`, `frontend/src/components/DeviceRenderNotice.tsx`); what was built and ruled is in the spec's "Phase 3, as built".
- `plans/2026-11-30-chart-import-phase-2.md` — Chart import, Phase 2: many PDFs at once, details prefilled, one title in two pitches — shipped (`frontend/src/utils/importReviewLogic.ts`, `frontend/src/utils/importQueueLogic.ts`); its four open questions were not tasks.

## docs/superpowers/plans/ — build plans of shipped work (deleted 2026-12-31)

The rule of the 2026-12-18 pass again: a build plan goes once every file, function or test it names is on `main` (checked against the tree and `git log`, not the plan's own word) and no code comment or test names it. Where a kept doc, spec or `docs/decisions.md` named one, the sentence now points here; no code comment or test named any of these. Kept: every plan with work not built (retire Fly lane 5, render on device, the chart layout setting's Phase 4, search by lyrics, the 12-07 rulings' one Lyrics heading, MusicXML import's MuseScore lead sheet, chart import's larger size limit) and the public repo move, which `tools/public_sweep.py` names. `git show bd13bf37:docs/superpowers/<path>` recovers any of them.

- `plans/2026-12-08-viewer-toolbar-pill.md` — One toolbar pill for both viewers, the outline of four pull requests and what stands and goes from the spec after the round 2 rulings — merged as #106, #107, #124 and #142 (`frontend/src/components/ViewerToolbar.tsx`); the spec is kept, and the plan's question 3 (the other floating chrome) is not ruled.
- `plans/2026-12-11-toolbar-pill-pr1-tasks.md` — Toolbar pill, PR 1: the PDF viewer's pill takes the ember ink on a white tint, 24 px below the safe area — merged as #106.
- `plans/2026-12-11-toolbar-pill-pr2-tasks.md` — Toolbar pill, PR 2: BarStock's band becomes the shared pill — merged as #107 (`frontend/src/components/ViewerToolbar.tsx`, `frontend/src/components/ViewerSharePanel.tsx`).
- `plans/2026-12-17-toolbar-pill-pr3-tasks.md` — Toolbar pill, PR 3: the PDF viewer moves onto the shared component — merged as #124.
- `plans/2026-12-18-song-note-quiet-mark.md` — The song note never opens by itself: a quiet mark top left in both viewers, a tap opens the note — merged as #127 (`frontend/src/services/songNoteBadgeLogic.ts`).
- `plans/2026-12-19-contents-from-printed-toc.md` — The contents editor filled from a PDF's printed table of contents — merged as #128 (`frontend/src/utils/printedTocLogic.ts`); its PR 2, the catalog skip, merged as #130.
- `plans/2026-12-23-barstock-fullscreen.md` — Toolbar pill, PR 4: the BarStock viewer and the chords view gain Fullscreen — merged as #142 (`frontend/src/hooks/useViewerFullscreen.ts`).
- `plans/2026-12-23-songforge-save-wording.md` — SongForge says where a chart goes and who sees it before a save and confirms it after — merged as #144 (`frontend/src/components/songwriterSaveLogic.ts`, `frontend/src/content/songforge.json`); the spec is kept.
- `plans/2026-12-23-viewer-big-screen-chrome.md` — Viewer chrome on a wide screen: two PDF pages beside a docked panel, the tempo in the pill, a larger metronome control, a toolbar that stays 4 seconds — merged as #143 (`frontend/src/components/viewerSplitLogic.ts`); the spec is kept.
- `plans/2026-12-24-lowercase-minor-numerals.md` — A switch in Chart Viewing Options that draws minor and diminished chords with lowercase numerals — merged as #150 (`frontend/src/lib/chordNumerals.ts`); the spec is kept.
- `plans/2026-12-24-musicxml-import-pickup-push.md` — MusicXML import: a full-bar pickup, a push across the bar line, the held chord's name, placeholder titles ignored — merged as #148 (`frontend/src/lib/musicXml/musicXmlRead.ts`).
- `plans/2026-12-24-pdf-zoom-refit.md` — The PDF viewer re-fits the page when the window's size changes — merged as #147 (`frontend/src/components/PDFViewer.refitOnResize.test.tsx`).
- `plans/2026-12-24-songforge-editor-browser-back.md` — The browser's Back from the SongForge editor saves and returns to the drafts, and a leave prompt on unwritten text — merged as #149 (`frontend/src/components/songwriterEditorHistoryLogic.ts`); the spec is kept.
- `plans/2026-12-27-audio-interruption-leftovers.md` — After an interruption the melody player plays again and the beat count returns to the bar the click restarted in — merged as #170 (`realignments` in `frontend/src/components/metronomeReducer.ts`).
- `plans/2026-12-27-bookmark-catalog-skip.md` — Songs from a PDF's bookmarks get the catalog skip, and a Table of Contents bookmark is not a song — merged as #163 (`frontend/src/utils/catalogSkipLogic.ts`).
- `plans/2026-12-27-chords-view-address.md` — The chart's address says when the chords view is open (`?view=chords`) — merged as #171 (`frontend/src/utils/chordsViewAddressLogic.ts`).
- `plans/2026-12-27-follower-catalog-wait.md` — A Groove Sync follower's first hosted chart waits up to 2 seconds for the catalog and the on-device renderer — merged as #169 (`frontend/src/utils/followerReadyWaitLogic.ts`).
- `plans/2026-12-27-key-change-capsule-stays.md` — The "Changing key to …" line stays until the new drawing is in — merged as #168 (`frontend/src/utils/keyChangeCapsuleLogic.ts`).
- `plans/2026-12-27-metronome-after-interruption.md` — The metronome clicks again after a call, Siri, a lock or an app switch, and a tap on its tempo number opens the panel — merged as #164 (`contextNeedsResume` in `frontend/src/lib/metronomeEngine.ts`).
- `plans/2026-12-27-metronome-redesign.md` — The metronome panel as a bottom sheet or a docked column, and the scrub ruler raised by holding the pill's tempo — merged as #174 (`frontend/src/components/metronomePanelLogic.ts`); the spec and its mocks are kept.
- `plans/2026-12-27-newer-version-line.md` — A line with a Reload button on Home and in Settings when a newer version is ready — merged as #165 (`frontend/src/components/NewVersionLine.tsx`).
- `plans/2026-12-27-setlist-row-overflow.md` — A long setlist name is cut with an ellipsis and no longer runs into the row below — merged as #167 (`frontend/src/components/SetlistManager.rowOverflow.test.tsx`).
- `plans/2026-12-30-pedal-key-sink.md` — The pedal key sink: a hidden focused field so a gamepad-class page-turner pedal turns pages on a touch device — merged as #194 (`frontend/src/components/PedalKeySink.tsx`); the ruling is in `docs/decisions.md` 2026-12-30.
- `plans/2026-12-30-pedal-test-page.md` — The diagnostic page at `/engine/pedal-test.html` showing what a page-turner pedal sends to a web page — merged as #186 and #188, and the page was deleted in #202 once its question was answered, as the plan said.

## tools/ — dead tools (deleted 2026-11-24)

- `tools/groove-sync-repro/` — the #229 and #186 A4 Groove Sync repro rig (a Python fake leader, mock backend and seeder, four Playwright scripts, a README) — nothing ran it, and it could not run as written: it opened port 5173 (dev is pinned to 5180), wrote to session scratch folders that no longer exist, and its fake leader replaced the whole `currentSong` on a page turn, which the web leader does not (#1073); `git show 49dd54c1:tools/groove-sync-repro/<file>`.

## Image directories

- `docs/mockups/2026-08-04-barstock/` — barstock landscape/lyric-overflow layout mockups (PNGs + HTML boards) — design exploration, outcome shipped.
- `docs/mockups/2026-08-05-chord-typography/` — chord-tier typography mockup — design exploration, outcome shipped.
- `docs/mockups/camp-dashboard/` — camp dashboard option boards (Main/OptionB/OptionC) — camp ended 2026-09-04.
- `docs/mockups/camp-flyer/` — camp flyer design + rendered PDF and assets — camp ended 2026-09-04.
- `docs/mockups/og-camp/` — camp Open Graph card design — camp ended 2026-09-04.
- `docs/mockups/og-how-it-works/` — "how it works" Open Graph card design — design exploration, outcome shipped.
- `docs/screenshots/2026-09-17-ux-phase-1-pr1/` — before/after screenshots for UX overhaul phase 1 PR 1 checkpoint — shipped, checkpoint no longer needed.
- `docs/images/564/` — before and after screenshots, light and dark, for #564 — shipped, referenced by no tracked file; deleted 2026-11-13, `git show 83e508e8:docs/images/564/<file>`.
- `docs/boards/2026-10-16-728-phone-pages/` — the decide-by-eye board for the paged BarStock viewer's phone layout (18 PNGs and a README, 2.3 MB), with its one-off generator `frontend/scripts/board-728-phone-pages.mjs` — ruled 2026-10-16 (`docs/decisions.md`), #728 closed; deleted 2026-11-13, `git show 83e508e8:<path>`.
- `setlists/` — five of its six files: the July 2026 Codebreakers and Piano House Party interchange exports and the HTML and text renderings of two gig orders — July gig material nothing refers to; deleted 2026-11-13, `git show 83e508e8:setlists/<file>`. `setlists/manine-book.musicforge.json` stays (the example input in `tools/prewarm_pdfs.py`).

## CLAUDE.md rotations

- `CLAUDE.md` "### Currently active" NEXT block of 2026-09-20 — merge-day blocker board mid-flight (B10/B1/B2 open, Q2 open) — rotated 2026-09-22 when every blocker landed; `git show 728be541:CLAUDE.md`.
- `CLAUDE.md` NEXT block of 2026-09-27 (setlist-ownership cutover record, paged viewer session 1) plus the P0/P1/P3 lists — rotated 2026-10-03; `git show 321f5ded:CLAUDE.md`. The cutover order that worked (migration → merge → backend deploy → `vercel redeploy` → rules) is in `docs/decisions.md` 2026-09-27. Dropped as stale: P0 "inline edit context awareness" and "why do setlist items get an empty concertKey" (iOS-era, no issue), P1 "decoupled metronome components" (no issue) and the Groove Sync pointers #54/#55 (still open on GitHub, which is where the backlog lives), the "Retired by the iOS decommission" list (Platform Scope covers it).
- `CLAUDE.md` "### Currently active" block of 2026-10-17 through 2026-10-28 (the chart library model stages 1 to 3, the paged BarStock viewer sessions, the iPad print arc from the WebKit deferral to the frame fix and the sheet print, five cloud runs and their PRs #795 to #828, every prod smoke result) — rotated 2026-10-28 in the deep resync; `git show 9c053e00:CLAUDE.md`. What was still live moved into the new six-line block (owed smokes, open rulings, reliability queue); everything else is in the merged PR bodies, `docs/decisions.md`, and the resync record `docs/superpowers/specs/2026-10-28-resync-and-roadmap-review.md`.
- `CLAUDE.md` "### Currently active" State entries of 2026-10-29 through 2026-11-09 (the readability sweep and the #846 stall, the BarStock print arc from the blank iPad sheet to page images and one-page packing, the Chart Viewing Options rework, render on device from Phase 1 through Gate B item (d), the bundle releases, the fresh-device fill and admin unpublish, PRs #835 to #921 and every prod smoke result) — rotated 2026-11-10; `git show 768501c0:CLAUDE.md`. What was still live moved into a short block under the kept State (11-10) entry (render on device gates, what Nico owes, what is owed by eye, the test rig); the Roadmap, Owed smokes, Open rulings, Reliability queue, Eric and Env bullets stay, cut where a later entry settled them. The kept and dropped lists are in the body of the rotation PR.
- `CLAUDE.md` "### Currently active" State entries of 2026-11-10 through 2026-11-12 (the import box and fresh-device fill smokes, the Updated Charts dialog fix, four cloud lanes, the retire-Fly design and its lanes 1, 2 and 4, one catalog row per Core, the docs going web only, the plan for the catalog flip and its rehearsal on preview) — rotated 2026-11-13 into one still-live list; `git show 83e508e8:CLAUDE.md`.
- `CLAUDE.md` stacked State entries of 2026-11-13 through 2026-11-16 and the "still live" lists carried from 10-29 (the catalog flip, device library Phases 1 and 2, the remote off switch, the Groove Sync rendition fix, the offline reload fix, every prod smoke result) — replaced 2026-11-16 by one current-state block (58 KB to 32 KB) and a shorter Docs index; `git show a24fdad7:CLAUDE.md`. Dropped as moot after one row per Core: the deferred row suffix on the drive ref and the two-row engraving limit.
- `CLAUDE.md` trims of 2026-11-20 and 2026-11-21 (35 KB to 30 KB of own text: detail that the PR bodies, the specs and the lane 5 plan already hold, and a shorter Docs index) — `git show f9400c26:CLAUDE.md`, `git show 67b0bec7:CLAUDE.md`.

## devlog

Entries 2026-01-29 through 2026-08-31 (34 of the file's entries) were removed from `devlog.md` on 2026-09-22 and replaced with a one-line pointer at the bottom of the file; `git show fcd22360:devlog.md` has the original entries in full.

## core-form probe

`tools/spike/core-form-probe/` (the 2026-11-29 form probe: `form-probe.ily`, `post.py`, five `out/*.json`, README) was deleted on 2026-11-29 when its engravers moved to `lilypond/core-form.ily` with recorded logs in `tools/fixtures/core-form/` (#1087) — `git checkout 06331069 -- tools/spike/core-form-probe/` brings the whole folder back.

## Moved to the private ops repo

`docs/comms-log.md`, `docs/comms.md`, `docs/data/2026-09-24-user-activity-14d.md` and `tools/smoke/README.md` were deleted on 2026-12-01 and now live in the private `nicolovejoy/musicforge-ops` repo (`comms/`, `data/`, `smoke/`), with the current-state block that `CLAUDE.md` held under "Active work" (now `STATE.md` there). They name testers, accounts and addresses, which the public repo does not carry. `git show 243436ad:<path>` has each as it was, in the archive repo after the move to a public repo.
