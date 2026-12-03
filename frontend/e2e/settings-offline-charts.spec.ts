import { test, expect, type Page } from '@playwright/test';

/**
 * #528: Settings → Library and storage → Offline charts, against the browser's real Cache API. The
 * entries are seeded the way pdfCacheStorage.ts writes them (cache
 * `musicforge-pdf-v1`, `x-mf-pinned: 1` on a saved-offline chart), so this
 * proves the counting, the sizing and both Clear paths in a real browser.
 */

async function installMocks(page: Page) {
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [], total: 0 } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [], total: 0, limit: 50, offset: 0 } })
  );
}

async function seed(page: Page) {
  await page.evaluate(async () => {
    const cache = await caches.open('musicforge-pdf-v1');
    const put = (id: string, pinned: boolean, bytes: number) => cache.put(
      `/__pdf-cache/${id}`,
      new Response(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), {
        headers: pinned ? { 'x-mf-pinned': '1' } : {},
      }),
    );
    await put('saved-1', true, 512 * 1024);
    await put('saved-2', true, 512 * 1024);
    await put('opened-1', false, 1024 * 1024);
    await put('opened-2', false, 1024 * 1024);
    await put('opened-3', false, 1024 * 1024);
    // The catalog snapshot lives in its own cache and is never counted or cleared here.
    const catalog = await caches.open('musicforge-catalog-v1');
    await catalog.put('/__catalog-cache/v1', new Response('{"songs":[]}'));
  });
}

const pdfKeys = (page: Page) => page.evaluate(async () =>
  (await (await caches.open('musicforge-pdf-v1')).keys()).map(r => new URL(r.url).pathname).sort());

const catalogKept = (page: Page) => page.evaluate(async () =>
  !!(await (await caches.open('musicforge-catalog-v1')).match('/__catalog-cache/v1')));

test('a plain Clear keeps saved-offline charts; the box takes them too', async ({ page }) => {
  await installMocks(page);
  await page.goto('/settings');
  await seed(page);
  await page.reload();

  // Offline charts sits in the Library and storage sheet, not on the page.
  await page.getByRole('button', { name: 'Library and storage' }).click();
  const panel = page.getByRole('region', { name: 'Offline charts' });
  await expect(panel.getByText('5 charts cached · 2 saved offline · about 4.0 MB')).toBeVisible();

  await panel.getByRole('button', { name: 'Clear' }).click();
  const dialog = page.getByRole('dialog', { name: 'Clear offline charts?' });
  await expect(dialog.getByText('Remove 3 cached charts from this device? 2 saved-offline charts stay.')).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: 'Also remove saved-offline charts' })).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Clear' }).click();
  await expect(dialog).toBeHidden();

  // The counts update without a reload, and the store agrees.
  await expect(panel.getByText('2 charts cached · 2 saved offline · about 1.0 MB')).toBeVisible();
  expect(await pdfKeys(page)).toEqual(['/__pdf-cache/saved-1', '/__pdf-cache/saved-2']);

  await panel.getByRole('button', { name: 'Clear' }).click();
  await dialog.getByRole('checkbox', { name: 'Also remove saved-offline charts' }).check();
  await expect(dialog.getByText(/A saved-offline setlist will need Save offline again/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Clear' }).click();
  await expect(panel.getByText('No charts are cached on this device.')).toBeVisible();
  expect(await pdfKeys(page)).toEqual([]);
  expect(await catalogKept(page)).toBe(true);
});
