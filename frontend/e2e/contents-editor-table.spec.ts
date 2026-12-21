import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { SONGBOOK_FIXTURES } from '../src/test/songbookPdfFixtures';

/**
 * Chart import's contents editor as a songs table, at phone width, on the in-memory seam of contents-editor.spec.ts:
 * the reproduction of docs/superpowers/specs/2026-12-20-contents-editor-mocks/README.md section 1. A PDF with a printed
 * table of contents opens with six songs (pages 2, 4, 6, 8, 10 and 12 of 13). A start moved by a page stays in its row
 * and the row above shows its new last page; a page typed in one row goes to that row and no other; a start moved past
 * another's moves its row on Enter; Undo steps back; "Find a song" narrows the rows; the add row adds a song.
 */

// Read, not imported: Node's ESM loader wants an import attribute for JSON.
const readJson = <T>(file: string) => JSON.parse(readFileSync(new URL(`../src/content/${file}`, import.meta.url), 'utf8')) as T;
const nav = readJson<{ upload: { label: string } }>('nav.json');
const many = readJson<{
  markSongs: string;
  entryColumns: { last: string };
  editor: {
    hintTable: string;
    pageWhere: string;
    showPages: string;
    find: string;
    moved: string;
    undo: string;
    newTitle: string;
    newPage: string;
    addSong: string;
    pageEarlier: string;
    titleName: string;
    startHereName: string;
    count: { many: string };
  };
}>('manySongsPdf.json');

const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((text, [key, value]) => text.replace(`{${key}}`, String(value)), template);

const BOOK = SONGBOOK_FIXTURES.tocSongbook;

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
const editor = (page: Page) => page.getByRole('dialog').filter({ hasText: many.editor.hintTable });
const songRow = (page: Page, title: string) => editor(page).getByRole('listitem', { name: title, exact: true });
const pageBox = (page: Page, title: string) =>
  songRow(page, title).getByRole('textbox', { name: fill(many.editor.pageWhere, { title }), exact: true });
const undoButton = (page: Page) => editor(page).getByRole('button', { name: many.editor.undo, exact: true });
const movedLine = (page: Page, title: string) => editor(page).getByText(fill(many.editor.moved, { title }), { exact: true });

/** Every row in order, as "title from-to": "Moonlight Harbor 2-3". */
const table = (page: Page) =>
  editor(page).locator('[data-song-key]').evaluateAll((rows, lastHead) => {
    return rows.map((row) => {
      const title = row.querySelector<HTMLInputElement>('[data-field="title"]')?.value;
      const first = row.querySelector<HTMLInputElement>('[data-field="page"]')?.value;
      const end = Array.from(row.querySelectorAll('span'))
        .find((span) => span.textContent?.startsWith(lastHead))
        ?.textContent?.slice(lastHead.length)
        .trim();
      return `${title} ${first}-${end}`;
    });
  }, many.entryColumns.last);

const START = [
  'Moonlight Harbor 2-3',
  'Paper Lanterns 4-5',
  'Slow River Waltz 6-7',
  'Copper Sky 8-9',
  'Northern Lights Blues 10-11',
  'Velvet Morning 12-13',
];
// Copper Sky 8 to 7: Slow River Waltz now ends on 6.
const AFTER_COPPER = [START[0], START[1], 'Slow River Waltz 6-6', 'Copper Sky 7-9', START[4], START[5]];
// Northern Lights Blues 10 to 11, in its own row: only it and the song above it change.
const AFTER_NORTHERN = [START[0], START[1], AFTER_COPPER[2], 'Copper Sky 7-10', 'Northern Lights Blues 11-11', START[5]];
// Moonlight Harbor 2 to 5 passes Paper Lanterns (4): its row moves below it.
const AFTER_MOVE = ['Paper Lanterns 4-4', 'Moonlight Harbor 5-5', AFTER_COPPER[2], 'Copper Sky 7-10', AFTER_NORTHERN[4], START[5]];

/** Imports the book and marks its songs: the editor opens with the six songs from the book's contents page. */
async function openEditor(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
  });
  // The hidden @firebase/auth iframe at https://e2e.local holds `load` for 30 s on WebKit; fail it fast.
  await page.route('https://e2e.local/**', (route) => route.abort());
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [LUSH_LIFE], total: 1 } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [LUSH_LIFE], total: 1, limit: 50, offset: 0 } }),
  );
  await page.goto('/browse');
  // Import, pick the PDF, mark its songs: the editor opens with the six songs from the book's contents page.
  await upload(page).click();
  await page.getByLabel('PDF file').setInputFiles({
    name: BOOK.fileName,
    mimeType: 'application/pdf',
    buffer: Buffer.from(BOOK.bytes()),
  });
  await page.getByRole('button', { name: many.markSongs, exact: true }).click();
  await expect(editor(page)).toBeVisible();
  await expect(songRow(page, 'Velvet Morning')).toBeVisible();
  expect(await table(page)).toEqual(START);
}

test.describe('Chart import contents editor, the songs table (in-memory seam)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => { await openEditor(page); });

  test('a start moved by a page keeps its row, and a page typed in one row goes to that row only', async ({ page }) => {
    // 1. Copper Sky starts on 8; make it 7 and leave the box. It stays third from the bottom of the list.
    await pageBox(page, 'Copper Sky').fill('7');
    await pageBox(page, 'Copper Sky').blur();
    // The row above, Slow River Waltz, now ends on 6 (it ended on 7).
    await expect.poll(() => table(page)).toEqual(AFTER_COPPER);
    await expect(movedLine(page, 'Copper Sky')).toHaveCount(0);

    // 2. Another row: Northern Lights Blues from 10 to 11. The 11 is in its box and no other box; the song above
    // ends a page later.
    await pageBox(page, 'Northern Lights Blues').fill('11');
    await pageBox(page, 'Northern Lights Blues').press('Enter');
    await expect.poll(() => table(page)).toEqual(AFTER_NORTHERN);
  });

  test('a start moved past another song moves its row on Enter, the focus stays in its page box, and Undo steps back', async ({ page }) => {
    await pageBox(page, 'Copper Sky').fill('7');
    await pageBox(page, 'Copper Sky').blur();
    await pageBox(page, 'Northern Lights Blues').fill('11');
    await pageBox(page, 'Northern Lights Blues').press('Enter');
    await expect.poll(() => table(page)).toEqual(AFTER_NORTHERN);

    // 1. Moonlight Harbor's 2 becomes 5, past Paper Lanterns' 4: Enter moves the row and says so.
    await pageBox(page, 'Moonlight Harbor').fill('5');
    await pageBox(page, 'Moonlight Harbor').press('Enter');
    await expect.poll(() => table(page)).toEqual(AFTER_MOVE);
    await expect(movedLine(page, 'Moonlight Harbor')).toBeVisible();
    // The person is still in that song's page box, at its new place in the list.
    await expect(pageBox(page, 'Moonlight Harbor')).toBeFocused();

    // 2. Undo steps back one change at a time: the move, the second page, the first.
    await expect(undoButton(page)).toBeEnabled();
    await undoButton(page).click();
    await expect.poll(() => table(page)).toEqual(AFTER_NORTHERN);
    await undoButton(page).click();
    await expect.poll(() => table(page)).toEqual(AFTER_COPPER);
    await undoButton(page).click();
    await expect.poll(() => table(page)).toEqual(START);
    await expect(undoButton(page)).toBeDisabled();
  });

  test('Find a song narrows the rows, and the add row adds a song', async ({ page }) => {
    const count = (songs: number) => editor(page).getByText(fill(many.editor.count.many, { count: songs }), { exact: true });
    await expect(count(6)).toBeVisible();

    // 1. Find narrows the rows to the titles it matches; the count stays the PDF's.
    await editor(page).getByRole('searchbox', { name: many.editor.find, exact: true }).fill('lanterns');
    await expect.poll(() => table(page)).toEqual([START[1]]);
    await expect(count(6)).toBeVisible();
    await editor(page).getByRole('searchbox', { name: many.editor.find, exact: true }).fill('');
    await expect.poll(() => table(page)).toEqual(START);

    // 2. Add row: disabled until the page is a page of the PDF; adds one song, in page order, and clears.
    const newTitle = editor(page).getByRole('textbox', { name: many.editor.newTitle, exact: true });
    const newPage = editor(page).getByRole('textbox', { name: many.editor.newPage, exact: true });
    const add = editor(page).getByRole('button', { name: many.editor.addSong, exact: true });
    await newTitle.fill('Added Tune');
    await expect(add).toBeDisabled();
    await newPage.fill('14');
    await expect(add).toBeDisabled();
    await newPage.fill('9');
    await add.click();
    await expect.poll(() => table(page)).toEqual([
      START[0], START[1], START[2], 'Copper Sky 8-8', 'Added Tune 9-9', 'Northern Lights Blues 10-11', START[5],
    ]);
    await expect(count(7)).toBeVisible();
    await expect(newTitle).toHaveValue('');
    await expect(newPage).toHaveValue('');
  });

  test('every button and field in a song row is at least 44 px tall, with a row\'s pages open', async ({ page }) => {
    // The pages of one song: three pictures and the buttons "One page earlier" and "One page later".
    await songRow(page, 'Slow River Waltz')
      .getByRole('button', { name: fill(many.editor.showPages, { title: 'Slow River Waltz' }), exact: true })
      .click();
    await expect(songRow(page, 'Slow River Waltz').getByRole('button', { name: many.editor.pageEarlier, exact: true })).toBeVisible();
    await expect(songRow(page, 'Slow River Waltz').locator('canvas').first()).toBeVisible();

    const controls = editor(page).locator('[data-song-key]').locator('button, input');
    const count = await controls.count();
    // Six rows of title, page, Pages, Remove; the open one's two steps, and "A song starts here" under its pages 5
    // and 7, where no song starts.
    expect(count).toBe(6 * 4 + 2 + 2);
    for (let i = 0; i < count; i += 1) {
      const box = await controls.nth(i).boundingBox();
      const label = await controls.nth(i).evaluate((el) => el.getAttribute('aria-label') ?? el.textContent ?? el.tagName);
      expect(box, label).not.toBeNull();
      expect(box!.height, label).toBeGreaterThanOrEqual(44);
    }
  });
});

test.describe('Chart import contents editor, the page strip from 1024 px (in-memory seam)', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test.beforeEach(async ({ page }) => { await openEditor(page); });

  test('the strip shows, A song starts here adds a row with the focus in its title, and a far row brings its page into view', async ({ page }) => {
    const strip = editor(page).locator('[data-page-strip]');
    await expect(strip).toBeVisible();
    const stripPage = (n: number) => strip.locator(`[data-strip-page="${n}"]`);

    // 1. Page 12 (Velvet Morning) is below the strip's fold; focusing that song's page box brings it into view.
    await expect(stripPage(12)).not.toBeInViewport({ ratio: 1 });
    await pageBox(page, 'Velvet Morning').focus();
    await expect(stripPage(12)).toBeInViewport({ ratio: 1 });

    // 2. Page 3 has no song: its "A song starts here" adds an untitled song there, with the focus in its title.
    await strip.getByRole('button', { name: fill(many.editor.startHereName, { page: 3 }), exact: true }).click();
    const title = editor(page).getByRole('textbox', { name: fill(many.editor.titleName, { page: 3 }), exact: true });
    await expect(title).toBeFocused();
    await expect.poll(() => table(page)).toEqual(['Moonlight Harbor 2-2', ' 3-3', ...START.slice(1)]);
    await expect(strip.getByRole('button', { name: fill(many.editor.startHereName, { page: 3 }), exact: true })).toHaveCount(0);
  });
});
