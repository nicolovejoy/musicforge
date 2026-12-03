import { test, expect, type Page } from '@playwright/test';
import { MONDAY_SONG, MONDAY_TITLE, routeCatalog } from './fixtures/barstockSongs';

/**
 * A section label (`.sb-slug`) is never stranded at a column's foot apart
 * from its first line (#869, iPad follow-up).
 *
 * `break-after: avoid` on the label kept it with its line in Chromium, but
 * WebKit ignores it inside CSS columns: on the iPad, Monday Comes too Early
 * in landscape left "VERSE" at the foot of columns 1 and 2. The label and its
 * first block now share a `break-inside: avoid` wrapper (`.sb-keep`), which
 * WebKit honours.
 *
 *
 * And a section that fits one column is never split across columns at all
 * (Nico, 2026-11-03): on the iPad, Monday still had "VERSE" and one line at
 * a column's foot with the rest of the verse at the top of the next. The
 * whole section now shares the wrapper when it fits the layout's column
 * budget, the budget the packing judged the page by, as long as that costs
 * no type step or page (`data-whole-sections`); Monday's does not.
 *
 * Runs under chromium by default and under WebKit on demand
 * (`PW_WEBKIT=1 npx playwright test barstock-slug-keep --project=webkit`).
 */

type Size = { width: number; height: number };
const SIZES: [string, Size][] = [
  ['iPad landscape, 1000x750', { width: 1000, height: 750 }],
  ['iPad landscape, 1024x768', { width: 1024, height: 768 }],
  ['iPad portrait', { width: 768, height: 1024 }],
];

async function openMonday(page: Page, size: Size) {
  await page.addInitScript((sz) => {
    Object.defineProperty(Screen.prototype, 'width', { get: () => sz.width, configurable: true });
    Object.defineProperty(Screen.prototype, 'height', { get: () => sz.height, configurable: true });
  }, size);
  // On Safari/WebKit @firebase/auth initialises proactively and inserts a hidden iframe at
  // https://<authDomain>/__/auth/iframe. In e2e the authDomain is e2e.local, which never resolves,
  // and an iframe inserted before `load` holds `load` for 30 s. `/browse` lands on Home now (#1019), whose
  // heavier first render flips that race. Fail the request fast.
  await page.route('https://e2e.local/**', (route) => route.abort());
  await routeCatalog(page, [MONDAY_SONG]);
  await page.setViewportSize(size);
  await page.goto('/browse');
  const card = page.getByRole('heading', { name: MONDAY_TITLE });
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.locator('.sbv-page').first()).toBeVisible();
  await expect(page.getByTestId('barstock-page-indicator')).toBeVisible();
}

/** Each label beside the first block after it: its text and both left edges. */
async function labelColumns(page: Page) {
  return page.locator('.sbv-page .sb-columns').evaluate((cols) => {
    const blocks = Array.from(cols.querySelectorAll<HTMLElement>('[data-block]'));
    return blocks.flatMap((el, i) => {
      if (!el.classList.contains('sb-slug')) return [];
      const next = blocks[i + 1];
      return [{
        label: el.textContent ?? '',
        labelLeft: Math.round(el.getBoundingClientRect().left),
        nextLeft: next ? Math.round(next.getBoundingClientRect().left) : null,
      }];
    });
  });
}

/**
 * Each section on the page (a label and every block up to the next label)
 * that fits one column, judged by the layout's own column budget and block
 * heights (`data-column-budget`, `data-block-heights`), with the left edge of
 * each of its blocks.
 */
async function fittingSections(page: Page) {
  return page.locator('.sbv-page .sb-columns').evaluate((cols) => {
    const budget = Number(cols.getAttribute('data-column-budget'));
    const whole = cols.getAttribute('data-whole-sections') === 'true';
    const heights = (cols.getAttribute('data-block-heights') ?? '').split(',').map(Number);
    const blocks = Array.from(cols.querySelectorAll<HTMLElement>('[data-block]'));
    const sections: { label: string; height: number; lefts: number[] }[] = [];
    blocks.forEach((el, i) => {
      if (el.classList.contains('sb-slug')) sections.push({ label: el.textContent ?? '', height: 0, lefts: [] });
      const s = sections[sections.length - 1];
      if (!s) return;
      s.height += heights[i] ?? 0;
      s.lefts.push(Math.round(el.getBoundingClientRect().left));
    });
    return { budget, whole, sections: sections.filter((s) => s.height <= budget) };
  });
}

async function eachPage(page: Page, visit: (p: number, n: number) => Promise<void>) {
  await openMondayReady(page);
  const indicator = page.getByTestId('barstock-page-indicator');
  const text = (await indicator.textContent()) ?? '';
  const m = text.match(/\(page \d+ of (\d+)\)/);
  const n = m ? Number(m[1]) : 1;
  for (let p = 1; p <= n; p++) {
    if (p > 1) {
      await page.keyboard.press('ArrowRight');
      await expect(indicator).toHaveText(`(page ${p} of ${n})`);
    }
    await visit(p, n);
  }
}

async function openMondayReady(page: Page) {
  // Fonts settle the layout; measure after they load.
  await page.evaluate(() => document.fonts.ready);
}

test.describe('Section label keeps its first line (#869)', () => {
  test.use({ hasTouch: true });

  for (const [name, size] of SIZES) {
    test(`Monday: every label shares a column with its first line, ${name}`, async ({ page }) => {
      await openMonday(page, size);
      // Fonts settle the layout; measure after they load.
      await page.evaluate(() => document.fonts.ready);
      const indicator = page.getByTestId('barstock-page-indicator');
      const text = (await indicator.textContent()) ?? '';
      const m = text.match(/\(page \d+ of (\d+)\)/);
      const n = m ? Number(m[1]) : 1;
      for (let p = 1; p <= n; p++) {
        if (p > 1) {
          await page.keyboard.press('ArrowRight');
          await expect(indicator).toHaveText(`(page ${p} of ${n})`);
        }
        const labels = await labelColumns(page);
        expect(labels.length, `page ${p} has labels`).toBeGreaterThan(0);
        const stranded = labels.filter((l) => l.nextLeft === null || Math.abs(l.labelLeft - l.nextLeft) > 2);
        expect(stranded, `page ${p} of ${n}: labels apart from their first line`).toEqual([]);
      }
    });
  }
});

test.describe('A section that fits a column is never split across columns (2026-11-03)', () => {
  test.use({ hasTouch: true });

  for (const [name, size] of SIZES) {
    test(`Monday: every section that fits a column draws in one column, ${name}`, async ({ page }) => {
      await openMonday(page, size);
      let checked = 0;
      await eachPage(page, async (p, n) => {
        const { budget, whole, sections } = await fittingSections(page);
        expect(budget, `page ${p} has a column budget`).toBeGreaterThan(0);
        // Whole sections cost Monday nothing at these sizes, so it keeps them.
        expect(whole, `page ${p}: the layout keeps sections whole`).toBe(true);
        checked += sections.length;
        const split = sections.filter((s) => s.lefts.some((x) => Math.abs(x - s.lefts[0]) > 2));
        expect(split.map((s) => s.label), `page ${p} of ${n}: sections that fit a column, split across columns`).toEqual([]);
      });
      expect(checked, 'sections that fit a column').toBeGreaterThan(0);
    });
  }

  // Nico's iPad landscape keeps Monday on one page (#868): the whole-section
  // rule must not spill it.
  // Pinned where the sheet's fonts are the Mac's and the iPad's (Futura), as
  // barstock-print pins Monday's page count; CI's Linux fonts differ.
  test('Monday stays one page at iPad landscape, 1024x768', async ({ page }) => {
    test.skip(process.platform !== 'darwin', 'page count pinned to the Mac and iPad fonts');
    await openMonday(page, { width: 1024, height: 768 });
    await expect(page.getByTestId('barstock-page-indicator')).toHaveText('(1 page)');
  });
});
