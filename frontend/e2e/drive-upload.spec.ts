import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync } from 'node:fs';
import { IMPORT_FIXTURES } from '../src/test/importPdfFixtures';

/**
 * Drive storage slice 1 (docs/user-held-data.md) — the in-memory seam.
 *
 * Under `vite --mode e2e`, `StorageProvider` (src/contexts/StorageContext.tsx)
 * reads `localStorage['e2e-drive-seed']` and, when present, uses an
 * `InMemoryChartStore` reporting status 'connected' instead of the real
 * Google Drive OAuth flow. Seeding an empty seed here is enough to light up
 * every connected-only affordance (the Settings "Storage" block, the menu bar's
 * Import) without any Google traffic.
 *
 * Hermetic in the same sense as smoke.spec.ts: only /api/v2/* is mocked. The
 * uploaded chart itself never touches the backend — PDFViewer opens it via
 * `store.getPdfBlob` + `URL.createObjectURL` (useSongViewer.ts
 * `openUploadedPdfAction`), so the PDF bytes come straight from the file the
 * test "uploads" through the dialog's file input.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Read, not imported: Node's ESM loader wants an import attribute for JSON.
const copy = JSON.parse(readFileSync(new URL('../src/content/nav.json', import.meta.url), 'utf8')) as {
  upload: { label: string; needsDriveTitle: string; connectFailed: string; dismiss: string };
};
const details = JSON.parse(readFileSync(new URL('../src/content/pdfDetails.json', import.meta.url), 'utf8')) as {
  fields: { composer: string; writtenFor: string; key: string };
  writtenFor: Record<string, string>;
  rowLabel: Record<string, string>;
  edit: { menuRow: string; save: string };
  import: {
    headingMany: string;
    notes: { alreadyHeld: string };
    saving: { finished: string; done: string };
    duplicateSameLabels: string;
    dropNeedsDrive: string;
  };
};
const versions = JSON.parse(readFileSync(new URL('../src/content/songVersions.json', import.meta.url), 'utf8')) as {
  rowButton: string;
  standIn: { rowOwn: string };
  menuRow: string;
  dialog: { heading: string; firstMark: string; defaultMark: string; openMark: string; close: string };
};
const removeBook = JSON.parse(readFileSync(new URL('../src/content/removeBook.json', import.meta.url), 'utf8')) as {
  sameBytes: string;
};
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');
// The same fixture with a trailing PDF comment after %%EOF: still a valid PDF, but other bytes (a different sha256),
// as a C part and a Bb part of one title are different files. Without a tag it is mock.pdf itself.
const pdfBytes = (tag?: string) => {
  const bytes = readFileSync(MOCK_PDF);
  return tag ? Buffer.concat([bytes, Buffer.from(`\n% e2e variant: ${tag}\n`)]) : bytes;
};
const mockUpload = (tag?: string) => ({ name: tag ? `mock-${tag}.pdf` : 'mock.pdf', mimeType: 'application/pdf', buffer: pdfBytes(tag) });
// Import is the menu bar's button, on every page (#1019 Phase 5).
const upload = (page: Page) => page.locator('header').getByRole('button', { name: copy.upload.label, exact: true });

// Upload dialog: the file, then the details (the fields of PdfDetailsFields.tsx), then Add.
async function uploadWithDetails(
  page: Page,
  d: { title: string; composer?: string; writtenFor?: string; key?: string; variant?: string },
) {
  await upload(page).click();
  await page.getByLabel('PDF file').setInputFiles(d.variant ? mockUpload(d.variant) : MOCK_PDF);
  await page.getByLabel('Title', { exact: true }).fill(d.title);
  if (d.composer) await page.getByLabel(details.fields.composer, { exact: true }).fill(d.composer);
  if (d.writtenFor) await page.getByRole('radio', { name: d.writtenFor, exact: true }).check();
  if (d.key) await page.getByLabel(details.fields.key, { exact: true }).selectOption({ label: d.key });
  await page.getByRole('button', { name: 'Add', exact: true }).click();
}

// The import list (ImportPdfsDialog.tsx): the picked fixtures go to the same file input as the one-file dialog.
type ImportFixture = (typeof IMPORT_FIXTURES)[keyof typeof IMPORT_FIXTURES];
const asUpload = (f: ImportFixture) => ({ name: f.fileName, mimeType: 'application/pdf', buffer: Buffer.from(f.bytes()) });
const manyHeading = (page: Page, count: number) =>
  page.getByRole('heading', { name: details.import.headingMany.replace('{count}', String(count)), exact: true });
const rowOf = (page: Page, f: ImportFixture) => page.getByRole('group', { name: f.fileName, exact: true });
const savedLine = (saved: number, total: number) =>
  details.import.saving.finished.replace('{saved}', String(saved)).replace('{total}', String(total));
async function pickMany(page: Page, fixtures: ImportFixture[]) {
  await upload(page).click();
  await page.getByLabel('PDF file').setInputFiles(fixtures.map(asUpload));
}
// IMPORT_SHOTS_DIR=<a directory> writes screenshots there for a by-eye check; a run without it writes nothing.
const SHOTS_DIR = process.env.IMPORT_SHOTS_DIR ?? '';
async function shot(page: Page, name: string, viewport?: { width: number; height: number }) {
  if (SHOTS_DIR === '') return;
  if (viewport) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(500);
  }
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS_DIR, name) });
}

// The Browse card (SongListItem's clickable root) that holds the heading.
const cardOf = (page: Page, title: string) =>
  page.getByRole('heading', { name: title, exact: true }).locator('xpath=ancestor::div[contains(@class,"cursor-pointer")][1]');

// One known standard (LilyPond) song, so Browse has a non-empty catalog to
// interleave the Drive chart into (mergeCatalog, catalogMergeLogic.ts).
const LUSH_LIFE = {
  title: 'Lush Life',
  song_id: 'lush-life-catalog',
  default_key: 'af',
  format: 'standard',
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: false,
  composer: 'Billy Strayhorn',
};

// The versions button on a Browse card, the chooser it opens, and the chooser's rows (SongVersionsDialog.tsx).
const versionsButton = (page: Page, title: string, count: number) =>
  page.getByRole('button', { name: versions.rowButton.replace('{count}', String(count)).replace('{title}', title), exact: true });
const chooser = (page: Page, title: string) =>
  page.getByRole('dialog', { name: versions.dialog.heading.replace('{title}', title), exact: true });
const PDF_LINE = 'PDF · Yours';
const SCORE_LINE = 'Score · A♭ Major · Catalog';

// Opening a catalog score generates it; the stub serves the same fixture PDF as smoke.spec.ts.
async function stubGenerate(page: Page) {
  await page.route('**/api/v2/generate', (route) =>
    route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } })
  );
  await page.route('**/e2e-mock.pdf', (route) => route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' }));
}

// The viewer's toolbar auto-hides and ignores real clicks when faded; dispatch.
async function openViewerVersions(page: Page) {
  await page.getByRole('button', { name: 'More options' }).dispatchEvent('click');
  await page.getByRole('button', { name: versions.menuRow, exact: true }).dispatchEvent('click');
}

// The address of the open song: its pathname and search, whatever the host.
const addressOf = (page: Page) => { const u = new URL(page.url()); return u.pathname + u.search; };
const BROWSE_PATH = /^\/(browse)?$/;
const toBrowse = (page: Page) => expect.poll(() => new URL(page.url()).pathname).toMatch(BROWSE_PATH);

// A BarStock chart held in the person's own Drive, for the seam's seed.
// The BarStock viewer draws "Key of C" as text; the catalog score is a PDF canvas.
const OWN_SCORE_TEXT = /Key of C/;
const ownBarstock = (id: string, title: string) => ({
  id, title, format: 'barstock',
  content: `Title: ${title}\nKey: C\nTempo: 120\nTime: 4/4\n\n[A]\n| C | Am7 | Dm7 | G7 |\nOwn chart line\n`,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
});

test.describe('Drive storage slice 1 (in-memory seam)', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
    });
    // On Safari/WebKit @firebase/auth initialises proactively and inserts a hidden iframe at
    // https://<authDomain>/__/auth/iframe. In e2e the authDomain is e2e.local, which never resolves,
    // and an iframe inserted before `load` holds `load` for 30 s. Fail the request fast (WebKit runs this file, #1019).
    await page.route('https://e2e.local/**', (route) => route.abort());
    await page.route('**/api/v2/catalog**', (route) =>
      route.fulfill({ json: { songs: [LUSH_LIFE], total: 1 } })
    );
    await page.route('**/api/v2/songs?**', (route) =>
      route.fulfill({ json: { songs: [LUSH_LIFE], total: 1, limit: 50, offset: 0 } })
    );
  });

  test('Settings shows Google Drive connected under the seam', async ({ page }) => {
    await page.goto('/settings');
    // #557: the page's own Drive badge, under the identity line.
    await expect(page.getByText('Connected to Google Drive', { exact: true })).toBeVisible();
    // SettingsRow is a real <button>; its accessible name is "Library and
    // storage" plus the row's summary text (settingsPageLogic.ts
    // librarySummary), so a substring match on the label is enough
    // (SettingsRow.tsx). Drive lives in that sheet, not in Account.
    await page.getByRole('button', { name: 'Library and storage' }).click();
    // StorageSection.tsx renders this exact line only when status === 'connected'.
    await expect(page.getByText('Google Drive connected')).toBeVisible();
  });

  test('Import is an icon in the menu bar on a 375px phone: named, inside the screen, a 44 px target, and it opens the upload dialog', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/');
    const addChart = upload(page);
    await expect(addChart).toBeVisible();
    const bounds = await addChart.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(375);
    expect(bounds!.height).toBeGreaterThanOrEqual(44);
    // An icon alone: no visible text on the button.
    expect((await addChart.innerText()).trim()).toBe('');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await addChart.click();
    await expect(page.getByLabel('PDF file')).toBeVisible();
    await expect(page.getByLabel('Title', { exact: true })).toBeVisible();
  });

  test('upload a PDF, see it in Browse, open it without a key chip', async ({ page }) => {
    await page.goto('/browse');

    // The menu bar's Import (TopNav) shows whenever the build has a Drive client.
    await upload(page).click();

    // AddChartDialog.tsx: <label htmlFor=...>PDF file</label> / <label>Title</label>.
    await page.getByLabel('PDF file').setInputFiles(MOCK_PDF);
    await page.getByLabel('Title').fill('Mock Upload');
    // exact: true — "Add" must not match anything else in the dialog.
    await page.getByRole('button', { name: 'Add', exact: true }).click();

    // No "Updated Charts" (What's New) modal: whatsNewLogic.ts's
    // computeChanges skips any catalog entry whose song_id starts with
    // `drv:` (catalogMergeLogic.ts's Drive-chart identity contract), so the
    // user's own upload is never announced back to them as a catalog update.

    // mergeCatalog interleaves the Drive chart (title-sorted) into the list;
    // SongListItem.tsx renders the title as an <h3>, matching smoke.spec.ts's
    // convention of selecting the song card by its heading.
    const songCard = page.getByRole('heading', { name: 'Mock Upload' });
    await expect(songCard).toBeVisible();
    await songCard.click();

    // No /api/v2/generate round trip for an uploaded chart — the blob comes
    // from the store directly, so waiting on the canvas is the load-complete
    // signal (same as smoke.spec.ts).
    await expect(page.locator('canvas').first()).toBeVisible();

    // PDFViewer.tsx: keyChip resolves to null when metadata.uploaded is true,
    // so the aria-label="Chart Options" button never renders at all — no
    // toolbar-reveal step needed, this isn't a visibility check.
    await expect(page.getByRole('button', { name: 'Chart Options' })).toHaveCount(0);
  });

  // #730: the Drive Trash notice is the longest toast. At phone width it
  // wrapped into a half-width column and spilled out of a fixed 44px bar,
  // light text on the light page. Every line, and the link, must sit inside
  // the bar, and the bar inside the screen.
  for (const width of [390, 320]) {
    test(`at ${width}px, deleting an uploaded PDF shows the Drive Trash notice inside its bar`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/browse');
      await upload(page).click();
      await page.getByLabel('PDF file').setInputFiles(MOCK_PDF);
      await page.getByLabel('Title').fill('Mock Upload');
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      await page.getByRole('heading', { name: 'Mock Upload' }).click();
      await expect(page.locator('canvas').first()).toBeVisible();

      // PDFViewer asks through a native confirm before a delete.
      page.once('dialog', (dialog) => void dialog.accept());
      // The toolbar auto-hides and ignores real clicks when faded; dispatch.
      await page.getByRole('button', { name: 'More options' }).dispatchEvent('click');
      await page.getByRole('button', { name: 'Delete chart' }).dispatchEvent('click');

      const toast = page.getByRole('status').filter({ hasText: 'Moved to your Google Drive Trash' });
      await expect(toast).toBeVisible();
      const m = await toast.evaluate((el) => {
        const r = (b: DOMRect) => ({ l: b.left, t: b.top, r: b.right, b: b.bottom });
        const range = document.createRange();
        range.selectNodeContents(el);
        return {
          bar: r(el.getBoundingClientRect()),
          lines: Array.from(range.getClientRects()).map(r),
          link: r(el.querySelector('a')!.getBoundingClientRect()),
          vw: window.innerWidth,
        };
      });
      for (const line of [...m.lines, m.link]) {
        expect(line.l).toBeGreaterThanOrEqual(m.bar.l - 0.5);
        expect(line.r).toBeLessThanOrEqual(m.bar.r + 0.5);
        expect(line.t).toBeGreaterThanOrEqual(m.bar.t - 0.5);
        expect(line.b).toBeLessThanOrEqual(m.bar.b + 0.5);
      }
      expect(m.bar.l).toBeGreaterThanOrEqual(0);
      expect(m.bar.r).toBeLessThanOrEqual(m.vw);
    });
  }

  test('upload with details, see them on Browse', async ({ page }) => {
    await page.goto('/browse');
    await uploadWithDetails(page, {
      title: 'Mock Wave', composer: 'Antonio Carlos Jobim', writtenFor: details.writtenFor.Bb, key: 'G Major',
    });
    const card = cardOf(page, 'Mock Wave');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Antonio Carlos Jobim');
    await expect(card).toContainText(details.rowLabel.Bb);
    await expect(card).toContainText(/Major/);
  });

  test('an upload with no key shows no key', async ({ page }) => {
    await page.goto('/browse');
    await uploadWithDetails(page, { title: 'Mock Plain', writtenFor: details.writtenFor.C });
    const card = cardOf(page, 'Mock Plain');
    await expect(card).toBeVisible();
    await expect(card).not.toContainText(/Major/);
    await expect(card).not.toContainText(/Minor/);
  });

  test('Edit details renames the chart', async ({ page }) => {
    await page.goto('/browse');
    await uploadWithDetails(page, {
      title: 'Mock Wave', composer: 'Antonio Carlos Jobim', writtenFor: details.writtenFor.Bb, key: 'G Major',
    });
    await page.getByRole('heading', { name: 'Mock Wave', exact: true }).click();
    await expect(page.locator('canvas').first()).toBeVisible();

    // The toolbar auto-hides and ignores real clicks when faded; dispatch.
    await page.getByRole('button', { name: 'More options' }).dispatchEvent('click');
    await page.getByRole('button', { name: details.edit.menuRow }).dispatchEvent('click');
    await page.getByLabel('Title', { exact: true }).fill('Mock Wave Renamed');
    await page.getByRole('button', { name: details.edit.save, exact: true }).click();
    await expect(page.getByRole('heading', { name: details.edit.menuRow, exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: 'Close' }).first().dispatchEvent('click');
    await expect(page.getByRole('heading', { name: 'Mock Wave Renamed', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Mock Wave', exact: true })).toHaveCount(0);

    await page.getByRole('heading', { name: 'Mock Wave Renamed', exact: true }).click();
    await expect(page.locator('canvas').first()).toBeVisible();
    await page.getByRole('button', { name: 'More options' }).dispatchEvent('click');
    await page.getByRole('button', { name: details.edit.menuRow }).dispatchEvent('click');
    await expect(page.getByLabel(details.fields.composer, { exact: true })).toHaveValue('Antonio Carlos Jobim');
  });

  test('import two PDFs at once, with details read from the files', async ({ page }) => {
    await page.goto('/browse');
    await pickMany(page, [IMPORT_FIXTURES.stLouisBlues, IMPORT_FIXTURES.afterYouveGone]);
    await expect(manyHeading(page, 2)).toBeVisible();

    const blues = rowOf(page, IMPORT_FIXTURES.stLouisBlues);
    await expect(blues.getByLabel('Title', { exact: true })).toHaveValue('St. Louis Blues');
    await expect(blues.getByLabel('Composer', { exact: true })).toHaveValue('W. C. Handy');
    const gone = rowOf(page, IMPORT_FIXTURES.afterYouveGone);
    await expect(gone.getByLabel('Title', { exact: true })).toHaveValue("After You've Gone");
    await expect(gone.getByLabel('Composer', { exact: true })).toHaveValue('Turner Layton');
    await expect(gone.getByLabel('Written for', { exact: true })).toHaveValue('Bb');
    // Reading has finished on both rows (the status line is empty once nothing is pending).
    await expect(page.getByText('Reading…')).toHaveCount(0);
    await shot(page, 'list-1180.png', { width: 1180, height: 820 });
    await shot(page, 'list-390.png', { width: 390, height: 844 });
    if (SHOTS_DIR !== '') await page.setViewportSize({ width: 1180, height: 820 });

    await page.getByRole('button', { name: 'Import 2', exact: true }).click();
    await expect(page.getByText(savedLine(2, 2), { exact: true })).toBeVisible();
    await shot(page, 'saved-1180.png');
    await page.getByRole('button', { name: details.import.saving.done, exact: true }).click();

    await expect(page.getByRole('heading', { name: 'St. Louis Blues', exact: true })).toBeVisible();
    const gonePick = cardOf(page, "After You've Gone");
    await expect(gonePick).toBeVisible();
    await expect(gonePick).toContainText('Turner Layton');
    await expect(gonePick).toContainText(details.rowLabel.Bb);
  });

  test('picking files already held leaves them out', async ({ page }) => {
    await page.goto('/browse');
    await pickMany(page, [IMPORT_FIXTURES.stLouisBlues, IMPORT_FIXTURES.afterYouveGone]);
    await expect(manyHeading(page, 2)).toBeVisible();
    await page.getByRole('button', { name: 'Import 2', exact: true }).click();
    await expect(page.getByText(savedLine(2, 2), { exact: true })).toBeVisible();
    await page.getByRole('button', { name: details.import.saving.done, exact: true }).click();
    await expect(page.getByRole('heading', { name: 'St. Louis Blues', exact: true })).toBeVisible();

    await pickMany(page, [IMPORT_FIXTURES.stLouisBlues, IMPORT_FIXTURES.afterYouveGone, IMPORT_FIXTURES.wordExport]);
    await expect(manyHeading(page, 3)).toBeVisible();
    await expect(rowOf(page, IMPORT_FIXTURES.stLouisBlues)).toContainText(details.import.notes.alreadyHeld);
    await expect(rowOf(page, IMPORT_FIXTURES.afterYouveGone)).toContainText(details.import.notes.alreadyHeld);
    await expect(page.getByRole('button', { name: 'Import 1', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Import 1', exact: true }).click();
    await expect(page.getByText(savedLine(1, 1), { exact: true })).toBeVisible();
    await page.getByRole('button', { name: details.import.saving.done, exact: true }).click();

    await expect(page.getByRole('heading', { name: 'Careless Love', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'St. Louis Blues', exact: true })).toHaveCount(1);
  });

  test('one title in two pitches, and not twice in one', async ({ page }) => {
    await page.goto('/browse');
    await uploadWithDetails(page, { title: 'Mock Wave', writtenFor: details.writtenFor.C });
    await expect(page.getByRole('heading', { name: 'Mock Wave', exact: true })).toHaveCount(1);
    await expect(versionsButton(page, 'Mock Wave', 2)).toHaveCount(0);
    await uploadWithDetails(page, { title: 'Mock Wave', writtenFor: details.writtenFor.Bb, variant: 'Bb part' });
    await expect(page.getByRole('heading', { name: 'Mock Wave', exact: true })).toHaveCount(1);
    await expect(versionsButton(page, 'Mock Wave', 2)).toBeVisible();

    // A third file, other bytes than both: the same title in the same pitch as the first is still refused.
    await uploadWithDetails(page, { title: 'Mock Wave', writtenFor: details.writtenFor.C, variant: 'C part again' });
    await expect(page.getByRole('alert').filter({
      hasText: details.import.duplicateSameLabels.replace('{title}', 'Mock Wave'),
    })).toBeVisible();
    await expect(page.getByLabel('PDF file')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Mock Wave', exact: true })).toHaveCount(1);
  });

  test('the very same file twice is refused when it is read', async ({ page }) => {
    await page.goto('/browse');
    await uploadWithDetails(page, { title: 'Mock Wave', writtenFor: details.writtenFor.C });
    await expect(page.getByRole('heading', { name: 'Mock Wave', exact: true })).toHaveCount(1);

    await upload(page).click();
    await page.getByLabel('PDF file').setInputFiles(MOCK_PDF);
    await expect(page.getByRole('alert').filter({
      hasText: removeBook.sameBytes.replace('{pdf}', 'Mock Wave'),
    })).toBeVisible();
    await page.getByLabel('Title', { exact: true }).fill('Mock Wave Again');
    await expect(page.getByRole('button', { name: 'Add', exact: true })).toBeDisabled();
    await expect(page.getByRole('heading', { name: 'Mock Wave', exact: true })).toHaveCount(1);
  });

  test('a PDF titled like a catalog song is one song with two versions', async ({ page }) => {
    await page.goto('/browse');
    await uploadWithDetails(page, { title: 'Lush Life', writtenFor: details.writtenFor.C });
    await expect(page.getByRole('heading', { name: 'Lush Life', exact: true })).toHaveCount(1);
    await versionsButton(page, 'Lush Life', 2).click();

    const dialog = chooser(page, 'Lush Life');
    await expect(dialog).toBeVisible();
    const pdfRow = dialog.getByRole('listitem').filter({ has: page.getByRole('button', { name: PDF_LINE, exact: true }) });
    await expect(pdfRow).toContainText(versions.dialog.firstMark);
    await expect(dialog.getByRole('button', { name: SCORE_LINE, exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: versions.dialog.close, exact: true }).click();
    await expect(dialog).toHaveCount(0);

    await cardOf(page, 'Lush Life').click();
    await expect(page.locator('canvas').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Chart Options' })).toHaveCount(0);
  });

  test('the viewer lists the versions', async ({ page }) => {
    await page.goto('/browse');
    await uploadWithDetails(page, { title: 'Lush Life', writtenFor: details.writtenFor.C });
    await cardOf(page, 'Lush Life').click();
    await expect(page.locator('canvas').first()).toBeVisible();

    await openViewerVersions(page);
    const dialog = chooser(page, 'Lush Life');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(versions.dialog.openMark);
    await expect(dialog.getByRole('button', { name: SCORE_LINE, exact: true })).toBeVisible();
    // The version on screen is marked, not offered.
    await expect(dialog.getByRole('button', { name: PDF_LINE, exact: true })).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('canvas').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Chart Options' })).toHaveCount(0);
  });

  test("a trumpet player's song opens the score first", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('e2e-profile-overrides', JSON.stringify({ instrument: 'trumpet' }));
    });
    await page.goto('/browse');
    await uploadWithDetails(page, { title: 'Lush Life', writtenFor: details.writtenFor.C });
    const card = cardOf(page, 'Lush Life');
    await expect(versionsButton(page, 'Lush Life', 2)).toBeVisible();
    // A♭ concert is B♭ major written for a B♭ instrument: the score's key button, not the PDF's label.
    await expect(card.getByRole('button', { name: 'B♭ Major', exact: true })).toBeVisible();
  });

  test('a PDF beside your score is one song with two versions, with no alert', async ({ page }) => {
    await page.addInitScript((own) => {
      localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [own], drafts: [] }));
    }, ownBarstock('seed-own', 'Mock Song'));
    await page.goto('/browse');
    await expect(page.getByRole('heading', { name: 'Mock Song', exact: true })).toHaveCount(1);
    await uploadWithDetails(page, { title: 'Mock Song', writtenFor: details.writtenFor.C });
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.getByLabel('PDF file')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Mock Song', exact: true })).toHaveCount(1);
    await expect(versionsButton(page, 'Mock Song', 2)).toBeVisible();
  });

  test('a pinned default opens first, and the chooser says so', async ({ page }) => {
    await stubGenerate(page);
    // The pin names the catalog score by song id; the key is the song's group key (songGroupKey).
    await page.addInitScript(() => {
      localStorage.setItem('e2e-profile-overrides', JSON.stringify({ preferredVersions: { 'lush life': 'lush-life-catalog' } }));
    });
    await page.goto('/browse');
    await uploadWithDetails(page, { title: 'Lush Life', writtenFor: details.writtenFor.C });
    await versionsButton(page, 'Lush Life', 2).click();
    const dialog = chooser(page, 'Lush Life');
    const scoreRow = dialog.getByRole('listitem').filter({ has: page.getByRole('button', { name: SCORE_LINE, exact: true }) });
    await expect(scoreRow).toContainText(versions.dialog.defaultMark);
    await dialog.getByRole('button', { name: versions.dialog.close, exact: true }).click();

    await cardOf(page, 'Lush Life').click();
    await expect(page.locator('canvas').first()).toBeVisible();
    // The score is the preferred version, so the address needs no ?v=.
    await expect(page).toHaveURL(/\/song\/lush-life$/);
    await expect(page.getByRole('button', { name: 'Chart Options' })).toHaveCount(1);
  });

  // The pin makes the catalog score the default, so only an honoured ?v= can explain the person's own BarStock chart
  // showing, on a cold load and after a reload. (The seam's store is in memory: an uploaded PDF would not survive a
  // reload and its bytes cannot be seeded, so the own chart here is a seeded BarStock chart in the "Drive".)
  const barstockShown = async (page: Page) => {
    await expect(page.getByText(OWN_SCORE_TEXT).and(page.locator(':visible')).first()).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0);
  };
  const scoreShown = async (page: Page) => {
    await expect(page.locator('canvas').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Chart Options' })).toHaveCount(1);
    await expect(page.getByText(OWN_SCORE_TEXT).and(page.locator(':visible'))).toHaveCount(0);
  };

  test('a reload keeps the version the address names, not the default (pinned catalog score, own chart named)', async ({ page }) => {
    await stubGenerate(page);
    await page.addInitScript((own) => {
      localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [own], drafts: [] }));
      localStorage.setItem('e2e-profile-overrides', JSON.stringify({ preferredVersions: { 'lush life': 'lush-life-catalog' } }));
    }, ownBarstock('seed-own', 'Lush Life'));
    // Cold: the address names the own chart although the pinned default is the catalog score.
    await page.goto('/song/lush-life?v=drv:seed-own');
    await barstockShown(page);
    await expect.poll(() => addressOf(page)).toMatch(/^\/song\/lush-life\?(key=c&)?v=drv(:|%3A)seed-own$/);

    await page.reload();
    await barstockShown(page);
    await expect.poll(() => addressOf(page)).toMatch(/^\/song\/lush-life\?(key=c&)?v=drv(:|%3A)seed-own$/);
  });

  test('a reload keeps your own chart when it is the default too', async ({ page }) => {
    await stubGenerate(page);
    await page.addInitScript((own) => {
      localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [own], drafts: [] }));
    }, ownBarstock('seed-own', 'Lush Life'));
    await page.goto('/browse');
    await expect(page.getByRole('heading', { name: 'Lush Life', exact: true })).toHaveCount(1);
    await expect(versionsButton(page, 'Lush Life', 2)).toBeVisible();
    await cardOf(page, 'Lush Life').click();
    await barstockShown(page);
    await expect.poll(() => addressOf(page)).toMatch(/^\/song\/lush-life\?(key=c&)?v=drv(:|%3A)seed-own$/);

    await page.reload();
    await barstockShown(page);
    await expect.poll(() => addressOf(page)).toMatch(/^\/song\/lush-life\?(key=c&)?v=drv(:|%3A)seed-own$/);
  });

  test("the BarStock viewer's Versions row swaps to the catalog score, and a reload keeps the swap", async ({ page }) => {
    await stubGenerate(page);
    await page.addInitScript((own) => {
      localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [own], drafts: [] }));
    }, ownBarstock('seed-own', 'Lush Life'));
    await page.goto('/browse');
    await cardOf(page, 'Lush Life').click();
    await barstockShown(page);

    await openViewerVersions(page);
    await chooser(page, 'Lush Life').getByRole('button', { name: SCORE_LINE, exact: true }).click();
    await scoreShown(page);
    await expect(chooser(page, 'Lush Life')).toHaveCount(0);
    await expect.poll(() => addressOf(page)).toMatch(/^\/song\/lush-life\?(key=c&)?v=lush-life-catalog$/);

    // If ?v= were ignored on load, the own chart (the default, and it survives a reload) would show instead.
    await page.reload();
    await scoreShown(page);
    await expect.poll(() => addressOf(page)).toMatch(/^\/song\/lush-life\?(key=c&)?v=lush-life-catalog$/);
  });

  test("the viewer's Versions row swaps the chart in place, in one history entry", async ({ page }) => {
    await stubGenerate(page);
    await page.goto('/browse');
    await uploadWithDetails(page, { title: 'Lush Life', writtenFor: details.writtenFor.C });
    await cardOf(page, 'Lush Life').click();
    await expect(page.locator('canvas').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Chart Options' })).toHaveCount(0);

    await openViewerVersions(page);
    await chooser(page, 'Lush Life').getByRole('button', { name: SCORE_LINE, exact: true }).click();

    // The catalog score is open in the same viewer: it has a key chip, the PDF did not.
    await expect(page.getByRole('button', { name: 'Chart Options' })).toHaveCount(1);
    await expect(page.locator('canvas').first()).toBeVisible();
    await expect(chooser(page, 'Lush Life')).toHaveCount(0);
    await expect.poll(() => addressOf(page)).toMatch(/^\/song\/lush-life\?v=lush-life-catalog$/);

    // The swap replaced the entry: one Back leaves the viewer for Browse (/browse is the Home page's address, /).
    // This test does not prove a reload honours ?v= (the uploaded PDF is gone with the seam's memory, so a reload
    // shows the catalog score either way): the BarStock-started swap above does.
    await page.goBack();
    await toBrowse(page);
    await expect(page.getByRole('heading', { name: 'Lush Life', exact: true })).toBeVisible();
    await page.goForward();
    await expect.poll(() => addressOf(page)).toMatch(/^\/song\/lush-life\?v=lush-life-catalog$/);
  });

  test("Close after a swap from the viewer's Versions row returns to Browse, and nothing reopens", async ({ page }) => {
    let opens = 0;
    page.on('request', (req) => { if (req.url().includes('/api/v2/generate') || req.url().includes('/e2e-mock.pdf')) opens += 1; });
    await stubGenerate(page);
    await page.goto('/browse');
    await uploadWithDetails(page, { title: 'Lush Life', writtenFor: details.writtenFor.C });
    await cardOf(page, 'Lush Life').click();
    await expect(page.locator('canvas').first()).toBeVisible();

    await openViewerVersions(page);
    await chooser(page, 'Lush Life').getByRole('button', { name: SCORE_LINE, exact: true }).click();
    await expect(page.getByRole('button', { name: 'Chart Options' })).toHaveCount(1);
    await expect(page.locator('canvas').first()).toBeVisible();

    await page.getByRole('button', { name: 'Close', exact: true }).dispatchEvent('click');
    await toBrowse(page);
    await expect(page.getByRole('heading', { name: 'Lush Life', exact: true })).toBeVisible();
    // Nothing reopens by itself: no chart request after Close, and the address and the page stay on Browse.
    const afterClose = opens;
    // A 2 s window sampled in the page every 100 ms: the address stays on Browse and no chart is drawn.
    const samples = await page.evaluate(() => new Promise<{ path: string; canvases: number }[]>((resolve) => {
      const out: { path: string; canvases: number }[] = [];
      const timer = setInterval(() => {
        out.push({ path: location.pathname, canvases: document.querySelectorAll('canvas').length });
        if (out.length >= 20) { clearInterval(timer); resolve(out); }
      }, 100);
    }));
    expect(samples.length).toBe(20);
    for (const sample of samples) {
      expect(sample.path).toMatch(BROWSE_PATH);
      expect(sample.canvases).toBe(0);
    }
    expect(opens).toBe(afterClose);
    await expect(page.getByRole('button', { name: 'Chart Options' })).toHaveCount(0);
  });

  // Part B: a shared row names a Drive file the reader does not hold; the reader's own PDF of the song stands in.
  test("a setlist row naming someone else's PDF opens your own", async ({ page }) => {
    await page.goto('/browse');
    await uploadWithDetails(page, { title: 'Mock Wave', writtenFor: details.writtenFor.C });
    await expect(page.getByRole('heading', { name: 'Mock Wave', exact: true })).toBeVisible();

    // The in-app route keeps the in-memory Drive store; a fresh goto would lose the uploaded PDF.
    await page.evaluate(() => {
      window.history.pushState({}, '', '/setlist/e2e-setlist-stand-in');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    const row = page.getByText(versions.standIn.rowOwn, { exact: true });
    await expect(row).toBeVisible();
    await row.click();
    await expect(page.locator('canvas').first()).toBeVisible();
  });

  // The row stores the owner's PDF key (G minor); the reader's own PDF of the song is in G.
  test("a setlist row naming someone else's PDF names both keys when yours is in another", async ({ page }) => {
    await page.goto('/browse');
    await uploadWithDetails(page, { title: 'Mock Wave', writtenFor: details.writtenFor.C, key: 'G Major' });
    await expect(page.getByRole('heading', { name: 'Mock Wave', exact: true })).toBeVisible();

    await page.evaluate(() => {
      window.history.pushState({}, '', '/setlist/e2e-setlist-stand-in');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    const line = versions.standIn.rowOwnKeys.replace('{own}', 'G').replace('{theirs}', 'Gm');
    await expect(page.getByText(line, { exact: true })).toBeVisible();
  });

  test('dropping two PDFs on the page opens the import list', async ({ page }) => {
    await page.goto('/browse');
    await expect(upload(page)).toBeVisible();
    const files = [IMPORT_FIXTURES.stLouisBlues, IMPORT_FIXTURES.afterYouveGone].map((f) => ({
      name: f.fileName,
      bytes: Array.from(f.bytes()),
    }));
    await page.evaluate((dropped) => {
      const dataTransfer = new DataTransfer();
      for (const f of dropped) {
        dataTransfer.items.add(new File([new Uint8Array(f.bytes)], f.name, { type: 'application/pdf' }));
      }
      for (const type of ['dragover', 'drop']) {
        document.body.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
      }
    }, files);
    await expect(manyHeading(page, 2)).toBeVisible();
    await expect(rowOf(page, IMPORT_FIXTURES.stLouisBlues)).toBeVisible();
    await expect(rowOf(page, IMPORT_FIXTURES.afterYouveGone)).toBeVisible();
  });
});

// Import always shows; without Drive the tap connects it first, then opens the upload (#1019). The e2e seam's
// connect() flips the status without a redirect; the real Google round trip is a prod check after merge.
test.describe('Import without Google Drive connected (#1019)', () => {
  test.use({ viewport: { width: 1180, height: 900 } });
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [], disconnected: true }));
    });
    // On Safari/WebKit @firebase/auth initialises proactively and inserts a hidden iframe at
    // https://<authDomain>/__/auth/iframe. In e2e the authDomain is e2e.local, which never resolves,
    // and an iframe inserted before `load` holds `load` for 30 s. Fail the request fast (WebKit runs this file, #1019).
    await page.route('https://e2e.local/**', (route) => route.abort());
    await page.route('**/api/v2/catalog**', (route) =>
      route.fulfill({ json: { songs: [LUSH_LIFE], total: 1 } })
    );
    await page.route('**/api/v2/songs?**', (route) =>
      route.fulfill({ json: { songs: [LUSH_LIFE], total: 1, limit: 50, offset: 0 } })
    );
  });

  for (const width of [390, 1180]) {
    test(`at ${width}, the button shows, connects Google Drive, then opens the upload dialog`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await expect(upload(page)).toHaveAttribute('title', copy.upload.needsDriveTitle);
      await upload(page).click();
      await expect(page.getByLabel('PDF file')).toBeVisible();
      await expect(page.getByLabel('Title', { exact: true })).toBeVisible();
    });
  }

  test('on Setlists too: the tap connects Drive, then opens the upload dialog there', async ({ page }) => {
    await page.goto('/setlists');
    await upload(page).click();
    await expect(page.getByLabel('PDF file')).toBeVisible();
    await expect(page).toHaveURL(/\/setlists$/);
  });

  // The return from Google, as production meets it: no redirect to fake, only the URL Google's callback lands on.
  // The seed says what Drive reads when the page loads. These guard App's wiring of the return into the upload.
  test('back from Google with Drive connected, the upload dialog opens once and the URL is clean', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
    });
    await page.goto('/?drive=connected&afterConnect=upload-pdf');
    await expect(page.getByLabel('PDF file')).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByLabel('PDF file')).toHaveCount(0);
    await page.waitForTimeout(300);
    await expect(page.getByLabel('PDF file')).toHaveCount(0);
  });

  test('back from Google on Setlists, the upload dialog opens there and the URL is clean', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
    });
    await page.goto('/setlists?drive=connected&afterConnect=upload-pdf');
    await expect(page.getByLabel('PDF file')).toBeVisible();
    await expect(page).toHaveURL(/\/setlists$/);
  });

  test('back from a cancelled connect, the banner says so, no dialog opens, the URL is clean', async ({ page }) => {
    await page.goto('/?drive=error&afterConnect=upload-pdf');
    await expect(page.getByRole('alert').filter({ hasText: 'Google Drive connection was cancelled or could not be completed. Try connecting again.' })).toBeVisible();
    await expect(page.getByLabel('PDF file')).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
  });

  test('the intent without a connected return opens nothing', async ({ page }) => {
    await page.goto('/?afterConnect=upload-pdf');
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('region', { name: 'Catalog' }).first()).toBeVisible();
    await expect(page.getByLabel('PDF file')).toHaveCount(0);
  });
});

// A connect that fails before it reaches Google (offline) says so in a banner on whatever page the tap was on, and the
// banner can be dismissed (#1019).
test.describe('Import whose connect fails before Google (#1019)', () => {
  test.use({ viewport: { width: 1180, height: 900 } });
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [], disconnected: true, connectFails: true }));
    });
    // On Safari/WebKit @firebase/auth initialises proactively and inserts a hidden iframe at
    // https://<authDomain>/__/auth/iframe. In e2e the authDomain is e2e.local, which never resolves,
    // and an iframe inserted before `load` holds `load` for 30 s. Fail the request fast (WebKit runs this file, #1019).
    await page.route('https://e2e.local/**', (route) => route.abort());
    await page.route('**/api/v2/catalog**', (route) =>
      route.fulfill({ json: { songs: [LUSH_LIFE], total: 1 } })
    );
    await page.route('**/api/v2/songs?**', (route) =>
      route.fulfill({ json: { songs: [LUSH_LIFE], total: 1, limit: 50, offset: 0 } })
    );
  });

  test('the banner shows on History, no dialog opens, and its button dismisses it', async ({ page }) => {
    await page.goto('/history');
    await upload(page).click();
    const alert = page.getByRole('alert').filter({ hasText: copy.upload.connectFailed });
    await expect(alert).toBeVisible();
    await expect(page.getByLabel('PDF file')).toHaveCount(0);
    await page.getByRole('button', { name: copy.upload.dismiss }).click();
    await expect(alert).toHaveCount(0);
  });
});
