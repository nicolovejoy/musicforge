import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { SONGBOOK_FIXTURES } from '../src/test/songbookPdfFixtures';

/**
 * Chart import's contents editor pre-filled from a PDF's text, at phone width, on the in-memory seam of
 * contents-editor.spec.ts: a PDF with text and no bookmarks opens with its songs guessed, one is corrected, and the
 * songs are saved. That spec's PDF has no text, so it still opens empty.
 */

// Read, not imported: Node's ESM loader wants an import attribute for JSON.
const readJson = <T>(file: string) => JSON.parse(readFileSync(new URL(`../src/content/${file}`, import.meta.url), 'utf8')) as T;
const nav = readJson<{ upload: { label: string } }>('nav.json');
const details = readJson<{ import: { saving: { done: string }; importCount: string } }>('pdfDetails.json');
const many = readJson<{
  markSongs: string;
  songsMarked: { many: string };
  entryColumns: { last: string };
  editor: {
    hintTable: string;
    titleName: string;
    pageWhere: string;
    showPages: string;
    guessTag: string;
    use: string;
    guess: {
      label: string;
      labelFromContents: string;
      found: { many: string };
      fromContents: { many: string };
      clear: string;
    };
  };
}>('manySongsPdf.json');

const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((text, [key, value]) => text.replace(`{${key}}`, String(value)), template);

const SONGBOOK = SONGBOOK_FIXTURES.multiPageSongbook;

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
// By its hint, not its heading: the heading carries the PDF's title, which for a text PDF is not a known name.
const editor = (page: Page) => page.getByRole('dialog').filter({ hasText: many.editor.hintTable });
const titleOf = (page: Page, number: number) =>
  page.getByRole('textbox', { name: fill(many.editor.titleName, { page: number }), exact: true });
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
const guessesLine = (page: Page, count: number) =>
  editor(page).getByText(fill(many.editor.guess.found.many, { count }), { exact: true });
/** The short tag on a guessed row. The full sentence shows only with the row's pages open. */
const guessTags = (page: Page) => editor(page).getByText(many.editor.guessTag, { exact: true });
const guessLabels = (page: Page) => editor(page).getByText(many.editor.guess.label, { exact: true });
const contentsLine = (page: Page, count: number) =>
  editor(page).getByText(fill(many.editor.guess.fromContents.many, { count }), { exact: true });
const contentsLabels = (page: Page) => editor(page).getByText(many.editor.guess.labelFromContents, { exact: true });

test.describe('Chart import contents editor, pre-filled from the page text (in-memory seam)', () => {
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

  test('a text PDF opens with its songs pre-filled, one is corrected, and they are saved', async ({ page }) => {
    await page.goto('/browse');

    // 1. Import, pick the PDF, mark its songs.
    await upload(page).click();
    await page.getByLabel('PDF file').setInputFiles({
      name: SONGBOOK.fileName,
      mimeType: 'application/pdf',
      buffer: Buffer.from(SONGBOOK.bytes()),
    });
    await page.getByRole('button', { name: many.markSongs, exact: true }).click();

    // 2. The editor opens with the three songs read from the pages, each said to be a guess.
    await expect(editor(page)).toBeVisible();
    await expectSong(page, 'Autumn Leaves', 1, 2);
    await expectSong(page, 'Wave', 3, 4);
    await expectSong(page, 'Desafinado', 5, 6);
    await expect(guessesLine(page, 3)).toBeVisible();
    await expect(guessTags(page)).toHaveCount(3);
    // The full sentence is with a row's pages: open one.
    await songRow(page, 'Wave').getByRole('button', { name: fill(many.editor.showPages, { title: 'Wave' }), exact: true }).click();
    await expect(guessLabels(page)).toHaveCount(1);

    // 3. It fits the phone, and the one button that clears the guesses is a full touch target on screen.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const clear = await editor(page).getByRole('button', { name: many.editor.guess.clear, exact: true }).boundingBox();
    expect(clear).not.toBeNull();
    expect(clear!.height).toBeGreaterThanOrEqual(44);
    expect(clear!.x).toBeGreaterThanOrEqual(0);
    expect(clear!.x + clear!.width).toBeLessThanOrEqual(390);

    // 4. Correct one: it stops being a guess.
    await titleOf(page, 5).fill('Desafinado (Off Key)');
    await expect(guessesLine(page, 2)).toBeVisible();
    await expect(guessTags(page)).toHaveCount(2);

    // 5. Use them; the import list counts the songs; Import, Done.
    await page.getByRole('button', { name: many.editor.use, exact: true }).click();
    await expect(page.getByText(fill(many.songsMarked.many, { count: 3 }), { exact: true })).toBeVisible();
    await page.getByRole('button', { name: fill(details.import.importCount, { count: 1 }), exact: true }).click();
    await page.getByRole('button', { name: details.import.saving.done, exact: true }).click();

    // 6. Browse lists the songs under the titles seen, the corrected one under its new title.
    await expect(heading(page, 'Autumn Leaves')).toBeVisible();
    await expect(heading(page, 'Wave')).toBeVisible();
    await expect(heading(page, 'Desafinado (Off Key)')).toBeVisible();
    await expect(heading(page, 'Desafinado')).toHaveCount(0);
  });

  test('a PDF with a printed table of contents opens with every song from the table, and they are saved', async ({
    page,
  }) => {
    const book = SONGBOOK_FIXTURES.tocSongbook;
    await page.goto('/browse');

    // 1. Import, pick the PDF (page 1 is its table; its songs' titles are body-sized, so the text alone gives none).
    await upload(page).click();
    await page.getByLabel('PDF file').setInputFiles({
      name: book.fileName,
      mimeType: 'application/pdf',
      buffer: Buffer.from(book.bytes()),
    });
    await page.getByRole('button', { name: many.markSongs, exact: true }).click();

    // 2. The editor opens with all six songs from the table, the status line and every row saying so.
    await expect(editor(page)).toBeVisible();
    for (const { title, page: first } of book.starts) await expectSong(page, title, first, first + 1);
    await expect(contentsLine(page, book.starts.length)).toBeVisible();
    await expect(guessTags(page)).toHaveCount(book.starts.length);
    // Each row's pages (one row's at a time) say where its guess came from: the table, not the page text.
    for (const { title } of book.starts) {
      await songRow(page, title).getByRole('button', { name: fill(many.editor.showPages, { title }), exact: true }).click();
      await expect(songRow(page, title).getByText(many.editor.guess.labelFromContents, { exact: true })).toBeVisible();
      await expect(contentsLabels(page)).toHaveCount(1);
    }
    await expect(guessLabels(page)).toHaveCount(0);
    await expect(guessesLine(page, book.starts.length)).toHaveCount(0);

    // 3. Use them; the import list counts the songs; Import, Done.
    await page.getByRole('button', { name: many.editor.use, exact: true }).click();
    await expect(page.getByText(fill(many.songsMarked.many, { count: book.starts.length }), { exact: true })).toBeVisible();
    await page.getByRole('button', { name: fill(details.import.importCount, { count: 1 }), exact: true }).click();
    await page.getByRole('button', { name: details.import.saving.done, exact: true }).click();

    // 4. Browse lists all six songs under the titles in the table.
    for (const { title } of book.starts) await expect(heading(page, title)).toBeVisible();
  });
});
