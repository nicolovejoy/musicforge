# Spec: PostHog product analytics (#510)

Platform: **Web** only. iOS is paused (2026-09-12 decision) and gets nothing here.

Status: DRAFT 2026-09-12, for Codex. Derived from #510's brief plus four
corrections found while reviewing it against the actual codebase.

## Why

Per the 2026-09-12 three-way observability split (`docs/decisions.md`,
`docs/archive.md` §5): fly.io $ cost/usage stays in
our own `/dashboard`; product/behaviour analytics goes to PostHog; RUM and
errors go to Sentry. This spec covers only the PostHog slice.

This is **additive**. It does not remove or change:

- `/api/v2/telemetry` → Firestore `telemetry` (the beacon in
  `frontend/src/services/campBeacon.ts`) — still feeds `/dashboard`.
- `/api/client-errors` → Firestore `clientErrors` (`services/errorCapture.ts`)
  — Sentry replaces that later, not here.
- `@vercel/analytics`'s `<Analytics />` in `main.tsx` — see "Open item" below.

## The hard rule

**No user content and no PII ever reaches PostHog.** Not emails, song titles,
chart titles, setlist names, filenames, Drive paths, document contents, search
text, display names, or OAuth tokens.

This must be enforced **structurally**, at the point events are constructed —
not by discipline at call sites. The precedent already in this repo is
`frontend/src/utils/feedbackContext.ts`, which applies an explicit field-key
allowlist to the feedback ring buffer rather than trusting callers.

### Why sanitizing is the wrong shape

You cannot reliably strip a song title out of a free-form string. The correct
shape is a **closed vocabulary**: the type system makes it impossible to pass
one in. Both the event name and the property keys are typed unions, and
property values are constrained to primitives.

```ts
// services/analytics.ts
type AnalyticsEvent =
  | 'activated'
  | 'chart_opened'
  | 'chart_rendered'
  | 'setlist_opened'
  | 'groove_sync_started'
  | 'groove_sync_joined'
  | 'drive_connect_started'
  | 'drive_connect_succeeded'
  | 'drive_connect_failed'
  | 'drive_disconnected';

type AnalyticsPropKey =
  | 'format'        // 'standard' | 'custom' | 'barstock' | 'pdf-upload'
  | 'source'        // 'browse' | 'setlist' | 'history' | 'link'
  | 'storage'       // 'firestore' | 'drive'
  | 'role'          // 'leader' | 'follower'
  | 'reason'        // short enumerated failure reason, never a raw error string
  | 'durationMs'
  | 'count';

type AnalyticsProps = Partial<Record<AnalyticsPropKey, string | number | boolean>>;

export function track(event: AnalyticsEvent, props?: AnalyticsProps): void;
```

`reason` is the one value that could smuggle content in. Type it as its own
union of enumerated reasons; never pass `err.message`.

## The four corrections to #510's brief

### 1. Autocapture and pageview capture are the real leak, not session replay

#510 says "session replay off" — correct, but replay is not what breaks the
hard rule first. PostHog's **defaults** do:

- `autocapture: true` captures the DOM text of clicked elements. In this app
  that means song titles in menus and setlist names in lists.
- `capture_pageview: true` sends `$current_url`. The routes in
  `frontend/src/App.tsx` include `/song/:slug`, where the slug is derived from
  the song title, and `/setlist/:id`.

So a stock PostHog install ships song titles to a third party on day one,
silently, while the issue says never send song titles.

Required init:

```ts
posthog.init(KEY, {
  api_host: HOST,
  autocapture: false,
  capture_pageview: false,
  capture_pageleave: false,
  disable_session_recording: true,
  session_recording: undefined,
  person_profiles: 'identified_only',
  ip: false,               // no IP → no geolocation person properties
  sanitize_properties: scrubProperties,
  loaded: (ph) => { /* no-op; do not enable recording here */ },
});
```

`scrubProperties` is belt-and-braces on top of the typed vocabulary: strip or
rewrite `$current_url`, `$pathname`, `$referrer`, `$referring_domain` and
`$initial_*` variants so that `/song/*` and `/setlist/*` collapse to
`/song/:slug` and `/setlist/:id`. It must run even though `capture_pageview`
is off, because `$current_url` is attached to *every* event, not just
pageviews.

Emit our own pageview instead, with a route pattern (not the resolved path)
as the only location value.

### 2. `/privacy` must name PostHog as a sub-processor

`/privacy` shipped in #508; #509 moves the copy to
`frontend/src/content/privacy.json`. Whichever has landed when this work
starts, the copy has to disclose:

- that a third-party analytics provider (PostHog) receives usage events,
- that those events carry an opaque account id and no content or PII,
- that session replay is off.

There is already a guard test forcing the Drive section of the privacy copy to
stay in sync — add the equivalent for the analytics section, so the disclosure
cannot silently drift from what the code sends.

**A PR that adds PostHog without the privacy copy change is not complete.**

### 3. Identity is the opaque uid only — never `displayName`

`campBeacon.ts` sends `displayName` to our own Firestore as an explicit,
owner-requested exception (see its header comment, and #507's open question
about dropping it post-camp). **That exception does not extend to PostHog.**

`posthog.identify()` takes the Firebase uid, or the `mf_anon_id` from
`getAnonId()` when signed out. No `$set` of name, email, or any profile field.
`person_profiles: 'identified_only'` keeps anonymous traffic from creating
person records.

### 4. Choose EU vs US cloud deliberately at signup

It is awkward to change later. Decide before creating the project.

## Gating

Mirror `campBeacon.ts`'s existing production gate exactly, and for the same
reason documented there: `npm run dev` and Playwright e2e both proxy `/api`
straight to prod Fly, so an ungated beacon pollutes real data from every local
session and CI run.

```ts
if (!import.meta.env.PROD) return;
```

Also no-op cleanly when the PostHog key env var is absent, so a fork or a
preview build without the key runs fine.

Never let analytics throw out of the module. Same fire-and-forget contract as
`campBeacon.ts`: no awaits at call sites, no throws, a failure is never
user-visible.

## What to track

Keep it small and intentional. The four categories from #510:

- **Activation** — first meaningful action, not a page load. Pick one concrete
  action (first chart opened) and emit `activated` once per user.
- **Feature usage** — the handful of core actions above: chart open, chart
  render, setlist open, Groove Sync lead/follow.
- **Drive connection** — success and failure, with an enumerated `reason` on
  failure. This is the one most worth having given #506 just landed.
- **Retention** — PostHog derives repeat-visit from the identified uid; no
  bespoke event needed.

Do not add events beyond this list in the first PR.

## Files

- New: `frontend/src/services/analytics.ts` — the whole seam. Only this file
  imports `posthog-js`.
- New: `frontend/src/services/analytics.test.ts`
- `frontend/src/main.tsx` — one `initAnalytics(...)` call, next to
  `initErrorCapture`. Follow that call's injected-getter pattern so
  `analytics.ts` does not import `firebase.ts`.
- `frontend/src/content/privacy.json` (or `PrivacyPage.tsx` if #509 has not
  merged) + its guard test.
- Call sites: the handful of components that emit the events above. Keep the
  diff at each call site to one line.

## Tests

- `track()` is a no-op when not `PROD` and when the key is absent.
- `track()` never throws when the PostHog SDK throws.
- `scrubProperties` rewrites `/song/Blue-Bossa` → `/song/:slug` and
  `/setlist/abc123` → `/setlist/:id`, and does the same for `$referrer` and the
  `$initial_*` variants.
- Init options assert `autocapture: false`, `capture_pageview: false`,
  `disable_session_recording: true`, `ip: false`,
  `person_profiles: 'identified_only'`.
- `identify()` is called with the uid and with no second (properties) argument.
- The privacy-copy guard test fails if the analytics disclosure is removed.

## Gates

All four, from `frontend/`: `npm test`, `npx tsc -b tsconfig.app.json`,
`npm run lint`, `npm run build`. Lint is part of CI's gate, not optional.

## Out of scope

- Sentry. Separate issue, separate PR.
- The `/dashboard` extension (per-uid render cost, platform column) — that is
  #507 plus §4 of the launch plan.
- Any change to the existing telemetry or client-errors pipelines.
- iOS.

## Open item for Nico (not a blocker for the PR)

`main.tsx` already renders `<Analytics />` from `@vercel/analytics/react`.
That is a *fourth* analytics surface, and it captures pageviews with resolved
URLs — i.e. it has the same `/song/:slug` exposure described in correction 1,
today, already in production. Worth deciding whether it stays once PostHog is
in. Codex should flag it in the PR body, not remove it unilaterally.
