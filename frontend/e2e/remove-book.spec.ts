import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { IMPORT_FIXTURES } from '../src/test/importPdfFixtures';

/**
 * Removing a whole PDF with many songs, on the in-memory seam of contents-editor.spec.ts: a newer file of a held PDF
 * (the same name, other bytes) is left out of the import until "Remove the older one"; and the PDF viewer's menu
 * removes the PDF with its songs.
 */

// Read, not imported: Node's ESM loader wants an import attribute for JSON.
const readJson = <T>(file: string) => JSON.parse(readFileSync(new URL(`../src/content/${file}`, import.meta.url), 'utf8')) as T;
const nav = readJson<{ upload: { label: string } }>('nav.json');
const details = readJson<{ import: { saving: { done: string }; importCount: string; include: string; leaveOut: string } }>('pdfDetails.json');
const many = readJson<{
  markSongs: string;
  songsMarked: { many: string };
  editor: { heading: string; newTitle: string; newPage: string; addSong: string; use: string };
}>('manySongsPdf.json');
const copy = readJson<{
  menuRow: string;
  confirm: { many: string };
  removed: { many: string };
  olderHeld: { many: string };
  removeOlder: string;
}>('removeBook.json');

const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((text, [key, value]) => text.replace(`{${key}}`, String(value)), template);

const GIG_PDF = IMPORT_FIXTURES.gigBook;
const PDF_TITLE = GIG_PDF.fileName.replace(/\.pdf$/, '');
/** The same six pages with bytes added after the end: a newer file under the same name. */
const newerBytes = () => Buffer.concat([Buffer.from(GIG_PDF.bytes()), Buffer.from('\n% a newer edition\n')]);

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
/** The songs table's add row: a title, a page, "Add a song". */
const addSong = async (page: Page, title: string, first: number) => {
  const dialog = editorDialog(page);
  await dialog.getByRole('textbox', { name: many.editor.newTitle, exact: true }).fill(title);
  await dialog.getByRole('textbox', { name: many.editor.newPage, exact: true }).fill(String(first));
  await dialog.getByRole('button', { name: many.editor.addSong, exact: true }).click();
};
const heading = (page: Page, title: string) => page.getByRole('heading', { name: title, exact: true });
const importButton = (page: Page, count: number) =>
  page.getByRole('button', { name: fill(details.import.importCount, { count }), exact: true });

/** Import, pick the file, mark a song on page 2 and one on page 4, use them: the import list is up. */
async function pickAndMark(page: Page, bytes: Buffer, titles: [string, string]) {
  await upload(page).click();
  await page.getByLabel('PDF file').setInputFiles({ name: GIG_PDF.fileName, mimeType: 'application/pdf', buffer: bytes });
  await page.getByRole('button', { name: many.markSongs, exact: true }).click();
  await expect(editorDialog(page)).toBeVisible();
  await addSong(page, titles[0], 2);
  await addSong(page, titles[1], 4);
  await page.getByRole('button', { name: many.editor.use, exact: true }).click();
  await expect(page.getByText(fill(many.songsMarked.many, { count: 2 }), { exact: true })).toBeVisible();
}

/** The Gig Book held with Wave and Corcovado. */
async function holdGigBook(page: Page) {
  await pickAndMark(page, Buffer.from(GIG_PDF.bytes()), ['Wave', 'Corcovado']);
  await importButton(page, 1).click();
  await page.getByRole('button', { name: details.import.saving.done, exact: true }).click();
  await expect(heading(page, 'Wave')).toBeVisible();
  await expect(heading(page, 'Corcovado')).toBeVisible();
}

test.describe('Remove a whole PDF with many songs (in-memory seam)', () => {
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

  test('a newer file of a held PDF is left out until the older one is removed, then imports alone', async ({ page }) => {
    await page.goto('/browse');
    await holdGigBook(page);

    // The newer file, its songs marked: left out, with the note; Include and Import are off.
    await pickAndMark(page, newerBytes(), ['Desafinado', 'Triste']);
    const row = page.getByRole('group', { name: GIG_PDF.fileName, exact: true });
    await expect(row.getByText(fill(copy.olderHeld.many, { pdf: PDF_TITLE, count: 2 }), { exact: true })).toBeVisible();
    await expect(row.getByRole('button', { name: details.import.include, exact: true })).toBeDisabled();
    await expect(importButton(page, 0)).toBeDisabled();

    // Remove the older one: the question names the PDF and its songs; then the row is in.
    const questions: string[] = [];
    page.once('dialog', (dialog) => {
      questions.push(dialog.message());
      void dialog.accept();
    });
    await row.getByRole('button', { name: copy.removeOlder, exact: true }).click();
    await expect(row.getByRole('button', { name: details.import.leaveOut, exact: true })).toBeVisible();
    expect(questions).toEqual([fill(copy.confirm.many, { pdf: PDF_TITLE, count: 2 })]);
    await expect(row.getByText(fill(copy.olderHeld.many, { pdf: PDF_TITLE, count: 2 }), { exact: true })).toHaveCount(0);

    // Import: Browse holds the newer file's songs and none of the older one's.
    await importButton(page, 1).click();
    await page.getByRole('button', { name: details.import.saving.done, exact: true }).click();
    await expect(heading(page, 'Desafinado')).toBeVisible();
    await expect(heading(page, 'Triste')).toBeVisible();
    await expect(heading(page, 'Wave')).toHaveCount(0);
    await expect(heading(page, 'Corcovado')).toHaveCount(0);
  });

  test('the PDF viewer\'s menu removes the PDF and its songs', async ({ page }) => {
    await page.goto('/browse');
    await holdGigBook(page);

    await heading(page, 'Wave').click();
    await expect(page.locator('canvas').first()).toBeVisible();
    const questions: string[] = [];
    page.once('dialog', (dialog) => {
      questions.push(dialog.message());
      void dialog.accept();
    });
    // The toolbar auto-hides and ignores real clicks when faded; dispatch.
    await page.getByRole('button', { name: 'More options' }).dispatchEvent('click');
    await page.getByRole('button', { name: copy.menuRow, exact: true }).dispatchEvent('click');

    // The notice carries the link to Drive Trash, so its text is not the whole element.
    const notice = page.getByRole('status').filter({ hasText: fill(copy.removed.many, { pdf: PDF_TITLE, count: 2 }) });
    await expect(notice).toBeVisible();
    await expect(notice.getByRole('link', { name: 'Open Drive Trash' })).toHaveAttribute('href', 'https://drive.google.com/drive/trash');
    expect(questions).toEqual([fill(copy.confirm.many, { pdf: PDF_TITLE, count: 2 })]);
    await expect(page.locator('canvas')).toHaveCount(0);
    await expect(heading(page, 'Wave')).toHaveCount(0);
    await expect(heading(page, 'Corcovado')).toHaveCount(0);
    await expect(heading(page, 'Lush Life')).toBeVisible();
  });
});
