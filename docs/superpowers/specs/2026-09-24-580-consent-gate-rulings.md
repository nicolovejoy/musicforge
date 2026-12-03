# #580 sign-up consent gate — the three rulings

Web. Written 2026-09-24 for Nico to rule; each section is one decision with the
options, what each costs, and a recommendation. Rulings go to `docs/decisions.md`
and the Codex brief for #580 gets written from them.

What exists today: `/privacy` and `/terms` pages, `OnboardingModal.tsx` for
profile basics, `mailingLists` on the user profile (one list, `productUpdates`,
defaults ON = opt-out model, ruled 2026-09-04) with a one-time
`mailingListsNoticeSeenAt` notice. None of it is a gate and none of it records
consent. The `users` doc is readable by any signed-in account (`firestore.rules`
line 46), which matters for ruling 1.

## Ruling 1 — where the terms version + timestamp live

The record has to answer "which terms did this person accept, and when." Two
fields: `termsVersion` (a hash or version string of `terms.json`) and
`termsAcceptedAt` (ISO, UTC).

**Option A — on the `users` profile doc.**
Pro: zero new plumbing; the profile is already loaded at sign-in so the gate
check is a field read; the client can write it directly. Con: any signed-in
account can read it (the doc is world-readable to signed-in users today); the
user can also overwrite or delete it, so it is a self-reported record, not
evidence.

**Option B — a separate `consents/{uid}` collection, client-writable once,
never editable.**
Pro: rules can enforce create-only (`allow create` if uid matches, no update
or delete), so the record cannot be altered after the fact; readable only by
the owner and admin. Con: one more collection, one more rules block, one more
emulator test; the gate check is a second read at sign-in.

**Option C — backend-written via an API call.**
Pro: strongest record (server timestamp, server-stamped version). Con: a new
Flask endpoint on the launch stack, and the backend readiness gate already
makes backend-first rollouts fiddly; overkill for ~35 accounts.

**Recommendation: B.** Create-only rules are a few lines, give a record that
cannot be quietly changed, and keep the profile doc out of it. Also write a
copy of `termsVersion` onto the profile so the gate check stays a single read;
the `consents` doc is the record, the profile field is the cache.
Version string: the SHA-256 of the terms JSON body, first 12 chars, computed at
build time, so an edit to the terms bumps it without anyone remembering to.

Retroactive: yes, show the gate once to every existing account on next sign-in
(issue question 2). Cost is one screen for ~35 people; gain is attribution and
a consent record for everyone, not just newcomers.

## Ruling 2 — "how did you hear about us": free text or a list

**Option A — free text only.**
Pro: no list to get wrong, captures the long tail ("Eric at the jam"). Con:
unanalysable without reading every row; people skip a blank box.

**Option B — a short list plus "other" with a text box.**
Pro: countable, and the "other" box keeps the tail. Con: the list has to be
right; a bad list pushes everyone to "other" and you are back to A.

**Option C — list, no free text.**
Pro: cleanest data. Con: loses the one thing you want to know at this scale,
which is the actual name of the person who referred them.

**Recommendation: B**, with this list, single-select, no default:
"A friend or bandmate (who?)" with an inline name box, "Eric", "Camp / jam
session", "Searched the web", "Other" with a text box. At ~35 accounts the
free text is the value and the list is just structure around it. The question
is optional at the gate (a blank answer does not block), because an
unattributed sign-up beats a made-up answer. Store as `heardAbout: {choice,
detail}` on the same `consents` doc.

## Ruling 3 — mailing list flips to opt-in

Today `productUpdates` defaults ON and the user is told once. #580 proposes an
affirmative checkbox that says what the emails are.

**Option A — keep opt-out (default ON), improve the wording.**
Pro: the launch update reaches everyone; nothing changes in `mailingListsLogic.ts`.
Con: consent is inferred; #480 (personal outreach) and roadmap L8 both want a
list of people who actually said yes; some jurisdictions treat pre-ticked
boxes as no consent.

**Option B — opt-in (default OFF), unticked box at the gate, existing
subscribers grandfathered as ON.**
Pro: a real opt-in basis going forward; nobody who is on the list today falls
off it. Con: a grandfathered ON is still inferred consent for those ~35, so
the list is mixed until they pass the retroactive gate.

**Option C — opt-in for everyone, existing accounts re-asked at the
retroactive gate, unset means OFF.**
Pro: one clean rule, the list is 100% affirmative after the retroactive pass.
Con: anyone who dismisses the gate without ticking drops off the launch
email; you need another channel (direct email from your mail client) for the
launch announcement itself anyway, so this cost is small.

**Recommendation: C**, with the launch announcement sent by hand to the named
list regardless (see the launch communications plan, kept in the private ops repo). Code change: `default: true` becomes
`default: false` in `MAILING_LISTS`, the one-time notice modal is retired in
favour of the gate, and the checkbox label becomes: "Email me occasional
product updates from Nico (a few a year, unsubscribe any time)." The
`mailingListsNoticeSeenAt` field stays on old profiles and is never read
again, same treatment as `bandAnnouncements`.

## Two questions the issue asks that are not rulings

- **Blocking or skippable** (issue question 1): blocking for terms, optional
  for the other two. A join link mid-gig still gets through in one tap because
  the only required control is "I accept".
- **Sequencing against #511** (terms content): the gate stores a version, so it
  can ship before the terms are final; a later terms rewrite bumps the version
  and the gate shows once more. That removes the "not before the first tester is on Drive"
  dependency for this issue, though #511 keeps it.
