import { test, expect, type Page } from '@playwright/test';

/**
 * #252 — join-link survival, signed-out leg.
 *
 * `/join/:code` visited while signed out used to hit the bare sign-in wall
 * and lose the code entirely once the user signed in (App.tsx's `!user`
 * early return replaces the whole routed tree, so no component ever saw
 * the URL again). This pins the part that's hermetically testable without a
 * real Firebase project: the signed-out landing screen renders with the
 * code, and the code survives a full page reload (localStorage), which is
 * the same persistence path a real sign-in redirect relies on.
 *
 * The e2e seam (src/e2e/seam.ts) normally always signs the mock user in;
 * `e2e-force-signed-out` is a spec-only opt-out added for this test so the
 * `!user` branch of App.tsx is reachable at all under `vite --mode e2e`.
 * Resolving the join *after* sign-in isn't covered here — that requires a
 * real (or emulated) Firebase project, out of reach for this hermetic
 * suite. See the manual smoke steps in the #252 handoff instead.
 */

async function forceSignedOut(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('e2e-force-signed-out', 'true');
  });
}

test('signed-out visit to /join/:code shows the join landing, not the bare sign-in wall', async ({ page }) => {
  await forceSignedOut(page);
  await page.goto('/join/bebop-monk-cool');

  await expect(page.getByText("You've been invited to join a band")).toBeVisible();
  await expect(page.getByText('bebop-monk-cool')).toBeVisible();
  // Same auth options as plain sign-in — just with join context above them.
  await expect(page.getByRole('button', { name: 'Continue with Apple' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
});

test('the pending join code survives a full reload (the redirect-based sign-in case)', async ({ page }) => {
  await forceSignedOut(page);
  await page.goto('/join/bebop-monk-cool');
  await expect(page.getByText('bebop-monk-cool')).toBeVisible();

  const stored = await page.evaluate(() => localStorage.getItem('musicforge_pending_join'));
  expect(stored).not.toBeNull();
  const parsed = JSON.parse(stored!);
  expect(parsed.code).toBe('bebop-monk-cool');

  // Simulate the browser landing back on a different path after a redirect
  // flow (or just a raw reload of the join URL) — the storage-backed code
  // must still resolve to the same landing screen either way.
  await page.goto('/');
  await expect(page.getByText("You've been invited to join a band")).toBeVisible();
  await expect(page.getByText('bebop-monk-cool')).toBeVisible();
});

test('a plain signed-out visit with no join code still gets the ordinary sign-in screen', async ({ page }) => {
  await forceSignedOut(page);
  await page.goto('/browse');

  await expect(page.getByText('Sign in for your charts, setlists, and bands')).toBeVisible();
  await expect(page.getByText("You've been invited to join a band")).not.toBeVisible();
});
