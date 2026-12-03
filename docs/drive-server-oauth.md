# Web: persistent Google Drive authorization (#505)

Design: use Google's authorization-code flow with offline access, keeping the
existing `drive.file` scope and direct browser-to-Drive file operations. Firebase
Auth still identifies the MusicForge user. This change does not migrate content.

## Credential and state storage

`driveOAuthCredentials/{firebaseUid}` is a backend-only Firestore document with a
Fernet-encrypted refresh token, scope, encryption version and UTC timestamps.
The encryption key and OAuth client secret live in Fly secrets, separately from
Firestore. Existing rules deny unmatched collections; no rules change is needed.
Never put this credential on the client-readable user profile. Only short-lived
access tokens leave the backend; the browser holds them in memory, never storage.

`POST /api/v2/drive/oauth/start` requires a verified Firebase bearer token. It
creates a random, ten-minute state, stores its hash with the UID and a validated same-origin `returnTo` path, and sets a
Secure (HTTPS), HttpOnly, SameSite=Lax cookie scoped to the OAuth routes. The
callback requires the same cookie and consumes the state transactionally before
exchanging the code. Only the configured frontend receives the result redirect.
Starting another connection in the same browser replaces the pending cookie.
A backend-only `driveOAuthAttempts/{uid}` marker supersedes earlier attempts;
disconnect removes it. Callback persistence checks this marker transactionally,
and stale refresh/revoke failures cannot delete a replacement credential.
Missing, expired, denied or replayed callbacks cannot store a credential.

OAuth calls deliberately use the frontend's same-origin `/api` proxy, including
the registered callback. This makes the state cookie first-party on Safari;
third-party cookies, popups and GIS silent authorization are unnecessary.

`POST /api/v2/drive/oauth/token` uses the authenticated UID's encrypted grant to
mint an access token. Invalid grants are removed; temporary Google errors retain
the credential for retry. `DELETE /api/v2/drive/oauth` revokes at Google before
deleting the credential. Temporary revocation failures remain retryable and are
shown in the Settings confirmation dialog. An unreadable credential is deleted
without a Google revocation request because its token cannot be recovered. Sign-out clears only browser memory, not the persisted grant.
All OAuth responses use no-store and no-referrer headers.

## Migration and security boundary

Old `mf.drive.connected` and `mf.drive.token` values are removed on initialization.
Existing GIS users connect once to authorize offline access. Thereafter a fresh
tab restores using Firebase Auth and the backend. Account changes discard pending
requests and tokens; requests for one user must never populate another's store.
Consent returns to the initiating page; the user taps New Draft again (there is no
automatic resume). One hook above the route tree consumes the success/error query
result on whichever route the callback lands. Files remain in Drive
when disconnected, and reconnecting uses the same Google OAuth project so existing
app-created files remain accessible.

A Firestore read compromise exposes encrypted credentials and UID metadata. A
backend compromise that also obtains the encryption key can act on every stored
grant: read, edit or delete the files authorized to this app under `drive.file`.
Encryption does not protect against that combined compromise. Restrict service
account IAM and Fly secret access; revoke grants after a suspected compromise.
This is the deliberate credential exception to `user-held-data.md`.

## Configuration and rollout

Set these backend environment variables (use Fly secrets for secret values):

| Variable | Value |
| --- | --- |
| `GOOGLE_DRIVE_OAUTH_CLIENT_ID` | Existing Google Web application client ID/project |
| `GOOGLE_DRIVE_OAUTH_CLIENT_SECRET` | That client's secret |
| `GOOGLE_DRIVE_OAUTH_REDIRECT_URI` | `https://www.musicforge.org/api/v2/drive/oauth/callback` |
| `GOOGLE_DRIVE_OAUTH_FRONTEND_URL` | `https://www.musicforge.org` |
| `DRIVE_TOKEN_ENCRYPTION_KEY` | Fernet key generated with `Fernet.generate_key()` |

Register the exact callback URI on the Google Web application client and enable
Drive API. Callback and frontend origins must match. OAuth ignores
`VITE_BACKEND_URL` and uses the existing Vercel same-origin proxy. No
`VITE_GOOGLE_OAUTH_CLIENT_ID` is needed for Drive after migration. Missing or
invalid configuration disables Drive gracefully. Do not log authorization codes,
state cookies, bearer tokens, Google form bodies or decrypted credentials; proxy
access logs must omit callback query strings. Gunicorn's default access logging
is disabled; retain that setting or use a path-only format.

Deployment order is mandatory because Vercel deploys the frontend automatically
when main changes, while Fly deployment is manual:

1. Set all five backend variables above (template: `deploy/fly-drive-oauth.env.tpl`,
   values in 1Password item `dev-secrets/musicforge-drive-oauth`) and register the
   exact callback URI on the Google client.
2. Run `fly deploy` with this branch's backend.
3. Verify configuration readiness through the production proxy:

   ```sh
   curl --fail-with-body -i https://www.musicforge.org/api/v2/drive/oauth/health
   ```

   Pass: **200** with `{"ready":true}` and `Cache-Control: no-store`. Fail:
   **503** with only `{"ready":false}` (missing/invalid configuration or no
   Firestore client), or **404** if the health route is not deployed. On 503,
   inspect `fly secrets list -a musicforge` and server WARNING logs, correct
   the configuration, and re-run. No diagnostic names/values appear in the
   health response. This checks configuration/client presence, not a live
   Google exchange or Firestore operation.

   Keep the unauthenticated `POST https://www.musicforge.org/api/v2/drive/oauth/token`
   check too: it must return **401, not 404**. A 401 alone proves only route
   presence because authentication runs before configuration checks. In the
   2026-09-13 incident it passed while secrets were absent, and users saw
   “Google Drive is not configured on this build.” The readiness manifest
   now requires both the health 200 and the three expected auth 401s (#513).
4. Only then merge to main to release the frontend. Never reverse this order:
   the old backend has no token route. Generic 404s must not erase known grants.

Vercel preview deployments cannot complete this production OAuth flow: the
registered redirect URI is pinned to `www.musicforge.org`, so the preview's
first-party state cookie will not accompany the production callback. Use the
isolated staging configuration below for end-to-end verification.

Keep the encryption key stable across workers and deployments. Back it up through
the secret manager. Losing/replacing it without re-encrypting existing records
requires affected users to authorize again. A planned rotation must decrypt with
the old key and re-encrypt with the new key in a separate operational change.
Configure Firestore TTL on `driveOAuthStates.expiresAt` and
`driveOAuthAttempts.expiresAt` to clean abandoned states;
expiry is enforced in application code even before TTL deletion. No production
configuration or TTL changes are performed by this PR.

Use an isolated OAuth client, Firestore project and backend for local/staging
verification. Proxy `/api` to that backend (the default Vite proxy points to
production, so change it locally before testing). Register the exact local
callback, e.g. `http://localhost:5180/api/v2/drive/oauth/callback`, with frontend
`http://localhost:5180`. HTTP cookies are allowed only on localhost.

Google's consent screen in Testing can impose short refresh-token lifetimes;
production publishing/verification is an operational prerequisite, not something
this change performs. Google can also expire or revoke grants, requiring consent
again. See [Google's web-server OAuth documentation](https://developers.google.com/identity/protocols/oauth2/web-server).

## Validation

Automated tests mock Google and Firestore and cover code exchange, encrypted
storage, state validation/replay, Firebase authorization, refresh, revocation,
frontend token expiry/coalescing, migration and account changes. They are not live
Google OAuth verification.

After staging configuration, open that staging frontend's `/settings`: connect
and consent, verify Drive charts load, close/reopen the tab and verify charts load
without consent. Force an expired access token and verify refresh without a
popup. Disconnect, verify the stored credential is deleted and Drive files still
exist. Repeat on Safari/iPad and test consent cancellation, switching Firebase
users and revocation in Google account permissions. These live checks remain to
be performed with configured credentials.
