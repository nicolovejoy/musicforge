# Email confirmation at sign-up (#1097): plan

**Web.** Spec: issue #1097 (`gh issue view 1097`). Branch
`web/1097-email-confirm`. One PR, not merged by the builder.

## Context

An email-and-password sign-up is never asked to confirm its address
(`signUpWithEmail` in `frontend/src/contexts/AuthContext.tsx` only calls
`createUserWithEmailAndPassword`). Google and Apple accounts arrive
verified. After sign-in `frontend/src/App.tsx` returns, in order: the
sign-in or join landing (no user), `OnboardingModal`, `ConsentGate`, the
app. Sharing a setlist with a band is `handleShare` in
`frontend/src/components/SetlistViewer.tsx`. Settings, "Account" is
`frontend/src/components/settings/AccountSheet.tsx`.

## Global Constraints

- Ruled (Nico, 2026-11-26): a confirmation email goes out at sign-up. Right
  after sign-up, before "Welcome to MusicForge", a screen says the link was
  sent, with a resend button and "Continue for now". The app is never
  locked: an unconfirmed account reads and plays charts. Until confirmed, an
  account cannot share a setlist with a band. Where it is refused, and in
  Settings under "Account", a line asks it to confirm, with a resend button.
  Accounts that exist unconfirmed today meet the same line.
- Not ruled, do not build: gating key changes, charts or sign-in.
- Only an account whose sign-in provider is email and password is ever
  asked. Never a Google or Apple account, never an Apple relay address
  (`isAppleRelayEmail` in `frontend/src/components/settings/accountIdentityLogic.ts`).
- Do not change `firestore.rules`, anything under `lilypond-data`, or the
  backend. Nothing for iOS.
- Every reader-facing string lives in `frontend/src/content/emailConfirm.json`
  and is used verbatim:
  - `title`: "Confirm your email"
  - `sent`: "We sent a link to {email}. Open it to confirm this is your address."
  - `later`: "You can keep going and confirm later. Sharing a setlist and email updates wait until you do."
  - `resend`: "Resend the link"
  - `resending`: "Sending…"
  - `resent`: "Sent again. Check Spam too."
  - `resendFailed`: "Couldn't send the link. Try again in a minute."
  - `continue`: "Continue for now"
  - `signOut`: "Sign out"
  - `line`: "Confirm your email to share setlists and get email updates. We sent a link to {email}."
  - `shareRefused`: "Confirm your email before sharing a setlist with a band."
  - `mailWaits`: "Email updates start once your address is confirmed."
  - `confirmed`: "Email confirmed"
- Pure logic goes in `*Logic.ts` with unit tests; components are thin
  shells. Tests for a callback are written at the parent that mounts it.
- The e2e seam user (`frontend/src/e2e/seam.ts`) is `emailVerified: true`
  and must never meet the screen or the line.
- Gates, run from `frontend/`: `npm test`, `npm run lint`, `npx tsc -b`.
  No `cd` in Bash: use `npm --prefix <abs path>/frontend test -- <file>`.
  The file `frontend/src/hooks/useIncludeStamp.import.test.tsx` fails on
  this laptop before this work; ignore that one failure.
- Commits: one per task, message starting "Web: ", ending with the two
  attribution lines the controller gives in the dispatch.

## Task 1: the decision logic and the copy file

Create `frontend/src/content/emailConfirm.json` with the strings above.

Create `frontend/src/components/emailConfirmLogic.ts`:

- `needsEmailConfirm(user)`: takes `{ email, emailVerified, providerData }`
  or null. True only when there is a non-empty email, `emailVerified` is
  false, some `providerData` entry has `providerId === 'password'`, no
  entry is `google.com` or `apple.com`, and the address is not an Apple
  relay address.
- `confirmScreenDue({ needs, uid, continuedUids })`: true when `needs` and
  the uid is not in `continuedUids`.
- `loadContinuedUids()` / `saveContinuedUid(uid)`: a JSON array in
  `localStorage` under `musicforge.emailConfirm.continued`, every access in
  try/catch, a broken or missing value reads as empty.
- `RESEND_COOLDOWN_MS = 30_000` and `canResend(lastSentAt, now)`.
- `fillEmail(template, email)`: replaces `{email}`.

Unit tests in `emailConfirmLogic.test.ts` cover each branch above,
including: Google account unverified is false; password plus Google is
false; relay address is false; null user is false; storage that throws.

## Task 2: AuthContext sends the mail and tracks confirmation

In `frontend/src/contexts/AuthContext.tsx`:

- `signUpWithEmail` calls `sendEmailVerification(credential.user,
  { url: 'https://www.musicforge.org/' })` after the account is made. A
  failure to send must not fail the sign-up: catch, `console.error`, go on.
- Add to the context: `emailVerified: boolean` (state, since Firebase
  mutates the `User` object in place and React would not see it),
  `resendVerification(): Promise<void>` (throws on failure so the caller
  can show `resendFailed`), and `refreshVerification(): Promise<boolean>`
  which calls `user.reload()`, and when it now reads verified calls
  `user.getIdToken(true)`, sets the state and returns true.
- While the signed-in user needs confirmation (Task 1's
  `needsEmailConfirm`), call `refreshVerification` on window `focus` and on
  `visibilitychange` to visible. Remove the listeners when it no longer
  needs it.
- In e2e mode nothing here calls Firebase and `emailVerified` is true.

Tests (`AuthContext.emailConfirm.test.tsx`, mocking `firebase/auth` and
`../firebase` so no un-mocked import of `src/firebase.ts` happens): sign-up
sends the mail; a send that rejects still resolves the sign-up; a focus
event after the mocked user turns verified flips `emailVerified` and
refreshes the token; a verified user registers no focus work.

## Task 3: the screen, mounted before onboarding

Create `frontend/src/components/EmailConfirmScreen.tsx`: full screen, in
the same visual shell as `ConsentGate.tsx` (read it and match its layout
classes and button components). Props: `email`, `onResend`, `onContinue`,
`onSignOut`. It shows `title`, `sent` with the address, `later`, a
"Resend the link" button (shows `resending` while pending, then `resent`
or `resendFailed` in an `aria-live="polite"` line, disabled during the
cooldown from Task 1), a primary "Continue for now" button and a
"Sign out" button.

Mount it in `frontend/src/App.tsx` as a full-screen return for a signed-in
user, immediately before the `if (!profile) return <OnboardingModal />`
check, when `confirmScreenDue` is true. The public pages
(`/terms`, `/privacy`, `/how-it-works`) must stay readable exactly as they
are for the consent gate: do not place the return above the existing
public-page return. `onContinue` saves the uid (Task 1) and re-renders so
onboarding shows. `onResend` is `resendVerification`. When
`emailVerified` turns true while the screen is up, the screen goes away by
itself. A pending band join must still complete after the screen: do not
clear or consume the pending join code here.

Tests: `EmailConfirmScreen.test.tsx` for the component (resend success,
resend failure, cooldown, continue, sign out). For the mount site, extend
the nearest existing App-level test that covers the onboarding or consent
ordering if one exists; if none exists, extract the ordering decision into
a pure function in `emailConfirmLogic.ts` (for example
`firstRunStep({ confirmDue, hasProfile, hasInstrument, consentNeed })`)
used by `App.tsx`, and unit test that.

## Task 4: the line, the share refusal and Settings

Create `frontend/src/components/ConfirmEmailLine.tsx`: the `line` text with
the address and a small "Resend the link" button with the same pending,
`resent`, `resendFailed` and cooldown behaviour as the screen (share the
behaviour through one hook, `useResendVerification`, used by both; move the
screen onto it). Renders nothing when `needsEmailConfirm` is false.

`frontend/src/components/SetlistViewer.tsx`: an account that needs
confirmation that opens the share sheet sees `shareRefused` and the
`ConfirmEmailLine` in the sheet in place of the band picker, and no enabled
"Share" button; `handleShare` also returns early for such an account, so
`shareSetlistWithGroup` is never called. When the address is confirmed
while the sheet is open, the picker appears without a reload. Test at
`SetlistViewer` (follow the mocking pattern of
`SetlistViewer.exportBusy.test.tsx`): unconfirmed owner opens Share, sees
the refusal, `shareSetlistWithGroup` not called; confirmed owner shares as
today.

`frontend/src/components/settings/AccountSheet.tsx`: while unconfirmed,
`ConfirmEmailLine` at the top of the sheet, and `mailWaits` under the
email-updates toggle. Test at `AccountSheet`.

When `emailVerified` turns true during a session, show the `confirmed`
toast once (use whatever toast mechanism `App.tsx` already has; if it has
none at App level, skip the toast and say so in the report).
