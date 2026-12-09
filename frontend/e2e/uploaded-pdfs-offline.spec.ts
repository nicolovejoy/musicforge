import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';

const offlineCopy = JSON.parse(readFileSync(new URL('../src/content/offlinePdfs.json', import.meta.url), 'utf8')) as {
  row: { notSaved: string };
};

/**
 * Uploaded PDFs offline: Drive cannot list, so Home lists the person's own PDFs
 * from the listing kept on the device. A PDF whose bytes are on the device
 * opens; a PDF with no copy on the device says so and does not open.
 *
 * The dev server has no service worker, so "offline" is the seam's reconnect
 * state: `e2e-drive-seed` with `reconnectNeeded: true` boots the storage status
 * at 'error' with no store (StorageContext.tsx), the state a failed Drive
 * connection leaves. The kept listing and the kept PDF are seeded straight into
 * the mirror's IndexedDB databases (src/storage/scoreMirror.ts), as a past
 * session would have left them. e2e uid: `e2e-test-user` (src/e2e/seam.ts).
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');

const LUSH_LIFE = {
  title: 'Lush Life', default_key: 'af', format: 'standard', available_params: [],
  available_options: { toggles: [], choices: {} }, has_lyrics: false, composer: 'Billy Strayhorn',
};

const UID = 'e2e-test-user';

const pdfChart = (id: string, title: string) => ({
  id, title, format: 'pdf-upload',
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
});

test.describe('Uploaded PDFs offline', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [], reconnectNeeded: true }));
      localStorage.setItem('e2e-force-render-switch', 'on');
      localStorage.setItem('e2e-force-device-library', 'off');
    });
    await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [LUSH_LIFE], total: 1 } }));
    await page.route('**/api/v2/songs?**', (route) => route.fulfill({ json: { songs: [LUSH_LIFE], total: 1, limit: 50, offset: 0 } }));
  });

  test('with Drive unreachable, a kept PDF opens and a PDF with no copy says it is not saved', async ({ page }) => {
    // The app creates the mirror database at version 1, with its own stores. Home's catalog row showing
    // means the app is up and has opened the mirror, so the seed below never creates the stores first.
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Lush Life' })).toBeVisible();

    const bytes = Array.from(readFileSync(MOCK_PDF));
    await page.evaluate(async ({ bytes, uid, charts }) => {
      const open = (name: string, store: string, keyPath: string) => new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(name, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store, { keyPath });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error(`${name} blocked`));
      });
      const put = (db: IDBDatabase, store: string, value: unknown) => new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(value);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      // The last good listing, as a past connected session kept it.
      const listing = await open(`musicforge-mirror-${uid}-listing`, 'listing', 'key');
      await put(listing, 'listing', { key: 'charts', uid, listedAt: 1, charts });
      listing.close();
      // The bytes of one of the two, as opening it once online left them.
      const mirror = await open(`musicforge-mirror-${uid}`, 'pdfs', 'fileId');
      await put(mirror, 'pdfs', { fileId: 'kept1', blob: new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), lastUsedAt: 1 });
      mirror.close();
    }, { bytes, uid: UID, charts: [pdfChart('kept1', 'Kept Tune'), pdfChart('other1', 'Other Tune')] });

    await page.reload();

    const kept = page.getByRole('heading', { name: 'Kept Tune' });
    const other = page.getByRole('heading', { name: 'Other Tune' });
    await expect(kept).toBeVisible();
    await expect(other).toBeVisible();

    // A row is called "not saved" only once the device's PDFs have been read; the words wait for that.
    // SongListItem's card is the one div up from the heading that carries aria-disabled when the PDF cannot open.
    const otherCard = other.locator('xpath=ancestor::div[@aria-disabled]');
    await expect(otherCard).toContainText(offlineCopy.row.notSaved);
    await expect(otherCard).toHaveAttribute('aria-disabled', 'true');
    // The kept PDF's row carries no such words: the page holds them exactly once, on Other Tune.
    await expect(page.getByText(offlineCopy.row.notSaved)).toHaveCount(1);

    // The PDF with no copy does not open: a 2 s window sampled in the page every 100 ms, so a viewer that
    // mounts a render or a few hundred ms after the click is caught. The address stays and no chart is drawn.
    const homePath = new URL(page.url()).pathname;
    await other.click();
    const samples = await page.evaluate(() => new Promise<{ path: string; canvases: number }[]>((resolve) => {
      const out: { path: string; canvases: number }[] = [];
      const timer = setInterval(() => {
        out.push({ path: location.pathname, canvases: document.querySelectorAll('canvas').length });
        if (out.length >= 20) { clearInterval(timer); resolve(out); }
      }, 100);
    }));
    expect(samples.length).toBe(20);
    for (const sample of samples) {
      expect(sample.path).toBe(homePath);
      expect(sample.canvases).toBe(0);
    }

    // The kept PDF opens, from the bytes on the device, as the copy it is (the click bubbles to the card).
    await kept.click();
    await expect(page.locator('canvas').first()).toBeVisible();
    await expect(page.getByTestId('shown-as-last-saved')).toHaveCount(0);
  });
});
