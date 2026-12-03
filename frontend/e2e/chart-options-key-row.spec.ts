import { test, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * #761: the PDF viewer's Chart Options key row read six of twelve keys with
 * double or triple accidentals (D♭♭, G♭♭♭, E♯♯, B♯♯). The labels were right
 * and the row looked right: each key draws an ambitus staff under its label,
 * and the staff's accidentals are SVG <text> glyphs, so the button's text
 * joined label and range ("D♭" + two flatted notes = "D♭♭♭"). Each key button
 * is now named by its label alone and the staff is hidden from assistive tech.
 *
 * All of Me with its catalog range (D4–E5, MIDI 62–76) is the song the bug
 * was found on; every key of that range carries at least one accidental
 * somewhere in the row, so the staff is exercised on both rows.
 */

const ALL_OF_ME = {
  title: 'All of Me',
  default_key: 'c',
  format: 'standard',
  composer: 'Gerald Marks and Seymour Simons',
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: true,
  low_note_midi: 62,
  high_note_midi: 76,
};

async function installMocks(page: Page) {
  // Deny all non-local traffic, including API fallbacks: no production access.
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1'
      ? route.continue() : route.abort();
  });
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }));
  await page.route('**/api/v2/catalog**', (route) =>
    route.fulfill({ json: { songs: [ALL_OF_ME], total: 1 } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [ALL_OF_ME], total: 1, limit: 50, offset: 0 } }));
  await page.route('**/api/v2/chart-options-registry', (route) => route.abort());
  await page.route('**/api/v2/generate', (route) =>
    route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } }));
  await page.route('**/e2e-mock.pdf', (route) =>
    route.fulfill({
      path: fileURLToPath(new URL('./fixtures/mock.pdf', import.meta.url)),
      contentType: 'application/pdf',
    }));
}

// A C instrument and a B♭ one: the row is concert keys either way.
for (const instrument of ['piano', 'trumpet'] as const) {
  test(`Chart Options key row: twelve plain key names on All of Me — ${instrument}`, async ({ page }) => {
    await page.addInitScript((id) => {
      localStorage.setItem('e2e-profile-overrides', JSON.stringify({ instrument: id }));
    }, instrument);
    await installMocks(page);
    await page.setViewportSize({ width: 960, height: 1100 });
    await page.goto('/browse');
    await page.getByRole('heading', { name: ALL_OF_ME.title }).click();
    await expect(page).toHaveURL(/\/song\/all-of-me$/);
    await page.getByRole('button', { name: 'Chart Options', exact: true }).click();

    const modal = page.locator('div.fixed.inset-0.bg-black\\/80');
    await expect(modal.getByText('(range shown)')).toBeVisible();
    const grid = modal.locator('div.grid').filter({ has: page.getByTitle('Treble clef') });
    const keys = grid.getByRole('button');
    await expect(keys).toHaveCount(12);
    // The ambitus staffs are drawn, accidentals included — the trigger.
    expect(await grid.locator('svg text').count()).toBeGreaterThan(0);

    // Accessible names as the browser computes them.
    const snapshot = await grid.ariaSnapshot();
    const names = [...snapshot.matchAll(/^- button "([^"]*)"/gm)].map((m) => m[1]);
    expect(names).toHaveLength(12);
    for (const name of names) expect(name).toMatch(/^[A-G][♭♯]?m?$/);
    expect(new Set(names).size).toBe(12);
    // The staff is hidden from assistive tech, so no glyph reaches the tree.
    expect(snapshot).not.toMatch(/img|[♭♯]{2}/);

    // Each button's name is exactly its visible label.
    for (let i = 0; i < 12; i++) {
      const key = keys.nth(i);
      const label = (await key.locator('span').first().textContent()) ?? '';
      expect(label).toMatch(/^[A-G][♭♯]?m?$/);
      await expect(key).toHaveAccessibleName(label);
    }
  });
}

/**
 * #763 + #764: the same staffs, drawn right. The viewBox used to be a fixed
 * 52x40, so a range note more than a step or two past the staff was clipped
 * (All of Me's E5 lands on D♯6 in B); it now grows to hold whatever is drawn.
 * And the accidentals used to spell by the row the key sat on (black keys
 * flats, white keys sharps); they now spell by the key.
 */

/** Per key button: its label, the staff's viewBox, and every drawn element's vertical extent. */
type StaffReading = {
  label: string;
  viewBox: { minY: number; height: number };
  extents: Array<{ what: string; top: number; bottom: number }>;
  glyphs: string[];
};

async function readStaffs(grid: ReturnType<Page['locator']>): Promise<StaffReading[]> {
  return grid.getByRole('button').evaluateAll((buttons) =>
    buttons.map((button) => {
      const svg = button.querySelector('svg')!;
      const num = (el: Element, attr: string) => Number(el.getAttribute(attr));
      const [, minY, , height] = (svg.getAttribute('viewBox') ?? '').split(' ').map(Number);
      const extents: Array<{ what: string; top: number; bottom: number }> = [];
      for (const e of svg.querySelectorAll('ellipse')) {
        extents.push({ what: `ellipse cy=${num(e, 'cy')}`, top: num(e, 'cy') - num(e, 'ry'), bottom: num(e, 'cy') + num(e, 'ry') });
      }
      for (const l of svg.querySelectorAll('line')) {
        extents.push({ what: `line y1=${num(l, 'y1')}`, top: Math.min(num(l, 'y1'), num(l, 'y2')), bottom: Math.max(num(l, 'y1'), num(l, 'y2')) });
      }
      for (const t of svg.querySelectorAll('text')) {
        const half = num(t, 'font-size') / 2;
        extents.push({ what: `text y=${num(t, 'y')}`, top: num(t, 'y') - half, bottom: num(t, 'y') + half });
      }
      return {
        label: button.getAttribute('aria-label') ?? '',
        viewBox: { minY, height },
        extents,
        glyphs: [...svg.querySelectorAll('text')].map((t) => t.textContent ?? ''),
      };
    }),
  );
}

async function openKeyRow(page: Page, songs: Array<typeof ALL_OF_ME>, title: string, slug: string) {
  await page.addInitScript(() => {
    localStorage.setItem('e2e-profile-overrides', JSON.stringify({ instrument: 'piano' }));
  });
  await installMocks(page);
  await page.route('**/api/v2/catalog**', (route) =>
    route.fulfill({ json: { songs, total: songs.length } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs, total: songs.length, limit: 50, offset: 0 } }));
  await page.setViewportSize({ width: 1024, height: 1100 });
  await page.goto('/browse');
  await page.getByRole('heading', { name: title }).click();
  await expect(page).toHaveURL(new RegExp(`/song/${slug}$`));
  await page.getByRole('button', { name: 'Chart Options', exact: true }).click();
  const modal = page.locator('div.fixed.inset-0.bg-black\\/80');
  await expect(modal.getByText('(range shown)')).toBeVisible();
  const grid = modal.locator('div.grid').filter({ has: page.getByTitle('Treble clef') });
  await expect(grid.getByRole('button')).toHaveCount(12);
  return grid;
}

test('Chart Options key row: every range note draws inside its staff on All of Me (#763)', async ({ page }) => {
  const grid = await openKeyRow(page, [ALL_OF_ME], ALL_OF_ME.title, 'all-of-me');
  const staffs = await readStaffs(grid);
  expect(staffs).toHaveLength(12);
  for (const { label, viewBox, extents } of staffs) {
    expect(extents.length, label).toBeGreaterThan(0);
    for (const { what, top, bottom } of extents) {
      expect(top, `${label}: ${what}`).toBeGreaterThanOrEqual(viewBox.minY);
      expect(bottom, `${label}: ${what}`).toBeLessThanOrEqual(viewBox.minY + viewBox.height);
    }
  }
  // The high keys reach past the 52x40 box (B puts E5 on D♯6), so at least
  // one staff must have grown — the fixed box would fail the bounds above.
  expect(staffs.some((s) => s.viewBox.minY < 0)).toBe(true);
  // An ordinary cell keeps the 52x40 box.
  expect(staffs.find((s) => s.label === 'C')?.viewBox).toEqual({ minY: 0, height: 40 });

  // #764 on this song: in C (D4–E5) neither F nor G carries an accidental.
  // The keys that do spell by the key: D♭, G♭, A♭ flats; D, E, A, B sharps.
  const glyphsOf = (label: string) => staffs.find((s) => s.label === label)?.glyphs ?? [];
  for (const label of ['D♭', 'G♭', 'A♭']) {
    expect(glyphsOf(label).length, label).toBeGreaterThan(0);
    for (const g of glyphsOf(label)) expect(g, label).toBe('♭');
  }
  for (const label of ['D', 'E', 'A', 'B']) {
    expect(glyphsOf(label).length, label).toBeGreaterThan(0);
    for (const g of glyphsOf(label)) expect(g, label).toBe('♯');
  }
  for (const label of ['F', 'G']) expect(glyphsOf(label), label).toEqual([]);
});

// A hermetic song whose range (C♯4–C♯5 in C) lands on black keys in both F
// (G♭4–G♭5) and G (G♯4–G♯5): the two white keys where row-based spelling was
// wrong (F read E♯) or right by luck (G read G♯).
const RANGE_FIXTURE = {
  ...ALL_OF_ME,
  title: 'Range Staff Fixture',
  composer: 'e2e',
  low_note_midi: 61,
  high_note_midi: 73,
};

test('Chart Options key row: F spells its range with flats and G with sharps (#764)', async ({ page }) => {
  const grid = await openKeyRow(page, [ALL_OF_ME, RANGE_FIXTURE], RANGE_FIXTURE.title, 'range-staff-fixture');
  const staffs = await readStaffs(grid);
  const glyphsOf = (label: string) => staffs.find((s) => s.label === label)?.glyphs ?? [];
  expect(glyphsOf('F')).toEqual(['♭', '♭']);
  expect(glyphsOf('G')).toEqual(['♯', '♯']);
  // Nothing clips here either.
  for (const { label, viewBox, extents } of staffs) {
    for (const { what, top, bottom } of extents) {
      expect(top, `${label}: ${what}`).toBeGreaterThanOrEqual(viewBox.minY);
      expect(bottom, `${label}: ${what}`).toBeLessThanOrEqual(viewBox.minY + viewBox.height);
    }
  }
});
