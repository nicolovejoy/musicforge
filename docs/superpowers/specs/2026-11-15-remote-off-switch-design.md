# The remote off switch: design

DRAFT 2, 2026-11-15. **Web.** Built and reviewed on the branch `web/remote-off-switch`; not merged. What DRAFT 2 changes was decided in the build session and is not ruled by Nico: each change is marked "(build session)". A small change: this is the short design.

Owed before Phase 3 of `docs/superpowers/specs/2026-11-14-device-library-for-everyone-design.md` (PR #958 body, "The way back is NOT a revert").

## Why

An emergency brake, not a launch dial. The per-account render switch is the dial; Phase 3 turns it on for everyone. Once it is, the two ways back are both bad:

- Reverting the build is unsafe. A build from before Phase 2 draws from the `rel:` copies left on the device with no check against the catalog, so a person would see an old chart after Eric changes it. A browser holding an old service worker also keeps a build for days (seen 11-02 and 11-06), so a revert does not reach everyone.
- Turning accounts off one by one (`tools/set_render_switch.py`) does not scale past a handful of people.

The switch puts everyone back on the server within seconds, with no deploy, while a fix is built.

## What it is

One Firestore doc, `catalogMeta/switches`, with two boolean fields:

- `deviceLibrary`: `false` stops the device library for everyone.
- `renderOnDevice`: `false` stops render on device as a whole for everyone.

Only the literal `false` means off. A missing doc, a missing field or any other value means on, so the doc need not exist until the day it is needed.

The existing rule covers it with no rules deploy: `match /catalogMeta/{docId}` lets any signed-in person read and nobody write from a client (`firestore.rules`).

## What off does

**`renderOnDevice: false`.** `useRenderSwitch()` reads false for every account, whatever its own `renderFlags` doc says. That is today's off path, unchanged: no mirror, no loop, the server draws every chart. The per-account docs are not touched, so on again puts each account back where it was.

**`deviceLibrary: false`.** For an account whose render switch is on:

- The loop does not run. A pass that is running is aborted and writes nothing more.
- A `rel:` copy is never used to draw. The server draws Eric's charts, with the Console line `[render] <title>: server (device library off)`.
- A person's own Drive copies are still drawn on the device.
- The `rel:` copies stay in the mirror. On again needs no refetch, and the hash check keeps them honest. On again runs one pass from the current catalog, which also retries a fill that had failed (build session).
- No updates badge (there is no pass). Updated Charts opens by itself again, as for an account off the switch, from the next page load: a flip never opens it over what a person is doing (build session).

A flip reaches every open page live. It takes effect at the next chart open; an open chart is not redrawn under the reader.

## What off does not reach

Found in the build session's review. The first was ruled by Nico on 2026-11-15: accept the limit.

- **A PDF a setlist already holds.** A setlist opens a chart from its PDF cache before it asks the renderer, and the cache does not record who drew a PDF. A chart the device engraved earlier therefore still opens from that copy after either field goes `false`: for up to 24 hours for a chart the setlist fetched ahead, and with no expiry for a setlist saved offline. An open from Browse always asks the renderer. If the emergency is a wrong engraving, those copies outlive the brake and the fix. The alternative was to record who drew each cached PDF and pass over the device-drawn ones while the switch is off, which changes what a setlist saved offline does with no connection. **Accepted as a limit** (Nico, 2026-11-15): the switch stops new work on the device; it does not recall copies already drawn.
- **A device that has not heard.** A first snapshot may come from the device's Firestore cache. After a flip to off, a device that cached the earlier value reads on until it reaches Firestore: one round trip on a good connection, longer on a weak one. A chart drawn in that window stays on screen. The mirror image: a device that cached `false` and goes offline keeps the brake until it is next online.
- **A browser on a build from before this one.** It does not read the doc (a non-goal below).
- **A missing server.** Off sends everyone to the server's render route at once, so the switch needs that route deployed and able to take them. Retiring the back-end compiler (`docs/library-end-state.md`) takes away the place this switch lands; that work must replace the switch or drop it.

## How the app reads it

`RenderSwitchProvider` (mounted only in `main.tsx`) takes a second listener, on `catalogMeta/switches`, beside the one on `renderFlags/<uid>`:

- `useRenderSwitch()` is true when the account's own flag is on and the global `renderOnDevice` is not `false`.
- A new `useDeviceLibrarySwitch()` is true unless the global `deviceLibrary` is `false`. Its consumers: the `useDeviceLibrary` mount in `App.tsx` (an `enabled` input), the renderer's dependencies (so `usableChartScore` skips `rel:` copies), and the `onDeviceLibrary` input of `shouldAutoOpenWhatsNew`.
- The switch is settled (`useRenderSwitchKnown()`) once both first snapshots are in. Until then render on device reads off, as today. A first snapshot may come from the device's Firestore cache, as the account's own flag does, so an offline start reads the cached value at once; "What off does not reach" says what that costs after a flip. If the global doc gives no answer and no error within two seconds of its listener starting, that reads as a failed read (on, settled), so a start with nothing cached on a connection that hangs is not held off; a value that arrives later still takes over. (Build session. The alternative for the cache is to wait for the server's answer when online, bounded by a timeout, at the cost of a slower start on a weak connection.)
- A listener error keeps the last known value. An error before any value has arrived reads as on: a broken read of this doc must never turn anything off.
- e2e keeps its seam: no Firestore, both global flags on unless a spec forces one off.

The decision itself is a pure function in a logic file (the two docs' values in, the two booleans and `known` out), tested there; the provider stays a thin shell.

## How it is flipped

By hand in the Firebase console, on the doc `catalogMeta/switches` of the prod project:

https://console.firebase.google.com/project/jazz-picker/firestore/data/~2FcatalogMeta~2Fswitches

Set the field to `false` to stop, to `true` (or delete it) to resume. No tool, no backend route, no token. It works when the backend is down.

## Goals, non-goals, anti-goals

- Goal: one flip stops the device library, or render on device, for everyone at once and reaches open pages without a reload.
- Non-goals: percentages or groups; an audit row; a tool; deleting the copies on the device; making a revert safe (an old build does not read this doc).
- Anti-goal: the switch being a new way for the app to break. A missing doc, a bad value or a failed read leaves everything on.

## Approaches

1. **A sibling doc, flipped in the console (picked, Nico 2026-11-15).** Web only, no deploy of rules or backend.
2. An admin route and a tool on the model of `set_render_switch.py`. A dry run and an audit row, but a backend deploy on Fly, which is being retired, and a token each time. Not worth it for a switch that may never be flipped.
3. A field on `catalogMeta/current`. The catalog sync replaces that whole doc on every catalog change (`catalog_sync.py`, `write_catalog_meta`) and would wipe the field.
4. A build-time flag and a redeploy. Does not reach a browser holding an old service worker.

Also ruled 2026-11-15: the same doc carries the global off for render on device (it gives Phase 3 a way back that reaches stale browsers), and off does not delete the copies on the device.

## Left to the plan

- **An offline start with the doc missing.** The second listener must not delay an account on the switch that starts offline. If Firestore's cache does not answer at once for a doc that has never existed, the rollout creates the doc with both fields `true`, so it is cached like the account's own flag. The plan settles this by test. Settled in the build: a device reads its cache only after one online listen, and a missing doc is cached then too, so creating the doc does not speed an offline start. The two-second rule in "How the app reads it" covers a device with nothing cached. The doc is still created before the merge, so that pulling the brake is a one-field edit.
- **Tests.** The pure switch logic; `usableChartScore` with the library off; the `useDeviceLibrary` gate (off stops and aborts, on again runs a pass); the provider at its mount site; one e2e in `e2e/device-library.spec.ts` (on the switch with the library forced off: nothing is fetched and a chart is drawn by the server).
- **Prod smoke.** Proposed: Nico sets `deviceLibrary: false` on prod for about two minutes while the device-path smoke account (headless Edge) opens All of Me. Pass: `server (device library off)`, no request to the bundle bucket on a reload; then `true`, and the next open says `engraved here` with no refetch. The six accounts on the switch are drawn by the server for those two minutes. The same for `renderOnDevice`.
