# Backend readiness gate

Platform: Web deployment tooling + backend readiness endpoint.

The frontend uses routes served by the Fly backend through the production
proxy. A frontend release must not go live until each route it depends on is
already deployed. `frontend/scripts/backend-readiness-manifest.mjs` is the
single list of those prerequisites.

## What the gate checks

`npm run check:backend-readiness` sends unauthenticated, body-free requests to
`https://www.musicforge.org` for every manifest entry. Each must return the
manifest's exact status and JSON body: the three authenticated routes return
HTTP 401 with `{"error":"Authentication required"}`, while
`GET /api/v2/drive/oauth/health` must return HTTP 200 with `{"ready":true}`.
The health endpoint checks all five configuration variables, valid Fernet
key material, and presence of a Firestore client. Missing/invalid configuration
or an absent client returns only HTTP 503 with `{"ready":false}` and no reason
or secret in the response; diagnostic variable names are logged server-side
at WARNING without values. The frontend URL must now be set explicitly,
like the other four variables. Health performs no Google request or Firestore
read/write, so it does not prove provider acceptance or storage reachability.
Redirects are not followed and log an explicit `redirect/3xx` diagnostic.
Redirects, timeouts, network errors, non-JSON responses, and any status/body
mismatch fail the check. The probe has a five-second timeout per route and
does not send credentials or log response bodies.

The 2026-09-13 incident demonstrated why a 401 alone is insufficient:
authentication runs before the OAuth route's configuration check, so the
probe passed even though missing secrets made authenticated requests fail
with “Google Drive is not configured on this build.” The unauthenticated
health route closes that gap. Incident and review:
`docs/archive.md`, item 1.

Run it after a backend deploy and before merging a frontend change that adds a
manifest route:

```sh
npm --prefix frontend run check:backend-readiness
```

## Vercel enforcement

`frontend/vercel.json` sets its `buildCommand` to
`node scripts/vercel-build.mjs`. Vercel runs that command instead of the
package build script, so a production deployment runs the readiness gate before
`npm run build`. A failed probe stops the deployment before Vite builds.
This enforcement covers production deployments that execute Vercel's configured
build command. Promoting a prebuilt artifact does not run `buildCommand`; that
manual path must run `npm run check:backend-readiness` before promotion.

The wrapper requires `VERCEL_ENV` to be exactly `production`, `preview`, or
`development`. Production runs the probe; preview and development skip the
production provider network. A missing or unrecognized value fails the build.
Keep Vercel's **Automatically expose System Environment Variables** setting
enabled, so `VERCEL_ENV` is available to the build. Vercel documents
`buildCommand` and system environment variables at:

https://vercel.com/docs/project-configuration
https://vercel.com/docs/environment-variables/system-environment-variables

`npm run build` remains offline and is suitable for local frontend builds.
The manual readiness command always probes regardless of `VERCEL_ENV`.

## Adding a backend-first frontend dependency

1. Deploy the backend route first.
2. Add its unauthenticated method, path, introducing PR number (`pr`), and `expect: { status, body }` to the manifest (one line per route).
3. Run the manual readiness command above through the production proxy.
4. Merge the frontend only after it passes; Vercel production will run it again.

### When the backend and frontend ship in the same merge

Both deploys fire from one push to `main`, but the Vercel build finishes in
about twenty seconds while the backend deploy (Eric's "Update MusicForge
Catalog" workflow, which runs `fly deploy`) takes about four minutes. The
first production build therefore fails with `received 404` for the new route.
That is the gate working; the previous production deployment stays aliased.
Sequence, as run for #517 itself on 2026-09-13:

```
gh workflow run 'Update MusicForge Catalog' -R neonscribe/lilypond-lead-sheets
gh run watch <run-id> -R neonscribe/lilypond-lead-sheets --exit-status
curl -s https://www.musicforge.org/api/v2/drive/oauth/health   # {"ready":true}
vercel ls musicforge --prod                                    # find the ● Error deployment
vercel redeploy <errored-deployment-url>                       # rebuilds, re-aliases www
vercel inspect <new-deployment-url> --logs | grep BACKEND_     # "Backend readiness passed"
```

The Vercel project settings this depends on can be verified without the
dashboard: `vercel api /v9/projects/prj_LcLE4ARpN3p8HRFtTb3iXzztfsYw` should
show `"buildCommand": null` (no dashboard override, so `vercel.json` wins) and
`"autoExposeSystemEnvs": true`.

## Failure output and emergency escape hatch

A pass prints `Backend readiness passed: 4 required routes returned the expected status and body.`
A failure prints `BACKEND_READINESS_FAILED`, the method, route, introducing PR,
and the unexpected status or network failure, followed by
`BACKEND_READINESS_ACTION: Deploy the backend, then re-run...` and exits nonzero.
A health 503 explicitly reports “secrets missing/invalid or Firestore unavailable”
and points to `fly secrets list -a musicforge` and `docs/drive-server-oauth.md`.
Check server WARNING logs for the affected variable names, correct the backend
configuration, then re-run the check and frontend deployment.
Malformed manifests also fail closed. No warning-only probe mode exists.

For an emergency frontend rollback during a backend outage, an operator can
explicitly override the Vercel project Build Command to `npm run build` for
that deployment. This bypasses the protection: use it only for a reviewed
frontend revision that does not require the unavailable routes. Restore
`node scripts/vercel-build.mjs` immediately afterward and run the manual
probe before the next normal production deployment. Preview builds need no
override; they already skip the production network.
