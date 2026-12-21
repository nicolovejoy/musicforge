import { test, expect, type Page } from '@playwright/test';
import { FEEDBACK, expectFeedbackButtonClear, feedbackGeometry } from './fixtures/feedbackButton';

/**
 * The feedback button is fixed to the bottom right corner of every navigation page. Scrolled to its end, a
 * page keeps every control out from under the button: <main> reserves the room (feedbackLauncherClearanceClass).
 * Mid-scroll a row can pass under it, as under any floating button; that is accepted. Measured with boxes, on
 * a phone (390×667) and wide (1280×800). Home has its own spec (home-layout-geometry.spec.ts).
 *
 * Hermetic: `vite --mode e2e`, every /api call mocked.
 */

const song = (title: string) => ({
  title, default_key: 'c', format: 'standard', available_params: [],
  available_options: { toggles: [], choices: {} }, has_lyrics: false, composer: 'Composer', public: true,
});
const CATALOG = Array.from({ length: 30 }, (_, i) => song(`Song ${String(i + 1).padStart(2, '0')}`));

async function install(page: Page) {
  const now = Date.now();
  // Thirty plays, so History is taller than the window; twelve drafts, so SongForge's list is.
  const history = CATALOG.map((s, i) => ({
    id: `h${i}`, songTitle: s.title, concertKey: 'c', instrumentId: 'trumpet', octaveOffset: 0,
    timestamp: now - (i + 1) * 3_600_000, chartRendition: { title: s.title, concertKey: 'c', octaveOffset: 0 },
  }));
  const at = new Date(now - 3 * 86_400_000).toISOString();
  const drafts = Array.from({ length: 12 }, (_, i) => ({
    id: `d${i}`, title: `Draft ${String(i + 1).padStart(2, '0')}`, catalogStatus: 'draft', createdAt: at, updatedAt: at,
    content: `Title: Draft ${i + 1}\nKey: C\nTempo: 96\nTime: 4/4\n\n[A]\n${Array.from({ length: 40 }, (_, n) => `| C | G7 | C | C |\nLine ${n + 1}`).join('\n')}\n`,
  }));
  await page.addInitScript(({ historyJson, driveJson }) => {
    localStorage.setItem('musicforge_history_v2_e2e-test-user', historyJson);
    localStorage.setItem('e2e-drive-seed', driveJson);
  }, { historyJson: JSON.stringify(history), driveJson: JSON.stringify({ charts: [], drafts }) });
  await page.route('https://e2e.local/**', (route) => route.abort());
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: CATALOG, total: CATALOG.length } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: CATALOG, total: CATALOG.length, limit: 50, offset: 0 } }));
  await page.route('**/api/v2/chart-options-registry', (route) => route.fulfill({ json: { options: [], choices: [] } }));
}

const PAGES: { name: string; open: (page: Page) => Promise<void> }[] = [
  {
    name: '/settings',
    open: async (page) => {
      await page.goto('/settings');
      await expect(page.getByRole('button', { name: /^sign out$/i })).toBeVisible();
    },
  },
  {
    name: '/history',
    open: async (page) => {
      await page.goto('/history');
      await expect(page.getByText('Song 30').first()).toBeVisible();
    },
  },
  {
    name: '/setlists',
    open: async (page) => {
      await page.goto('/setlists');
      await expect(page.getByText('No setlists yet')).toBeVisible();
    },
  },
  {
    name: '/setlist/:id',
    open: async (page) => {
      await page.goto('/setlist/e2e-setlist-note');
      await expect(page.locator('main').getByRole('heading').first()).toBeVisible();
    },
  },
  {
    // The setlist page with forty rows, through the e2e harness route: the same view inside the same <main>.
    name: 'a setlist of forty songs',
    open: async (page) => {
      await page.goto('/e2e/setlist-row-layout-long');
      await expect(page.getByText(/Long setlist song 40/).first()).toBeVisible();
    },
  },
  {
    name: '/songforge, the list',
    open: async (page) => {
      await page.goto('/songforge');
      await expect(page.getByText('Draft 12')).toBeVisible();
    },
  },
  {
    name: '/songforge, the editor',
    open: async (page) => {
      await page.goto('/songforge');
      await page.getByText('Draft 01').click();
      await expect(page.locator('textarea').first()).toBeVisible();
    },
  },
];

/** `#root` is the page's scroller (index.css). */
const scrollToEnd = (page: Page) => page.evaluate(() => {
  const root = document.getElementById('root')!;
  root.scrollTop = root.scrollHeight;
  return { scrollTop: root.scrollTop, scrollHeight: root.scrollHeight, clientHeight: root.clientHeight };
});

for (const size of [{ width: 390, height: 667 }, { width: 1280, height: 800 }]) {
  test.describe(`at ${size.width}×${size.height}`, () => {
    test.use({ viewport: size });

    for (const { name, open } of PAGES) {
      test(`${name}: scrolled to the end, no control is under the feedback button`, async ({ page }) => {
        await install(page);
        await open(page);
        await expect(page.getByRole('button', { name: FEEDBACK })).toBeVisible();
        const scroll = await scrollToEnd(page);
        const g = await feedbackGeometry(page);
        test.info().annotations.push({ type: 'measured', description: JSON.stringify({ scroll, box: g.box, covered: g.covered, panes: g.panes }) });
        await expectFeedbackButtonClear(page);
      });
    }
  });
}
