import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { IMPORT_FIXTURES } from '../src/test/importPdfFixtures';

/**
 * Chart import's contents editor, the whole path at phone width, on the in-memory seam of drive-upload.spec.ts:
 * a PDF with no bookmarks is marked into songs at import, then one song is added from the PDF viewer's menu. Songs are added with the table's add row.
 */

// Read, not imported: Node's ESM loader wants an import attribute for JSON.
const readJson = <T>(file: string) => JSON.parse(readFileSync(new URL(`../src/content/${file}`, import.meta.url), 'utf8')) as T;
const nav = readJson<{ upload: { label: string } }>('nav.json');
const details = readJson<{ import: { saving: { done: string }; importCount: string } }>('pdfDetails.json');
const many = readJson<{
  markSongs: string;
  songsMarked: { many: string };
  editSongs: string;
  entryColumns: { first: string; last: string };
  editor: {
    heading: string;
    pageWhere: string;
    newTitle: string;
    newPage: string;
    addSong: string;
    pageEarlier: string;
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
const heading = (page: Page, title: string) => page.getByRole('heading', { name: title, exact: true });
/** A song's row in the editor's table, by its title. */
const songRow = (page: Page, title: string) => editorDialog(page).getByRole('listitem', { name: title, exact: true });
/** The add row: a title, a page, "Add a song". */
const addSong = async (page: Page, title: string, first: number) => {
  const dialog = editorDialog(page);
  await dialog.getByRole('textbox', { name: many.editor.newTitle, exact: true }).fill(title);
  await dialog.getByRole('textbox', { name: many.editor.newPage, exact: true }).fill(String(first));
  await dialog.getByRole('button', { name: many.editor.addSong, exact: true }).click();
};
/** A marked song is one row: its title, the page it starts on and the page it ends on. */
const expectSong = async (page: Page, title: string, first: number, last: number) => {
  const row = songRow(page, title);
  await expect(row).toBeVisible();
  await expect(row.getByRole('textbox', { name: fill(many.editor.pageWhere, { title }), exact: true })).toHaveValue(String(first));
  await expect(row.getByText(`${many.entryColumns.last} ${last}`, { exact: true })).toBeVisible();
};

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

    // 2. The editor opens, empty, and fits the phone.
    await expect(editorDialog(page)).toBeVisible();
    await expect(editorDialog(page).getByRole('textbox', { name: many.editor.newTitle, exact: true })).toBeVisible();

    // 3. Mark two songs with the add row, then use them. The song just added shows its pages (three pictures, so
    // a canvas is up and the count is bounded: only the pages near a row hold one).
    await addSong(page, 'Wave', 2);
    await expectSong(page, 'Wave', 2, 6);
    await expect(editorDialog(page).locator('canvas').first()).toBeVisible();
    expect(await editorDialog(page).locator('canvas').count()).toBeLessThanOrEqual(6);
    await addSong(page, 'Corcovado', 4);
    await expectSong(page, 'Wave', 2, 3);
    await expectSong(page, 'Corcovado', 4, 6);
    // With two song rows, the newest one's pages open, nothing is wider than the phone: the page, and the dialog's
    // scroller (found from the add row, which sits in it on a phone).
    await expect(songRow(page, 'Corcovado').getByRole('button', { name: many.editor.pageEarlier, exact: true })).toBeVisible();
    const widths = await editorDialog(page)
      .getByRole('textbox', { name: many.editor.newTitle, exact: true })
      .evaluate((field) => {
        let list: HTMLElement | null = field.parentElement;
        while (list && getComputedStyle(list).overflowY !== 'auto') list = list.parentElement;
        return {
          page: document.documentElement.scrollWidth,
          listScroll: list?.scrollWidth ?? -1,
          listClient: list?.clientWidth ?? -2,
        };
      });
    expect(widths.listClient).toBeGreaterThan(0);
    expect(widths.page).toBeLessThanOrEqual(390);
    expect(widths.listScroll).toBeLessThanOrEqual(widths.listClient);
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
    // A marked song is one row: its title and its pages. Corcovado runs to the PDF's last page, 6.
    await expectSong(page, 'Wave', 2, 3);
    await expectSong(page, 'Corcovado', 4, 6);
    await expect(editorDialog(page).locator('[data-song-key]')).toHaveCount(2);
    await addSong(page, 'Desafinado', 6);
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
