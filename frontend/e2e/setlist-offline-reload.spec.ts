import { test, expect } from '@playwright/test';

/**
 * A reload of /setlist/:id while offline, when the device holds no copy of the
 * setlist. `SetlistDetail` (App.tsx) reads the setlist with Firestore's getDoc;
 * with Firestore unreachable and nothing cached, the read rejects with
 * `unavailable`, and the route used to replace itself with /setlists. It now
 * stays and says the device is offline.
 *
 * What this covers: the uncached path only. The e2e build uses Firestore's
 * memory cache and has no service worker (firebase.ts, vite.config.ts
 * devOptions), so the cached path (the setlist drawn from IndexedDB offline)
 * cannot run here. "Offline" is every Firestore request refused, as in the
 * other offline specs, not `context.setOffline`, which would also refuse the
 * page's own document on reload.
 */

test('a setlist the device does not hold stays on its route offline and says so', async ({ page }) => {
  test.setTimeout(60_000);
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [], total: 0 } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [], total: 0, limit: 50, offset: 0 } })
  );
  await page.route('https://firestore.googleapis.com/**', (route) => route.abort('internetdisconnected'));

  await page.goto('/setlist/not-on-this-device');

  await expect(page.getByText('This setlist is not on this device')).toBeVisible({ timeout: 45_000 });
  await expect(page).toHaveURL(/\/setlist\/not-on-this-device$/);
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
});
