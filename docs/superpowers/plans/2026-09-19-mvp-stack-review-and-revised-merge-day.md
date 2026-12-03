# MVP stack review, revised merge day, and the group correction

**Date:** 2026-09-19 (revised 2026-09-23 — Q3 ruled yes; one merge, #566 closes unmerged)
**Status:** HISTORICAL — the cutover ran on 2026-09-27 (#578). Every rules gap this document describes was in the rules of that time and is closed in today's `firestore.rules`. The text below is the plan as written before the cutover.
**Supersedes:** the merge-day order in `2026-09-17-combined-mvp-delivery.md` §"merge-day order"
**Scope:** Web + Backend

---

## Context

Four PRs carry the entire pre-launch MVP — #566 (2a: rules, service, migration),
#578 (2b: screens), #577 (interchange v2), #574 (bundle UI). Together they are
~6,500 lines that land on one merge day and touch `firestore.rules` and a
production data migration.

A six-lane adversarial review ran on 2026-09-19 (one agent per PR, one for the
rules and migration specifically, one for cross-PR integration). Every gate was
green on every branch; every finding below is a code-reading or ordering defect,
not a test failure.

Three things came out of it that change the plan rather than just adding fixes:

1. **The recorded merge-day order is backwards** and produces a window in which
   nobody can create a setlist.
2. **The rethink revisited setlists and left groups untouched** — contradicting
   a ruling already written in `docs/roadmap.md`.
3. **#429 step 5 was dropped** when its blocker disappeared, and is tracked
   nowhere.

Rulings on all three were taken by Nico on 2026-09-19 and are recorded below.

---

## Ruling 1 — a group is a share target, not a home

`docs/roadmap.md:144` already ruled this and the code does not implement it:

> ~~L6: disband the camp group (data deletion), or just stop pointing people
> at it?~~ Resolved by the rethink (d4): stop pointing. **A group is a share
> target, not a home; the setlists it holds keep their owners.**

On the 2a branch `band_ops.disband_band` still deletes every setlist where
`groupId == band_id`, with a docstring pinning the cascade in place so it
matches the client's confirmation count. That cascade is retired.

**Decided (Nico, 2026-09-19):** deleting a group removes the group, strips its
share from every setlist, and ends live sessions. **It deletes no setlists.**
Every setlist survives with its owner.

**"Disband" is retired as a word.** The operation is **Delete group**. New
confirmation copy:

> Delete Friday Jazz Trio?
> This removes 3 members and unshares 2 setlists.
> Nobody loses a setlist — each stays with its owner.

Context for anyone picking this up: groups are few and none is in meaningful
use. Group features are scaffolding for future sharing, not support for current
usage.

## Ruling 2 — #429 step 5 ships in the merge-day rules deploy

Step 5's code half (server-side join) shipped 2026-09-07 in PR #439 and is live.
The rules half was deferred on one blocker — it would break join-by-code on iOS
Build ≤88 — recorded only in `docs/archive.md:19`.
**iOS was decommissioned 2026-09-14, and `docs/decisions.md:37` names this exact
case ("the #429 class") as the trigger.** The blocker is gone; the thread was
lost when that file was archived. There is no open issue for it.

**Decided:** fold the rules half into the same `firestore.rules` deploy as merge
day. One deploy, one test pass, no second exposed moment.

## Ruling 3 — the `users` list closes with it

`firestore.rules:45-46` grants `read` on `users/{userId}` to any signed-in
account, and `read` covers `list` — so any account can enumerate every profile
in the system (display name, instrument, group memberships, every preference
map). Independent of the group hole and arguably wider. No emails are stored by
current code paths.

**Decided:** same `get`/`list` split, same deploy — **but a compatibility fix
must ship first.** See B9. A Codex review on 2026-09-19 traced the consumers
against an emulator (22 assertions) and found that `getUserDisplayNames` issues
a *query*, and a filtered query is a `list` operation in Firestore even when
every id is known. Denying `list` without the fix breaks three live surfaces.

## Ruling 4 — #165 rides the same rules deploy, if it is ready in time

**Decided (Nico, 2026-09-19):** the Groove Sync leader hole (#165) goes out in
the merge-day `firestore.rules` deploy rather than waiting for a deploy of its
own. Same reasoning as Ruling 2: one deploy, one test pass, no second exposed
moment. Today `firestore.rules` lets any group member overwrite the leader's
`currentSong` / `currentPage`; `leaderId` is on the doc and is never checked.

It is not a one-line addition, so it carries a gate. #165 needs a rule that
still allows a follower's `participants.*` heartbeat (a diff-key check, or
participants moved to a subcollection), an explicit carve-out for leader
takeover, and rules tests on the #590 emulator harness. **If that work is not
written and emulator-green before the merge-day sequence starts, it does not
ride along** — it must not become a reason to delay merge day or a rule that
ships untested. In that case it goes out in the next rules deploy.

iOS is decommissioned, so "verify both clients" in the issue is now web only.

---

## Revised merge-day order

The migration is **inert** — it adds `shares` (and sometimes `ownerId`), fields
no deployed rule and no deployed client reads. It does not bump `updatedAt` and
it is idempotent. It therefore has no code dependency, exactly like the indexes
that were pre-deployed on 2026-09-18 for the same reason.

Why the recorded order fails, in one paragraph: Firestore evaluates a *list*
query symbolically against its filters, not per document. It must prove from the
query shape alone that every possible result satisfies the rule. The new
client's `where(ownerId == uid)` says nothing about `groupId`, so under the old
rule ("readable if it has a groupId you belong to") the **entire query** is
denied — even when every setlist it would return is in fact in the user's band.
Two of three new listeners die this way. Worse, 2b stops passing `groupId` on
create while the old rule still requires `groupId != null`, so between the 2b
deploy and the manual rules deploy **no user can create a setlist at all**.

**New order, revised 2026-09-20 after the review round.** Every step names an
**owner** and a **done-test**; every step inside the fenced window also names an
**abort**. Steps marked **PENDING Q2/Q3** do not exist unless Nico answers
that question yes — each says what happens if he says no. The window is
steps 4–13; steps 0–3 are preparation and can run days earlier.

**Q1 RULED YES (Nico, 2026-09-20): the write fence is in.** Steps 4, 11 and 13
are real steps, the sweep runs **once** (step 6, under the fence), Ruling 1's
no-cascade delete **stays in the step 8 backend deploy**, and B12's exposure is
closed rather than accepted. The no-fence fallback that used to be recorded here
is moot and has been deleted; it survives in git history at `e8c4a192` if the
ruling is ever revisited.

0. **Q2 RULED YES 2026-09-22 — announce the window.** Owner: Nico. Name the recipients
   (Eric, two testers, the camp band's members, the device-path smoke account) and require a reply
   acknowledging it, not just a send. The copy must say: for the length of the
   window setlists are **read-only** — no new setlists, no reordering, no tempo
   or key edits that stick, no gig-note edits — and **may look empty or show
   "Some setlists couldn't be loaded"** until you close and reopen the app when
   the window ends. Groove Sync, chart viewing, song annotations and history
   are unaffected. *Done-test:* every named recipient has acknowledged.
   *If Q2 is no:* B13 needs a tested compatibility period instead — an old
   bundle that can still create and still list — which is real code and is not
   scoped anywhere.
1. Confirm both `setlists` composite indexes read **Enabled**.
   https://console.firebase.google.com/project/jazz-picker/firestore/indexes
   Owner: Nico. *Done-test:* both rows read Enabled. **DONE 2026-09-19**
   (`ownerId+updatedAt` = CICAgJim14AK, `shares+updatedAt` = CICAgJjF9oIK).
2. **Rehearse the migration, days early.** Owner: Nico (tool owned by Lane A).
   There is no `--dry-run` flag — dry run is the default and `--apply` writes.
   Build the `--reviewed-owners` JSON and run **without** `--apply`; read every
   BLOCKED / DANGLING / CONFLICT line and resolve them now, not in the window.
   This is a rehearsal: the real apply is step 6, under the fence.
   *Done-test:* the rehearsal run prints no `CUTOVER BLOCKED:` line.
3. **Q3 RULED YES 2026-09-23 — export preflight, before the fence.** Owner: Nico. Confirm
   `gcloud auth` works and the destination bucket exists and is writable, by
   exporting one collection (`telemetry` will do) to it. Doing this inside the
   window would burn the window on an auth problem. *Done-test:* the trial
   export reports `state: SUCCESSFUL`.
4. **Capture the live ruleset, then raise the write fence.** (Q1 RULED YES,
   2026-09-20.)
   Owner: Nico; artifact from the fence PR (see Files). Rules deploys are
   manual, so **repo `main` is not proof of what is live in prod.** Capture the
   live ruleset to `firestore.prod-live.rules` (Firebase console → Firestore →
   Rules, or `firebase firestore:rules:get`), diff it against repo `main` and
   read the difference before going further. Build the fence **from the
   captured file**, not from the repo, with
   `python tools/build_fence_rules.py firestore.prod-live.rules -o firestore.fence.rules`
   (fence PR). **The edit replaces conditions, it does not add lines:** rules
   are a permissive union with no `deny`, so an appended
   `allow create, update, delete: if false` would fence nothing — the existing
   allows would still grant. The tool rewrites four conditions to `false`
   (`/setlists` create, update, delete and the client `/groups/{groupId}`
   delete), leaves `/setlists` `allow read` alone, and refuses rather than emit
   a half-fenced file. Deploy it, and set `BANDS_CUTOVER_FENCE=1` on Fly so the backend's
   group-delete route refuses too (Admin SDK bypasses rules, so the rules half
   alone does not fence it). Known dead end inside the window (found in the
   #619 review, 2026-09-22): a band's only member who taps Leave gets
   `leave_band`'s 400 "Delete the band instead — you are its only member" while
   DELETE answers 503 — nothing to fix, just do not act on that advice until
   step 11. **Freeze `main` from here until step 13:** no
   merges except steps 7 and 12, because any merge auto-deploys and invalidates
   every build-sha done-test below. **Keep `firestore.prod-live.rules`** — it is
   the only artifact that takes the fence back down, and the tool now says so on
   the way out. *Done-test (rules half):* the tool exits 0 and the diff
   it prints against `firestore.prod-live.rules` is exactly those four
   conditions and nothing else; and, signed in as a setlist's own owner, a
   browser-console `updateDoc` on that setlist fails `permission-denied` while
   `getDoc` on it still succeeds.
   *Done-test (backend half):* with a **valid Firebase ID token**,
   `curl -i -X DELETE -H "Authorization: Bearer $TOKEN" https://musicforge.fly.dev/api/v2/bands/fence-probe`
   returns **503**, with `Retry-After: 2700` and `"fenced": true` in the body.
   The fence check runs before any Firestore access, so a band id that does not
   exist (`fence-probe`) is a safe probe — nothing is read and nothing is
   deleted. **The token is what makes this mean anything:** the route is wrapped
   in `require_firebase_auth`, which runs *before* the fence check, so an
   unauthenticated `curl -X DELETE` answers **401** whether the fence is up or
   down and proves nothing (`app.py`, `band_disband`; locked down by
   `test_unauthenticated_delete_is_401_not_503_under_the_fence`). The env gate
   fails ON: anything other than unset/empty/`0`/`false`/`no`/`off` raises the
   fence, and an unrecognised spelling is logged at WARNING rather than read as
   off.
   *Abort:* redeploy `firestore.prod-live.rules`, unset `BANDS_CUTOVER_FENCE`,
   redeploy the backend. Nothing else has changed yet.
   **What the fence freezes, exactly:** setlist items, gig notes and Chart
   Options persistence are all fields on the setlist document, so all three are
   frozen. B1's gig-note retry loop holds the only copy of typed text and can
   never succeed while the fence is up — that is why step 0 tells people not to
   type notes. Groove Sync sessions, private song annotations and history live
   in other collections and are untouched.
5. **Q3 RULED YES 2026-09-23 — recovery snapshot under the fence.** Owner: Nico. `gcloud
   firestore export` of `setlists`, `deletedSetlists`, `groups` (with
   `members`) and `users`. Under the fence, not before step 2 — a pre-window
   export misses everything written after it. **A Firestore import restores by
   overwrite, not to a point in time:** restoring this export later discards
   every legitimate write made after it, so it is a last resort, and it cannot
   undo a disclosure. *Done-test:* the export reports `state: SUCCESSFUL` and
   the output prefix lists non-empty objects.
   *Abort:* same as step 4.
6. **Regenerate the reviewed-owners file, apply the migration, run the audit.**
   Owner: Nico. This is the only sweep, and it runs **before** the step 7 merge:
   with the fence up no client can create a legacy row, so there is nothing
   left for a later sweep to catch. **Regenerate the `--reviewed-owners` JSON
   immediately before this run** — a legacy row (no `shares`) created after the
   file was written has no entry, takes `OWNER_REVIEW_REQUIRED`, and blocks the
   whole apply before any write (`plan_setlist`, #596). Then run Query A and
   Query B from the appendix at the end of this doc. Query A's
   `REVIEW_DIRECT_SHARE_PROVENANCE` is the only thing that surfaces B12's
   planted grants — the migration accepts a user share as valid shape and will
   not report one. **Stale group grants do not appear either:**
   `admin_sharing_issues` "checks shape, not group existence", and since #596 a
   row with a valid `shares` and an enabled owner returns `SKIP` with no review
   entry. Only the scalar `groupId` is existence-checked (the `DANGLING` line).
   A stale group share at index ≥1 grants no read today — group reads go
   through the mirrored `groupId` — so it only matters once wave 4+ makes
   non-mirrored group shares readable; scan `shares[i].kind == 'group'` ids
   against `groups/{id}` then, not with this tool. Repair any Query B
   `STALE_GROUP_POINTER` through an Admin path before continuing (B14's data
   half). *Done-test:* the apply prints no `CUTOVER BLOCKED:` line and ends
   `APPLY: N setlists updated, M already migrated; all owners enabled, legacy
   changes reviewed.`; Query A prints no unreviewed
   `REVIEW_DIRECT_SHARE_PROVENANCE` and no `INVALID_SHARING_SHAPE`; Query B
   prints nothing. *Abort:* same as step 4 — the migration is additive, so
   nothing it wrote needs unwinding.
7. **Merge #578 — the one merge (ruled 2026-09-23; #566 closed unmerged, its
   content is inside #578).** Owner: Nico. Vercel auto-deploys. Copy, Share
   and Transfer go live here, under the fence, so they can write nothing until
   step 10; after step 10 the rules enforce what the screens already assume.
   The moment the old step 12 described — non-owners refused with no Copy
   affordance — no longer exists. *Window cost, corrected:*
   this is not limited to band-less owners. From here until step 10 the new
   bundle's `ownerId` and `shares` listeners are denied by the old rules, so
   **every** user sees "Some setlists couldn't be loaded", and a user whose
   setlists are all band-less or dangling-`groupId` sees an empty list (prod
   has 1 known band-less setlist). The group listener still resolves, so most
   people still see their group's setlists behind the banner.
   *Done-test:* the Vercel production deployment for the merge commit reads
   **Ready**, and the build actually being served carries that commit's sha7 —
   check the newest `telemetry` row's `build` field (`<sha7>@<UTC minute>`,
   keyed on `receivedAt`) after loading the site once, or fetch the entry
   script `curl -s https://www.musicforge.org | grep -o 'assets/[^"]*\.js'` and
   grep the sha7 out of it. `__BUILD_ID__` is a compile-time define and is not
   rendered into the DOM, so there is nothing to read on the page itself.
   *Abort:* revert the #578 merge commit on `main` (Vercel redeploys the old
   bundle), redeploy `firestore.prod-live.rules`, leave `BANDS_CUTOVER_FENCE=1`
   set until the revert is live.
8. **`fly deploy` the backend.** Owner: Nico. The stack changes `band_ops.py` and
   the 09-17 order had no backend step at all. Ruling 1's no-cascade delete
   rides this deploy; it is safe here **only because the step 4 fence refuses
   group deletion until step 11** — that is D1's ordering fix.
   *Backend-before-merge was considered and declined:* it is technically
   possible (`fly deploy` from a local checkout of the #566 branch) but it puts
   unmerged code in production and adds a backend rollback to every abort path
   below, for no gain once group deletion is fenced. If a later lane adds a
   band route to `frontend/scripts/backend-readiness-manifest.mjs` (today it
   carries only the Drive and dashboard routes) that calculus changes, because
   the first frontend prod build would then fail by design until the backend is
   live — deploy the backend, then `vercel redeploy` the errored URL.
   *Done-test:* `npm --prefix frontend run check:backend-readiness` passes
   against production. *Abort:* as step 7, plus `fly deploy` the previous
   release.
9. **Confirmation dry run.** Owner: Nico. Re-run the migration without
   `--apply`. This is not a second sweep — it is the cheapest available proof
   that the fence actually held and that steps 7 and 8 wrote nothing.
   *Done-test:* `DRY-RUN: 0 setlists to update`. Anything above 0 means the
   fence leaked; stop and abort. *Abort:* as step 8.
10. **Deploy `firestore.rules`** — including the #429-step-5 `groups` and the
    `users` get/list changes (Rulings 2 and 3), and #165 if it made Ruling 4's
    gate. Owner: Nico. This deploy **replaces the rules half of the fence**, so
    it lifts it in the same write. This is the only genuinely exposed moment:
    non-owners lose edit and Copy does not exist yet. *Done-test:* smoke item 5
    below (console `getDocs` on `groups` and on `users` both fail) and an
    owner's own setlist rename succeeds again. *Abort:* redeploy
    `firestore.prod-live.rules` and continue the step 7 abort.
11. **Lift the backend half of the fence.** (Q1 RULED YES.) Owner: Nico. Unset
    `BANDS_CUTOVER_FENCE` and redeploy the backend. The rules deploy at step 10
    does not do this: the group-delete route is Admin SDK and never saw the
    rules fence. Forgetting this leaves Delete group broken in production with
    no error anyone would connect to merge day. *Done-test:* Delete group on a
    throwaway group succeeds, the dialog's count matches, the group's setlists
    are unshared, and **no setlist is deleted** (Ruling 1). *Abort:* re-set
    `BANDS_CUTOVER_FENCE=1` and redeploy; the rest of the cutover stands.
12. ~~**Merge #578.**~~ Folded into step 7 (ruled 2026-09-23: one merge). Nothing
    to do here; Copy / Share / Transfer have been live since step 7 and became
    writable at step 10. *Done-test:* a non-owner opens a shared setlist and
    sees Copy.
13. **Lift the `main` freeze** and say so in the same channel as step 0.
    Owner: Nico. *Done-test:* the message is sent.
14. **Q2 RULED YES 2026-09-22 — reload watch.** Owner: Nico. Watch, do not gate: an idle tab
    legitimately beacons an old build for hours, so this cannot be pass/fail.
    `usageBeacon` bakes `__BUILD_ID__` (`<sha7>@<UTC minute>`) into every
    beacon and telemetry rows key on `receivedAt`. *Done-test:* by a named
    cutoff (24 hours after step 12), every **named step-0 recipient** who has
    beaconed at all since step 12 has beaconed a post-cutover build (the #578 merge); anyone who
    has not gets a direct nudge. Accounts outside that list are informational.
15. Smoke (below) in a **fresh Chrome profile**, including the old-bundle case.
    Owner: Nico.

Cost of the swap: a fenced window (steps 4–13, roughly 30–45 minutes, dominated
by the snapshot, the audit and two deploys) in which no setlist can be created
or edited, no gig note typed and no group deleted, versus an open-ended window
in which nobody can create a setlist plus the B12 exposure. Schedule away from a
rehearsal either way.

**Merge day is one-way.** There is no pre-migration snapshot anywhere in the
repo and the migration has no `--revert`. The migration itself is additive so it
needs no rollback, but once the new rules are live every unshare writes
`groupId: deleteField()` and produces a document the *old* rules cannot read at
all — including by its owner. `restore_deleted_setlists.py` covers group
deletion, not this. The insurance is step 5's export, taken **under the fence**
— an export taken before the window misses everything written after it, and
cannot tell a legitimate later change from a planted one. It restores by
overwrite, not to a point in time, so using it discards every legitimate write
made after it. Per-step abort paths are in the order above; the short version is
redeploy `firestore.prod-live.rules`, revert the #578 merge, leave
`BANDS_CUTOVER_FENCE=1` set.

---

## Blockers — must land before the merge-day sequence

**Status board, revised 2026-09-20 (afternoon).** DONE: **B3 + B6** (PR **#597**
into `codex/rethink-2b-screens`, merged 15:02 UTC), **B4, B8, B11, B15** (PR
**#596** into `codex/rethink-2a-rules-migration`; evidence
`docs/reviews/2026-09-20-596-fix-round.md`), **B5 + B7** (PR **#590**),
**B9** (PR **#581**). Open and assigned to Codex: **B10**, then
**B1**, then **B2 + D1**. **B12 — RULED YES (Q1) 2026-09-20**: the fence is in, and it
needs the small fence PR below. **B13** is still pending Nico's answer to Q2 and
is runbook-only once answered. **B14** needs its own small PR, briefed to Codex
2026-09-20. Nothing here is closed.

**Lane assignment, corrected 2026-09-20.** The fence artifact and B14 were first
written up as riding the B2+D1 lane, which is **last** in the Codex queue — but
the fence has to exist before the window opens and B14 has to be live before
step 10. Both are decoupled from B2 and go **ahead of the queue as their own
small PRs to `main`**:
- **Fence PR** — `firestore.fence.rules` (built on the day from
  `firestore.prod-live.rules`, so what lands here is the deny lines plus the
  build/deploy note) and the `BANDS_CUTOVER_FENCE` env gate on the backend's
  group-delete route. Roughly 10 rules lines and 5 backend lines. **Q1 RULED
  YES 2026-09-20; brief:
  `docs/archive.md`.**
- **B14 PR** — `Promise.allSettled` in `getUserGroups` plus a surfaced
  partial-load error in `GroupsContext`, exactly as #581 shipped for
  `getUserDisplayNames`. ~25 lines plus tests, no dependency on anything else.

**Branch state, 2026-09-20.** 2a has been merged **into** 2b (`f738c919`, no
conflicts, all six #578 CI jobs green), so `codex/rethink-2b-screens` now carries
the whole stack and is the branch the merge-day order's "#578" step refers to.
#596 landed on 2a *before* that merge, so it rides along; #597 landed on 2b
after it.

### B1. Non-owner write paths that bypass 2b's gates
**RULED 2026-09-19 (Nico): simplest v1 — only the owner writes.** Everyone a
setlist is shared with reads it, notes included; nobody but the owner writes
to it. Concretely: `canEditGigNote` returns true only for the owner, and a
reader sees the note read-only; the note copy stops saying "Band" / "your whole
band sees it" and says the note is the owner's, visible to everyone the
setlist is shared with. A reader's Chart Options change never writes the
setlist item — route it through the existing `bookBound` path, so it applies
to what they are viewing. `AddToSetlistModal` tests `isSetlistOwner` first.
Per-reader or group-editable notes are a later feature, not v1.

**Review note 2026-09-21 (#603):** B1 fails closed. A setlist with no `ownerId`
refuses every write from everyone, its creator included, and says nothing. That
is correct, and it makes B1 a hard dependency on the migration: #578 (which
carries B1) must not reach users before the step 6 sweep has given every
surviving setlist a live owner. The review also found a fourth non-owner write
path the list below did not name — universal search's primary "Add" on a
`/setlist/<id>` route (`App.tsx:604-614`, rejection swallowed) — now in the #603
fix round.

Two agents found these independently. 2b gates the setlist *screen* but not
these:

- **Chart Options overrides.** `frontend/src/hooks/useSongViewer.ts:272,276,285,290`
  persist key / octave / voicings / lyrics-language via
  `updateSetlistItem(...).catch(console.error)`. A reader changes the key, the
  chart re-renders, the write is denied, the change is gone on reload. Route
  these to the reader's own preference instead — the pattern already exists as
  `SetlistNavigation.bookBound` (`SetlistViewer.tsx:670`).
- **Gig notes.** `frontend/src/services/gigNotesLogic.ts:138` — `canEditGigNote`
  returns `true` unconditionally, and its file header's stated rationale ("rules
  gate writes on band membership, so a note is band-editable by construction")
  is made false by 2a. The retry loop holds the only copy of typed text and can
  never succeed. Decide the note model alongside this: `NOTE_TIER_LABELS` still
  says `Band` and `GigNote.tsx:466` still says *"your whole band sees it."*
- **Add to Setlist, pre-migration.** `AddToSetlistModal.tsx:162` derives
  read-only from `shares`, not `ownerId`; legacy docs have no `shares` and so
  read as editable. Use `isSetlistOwner` as the primary test.

### B2. Delete-group count — the dialog cannot open at all
2a keeps `where('groupId','==',id)` with a comment pinning it to the backend's
delete set. **2b changes it to `where('shares','array-contains',…)` and deletes
that comment** (`frontend/src/services/groupService.ts:289-294`). Two defects,
not one:

- *Divergence:* `band_ops.py:64,158` still streams and deletes by `groupId ==`.
  Pre-migration the count reads **0** while the backend deletes every one.
- *Unsecurable query (Codex, emulator-confirmed):* the `shares array-contains`
  form is rejected under **both** rulesets — the rules engine refuses method
  calls on the field an array filter names, and the group read path goes
  through the `groupId` scalar, which this query does not filter on. So the
  confirmation dialog never opens.

Superseded by Ruling 1 — implement no-cascade rather than patching the count.
The count becomes "how many setlists will be unshared", and it should come from
an **authoritative backend count** (Admin SDK, no rules problem) rather than a
client query, since the cleanup also strips later `shares` entries.

### B3. `isOwner` reads a stale prop — **DONE (#597)**
*Verified 2026-09-20 on `origin/codex/rethink-2b-screens`:
`SetlistViewer.tsx:260` is now
`const { isOwner, ownerId } = setlistViewerOwnership(setlist, setlistWithItems, user?.uid);`
— ownership is derived from the live document, and `ownerId` feeds attribution
and transfer-target exclusion (line 1138).*
`SetlistViewer.tsx:260` reads the `setlist` prop, a one-shot route snapshot. After
a Transfer the giver keeps every owner control on screen; the receiver stays
read-only until reload. Line 356 already reads the live doc for the same class of
question — follow it.

### B4. `--allow-dangling` bricks the rows it claims to rescue — **DONE (#596)**
*Verified 2026-09-20 on `origin/codex/rethink-2a-rules-migration`: the flag is
gone ("`--allow-dangling` has been removed", module docstring), and a dangling
`groupId` now returns `DANGLING` and blocks the whole apply.*
`tools/migrate_setlist_shares.py:110-112` writes `shares: []` while leaving the
stale `groupId`, which is exactly the state `mirrorOk` forbids — and the legacy
skip no longer applies once `shares` exists. Emulator-confirmed: the owner can
rename before, and cannot after, permanently, with no client repair path. Either
clear `groupId` in the same write or drop the flag.

### B5. The emulator suite cannot fail on a rules violation — **DONE (#590)**
*Verified 2026-09-20 on main: `firebase.emulator.json` now declares
`"rules": "firestore.rules"`.*
`firebase.emulator.json` declares a port but no `firestore.rules` entry, so the
emulator runs permissive defaults, and the suite never authenticates. A test
chains six `transferSetlist` calls as unauthenticated users and passes; under
real rules every one is denied. `vitest.config.ts:8` excludes
`*.emulator.test.ts` and no CI job runs `test:emulator`. 116 lines that read like
security coverage and are not — this is why B6 slipped through.

### B6. `transferSetlist` fails on a pre-migration setlist — **DONE (#597)**
*Verified 2026-09-20 on `origin/codex/rethink-2b-screens`: `arrayUnion` no longer
appears anywhere in `setlistFirestoreService.ts`; `transferSetlist`
(line 266) computes the next `shares` explicitly inside a transaction, group
share first, preserving existing grants, enforcing the five-share cap and
deduplicating the giver. Covered by authenticated emulator tests against raw
persisted legacy, migrated and ungrouped documents.*
`setlistFirestoreService.ts:266-279` uses `arrayUnion`, landing the user share at
`shares[0]` while `groupId` is still set — violating the legacy branch and
failing `mirrorOk`. Compute the next `shares` explicitly, group share first.

### B7. `#578` has no CI — **DONE (#590)**
*Verified 2026-09-20 on main: `.github/workflows/ci.yml` now reads
`pull_request: branches: [main, 'codex/**']`. The "wait for the auto-retargeted
run before merging #578" instruction below still stands.*
`.github/workflows/ci.yml:10` is `pull_request: branches: [main]`; #578 targets
the 2a branch. Gates were run by hand and are green, but `e2e`, `rules`,
`backend` and the vendor guard have never run. After #566 merges GitHub
auto-retargets #578 to main — **wait for that CI run before merging**. Fix the
trigger (`branches: [main, 'codex/**']`) so future stacked lanes are covered.

### B9. `getUserDisplayNames` is a list query — **DONE (#581), ships BEFORE the rules**
*Verified 2026-09-20 on main: `userProfileService.ts:239` is
`Promise.allSettled(limitedIds.map(id => getDoc(doc(db,'users',id))))` with the
30-id cap preserved by a `Set`. This is the pattern B14 should copy.*
*(Codex review, 2026-09-19, emulator-confirmed.)*
`frontend/src/services/userProfileService.ts:232` does
`getDocs(query(collection(db,'users'), where(documentId(), 'in', limitedIds)))`.
In Firestore a filtered query is a **`list`** operation regardless of the
filter, so Ruling 3's `allow list: if false` denies it even though every id is
known. Three live surfaces break: the group member panel
(`GroupsSection.tsx:26`), 2b's Transfer picker, and 2b's shared-setlist
owner-name display.

Fix: replace the helper with parallel individual `getDoc()` calls (at most 30,
same cap). Individual document reads are `get`, permitted under **both** the
old and new rulesets — so this is a pure compatibility shim that can and must
merge and deploy ahead of the rules change.

Codex traced the remaining profile consumers and cleared them: individual reads
and listeners, profile and preference writes, group-membership profile updates,
private annotation subcollections, and Transfer's rules-side `exists()` check.
Backend and maintenance scripts use Admin access and are unaffected.

### B10. Server-only `members` writes break Leave group, not just Create
*(Codex review, 2026-09-19.)*
`groupService.leaveGroup` deletes the caller's own member document directly
(`deleteDoc(groups/{id}/members/{uid})`). #429 step 5 as written closes
`create` and `update`; the archived note also expected the self-`delete` to
close, which would retire the orphan-band gap "for free" — and would break
Leave with no backend replacement.

**RULED (Nico, 2026-09-19): (b) — close all three, Leave moves to the backend.**
"We build things correctly." The deciding fact: the sole-owner guard today lives
ONLY in client code (`groupService.leaveGroup` checks `leaveBlockedReason`
before `deleteDoc`), so nothing server-side stops a sole owner stranding a
group — that hole is open in production now. (a) would have closed it only by
adding a third copy of the rule in `firestore.rules` (expressible via a `get()`
on the group doc, one extra document read per leave), leaving the rule in
client, rules and Python at once. (b) puts it in Python beside
`transfer_ownership`, which already expresses the same constraint.

`leave_band(db, band_id, actor_uid)` swaps `_load_owned_band`'s ownership guard
for a membership guard, then calls the same `_remove_member` + `_audit` that
`evict_member` and `disband_band` already share — roughly twelve lines against
evict's ten. The client gets simpler, not harder: `_remove_member` already does
the profile `arrayRemove` and `lastUsedGroupId` clearing that
`groupService.leaveGroup` hand-rolls today.

**Open half of B10 — group creation has no server path.** The backend has
exactly five band routes (`lookup`, `join`, `DELETE members/<uid>`, `transfer`,
`DELETE <band_id>`) and NO create. Group creation is fully client-side:
`groupService.ts:116-131` writes the group doc and then the creator's own
`admin` member doc. Closing `create` on `members` therefore breaks making a
group, which is a worse regression than the one this ruling fixes. Either a
create endpoint lands in the same wave, or `create` keeps a narrow self-only
exception (creator writing their own member doc for a group they own) while
`update` and `delete` close.

**RULED (Nico, 2026-09-19): create endpoint — `POST /api/v2/bands`.** No
self-only exception; `members` `create`, `update` and `delete` all close. The
route writes group doc, creator's `admin` member doc and the profile
`groups`/`lastUsedGroupId` update in one batch (today's three sequential client
writes can strand a memberless group), and picks the join code server-side.
That second part is the deciding fact: the client's collision probe
(`getGroupByCode`) is a query through the open `groups` read rule
(`firestore.rules:62-64`), so a client create kept that rule open and blocked
step 5 from closing it to members-only. It also puts group rules in Python
beside `leave_band` and `transfer_ownership`, and is the natural home for #420.
Lands in the same wave as `leave_band`, before the rules deploy; the merge-day
`fly deploy` already covers it. Lane order: after B7+B5, so the closed rules
are verifiable under the emulator.

### B8. The `updatedAt` trap — **DONE (#596)**
*Verified 2026-09-20 on `origin/codex/rethink-2a-rules-migration`:
`inspect_setlists.integrity_issues` now reports `MISSING_UPDATED_AT`,
`WRONG_UPDATED_AT_TYPE` (both blocking) and `NULL_UPDATED_AT` (reported, not
blocking), and `admin_sharing_issues` flags an empty-string `groupId`.*
The migration deliberately does not write `updatedAt`, and all three new queries
`orderBy('updatedAt')`. Any prod setlist missing that field is invisible in the
new list entirely, and `inspect_setlists.py` does not check for it. Query for it
before `--apply`. Same check for `groupId: ""`, which migrates into the same
permanently-locked state as a dangling group while the tally buckets it as "no
group".

---

## B11–B15 — the independent review's findings (PR #593, 2026-09-19)

A third reviewer (a second Codex session, brief at
`docs/archive.md`) read the
stack with no knowledge of the lanes that wrote it. Its report is
`docs/reviews/2026-09-19-566-merge-day-adversarial-review.md` on PR #593, with
15 authenticated emulator probes behind it. **Verdict: B1–B10 alone do not make
merge day safe.**

Four of its load-bearing claims were re-verified against the code on
2026-09-19 (Claude): main `firestore.rules:148-150` gates both read and update
on `groupId != null` plus membership; main `createSetlist` writes no `shares`;
main's update rule pins `ownerId`/`groupId`/`name` and leaves `shares`
unconstrained; `getUserGroups` is a bare `Promise.all`. All four hold.

- **B11 (was F1, Critical, conditional on the audit) — DONE (#596).** A nonempty `ownerId` is
  not proof of a living account. A setlist owned by a deleted or disabled Auth
  user migrates verbatim and, after the rules deploy (step 10), has no account that can edit or
  transfer it. The migration derives an owner only from membership docs, which
  are not proof of an Auth account. Query A in the report clears or confirms
  this against production. Fix: the migration's completion gate, and both Admin
  writers, require a reviewed live owner for every surviving row.
  *Landed: `migrate_setlist_shares.py` now takes `--reviewed-owners`, calls
  `owner_status(uid)` per owner and blocks the entire apply on
  `MISSING_OR_INVALID_OWNER`, `OWNER_REVIEW_REQUIRED`, `DELETED_OWNER` or
  `DISABLED_OWNER`. Query A is still Nico's to run — see step 6.*
- **B12 (was F2, Important) — RULED YES (Q1), Nico, 2026-09-20. The fence is in.**
  *Resolution:* a **write fence**, new step 4, whose rules half is lifted by the
  rules deploy at step 10 and whose backend half is lifted explicitly at step
  11. Nothing about B12 is fixable in the new rules — the hole is in the *old*
  rules, which are live until step 10 — so the only answer is to stop client
  writes for the cutover. The fence is built on the day from
  `firestore.prod-live.rules` (the captured **live** ruleset, not repo `main`)
  with `/setlists` `create, update, delete: if false` and the client
  `/groups/{id}` delete denied; a standalone fence PR carries those deny lines
  (about 10) and the `BANDS_CUTOVER_FENCE` env gate on the backend's
  group-delete route (~5), because Admin-SDK writes bypass rules. Grants
  planted **before** the fence are a data question, not an ordering one: Query
  A's `REVIEW_DIRECT_SHARE_PROVENANCE` is the only thing that surfaces them,
  and it runs under the fence at step 6. **Q1 answered yes (Nico, 2026-09-20)
  — "that's the right fence" — so the exposure below is closed, not accepted.**
  Between the last sweep and the rules deploy, today's rules
  let *any group member* write `shares`, because main's update rule never
  constrains that field. The rules deploy then reads those as the owner's authorization,
  granting a stranger read access the owner never approved. A `shares` map
  rather than a list is worse: the owner can still read and delete but can
  never rename, normalize or unshare, since `oldShares is list` fails for every
  update. Fix: an enforceable write fence over the cutover, not a request that
  people avoid editing.
- **B13 (was F3, Important) — RESOLVED, RUNBOOK-ONLY (Q2 ruled yes 2026-09-22).**
  *Resolution:* no merge-day code. There is no version or force-reload
  mechanism in the frontend to build on — a repo-wide search finds
  `window.location.reload()` only inside the two error boundaries — so
  inventing one on merge day is worse than the problem. With an audience this
  small, "close and reopen the app" is a legitimate **announced** release
  condition (new step 0) watched after the fact (new step 14) against the
  `usageBeacon` `build` field, which already bakes in `<sha7>@<UTC minute>`.
  The fence at step 4 also removes most of B13's blast radius for free: the
  stale-create denial, the late legacy create, and #566's Duplicate regression
  under old rules all become "writes are fenced", not "writes are broken". What
  the fence does **not** fix is the terminally-failed listener in a #566 tab
  opened between steps 7 and 10 — only a reload does. Needs Nico's answer to
  **Q2**.
  The "~3 minute window" is really the lifetime of
  every stale client. A pre-#566 tab cannot create after the rules deploy (its payload has
  no `shares`), and its group-only list silently omits the owner's new personal
  setlists with no error. A #566 tab opened between steps 7 and 10 has terminally
  failed listeners that step 10 does not revive; `SetlistContext` resubscribes on
  user/profile/group changes, not on a deploy. Also: #566 changes Duplicate to
  create an unshared copy, which the old rules reject from step 7. Fix: an
  explicit reload/compatibility policy and an old-bundle smoke, not a two-minute
  wait.
- **B14 (was F4, Important, conditional) — RESOLUTION PROPOSED, NEEDS CODE (small), 2026-09-20.**
  *Resolution:* no ruling, no runbook trick — one small frontend change plus an
  audit. Verified on main 2026-09-20: `groupService.ts:369` is
  `await Promise.all(groupIds.map(id => getGroup(id)))`, and
  `GroupsContext.loadGroups` catches, sets `'Failed to load groups'` and leaves
  `groups` at its previous value (`[]` on a fresh profile) — so one denied
  `get` does discard every healthy group. **Fix:** `Promise.allSettled` in
  `getUserGroups`, keep the fulfilled groups, return the rejected ids, and
  surface a partial-load error in `GroupsContext` instead of an all-or-nothing
  one. This is exactly the shape B9/#581 already shipped for
  `getUserDisplayNames`; roughly 25 lines across
  `frontend/src/services/groupService.ts` and
  `frontend/src/contexts/GroupsContext.tsx` plus unit tests. **Lane:** its own
  small PR straight to `main`, exactly as #581 was — **not** the B2+D1 lane,
  which is last in the Codex queue and has no bearing on this fix. **It must be
  merged and live in production before step 10**, so it cannot ride #578. The
  data half is Query B at step 6; repair any `STALE_GROUP_POINTER` through an
  authorized Admin path, never by reopening group reads. Note a stale bundle
  still carries the old loader, which is another reason step 0 and step 14
  exist. Closing group reads makes one stale
  `users/{uid}.groups` entry poison the whole loader: `getUserGroups` is a
  `Promise.all`, so a denied `get` on a group the user is not a member of
  rejects the healthy reads too, and Share ends up with no group options. Fix:
  per-group settled reads and a surfaced partial-load error, before Ruling 2
  deploys. Query B finds the stale pointers.
- **B15 (was F5, Important) — DONE (#596).** `book_to_setlist.py` can write rows that violate
  the same `mirrorOk` and five-share cap the rules enforce: a forced re-own of a
  legacy group row produces `shares: [user:alice]` while keeping `groupId`, so
  the new owner cannot rename or edit; and the cap check is skipped on create
  when the sharing diff is empty. B6 fixes the client Transfer path and not this
  one. Fix: normalize the whole document before any Admin write, and enforce the
  cap and live-owner check on create as well as update.
  *Landed: `validate_admin_setlist` / `admin_sharing_issues` refuse an invalid
  complete Admin write "even when sharing is unchanged", and legacy restore
  materializes the shares including the first group mirror. The operational
  limit the #596 evidence records still stands: this is shape validation, not
  provenance — see step 6.*

**D1 (Critical, an ordering correction to B2).** Ruling 1's no-cascade cleanup
is right, but deploying it with the backend (step 8) while the old rules are live locks owners
out: deleting a group strips the only group share and `groupId`, and the old
rules then refuse the *owner's* own read until the rules deploy (step 10). Probe `V` also found
that under today's rules a group owner can directly delete someone else's
setlist, bypassing the backend entirely. Fix: fence group deletion — both the
backend route and the direct Firestore path — until owner reads are live.

*2026-09-20: the write fence added at step 4 is that fence. Its rules half ends
at the step 10 rules deploy and its backend half is lifted explicitly at step
11 — together that is exactly "until owner reads are live". Ruling 1's
no-cascade backend can therefore ship on the step 8 `fly deploy` as originally
written. Both halves of the artifact belong to the standalone fence PR, not the
B2+D1 lane: the `/groups/{id}` client-delete denial inside
`firestore.fence.rules`, and the `BANDS_CUTOVER_FENCE` refusal on the backend
delete route (Admin SDK bypasses rules, so the rules half alone does not fence
it). **Q1 was answered yes on 2026-09-20, so D1 is resolved** — Ruling 1's
no-cascade stays in the step 8 backend deploy.*

**One factual correction to B10's rationale:** `getGroupByCode` already calls
`bandApi.lookup` (`groupService.ts:165`), not a Firestore query, so the "client
create keeps the `groups` read rule open" argument is wrong. The server-side
create ruling stands on its other reasons (atomic batch, server-picked code).

**Open questions for Nico** (2026-09-20 — each answerable in one line; the
recommendation is what the order above is already written for, so a "yes" to
all three means no further edits):

1. **The write fence.** Raise a write fence (steps 4 and 11) from before the
   #566 merge until after the rules deploy — every client setlist create, edit,
   reorder and gig note, and all group deletion, refused for a 30–45 minute
   window — or accept the B12 and D1 exposure instead?
   *Recommendation: raise the fence.* It is the only enforceable answer to B12,
   because the hole is in the live **old** rules and no new rule can close it
   retroactively; it is strictly more restrictive than either ruleset, so it
   opens nothing; and it also disposes of D1's direct-delete path, #566's
   Duplicate regression, and the late legacy create that would otherwise block
   the step 6 sweep. *If no:* Ruling 1's no-cascade delete comes out of the step
   8 backend deploy and ships after step 10, the sweep runs twice, and B12's
   exposure is accepted in writing at the top of the order.
2. **RULED YES 2026-09-22 (Nico) — the reload policy.** Is "close and reopen the app when the window ends",
   announced in advance to named people who acknowledge it (steps 0 and 14), an
   acceptable release condition? *Recommendation: yes.* The frontend has no
   version check or forced-reload mechanism to build on, and building one on
   merge day is more risk than B13 is. Step 14 is a **watch-and-nudge, not a
   gate** — an idle tab legitimately beacons an old build for hours, so it
   cannot be pass/fail; it checks the named recipients against a 24-hour
   cutoff. *If no:* B13 needs a tested compatibility period — an old bundle that
   can still create and still list — which is real code nobody has scoped.
3. **The snapshot.** Take a `gcloud firestore export` of `setlists`,
   `deletedSetlists`, `groups` and `users` under the fence (step 5), after a
   pre-window preflight that proves gcloud auth and the destination bucket work
   (step 3) — rather than the optional pre-window export the 09-19 draft
   suggested? *Recommendation: yes.* A pre-window export misses everything
   written after it and cannot distinguish a legitimate later change from a
   planted one. Twenty setlists make this cheap. Two limits to hold in mind: a
   Firestore import **restores by overwrite, not to a point in time**, so using
   it discards every legitimate write made after the export; and no export
   undoes a disclosure. *If no:* the cutover runs with no recovery path at all,
   which the "merge day is one-way" note already warns about.

---

## Non-blocking — fix before the surfaces ship

**Over-gating in 2b.** Export is owner-only (`SetlistViewer.tsx:1113`) but is a
pure local read that never touches Firestore; Print, Copy Link and Cache for
offline correctly stayed available. Readers also lost the *read* of gig notes
(`:1455` hides the whole block behind `isOwner &&`) — read-only should mean
read-only, not invisible.

**Copy discoverability and safety.** Copy is the prescribed remedy for a reader
but is absent from the Mine/Shared list for non-owners
(`SetlistManager.tsx:310-335`); it has no in-flight guard, so a double-tap makes
two copies (`SetlistViewer.tsx:1121`); and nothing tells the user a copy is
independent and will not receive the owner's later changes.

**Transfer confirmation does not name the recipient** (`SetlistViewer.tsx:1553`)
even though `memberNames` is loaded two lines above. Transfer is one-way.

**Error surfaces.** Error toasts never auto-dismiss (`:1129,1157,1170`); a failed
Transfer-sheet open does nothing at all (`:1141-1150`); Add-to-Setlist failures
are swallowed (`AddToSetlistModal.tsx:83-86`); "No setlists yet" renders on top
of the subscription-error banner (`SetlistManager.tsx:272`, not gated on
`subscriptionError`).

**`HomePage.tsx:115-118` is owner-blind** — tags on `shares?.length` while the
Setlists page partitions on `ownerId`, so the same setlist is "Mine" on one
screen and "Shared" on the other.

**Bundle logic (#577), all latent until #574 lands, so cheap now:**
re-importing an unchanged bundle accumulates a new Drive copy each time once a
title has been suffixed (reproduced; the spec claims the opposite); the declared
`sha256` is trusted absolutely and never verified against the bytes, so a
colliding hash silently points a setlist at the wrong chart; `unzipSync` has no
entry-count or decompressed-size cap (400 MB compressed to 400 KB in testing);
`chart.file` is accepted as an arbitrary string on import while export sanitizes
it. `zipSync` is **not** a blocker — measured at 8–11 ms/MB, so a realistic
30-song bundle hitches 30–100 ms; fix the misleading module comment and move on.

**Bundle UI (#574):** the import outcome is set on a component that unmounts in
the same tick, so a partial or total failure is completely silent; a Drive write
failure is worded as "the sender didn't include this chart"; the missing-chart
badge fires on the user's *own* charts while Drive is still loading, and
permanently if `listCharts()` rejects; export silently degrades to the v1 JSON
with no note. `triggerDownload` revokes the blob URL synchronously and never
appends the anchor — needs an iPad PWA smoke before it merges.

**#578 × #574 conflict on the line that matters.** #574 still attaches imported
bundles to a band; #578 deleted that. Resolving toward #574 reverts the wave-2
ruling inside a wave-3 PR. `bundle.ts`/`bundle.test.ts` take #574's side
wholesale (it is a strict superset); `SetlistManager.tsx` and `SetlistViewer.tsx`
take #578's shape with #574's bundle branches grafted on.

---

## The noun sweep

`docs/decisions.md:42` ruled the user-facing noun is **group**, with wave 2b
adopting it on setlist surfaces and wave 4 sweeping the rest. Today **zero**
user-facing strings say "group" — Settings → Bands, Join Band, "Band note",
"your whole band sees it". The 2b branch already says "Choose a group" and
"Shared with me", so the app currently speaks both languages.

"Disband" is scheduled for renaming in neither the decision nor either branch.
Ruling 1 retires it. Fold it into the wave-4 sweep along with `GroupsSection`,
`JoinBandModal`, `BandsSheet`, `GigNote` and `AboutPage`.

---

## Files

- `firestore.rules` — #429 step 5 (`groups` get/list split, `members` server-only),
  `users` get/list split, and #165's `leaderId` check if it makes the gate
- `rules-tests/bands.rules.test.ts` — three `(open hole)` cases → `assertFails`
- `firebase.emulator.json`, `frontend/vitest.config.ts`, `.github/workflows/ci.yml`
  — B5 and B7
- `band_ops.py`, `frontend/src/services/groupService.ts`,
  `frontend/src/components/bandActionsLogic.ts` — Ruling 1
- `frontend/src/hooks/useSongViewer.ts`, `frontend/src/services/gigNotesLogic.ts`,
  `frontend/src/components/AddToSetlistModal.tsx` — B1
- `frontend/src/components/SetlistViewer.tsx`,
  `frontend/src/components/SetlistManager.tsx` — B3 and the 2b polish
- `tools/migrate_setlist_shares.py`, `tools/inspect_setlists.py` — B4, B8 (done, #596)
- **Fence PR** (own PR to `main`, ahead of the Codex queue; Q1 ruled yes
  2026-09-20, brief `docs/archive.md`):
  `firestore.fence.rules` (new — the deny lines, built on the day on top of the
  captured `firestore.prod-live.rules`, which is an operator artifact and is not
  committed) and the `BANDS_CUTOVER_FENCE` env gate on the backend group-delete
  route — B12 and D1, steps 4 and 11
- **B14 PR** (own PR to `main`, ahead of the Codex queue):
  `frontend/src/services/groupService.ts` (`getUserGroups` →
  `Promise.allSettled`), `frontend/src/contexts/GroupsContext.tsx` (surfaced
  partial-load error) — must be live before step 10

## Verification

**Gates**, from `frontend/` on each branch: `npm test -- --run`, `tsc -b`,
`npm run lint` (CI blocks on lint), `npm run build`. Rules:
`bash rules-tests/run.sh` — currently 92 tests; #429 step 5 flips three to
`assertFails`. Python: `pytest tools/test_migrate_setlist_shares.py
tools/test_inspect_setlists.py -q` — **67 after #596** (was 40). #596 also
records `test_book_to_setlist.py test_restore_deleted_setlists.py -q` = 107 and
`test_band_ops.py -q` = 47; the two same-basename restore test files must be run
in separate pytest invocations or collection collides.

Known pre-existing reds that are not findings: `test_catalog_regression`,
`test_chart_parser.py::TestMeasureNumbers` + `test_bar_count_tracks_chords`,
`tools/test_arial_metrics.py`, `test_ly_to_barstock.py` `round_midnight`.

**Post-deploy smoke — two accounts, fresh Chrome profile.** `persistentLocalCache`
serves a warm profile stale docs and makes a broken listener look fine, so a
smoke on a normal profile proves nothing.

1. Sign in as account A at https://www.musicforge.org/setlists — Mine lists A's
   setlists, no error banner. *Fail:* "Some setlists couldn't be loaded."
2. A shares a setlist with a group B is in. B opens it: it appears under Shared
   with me, opens, and shows **no** edit affordances — no drag handles, no trash,
   no tempo edit, and Chart Options changes do not persist across a reload.
3. B taps Copy: a copy appears under B's Mine, B can edit it, and A's original is
   unchanged.
4. A transfers to B: B can edit without reloading; A's owner controls disappear
   without reloading.
5. Signed in as any account, a browser-console `getDocs(collection(db,'groups'))`
   and `getDocs(collection(db,'users'))` both fail. *This is the #429-step-5
   check (Rulings 2 and 3), run after merge-day step 10.*
6. Create a setlist while in no group at all. *Fail:* "Join or create a group
   first."
7. **Old-bundle check (B13).** Before step 7, open https://www.musicforge.org
   in a second window and leave the tab open through the whole sequence. After
   step 12, without reloading: creating a setlist there fails, and the setlist
   list does not show a setlist made in a fresh tab. Then reload the same tab:
   both work. *Pass:* the reload fixes it. *Fail:* the reload does not — stop
   and investigate before telling anyone the window is over.
8. **Share targets (B14).** As an account that belongs to at least one group,
   open Share on a setlist. *Pass:* every group the account belongs to is
   listed. *Fail:* the list is empty or short — a stale `users/{uid}.groups`
   pointer is poisoning the loader; Query B names it.


---

## Appendix — the cutover audit queries, inline

Restated here so the review doc does not have to be open on the day. Both are
**read-only** and run in an authenticated Admin environment, in one Python
session, at step 6. Neither takes `--apply`. They print IDs and defect labels
only — never paste credential values or document contents anywhere.

First, the existing ownership report (does not verify Auth or timestamps):

```sh
python3 tools/inspect_setlists.py --ownership
```

**Query A — owner, timestamp, sharing shape and dangling groups.** Any
`REVIEW_DIRECT_SHARE_PROVENANCE` is a direct user share that must be confirmed
with the setlist's owner before step 10 turns it into a real grant (B12). Any
`INVALID_SHARING_SHAPE` needs a reviewed repair. Owner defects confirm B11 for
live rows.

```python
from datetime import datetime
import firebase_admin
from firebase_admin import auth, firestore

if not firebase_admin._apps:
    firebase_admin.initialize_app(options={'projectId': 'jazz-picker'})
db = firestore.client()
owner_state = {}

def live_owner(uid):
    if not isinstance(uid, str) or not uid:
        return 'MISSING_OR_INVALID_OWNER'
    if uid not in owner_state:
        try:
            owner_state[uid] = 'DISABLED_OWNER' if auth.get_user(uid).disabled else None
        except auth.UserNotFoundError:
            owner_state[uid] = 'DELETED_OWNER'
    return owner_state[uid]  # Other Auth errors must abort, not mean "absent".

def mirror_valid(d):
    shares = d.get('shares', [])
    if not isinstance(shares, list) or len(shares) > 5:
        return False
    if any(not isinstance(s, dict) for s in shares):
        return False
    gid = d.get('groupId')
    if gid is None:
        return not any(s.get('kind') == 'group' for s in shares)
    return bool(shares) and shares[0].get('kind') == 'group' and shares[0].get('id') == gid

for collection_name in ('setlists', 'deletedSetlists'):
    for snap in db.collection(collection_name).stream():
        d = snap.to_dict() or {}
        issues = []
        problem = live_owner(d.get('ownerId'))
        if problem:
            issues.append(problem)
        if 'updatedAt' not in d:
            issues.append('MISSING_UPDATED_AT')
        elif not isinstance(d['updatedAt'], datetime):
            issues.append('WRONG_UPDATED_AT_TYPE')
        if 'shares' not in d:
            issues.append('LEGACY_NO_SHARES')
        elif not mirror_valid(d):
            issues.append('INVALID_SHARING_SHAPE')
        shares = d.get('shares')
        if isinstance(shares, list) and any(
            isinstance(s, dict) and s.get('kind') == 'user' for s in shares
        ):
            issues.append('REVIEW_DIRECT_SHARE_PROVENANCE')
        gid = d.get('groupId')
        if gid == '':
            issues.append('EMPTY_GROUP_ID')
        elif gid is not None:
            if not isinstance(gid, str):
                issues.append('INVALID_GROUP_ID')
            elif not db.collection('groups').document(gid).get().exists:
                issues.append('DANGLING_GROUP')
        if issues:
            print(collection_name, snap.id, ','.join(issues))
```

**Query B — stale profile group pointers (B14's data half).** Append to the same
session. Every `STALE_GROUP_POINTER` is a `users/{uid}.groups` entry that will
poison the whole group loader once step 10 closes group reads. Repair them
through an Admin path; never reopen group reads to keep the loader working.

```python
for profile in db.collection('users').stream():
    groups = (profile.to_dict() or {}).get('groups', [])
    if not isinstance(groups, list):
        print('users', profile.id, 'INVALID_GROUPS_ARRAY')
        continue
    for gid in groups:
        if not isinstance(gid, str) or not gid:
            print('users', profile.id, 'INVALID_GROUP_REFERENCE')
            continue
        group = db.collection('groups').document(gid)
        if not group.get().exists or not group.collection('members').document(profile.id).get().exists:
            print('users', profile.id, gid, 'STALE_GROUP_POINTER')
```

Zero output from both clears the *existing data* conditions for B11, B12's
planted-grant variant, B14 and B15. It does **not** clear the unfenced-writer
race — only the step 4 fence does that — and no query proves a browser has
discarded old JS.
