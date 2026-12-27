# A line on Home and in Settings says when a newer version is ready

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a new build has arrived but the page on screen is still the old app, Home and Settings show one quiet line, "A newer version of MusicForge is ready.", with a Reload button. Nothing shows over an open chart.

**Architecture:** `frontend/src/services/serviceWorkerRegistration.ts` passes `onNeedReload: reloadForNewShell` to the PWA plugin. The plugin calls it when a new deploy's service worker has taken over. `reloadForNewShell` reloads only a page that just loaded and nobody has touched (`shellReloadLogic.ts`); in every other case the page silently keeps the old app until its next load. This plan records that second case in a small store and shows it. The store is modelled on `frontend/src/services/serviceWorkerStatus.ts` (a module value, `get`, `subscribe`, `set`, read with `useSyncExternalStore`).

**Tech Stack:** TypeScript, React, Vitest.

**Spec:** none in the repo. The ask (2026-12-27): "a line when a newer version is ready". The pick, approved with the plan of 2026-12-27: one quiet line with a Reload button on Home and Settings, never over an open chart. Ruling in force: nothing opens by itself over an open chart.

## Global Constraints

- The line is mounted in exactly two places: `HomePage` and `SettingsPage`. Never in a viewer, a modal, a toast or a banner over other content. It takes room in the page's flow and covers nothing.
- `shouldReloadForNewShell` and the self-reload are unchanged: a page that reloads itself never shows the line.
- No polling and no call to `registration.update()`: the app does not look for a new build more often than it does today.
- Reader-facing text lives in a copy file, not in a component. The exact strings: the line `A newer version of MusicForge is ready.` and the button `Reload`.
- The button calls `window.location.reload()` and nothing else.
- The line uses the page's existing quiet text classes (`text-sm text-ink-muted`) and an existing button style of the page it sits in. No new colour and no `bg-chrome` surface.
- No `cd` in Bash, not even inside a script: absolute paths, `git -C <worktree>`, `npm --prefix <worktree>/frontend`. One literal command per Bash call, no shell variables or loops. Edit files with the Edit tool.
- Run `npm --prefix <worktree>/frontend ci` once before the first test run.
- Never start a browser; no e2e spec is part of this plan (the plugin's dev module never calls back, so the line cannot show in dev or e2e). Never touch port 5173.
- Gates before each commit: the task's test files, the whole Vitest suite (`npm --prefix <worktree>/frontend test`), `npm --prefix <worktree>/frontend run lint`, `npm --prefix <worktree>/frontend run build`. Known failure on a laptop, not yours: `src/hooks/useIncludeStamp.import.test.tsx`.
- Commit message: one plain sentence saying what a person now sees, no prefix, ending with the line `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

- Every path through `reloadForNewShell` that does not reload marks the store, including the `catch` (storage refused). The path that reloads does not mark it.
- The store survives route changes within the page load and resets only with the page.
- A test that imports `HomePage` or `SettingsPage` must not start importing `virtual:pwa-register` or `src/firebase.ts` through the new code: the component reads only the store module.
- The mount-site tests render the real parent (`HomePage`, `SettingsPage`), not the line alone.

---

### Task 1: Record that a newer version is ready

**Files:**
- Create: `frontend/src/services/newVersionStatus.ts`
- Create: `frontend/src/services/newVersionStatus.test.ts`
- Modify: `frontend/src/services/serviceWorkerRegistration.ts`
- Test: `frontend/src/services/serviceWorkerRegistration.test.ts` (its `when a new deploy takes over` block calls `lastOptions().onNeedReload?.()`; model on it)

Test first.

- [ ] **Step 1: the store.** `newVersionStatus.ts` exports `isNewVersionReady(): boolean` (false at load), `subscribeNewVersionReady(listener: () => void): () => void` (returns the unsubscribe, the shape `useSyncExternalStore` takes), `markNewVersionReady(): void` (sets true and calls each listener once; a second call does nothing and calls nobody), and `_resetNewVersionReadyForTests(): void`. Unit tests for each sentence.
- [ ] **Step 2: mark on a declined reload.** In `reloadForNewShell`, when `shouldReloadForNewShell(state)` is false, call `markNewVersionReady()`. In its `catch`, call it too. When the page reloads, do not. Tests in `serviceWorkerRegistration.test.ts`: after `onNeedReload` on a page the person has touched, `isNewVersionReady()` is true and `reload` was not called; after `onNeedReload` on a fresh untouched page, `reload` was called and `isNewVersionReady()` is false; when `sessionStorage` throws, `isNewVersionReady()` is true and nothing throws.
- [ ] **Step 3:** `_resetServiceWorkerRegistrationForTests` also calls `_resetNewVersionReadyForTests`.
- [ ] **Step 4: gates, then commit.**

### Task 2: Show the line on Home and in Settings

**Files:**
- Create: `frontend/src/components/newVersionCopy.ts` (the two strings, as `NEW_VERSION_COPY = { line, reload }`)
- Create: `frontend/src/components/NewVersionLine.tsx`
- Create: `frontend/src/components/NewVersionLine.test.tsx`
- Modify: `frontend/src/components/HomePage.tsx` (first thing inside the page's top-level container, above the existing first section)
- Modify: `frontend/src/components/settings/SettingsPage.tsx` (inside the heading block, directly under the build stamp line `data-testid="settings-build-stamp"`)
- Test: `frontend/src/components/HomePage.test.tsx`
- Test: a Settings page test. If none renders `SettingsPage` today, add `frontend/src/components/settings/SettingsPage.newVersion.test.tsx`, modelled on how `HomePage.test.tsx` builds its props and mocks.

Test first.

- [ ] **Step 1: `NewVersionLine`** reads the store with `useSyncExternalStore(subscribeNewVersionReady, isNewVersionReady)`. It renders nothing while false. While true it renders one element with `role="status"` and `data-testid="new-version-line"` holding the line's text and a `<button type="button">` reading `Reload`. A click on the button calls `window.location.reload()`. It takes one optional `className` prop for the parent's spacing.
- [ ] **Step 2: component tests:** renders nothing at load; after `markNewVersionReady()` (inside `act`) the line and the button appear without a remount; a click on Reload calls a stubbed `window.location.reload` once.
- [ ] **Step 3: mount on Home.** Test at `HomePage`: nothing with `data-testid="new-version-line"` at load; present after `markNewVersionReady()`.
- [ ] **Step 4: mount in Settings.** Test at `SettingsPage`: the same two assertions.
- [ ] **Step 5: reset the store** in each test file's `afterEach` with `_resetNewVersionReadyForTests()`.
- [ ] **Step 6: gates, then commit.**

## By-eye steps for the pull request

These need two deploys, so they run on prod after the next unrelated merge.

1. Open https://www.musicforge.org in Chrome and leave the tab on Home. After a later deploy has finished, load the page again and tap anywhere within a second or two. Pass: within about a minute Home shows "A newer version of MusicForge is ready." with a Reload button, in the page's flow, covering nothing. Fail: no line, or the page reloads under your hand.
2. Press Reload. Pass: the page reloads, the line is gone, and Settings shows the new build's date.
3. With the line showing on Home, open Settings. Pass: the same line sits under the build date.
4. With the line showing, open any chart. Pass: nothing about a newer version shows over the chart.
