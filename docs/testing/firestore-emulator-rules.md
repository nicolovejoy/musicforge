# Firestore service emulator coverage (B5 + B7)

Web test infrastructure, 2026-09-19. The service suite runs with the repository's
`firestore.rules`, a fixed `demo-musicforge` project and loopback port 8181.
`npm run test:emulator` in `frontend/` starts and stops the emulator; Java is
required. CI supplies Java 21 and runs this command in the `emulator` job.
PR CI now targets both `main` and `codex/**` base branches.

The normal Vitest suite still excludes `*.emulator.test.ts`: those tests require
the separate emulator command. Emulator suites run serially because each resets
the same database. No Firebase credentials or live Auth service are needed.

`src/test/firestoreEmulator.ts` creates SDK clients with emulator user tokens.
The service mock selects a user client; it never receives the fixture client.
The reserved emulator `owner` token is used only to seed historical documents
and memberships, and to inspect persisted state. Cleanup uses the emulator's
database-reset endpoint. Denial assertions check `permission-denied` explicitly.

## Observed red/green evidence

The known chained-transfer test exists on PR #566's 2a branch, not main.
It was evaluated at `533e352aedc188343e783e5aae27837f93fa3fe3` without changing
its service implementation or rules:

- Original suite, no rules file and no authentication: **22/22 passed**. The
  sixth-share test made five successful ownership transfers unauthenticated,
  then rejected the sixth in client validation. That is not security coverage.
- Loading that branch's real rules: **22/22 failed**, initially in the
  unauthenticated cleanup query (`list`, permission denied).
- Moving cleanup to the emulator reset endpoint exposed the actual chained
  test failure: its initial unauthenticated `createSetlist` was denied. A
  separate probe created a valid setlist as user1, switched to unauthenticated,
  and confirmed `transferSetlist(id, 'user2', 'user1')` was denied too.
- After seeding memberships/profiles as fixtures and authenticating service
  calls as user1: **16 passed, 6 failed**, listed below.

Main baseline is `7b9c4e4e4b83aae2142193a170c2b6920511b3a8`. The final suite
has **17 tests**: its 13 existing contracts plus four permission cases.
Under permissive defaults **6 failed / 11 passed** (the four new cases and two
missing-document expectations); loading main's real rules gives **17 passed**.
No service implementation or Firestore rule was changed for this lane.

Local Firebase CLI startup is blocked by this machine's dependency-path access
restriction. These local runs launched the cached Firestore emulator 1.19.8 JAR
directly, with `--host 127.0.0.1 --port 8181 --project_id demo-musicforge`, adding
`--rules firestore.rules` for the rules runs, then invoked
`vitest run --config vitest.emulator.config.ts --reporter verbose` in `frontend/`.
The dedicated CI job verifies the normal Firebase CLI entry point on Linux.

## Existing 2a tests exposed by real rules

- `deletes a setlist so it is no longer retrievable` and `returns null for a
  nonexistent setlist ID`: the service rejects with permission denied when the
  rules cannot derive access from an absent resource. Main's harness now checks
  this actual contract; deletion is independently confirmed via a fixture read.
- `copySetlist gives the copy to the caller, unshared, with copiedFrom`: the
  test asks user1 to create a copy owned by user2. The test must switch identity
  to the copying user before calling the service.
- `transferSetlist does not duplicate the previous-owner share on a second
  transfer` and the `sixth` share-cap test: user1 cannot keep transferring after
  handing ownership to user2. The intended owner must authenticate at each step.
- `shareSetlistWithGroup replaces an existing group share and preserves user
  shares`: after transfer, user1 cannot reshare user2's setlist.

These six are harness assumptions, not six newly discovered product bugs. Main
does not contain Copy/Transfer, so their tests are not imported into this PR.
The 2a lane must adopt the authenticated harness and switch actors deliberately.

## Separate diagnostic probes: product fixes remain in their own lanes

Each probe used the same 2a commit and real rules, authenticated service calls,
admin-only fixture seeding, and produced `permission-denied`:

- **B1:** user1 creates a group1 setlist; authenticated user2 is a seeded band
  member and calls `addItem`. Read succeeds, content write is denied. Reader
  write paths still need the separately ruled owner-only fix.
- **B4:** seed `{ ownerId: 'user1', groupId: 'missing-group', shares: [],
  items: [], name: 'Orphan' }`, the result of orphan-to-unshared migration;
  user1 calls `updateSetlist(id, { name: 'Renamed' })`. The stale group mirror
  locks the owner out of updates. Migration is not changed here.
- **B6:** seed a pre-migration document with `ownerId: 'user1'`,
  `groupId: 'group1'`, no `shares`, and a real user2 profile; user1 calls
  `transferSetlist(id, 'user2', 'user1')`. The resulting first user share violates
  the group mirror. Transfer implementation is not changed here.

The intentionally failing diagnostic probes were run separately, not skipped or
marked as expected failures in CI. The committed main suite verifies current
main contracts; this green result does not clear B1, B4 or B6 for merge day.
