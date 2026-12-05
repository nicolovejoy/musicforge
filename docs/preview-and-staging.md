# Preview and staging

Moved out of `CLAUDE.md` on 2026-12-04. Which branch the preview host is
pinned to is in the ops state file, not here.

- **Preview host.** https://preview.musicforge.org is the one stable preview host, and Google sign-in works there. It is a Vercel custom domain pinned to a git branch, so every push to that branch updates it. Repoint it with `vercel api -X PATCH "/v9/projects/prj_LcLE4ARpN3p8HRFtTb3iXzztfsYw/domains/preview.musicforge.org?teamId=team_7gdEQHM9IVq1laZKkNPOGOws" -f gitBranch=BRANCH` (Nico runs it; `-f`, not `-d`, which is debug).
- **Preview runs on staging.** Every Vercel Preview build uses the staging Firebase project (`musicforge-staging`, https://console.firebase.google.com/project/musicforge-staging/authentication/settings) and the staging backend (`musicforge-staging-api.fly.dev`). A preview sign-in is a new, empty staging user even with the same email. Per-PR `*.vercel.app` URLs cannot sign in (Firebase has no wildcard domains): smoke on the preview host.
- **Staging is kept by hand.** Rules: `npx firebase-tools deploy --only firestore:rules,firestore:indexes --project musicforge-staging`, from the branch under test. When they are not deployed, preview shows the consent gate on every load. The staging backend is stale until someone runs `fly deploy -c fly.staging.toml`: chart viewing and Firestore features work on preview, newer backend routes and Drive connect (401) do not.
- **Staging data.** Staging `publishedSongs` holds what the catalog sync writes (`tools/sync_catalog.py --project musicforge-staging --apply`) plus what `tools/seed_staging_barstock.py` copies from prod (dry run by default, `--apply` writes, `--fixtures` seeds the three e2e charts; #671).
- **CORS.** The PDF bucket `musicforge-pdfs` lists the preview host and `localhost:5180` in its CORS origins. A new preview host needs the same, or charts fail with "Failed to fetch".
