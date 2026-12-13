import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { IMPORT_FIXTURES } from '../src/test/importPdfFixtures';

/**
 * Chart import's contents editor, the whole path at phone width, on the in-memory seam of drive-upload.spec.ts:
 * a PDF with no bookmarks is marked into songs at import, then one song is added from the PDF viewer's menu.
 */

// Read, not imported: Node's ESM loader wants an import attribute for JSON.
const readJson = <T>(file: string) => JSON.parse(readFileSync(new URL(`../src/content/${file}`, import.meta.url), 'utf8')) as T;
const nav = readJson<{ upload: { label: string } }>('nav.json');
const details = readJson<{ import: { saving: { done: string }; importCount: string } }>('pdfDetails.json');
const many = readJson<{
  versionPages: { many: string };
  markSongs: string;
  songsMarked: { many: string };
  editSongs: string;
  editor: {
    heading: string;
    startHereName: string;
    titleName: string;
    use: string;
    save: string;
    saved: string;
  };
}>('manySongsPdf.json');

const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((text, [key, value]) => text.replace(`{${key}}`, String(value)), template);

const GIG_PDF = IMPORT_FIXTURES.gigBook;
const PDF_TITLE = GIG_PDF.fileName.replace(/\.pdf$/, '');

// One known standard song, so Browse has a non-empty catalog (as in drive-upload.spec.ts).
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

const upload = (page: Page) => page.locator('header').getByRole('button', { name: nav.upload.label, exact: true });
const editorDialog = (page: Page) =>
  page.getByRole('dialog', { name: fill(many.editor.heading, { pdf: PDF_TITLE }), exact: true });
// An unmarked page has two buttons of this name (the row's button and its thumbnail); both start a song there.
const startOn = (page: Page, number: number) =>
  page.getByRole('button', { name: fill(many.editor.startHereName, { page: number }), exact: true }).first();
const titleOf = (page: Page, number: number) =>
  page.getByRole('textbox', { name: fill(many.editor.titleName, { page: number }), exact: true });
const heading = (page: Page, title: string) => page.getByRole('heading', { name: title, exact: true });
/** A closed song's one-line button in the editor: "Wave pp. 2–3". */
const closedSong = (title: string, first: number, last: number) =>
  `${title} ${fill(many.versionPages.many, { first, last })}`;

test.describe('Chart import contents editor (in-memory seam)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
    });
    // The hidden @firebase/auth iframe at https://e2e.local holds `load` for 30 s on WebKit; fail it fast.
    await page.route('https://e2e.local/**', (route) => route.abort());
    await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [LUSH_LIFE], total: 1 } }));
    await page.route('**/api/v2/songs?**', (route) =>
      route.fulfill({ json: { songs: [LUSH_LIFE], total: 1, limit: 50, offset: 0 } }),
    );
  });

  test('a PDF with no bookmarks is marked into songs, then edited from the viewer', async ({ page }) => {
    await page.goto('/browse');

    // 1. Import, pick the PDF: the one-file dialog offers to mark its songs.
    await upload(page).click();
    await page.getByLabel('PDF file').setInputFiles({
      name: GIG_PDF.fileName,
      mimeType: 'application/pdf',
      buffer: Buffer.from(GIG_PDF.bytes()),
    });
    await page.getByRole('button', { name: many.markSongs, exact: true }).click();

    // 2. The editor opens and fits the phone.
    await expect(editorDialog(page)).toBeVisible();
    await expect(startOn(page, 2)).toBeVisible();
    const widths = await startOn(page, 2).evaluate((button) => {
      let list: HTMLElement | null = button.parentElement;
      while (list && getComputedStyle(list).overflowY !== 'auto') list = list.parentElement;
      return {
        page: document.documentElement.scrollWidth,
        listScroll: list?.scrollWidth ?? -1,
        listClient: list?.clientWidth ?? -2,
      };
    });
    expect(widths.page).toBeLessThanOrEqual(390);
    expect(widths.listScroll).toBeLessThanOrEqual(widths.listClient);
    // Count once a thumbnail is up, so the bound cannot pass on none: only the pages near the viewport hold a canvas.
    await expect(editorDialog(page).locator('canvas').first()).toBeVisible();
    expect(await editorDialog(page).locator('canvas').count()).toBeLessThanOrEqual(6);

    // 3. Mark two songs, then use them.
    await startOn(page, 2).click();
    await titleOf(page, 2).fill('Wave');
    await startOn(page, 4).click();
    await titleOf(page, 4).fill('Corcovado');
    await page.getByRole('button', { name: many.editor.use, exact: true }).click();

    // 4. The import list counts the songs; Import, Done; Browse lists the songs, not the PDF.
    await expect(page.getByText(fill(many.songsMarked.many, { count: 2 }), { exact: true })).toBeVisible();
    await page.getByRole('button', { name: fill(details.import.importCount, { count: 1 }), exact: true }).click();
    await page.getByRole('button', { name: details.import.saving.done, exact: true }).click();
    await expect(heading(page, 'Wave')).toBeVisible();
    await expect(heading(page, 'Corcovado')).toBeVisible();
    await expect(heading(page, PDF_TITLE)).toHaveCount(0);

    // 5. Open Wave, the viewer's menu, Edit songs in this PDF: the editor holds the two titles; add a third.
    await heading(page, 'Wave').click();
    await expect(page.locator('canvas').first()).toBeVisible();
    // The toolbar auto-hides and ignores real clicks when faded; dispatch.
    await page.getByRole('button', { name: 'More options' }).dispatchEvent('click');
    await page.getByRole('button', { name: many.editSongs, exact: true }).dispatchEvent('click');
    await expect(editorDialog(page)).toBeVisible();
    // A marked song that is not open is one row: its title and its pages. Corcovado runs to the PDF's last page, 6.
    await expect(editorDialog(page).getByRole('button', { name: closedSong('Wave', 2, 3), exact: true })).toBeVisible();
    await expect(editorDialog(page).getByRole('button', { name: closedSong('Corcovado', 4, 6), exact: true })).toBeVisible();
    await expect(editorDialog(page).getByRole('button', { name: /pp\. \d/ })).toHaveCount(2);
    await startOn(page, 6).click();
    await titleOf(page, 6).fill('Desafinado');
    await page.getByRole('button', { name: many.editor.save, exact: true }).click();

    // 6. The viewer closes with the notice, and Browse holds three songs.
    await expect(page.getByText(many.editor.saved, { exact: true })).toBeVisible();
    await expect(editorDialog(page)).toHaveCount(0);
    await expect(page.locator('canvas')).toHaveCount(0);
    await expect(heading(page, 'Wave')).toBeVisible();
    await expect(heading(page, 'Corcovado')).toBeVisible();
    await expect(heading(page, 'Desafinado')).toBeVisible();
    await expect(heading(page, PDF_TITLE)).toHaveCount(0);
  });
});
