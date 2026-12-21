import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { SONGBOOK_FIXTURES } from '../src/test/songbookPdfFixtures';

/**
 * Chart import's contents editor with a song the catalog already has, at phone width, on the in-memory seam of
 * contents-editor-guesses.spec.ts: a generated PDF of two songs titled as a chord book prints them. The one the served
 * catalog has ("Lush Life - Db Chords" is "Lush Life") is shown left out and is not imported; the other is.
 */

// Read, not imported: Node's ESM loader wants an import attribute for JSON.
const readJson = <T>(file: string) => JSON.parse(readFileSync(new URL(`../src/content/${file}`, import.meta.url), 'utf8')) as T;
const nav = readJson<{ upload: { label: string } }>('nav.json');
const details = readJson<{ import: { saving: { done: string }; importCount: string } }>('pdfDetails.json');
const many = readJson<{
  markSongs: string;
  includeEntry: string;
  leaveOutEntry: string;
  entryColumns: { title: string; last: string };
  editor: {
    hintTable: string;
    pageWhere: string;
    use: string;
    leftOut: { note: string; count: { one: string } };
  };
}>('manySongsPdf.json');

const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((text, [key, value]) => text.replace(`{${key}}`, String(value)), template);

const BOOK = SONGBOOK_FIXTURES.catalogSongbook;
const IN_CATALOG = 'Lush Life - Db Chords';
const NOT_IN_CATALOG = 'Paper Lanterns - G Chords';

// The one song the served catalog has (as in contents-editor-guesses.spec.ts).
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
const editor = (page: Page) => page.getByRole('dialog').filter({ hasText: many.editor.hintTable });
const heading = (page: Page, title: string) => page.getByRole('heading', { name: title, exact: true });
/** A song's row in the editor's table, by its title. */
const songRow = (page: Page, title: string) => editor(page).getByRole('listitem', { name: title, exact: true });
/** A song is one row: its title, the page it starts on and the page it ends on. */
const expectSong = async (page: Page, title: string, first: number, last: number) => {
  const row = songRow(page, title);
  await expect(row).toBeVisible();
  await expect(row.getByRole('textbox', { name: fill(many.editor.pageWhere, { title }), exact: true })).toHaveValue(String(first));
  await expect(row.getByText(`${many.entryColumns.last} ${last}`, { exact: true })).toBeVisible();
};

test.describe('Chart import contents editor, a marked song the catalog already has (in-memory seam)', () => {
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

  test('the catalog song is shown left out with its note and count, and only the other song is imported', async ({ page }) => {
    await page.goto('/browse');
    await expect(heading(page, 'Lush Life')).toBeVisible();

    // 1. Import, pick the PDF, mark its songs.
    await upload(page).click();
    await page.getByLabel('PDF file').setInputFiles({
      name: BOOK.fileName,
      mimeType: 'application/pdf',
      buffer: Buffer.from(BOOK.bytes()),
    });
    await page.getByRole('button', { name: many.markSongs, exact: true }).click();

    // 2. Both songs are in the editor's list. The one the catalog has is left out: its note, and the one count line.
    await expect(editor(page)).toBeVisible();
    await expectSong(page, IN_CATALOG, 1, 2);
    await expectSong(page, NOT_IN_CATALOG, 3, 4);
    await expect(songRow(page, IN_CATALOG)).toHaveAttribute('data-left-out', '');
    await expect(songRow(page, NOT_IN_CATALOG)).not.toHaveAttribute('data-left-out');
    await expect(editor(page).getByText(many.editor.leftOut.note, { exact: true })).toHaveCount(1);
    await expect(songRow(page, IN_CATALOG).getByText(many.editor.leftOut.note, { exact: true })).toBeVisible();
    await expect(editor(page).getByText(many.editor.leftOut.count.one, { exact: true })).toBeVisible();
    // It fits the phone.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    // 3. Use them: in the import list the catalog song is left out, with its note and no way to include it.
    await page.getByRole('button', { name: many.editor.use, exact: true }).click();
    const rows = page.getByRole('listitem').filter({ has: page.getByRole('textbox', { name: many.entryColumns.title, exact: true }) });
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).getByRole('textbox', { name: many.entryColumns.title, exact: true })).toHaveValue(IN_CATALOG);
    await expect(rows.nth(0).getByText(many.editor.leftOut.note, { exact: true })).toBeVisible();
    await expect(rows.nth(0).getByRole('button', { name: many.includeEntry, exact: true })).toHaveCount(0);
    await expect(rows.nth(1).getByRole('button', { name: many.leaveOutEntry, exact: true })).toBeVisible();

    // 4. Import, Done.
    await page.getByRole('button', { name: fill(details.import.importCount, { count: 1 }), exact: true }).click();
    await page.getByRole('button', { name: details.import.saving.done, exact: true }).click();

    // 5. Only the song the catalog does not have is a chart. The catalog's own "Lush Life" is still its one row.
    await expect(heading(page, NOT_IN_CATALOG)).toBeVisible();
    await expect(heading(page, IN_CATALOG)).toHaveCount(0);
    await expect(heading(page, 'Lush Life')).toHaveCount(1);
  });
});
