# MusicForge roadmap

Status: DRAFT 8, 2026-11-16. Written fresh from the state of main at
`1ec38da8`; it replaces DRAFT 7 (`git show 1ec38da8:docs/roadmap.md`) and
absorbs what was left of `docs/launch-plan.md` (deleted the same day, steps
1 to 17 done). Earlier roadmaps are summarized in `docs/archive.md`.
Corrected the same day after a check against the code and the issues.

**What changed since DRAFT 7 (2026-11-03).** Render on device shipped to
seven accounts. The catalog is read from Firestore. The device library put
Eric's charts on the device with no Drive, behind the render switch, with a
remote off switch. None of the launch items moved. Nico ruled the order on
2026-11-16: **launch work comes first, device library Phase 3 after it.**
Revised 2026-11-23: Phase 3 merged ahead of the walkthrough with real users
(item 5 below; `docs/decisions.md` 2026-11-23).
Revised 2026-11-27 against the code and the issues: launch items 1 to 3 are
done, the walkthrough (item 4) is under way, and "Later arcs" gains hearing
the tune and the chords view.

## What "launched" means

A new user who plays in a group with an existing user, or has heard about
this web app, can:

1. Sign in and land somewhere that makes sense with no charts of their own.
2. Join a group or create one.
3. Bring a chart (PDF, BarStock or LilyPond, through their own Google Drive)
   and open it at a rehearsal on an iPad in Safari, offline once saved.
4. Build a setlist from those charts and share it with the group, read-only;
   a bandmate copies it to make it theirs.
5. Hand a bandmate a bundle (setlist plus charts) and have them open it.
6. Read, in plain words, what data we keep (`/terms`).

And we can:

7. See who showed up and where they stumbled.
8. Ask for feedback from users who consent to hear from us.

Items 2, 4, 5 and 6 are done. Item 3 works for every signed-in account
since the Drive allowlist came off (#1041, 2026-11-21). Item 1 is built
(Eric's charts on every device, #1071; the sign-in screen and bands on Home,
#1088) and is what the walkthrough tests. Item 7 is met by the dashboard.
Item 8 has its list and its sender; the first email is not sent.

**Exit:** three outside users each open a chart they brought, from a
setlist, at a rehearsal, and "can see it, can't open it" reports are quiet
for a week. Two of the three are current testers; the third is not identified,
and should be someone who has not been part of these conversations.

## Now: launch work, in order

1. **The sign-up consent gate (#580).** Terms acceptance, how the person
   heard about the app, and an email opt-in that says plainly what the
   emails contain. **Done 2026-11-17:** rules deployed, the one-page terms
   (#982) and the gate (#989) merged, smoked on prod. Before the first
   send: #990 and #991. It went before the allowlist comes off
   because the "how you heard" answer cannot be reconstructed later. Ruled
   2026-11-16 (`docs/decisions.md`): a write-once `consents` record; a
   required "how you heard" answer from a short list plus a text box;
   email opt-in for everyone; existing accounts see the gate once. The
   flip to opt-in also changes `tools/sync_resend_contacts.py`, which
   mirrors the default rule; it now leaves alone any account that has not
   answered the gate. The one-time "Email updates" notice is retired.
2. **Mail that arrives (#629) and an opted-in list (#480).** The mail half
   is **done 2026-11-18**: Apple's Private Email Relay has the sending
   domains registered and tests reached Gmail, iCloud and a relay address.
   Left: show the opt-in list on the dashboard. The Resend sync tool exists. The dashboard already
   shows people per week, newcomers and sign-in provider. Both questions in
   #480 are answered (`docs/decisions.md`): the sender is
   `nico@mail.musicforge.org`, and a first hello honours the choice at the
   gate (2026-11-21). The first product email is Nico's to write; it goes
   to him first, as a Broadcast.
3. **The Drive allowlist came off. Done 2026-11-21** (#1041): every
   signed-in account sees Google Drive in Settings and can connect it, so
   every person can bring PDF and BarStock charts. Ruled the same day
   (`docs/decisions.md`): the 2026-10-28 ruling that Eric approves each
   request for his bundle is retired, and nothing about his releases is
   offered on load. Eric is owed one sentence that no requests will come.
   Known limit: a stranger's own LilyPond file compiles on the server only
   for the uids in `RENDER_LILYPOND_UIDS` (unset, that is Nico and Eric);
   the refusal reads as not available yet.
4. **A walkthrough with real users** on the result. Under way. The script
   (`docs/walkthrough-script.md`) is on open PR #1093. Walkers: Nico and
   Eric, then three testers. Most steps ran on prod in headless Edge
   on 2026-11-26; that run's findings are fixed (#1094, #1095, #1096) and
   it led to email confirmation for password sign-ups (#1097; the server
   rule is open, #1099). Eric walked it on 2026-11-27 and did every step;
   his one stumble was finding the feedback button (#1107). Left: Nico,
   the three testers, and the steps the script lists as not run. Findings
   become issues with pass/fail wording.

Done: nothing opens by itself over an open chart (#977, 2026-11-16).

Standing throughout: every "can see it, can't open it" report is fixed
within a day. Open in this class: #713 (a BarStock chart opened blank on an
older Safari, not reproduced).

## Next: the device library for everyone

Ruled 2026-11-14 (`docs/decisions.md`, spec
`docs/superpowers/specs/2026-11-14-device-library-for-everyone-design.md`):
every signed-in person gets Eric's charts on the device with no Drive;
editing requires Drive; only changed charts are fetched; updates apply by
themselves with a badge.

5. **Phase 3: the render switch defaults on**, with a one-time notice to
   everyone. **Done**: the flip (#1071) merged 2026-11-23, ahead of the
   walkthrough by Nico's ruling (plan
   `docs/superpowers/plans/2026-11-21-device-library-phase-3.md`, rulings in
   `docs/decisions.md` 2026-11-21 and 2026-11-23). It carried the 2026-11-16
   ruling that the bundle offer shows nothing on load, which the 11-21
   rulings widened to everyone. Checked before it: Chrome on iPad (300 of 300
   on 2026-11-21, and in the app on engine mf2); the Android soak on mf1, and
   in the app by telemetry; Eric's oldest iPad (Safari 17.14: soak 300 of 300
   on mf2, and the fill of 842 charts with 0 missing); the brake rehearsed on
   prod on 2026-11-23.
6. **Phase 4: the app updates itself.** Not designed.

**Open design question.** DRAFT 7 planned a public-only hosted catalog with
Eric's bundle imported once into each person's Drive (#833). The device
library replaces most of that route. What is left of #833 is not decided:
which server paths may still hand out a non-public chart, and whether the
`public` flag (#591, 136 songs on prod) keeps any job beyond the Browse
filter. Phase 3 changed no server path (ruled 2026-11-21); the rest goes to
Retire Fly lane 5.

## Under way beside it: retire Fly

Spec `docs/superpowers/specs/2026-11-10-retire-fly-design.md`. The catalog
flip is live. Lane 3 (the sync step in Eric's workflow) is on hold. Lane 5
(deleting the old routes) is held until after launch (Nico, 2026-11-21).
Cloud Run is ruled for
the routes that stay on a server; that work is not started. This is cost and
upkeep, not launch, and nothing above waits on it.

## Later arcs

Each starts when its entry condition is met and the launch work is quiet.

The first two are new on 2026-11-27 and come first when the order is next
discussed (Nico: hearing the tune is weighed near the top).

- **Hear the tune (#1105).** Play a LilyPond chart's melody and chords in
  the browser. Eric's `Include/midi.ily` already writes the MIDI, and the
  engine on the device can hand it back with no new engine build. A spike
  is under way on the branch `web/1105-melody-playback-spike` (its plan is
  on that branch, `docs/superpowers/plans/2026-11-27-melody-playback-spike.md`):
  the MIDI wrapper, the MIDI reader and the Web Audio player are built and
  reviewed; the spike page and its findings (repeats, swing, cost) are not.
  Entry for real work: the spike's findings and Nico's ear.
- **Chords view (#1087, short form #1090).** A BarStock projection of each
  LilyPond Core, four bars to a row, chords as large as they go (ruled
  2026-11-25; the bass player agrees). Next: build it on the preview host.

1. **MusicXML import to BarStock (#971, #306).** Entry: one real export.
   The bass player was asked on 2026-11-16 for a NoteFlight chart as PDF and MusicXML.
2. **Ownership and collaboration legibility.** Entry: in-app chart transfer
   (#555) and registry cards for charts we do not host
   (`docs/chart-library-model.md` stage 5). #345, #472, #174, #527, #702.
3. **BarStock readability.** #961, #962, #738 items 1 to 3 (rulings owed:
   lyrics-only, spacing and zoom, auto-scroll), #314, #323, #312, #80.
   Chords as Roman numerals shipped (#1074). SongForge redesigned for a
   phone (#1103) needs a design discussion.
4. **Observability.** Entry: the PostHog decision (#510). #313, #350, #547.
5. **Performance mode and metronome.** Entry: a group asks. #383, #23.
6. **UX overhaul phases 2 and 3.** #623 (Spin and Groove Sync on Home),
   #659 (the ⋯ menu), #568 and #638 tails, #701 (the SongForge edit,
   preview, publish pass). Phase 3 (Home and navigation) is fed by the
   walkthrough.
7. **Browse asks.** #944 (filter by lyric language, waits on Eric's tag);
   #1019 (Browse moves to the bottom of Home; needs a design discussion).
   Search from a setlist and a setlist from the songs shown are done (#940,
   #943).

## Someday

- Groove Sync: #54, #98, #431.
- Rendering and books: #169, #232, #1014 (a setlist shared as a book PDF),
  #631 (machine-wide compile slots; moot if the server compiler retires),
  #686, #498.
- Search, history, prefs: #78, #92, #167 phase 1b, #168, #277.
- Import and export ideas: #423.
- Admin tooling: #412, #434.
- Misc: #61, #71, #196, #224, #355, #356, #375, #390, #589, #1104 (a
  status message too fast to read), #1107 (the feedback button says
  "Feedback" now and then).
- S3 to Cloudflare R2.

## Open questions

1. PostHog at launch or after (#510)? It is the entry condition for the
   observability arc, and item 7 of "launched" is met today only by the
   dashboard.
2. Who is the third outside user?
3. What is left of #833 (see the open design question above)?
4. Answered: "land somewhere that makes sense with no charts" (item 1 of
   "launched") is delivered by Phase 3 (#1071) and the first-run gaps
   (#1088). The walkthrough is its test.
