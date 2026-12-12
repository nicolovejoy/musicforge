import { test, expect, type Locator, type Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as contrast from '../src/utils/contrast';
import { floor2, judgeSample, sampleReadability } from './readability.js';
import { showViewerToolbar } from './viewerChrome.js';
import {
  ALL_OF_ME_CHANGES,
  EVERY_MORNING_SONG,
  EVERY_MORNING_TITLE,
  WAYFARING_STRANGER,
  WAYFARING_STRANGER_TITLE,
} from './fixtures/barstockSongs';

/**
 * Readability sweep, 2026-10-29: every visible text on every signed-in route
 * and viewer surface clears WCAG AA (4.5:1, or 3:1 for large text) against what
 * is really painted under it, under Paper and Studio. The sampler is
 * `e2e/readability.js`, shared with `signup-contrast.spec.ts` and the prod
 * smoke `tools/smoke/readability-sweep.mjs`.
 *
 * Signed in through the e2e seam (src/e2e/seam.ts); the catalog, the PDF and
 * the chart-options registry are mocked, History is seeded in localStorage,
 * SongForge drafts through the in-memory Drive seam, and the setlist is the
 * hermetic `e2e-setlist-note` fixture behind the real `/setlist/:id` route.
 *
 * Any text under its floor fails the test: there is no list of known
 * failures (the last one was fixed 2026-10-29, readability sweep task 3).
 * Fix a new failure at its source with a token; never lower a floor.
 */

type Appearance = 'light' | 'dark';

const MOCK_PDF = fileURLToPath(new URL('./fixtures/mock.pdf', import.meta.url));

/** The LilyPond song the PDF viewer opens. */
const LUSH_LIFE = {
  title: 'Lush Life',
  default_key: 'af',
  format: 'standard',
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: false,
  composer: 'Billy Strayhorn',
};

const CATALOG = [LUSH_LIFE, WAYFARING_STRANGER, EVERY_MORNING_SONG, ALL_OF_ME_CHANGES];

/** iPad Pro 11" portrait, the size the prod smoke's Edge window opens at. */
const VIEWPORT = { width: 834, height: 1194 };

async function installMocks(page: Page, appearance: Appearance) {
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: CATALOG, total: CATALOG.length } }));
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: CATALOG, total: CATALOG.length, limit: 50, offset: 0 } }));
  await page.route('**/api/v2/chart-options-registry', (route) => route.fulfill({ json: { options: [], choices: [] } }));
  await page.route('**/api/v2/generate', (route) =>
    route.fulfill({ json: { url: '/readability-mock.pdf', cached: true, generation_time_ms: 1 } }));
  await page.route('**/readability-mock.pdf', (route) => route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' }));
  const now = Date.now();
  const entry = (id: string, title: string, key: string, hoursAgo: number, tempoBpm?: number) => ({
    id, songTitle: title, concertKey: key, instrumentId: 'trumpet', octaveOffset: 0, timestamp: now - hoursAgo * 3_600_000,
    chartRendition: { title, concertKey: key, octaveOffset: 0, ...(tempoBpm ? { tempoBpm } : {}) },
  });
  const history = [
    entry('h1', LUSH_LIFE.title, 'af', 2, 78),
    entry('h2', WAYFARING_STRANGER_TITLE, 'am', 3, 130),
    entry('h3', 'A Song No Longer In The Catalog', 'c', 4),
  ];
  await page.addInitScript(({ value, historyJson }) => {
    localStorage.setItem('mf.appearance', value);
    localStorage.setItem('musicforge_history_v2_e2e-test-user', historyJson);
  }, { value: appearance, historyJson: JSON.stringify(history) });
}

/** SongForge drafts live in the user's Drive: seed the in-memory Drive seam. */
async function seedDrafts(page: Page) {
  const at = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const draft = (id: string, title: string, key: string, catalogStatus: 'draft' | 'saved') => ({
    id, title, catalogStatus, createdAt: at, updatedAt: at,
    content: `Title: ${title}\nKey: ${key}\nTempo: 96\nTime: 4/4\n\n[A]\n| ${key} | G7 | C | C |\nWords for the line\n`,
  });
  const drafts = [draft('d1', 'Minor Draft', 'Fm', 'draft'), draft('d2', 'Major Draft', 'C', 'draft'), draft('d3', 'Published Song', 'C', 'saved')];
  await page.addInitScript((json) => localStorage.setItem('e2e-drive-seed', json), JSON.stringify({ charts: [], drafts }));
}

/** Bring an auto-hidden viewer toolbar up, freshly armed, with a click on the
 *  chart (#853: mouse movement no longer reveals it). */
async function wakeToolbar(page: Page) {
  await showViewerToolbar(page);
  await expect(page.locator('[data-viewer-toolbar]')).toHaveClass(/\bopacity-100\b/);
}

async function openPdfViewer(page: Page) {
  await page.goto('/song/lush-life');
  await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('pdf-toolbar-pill')).toBeVisible();
}

async function openBarstockViewer(page: Page) {
  await page.goto('/song/wayfaring-stranger');
  await expect(page.locator('.sbv-page').first()).toBeVisible({ timeout: 30_000 });
}

/** Every Morning from the hermetic setlist (between two other rows, so "2/3"). */
async function openBarstockInSetlist(page: Page) {
  await page.goto('/setlist/e2e-setlist-note');
  await page.getByText(EVERY_MORNING_TITLE, { exact: true }).first().click();
  await expect(page.locator('.sbv-page').first()).toBeVisible({ timeout: 30_000 });
}

/** Wait out entrance fades and slides (a capsule, a modal), so the sampled
 *  opacity is the resting one. Infinite animations (spinners) are ignored. */
async function settle(page: Page) {
  await page.waitForFunction(() => document.getAnimations().every((a) =>
    a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity));
}

/** Open the BarStock viewer and wait out the toolbar's own fade, so nothing of
 *  the chrome lies over the sheet: the pair of a toolbar-showing surface. */
async function withToolbarHidden(page: Page, openViewer: (page: Page) => Promise<void>) {
  await openViewer(page);
  await expect(page.locator('[data-viewer-toolbar]')).toHaveClass(/\bopacity-0\b/, { timeout: 10_000 });
  await settle(page);
  await expect.poll(() => page.locator('[data-viewer-toolbar]').evaluate((el) => getComputedStyle(el).opacity)).toBe('0');
}

interface Surface {
  name: string;
  open: (page: Page) => Promise<void>;
  scope: (page: Page) => Locator;
  /** Texts the sweep must have sampled, so an empty page cannot pass. */
  expects: string[];
  drafts?: boolean;
  viewport?: { width: number; height: number };
  /**
   * A BarStock surface measured with the toolbar showing. 'head': some sheet
   * text lies under the pill or Close, and all of it is in the page head
   * (measured); 'none': no sheet text lies under them. Either way the sheet
   * text under them is exempt, and a paired toolbar-hidden surface at the
   * same viewport holds all of it to AA.
   */
  underChrome?: 'head' | 'none';
}

type SheetTextUnderChrome = { text: string; where: string; inHead: boolean; box: { left: number; top: number; right: number; bottom: number } };

/**
 * Runs in the page: every text of the BarStock sheet (`.sbv-page`) whose
 * first line's box intersects the box of the toolbar pill or of Close, read
 * from the live layout. Text runs and `where` are formed as the sampler forms
 * them (readability.js), so a sample can be matched to its node. Chrome text
 * is never inside the sheet, so it is never listed.
 */
function sheetTextUnderChrome(): SheetTextUnderChrome[] {
  const pill = document.querySelector('[data-testid="barstock-toolbar-pill"]');
  const close = document.querySelector('[data-viewer-close]');
  const sheet = document.querySelector('.sbv-page');
  if (!pill || !close || !sheet) throw new Error('sheetTextUnderChrome: no pill, Close or sheet');
  const chrome = [pill.getBoundingClientRect(), close.getBoundingClientRect()];
  const hit = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const describe = (el: Element) => {
    const testId = el.getAttribute('data-testid');
    const cls = typeof el.className === 'string' ? el.className.trim().replace(/\s+/g, '.') : '';
    return `${el.tagName.toLowerCase()}${testId ? `[data-testid=${testId}]` : ''}${cls ? `.${cls}` : ''}`.slice(0, 160);
  };
  const out: SheetTextUnderChrome[] = [];
  const walker = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    let last: Node = node;
    while (last.nextSibling?.nodeType === Node.TEXT_NODE) last = last.nextSibling;
    const first = node;
    let raw = '';
    for (let t: Node | null = first; t; t = t.nextSibling) { raw += t.textContent ?? ''; if (t === last) break; }
    walker.currentNode = last;
    node = last;
    const text = raw.trim();
    let host = first.parentElement;
    while (host && getComputedStyle(host).display === 'contents') host = host.parentElement;
    if (!text || !host) continue;
    range.setStartBefore(first);
    range.setEndAfter(last);
    const line = Array.from(range.getClientRects()).find((r) => r.width > 0 && r.height > 0);
    if (!line || !chrome.some((c) => hit(line, c))) continue;
    out.push({ text, where: describe(host), inHead: !!host.closest('.sb-head'), box: { left: line.left, top: line.top, right: line.right, bottom: line.bottom } });
  }
  return out;
}

const main = (page: Page) => page.locator('main');

const viewerSurfaces = (
  kind: 'PDF' | 'BarStock',
  openViewer: (page: Page) => Promise<void>,
  expects: string[],
  underChrome?: Surface['underChrome'],
): Surface[] => [
  {
    name: `${kind} viewer`,
    open: async (page) => {
      await openViewer(page);
      await wakeToolbar(page);
    },
    scope: (page) => page.locator('body'),
    expects,
    ...(underChrome ? { underChrome } : {}),
  },
  {
    name: `${kind} viewer: Chart Options`,
    open: async (page) => {
      await openViewer(page);
      await wakeToolbar(page);
      await page.getByRole('button', { name: /^Chart Options/ }).click();
      await expect(page.locator('[data-chart-options-frame]')).toBeVisible();
    },
    scope: (page) => page.locator('[data-chart-options-frame]'),
    expects: ['Key'],
  },
  {
    name: `${kind} viewer: Add to Setlist`,
    open: async (page) => {
      await openViewer(page);
      await wakeToolbar(page);
      await page.getByRole('button', { name: 'Add to Setlist', exact: true }).first().click();
      await expect(page.getByRole('dialog', { name: 'Add to Setlist' })).toBeVisible();
    },
    scope: (page) => page.getByRole('dialog', { name: 'Add to Setlist' }),
    expects: ['Add to Setlist'],
  },
  {
    name: `${kind} viewer: overflow menu`,
    // ⋯ is always present (Listen / Send feedback at minimum).
    ...(kind === 'BarStock' ? { viewport: { width: 390, height: 844 } } : {}),
    open: async (page) => {
      await openViewer(page);
      await wakeToolbar(page);
      await page.getByRole('button', { name: 'More options', exact: true }).click();
      await expect(page.locator('[data-overflow-menu] > div').last()).toBeVisible();
    },
    scope: (page) => page.locator('[data-overflow-menu]'),
    expects: ['Listen'],
  },
];

const SURFACES: Surface[] = [
  {
    name: '/',
    open: async (page) => {
      await page.goto('/');
      await expect(page.getByLabel('Search the catalog')).toBeVisible();
      await expect(page.getByText(LUSH_LIFE.title).first()).toBeVisible();
    },
    scope: (page) => page.locator('body'),
    expects: ['Lush Life', 'Forge Songs'],
  },
  {
    name: '/browse',
    open: async (page) => {
      await page.goto('/browse');
      await expect(page.getByRole('heading', { name: LUSH_LIFE.title })).toBeVisible();
    },
    scope: main,
    expects: ['Lush Life', WAYFARING_STRANGER_TITLE],
  },
  {
    name: '/setlists',
    open: async (page) => {
      await page.goto('/setlists');
      await expect(main(page).getByText(/setlist/i).first()).toBeVisible();
    },
    scope: main,
    // The empty state: the e2e seam gates the setlist list's Firestore read
    // off, so rows (and Home's Shared/Book badges) are out of reach here.
    expects: ['New', 'Import setlist', 'No setlists yet'],
  },
  {
    name: '/setlist/:id',
    open: async (page) => {
      await page.goto('/setlist/e2e-setlist-note');
      await expect(page.getByRole('heading', { name: 'Note Smoke' })).toBeVisible();
      await expect(main(page).getByText('Every Morning').first()).toBeVisible();
    },
    scope: main,
    expects: ['Note Smoke', 'Every Morning', 'All of Me Changes'],
  },
  {
    name: '/history',
    open: async (page) => {
      await page.goto('/history');
      await expect(page.getByText('78 bpm')).toBeVisible();
    },
    scope: main,
    expects: ['History', 'Lush Life', '78 bpm', '130 bpm', '(1 hidden)'],
  },
  {
    name: '/songforge',
    drafts: true,
    open: async (page) => {
      await page.goto('/songforge');
      await expect(page.getByText('Minor Draft')).toBeVisible();
    },
    scope: main,
    // No key or tempo chips: only a Firestore draft carries those fields, and
    // the e2e seam gates Firestore off (Drive drafts are seeded instead).
    expects: ['Song Forge', '(1)', 'Minor Draft', 'Published Song', 'Drive', 'In Catalog'],
  },
  {
    name: '/settings',
    open: async (page) => {
      await page.goto('/settings');
      await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    },
    scope: main,
    expects: ['Settings', 'Instrument', 'About'],
  },
  {
    // The Library and storage sheet, with every section on: the Drive seam
    // (drafts: true seeds it, which also connects Drive), the render switch
    // forced on for Library updates (which needs both the switch and Drive),
    // and Offline charts, which always shows. Nothing asks GitHub on load;
    // the route below only keeps a spec off the real API.
    name: '/settings: Library and storage',
    drafts: true,
    open: async (page) => {
      await page.route('https://api.github.com/**', (route) => route.fulfill({ status: 404, json: {} }));
      await page.addInitScript(() => localStorage.setItem('e2e-force-render-switch', 'on'));
      await page.goto('/settings');
      await page.getByRole('button', { name: 'Library and storage' }).click();
      await expect(page.getByRole('dialog', { name: 'Library and storage' })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Library updates' })).toBeVisible();
    },
    scope: (page) => page.getByRole('dialog', { name: 'Library and storage' }),
    expects: ['Library and storage', 'Google Drive connected', 'Library updates', 'Check now', 'Offline charts'],
  },
  {
    name: '/about',
    open: async (page) => {
      await page.goto('/about');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    },
    scope: (page) => page.locator('body'),
    expects: ['Lead sheets by Eric, an app by Nico', 'Who makes it', 'Copyright and fair use'],
  },
  {
    name: '/how-it-works',
    open: async (page) => {
      await page.goto('/how-it-works');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    },
    scope: (page) => page.locator('body'),
    expects: ['How MusicForge works', 'What you can do', 'Chart Options'],
  },
  {
    name: '/privacy',
    open: async (page) => {
      await page.goto('/privacy');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    },
    scope: (page) => page.locator('body'),
    expects: ['Terms and privacy', 'What we keep', 'Google Drive'],
  },
  {
    name: '/terms',
    open: async (page) => {
      await page.goto('/terms');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    },
    scope: (page) => page.locator('body'),
    expects: ['Terms and privacy', 'Your data is your data'],
  },
  {
    name: 'bad song URL',
    open: async (page) => {
      await page.goto('/song/not-a-real-song-at-all');
      await expect(page.getByTestId('song-not-found')).toBeVisible({ timeout: 20_000 });
    },
    scope: (page) => page.getByTestId('song-not-found'),
    expects: ['Song not found', 'Go to the catalog'],
  },
  ...viewerSurfaces('PDF', openPdfViewer, ['(1 page)']),
  // The BarStock toolbar is the shared pill (white at 72%, ember ink, no
  // title of its own): the only text it paints is the key chip's "Am", so the
  // sweep must sample "A" and "m". The title is the page head's.
  ...viewerSurfaces('BarStock', openBarstockViewer, [WAYFARING_STRANGER_TITLE, '(1 page)', 'A', 'm'], 'none'),
  {
    // A phone: the pill and Close at the top right, the title the page
    // head's (there is no title in the chrome), no count at this width.
    name: 'BarStock viewer at 390',
    viewport: { width: 390, height: 844 },
    open: async (page) => {
      await openBarstockViewer(page);
      await wakeToolbar(page);
    },
    scope: (page) => page.locator('body'),
    expects: [WAYFARING_STRANGER_TITLE, 'A', 'm'],
    underChrome: 'head',
  },
  {
    // The pair of the case above: the toolbar faded, every sheet text,
    // the title and the key/tempo line included, at AA.
    name: 'BarStock viewer at 390, toolbar hidden',
    viewport: { width: 390, height: 844 },
    open: (page) => withToolbarHidden(page, openBarstockViewer),
    scope: (page) => page.locator('body'),
    expects: [WAYFARING_STRANGER_TITLE, 'Key of Am', '♩ = 84', '4/4'],
  },
  {
    // A tablet in a setlist: the count "2/3" left of the pill, on the pill's
    // own surface in its ember ink. The pill's icons are not text; the test
    // after this list measures them.
    name: 'BarStock viewer in a setlist at 820×1180',
    viewport: { width: 820, height: 1180 },
    open: async (page) => {
      await openBarstockInSetlist(page);
      await wakeToolbar(page);
    },
    scope: (page) => page.locator('body'),
    expects: [EVERY_MORNING_TITLE, '2/3'],
    underChrome: 'none',
  },
  {
    // The other ground. At 834×1194 the portrait page leaves a 57px letterbox
    // above and below it; at 826×1110 (the prod smoke's window) the letterbox
    // is 20px, so the sheet is under the pill's midline (58px below the
    // body's top) in both; both sizes are swept.
    name: 'BarStock viewer, sheet under the chrome',
    viewport: { width: 826, height: 1110 },
    open: async (page) => {
      await openBarstockViewer(page);
      await wakeToolbar(page);
    },
    scope: (page) => page.locator('body'),
    expects: [WAYFARING_STRANGER_TITLE, '(1 page)', 'Forged on MusicForge'],
    underChrome: 'head',
  },
  {
    name: 'BarStock viewer, sheet under the chrome, toolbar hidden',
    viewport: { width: 826, height: 1110 },
    open: (page) => withToolbarHidden(page, openBarstockViewer),
    scope: (page) => page.locator('body'),
    expects: [WAYFARING_STRANGER_TITLE, 'Key of Am', '♩ = 84', '(1 page)'],
  },
  {
    // An in-between letterbox: at 834×1150 it is about 35px, so the sheet's
    // top edge cuts through the pill (24-92px). The pill and the count carry
    // one ink on their own white tint on every ground, so this case asserts
    // the labels are sampled and read at their midline.
    name: 'BarStock viewer, letterbox through the toolbar text',
    viewport: { width: 834, height: 1150 },
    open: async (page) => {
      await openBarstockViewer(page);
      await wakeToolbar(page);
    },
    scope: (page) => page.locator('body'),
    expects: [WAYFARING_STRANGER_TITLE, '2/4', 'A', 'm', '(1 page)'],
    underChrome: 'head',
  },
  {
    name: 'BarStock viewer, letterbox through the toolbar text, toolbar hidden',
    viewport: { width: 834, height: 1150 },
    open: (page) => withToolbarHidden(page, openBarstockViewer),
    scope: (page) => page.locator('body'),
    expects: [WAYFARING_STRANGER_TITLE, 'Key of Am', '♩ = 84', '(1 page)'],
  },
];

/**
 * The sampler's compositing, pinned on fixture pages (no app): the numbers each
 * case expects are worked out by hand with the same contrast.ts helpers.
 */
test.describe('sampler maths', () => {
  const { composite, contrastRatio } = contrast;
  const rgb = (r: number, g: number, b: number, a = 1) => ({ r, g, b, a });
  const WHITE = rgb(255, 255, 255);
  const BLACK = rgb(0, 0, 0);
  const GIF = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';

  async function judgeFixture(page: Page, body: string) {
    await page.setContent(`<body style="margin:0;background:#fff;font:16px sans-serif">${body}</body>`);
    const { samples, error } = await page.evaluate(sampleReadability, 'body');
    if (error) throw new Error(error);
    return Object.fromEntries(samples.map((s) => [s.text, judgeSample(s, contrast).ratio]));
  }

  test('a shared opacity group is applied once, and nested groups compose', async ({ page }) => {
    const ratios = await judgeFixture(page, `
      <div style="opacity:0.5"><span style="background:#808080;color:#000;padding:4px">Group text</span></div>
      <div style="opacity:0.5"><span style="background:#808080;padding:4px"><span style="opacity:0.5;color:#000">Nested text</span></span></div>
      <span aria-hidden="true" style="color:#777">Hidden from AT</span>`);
    const chip = rgb(128, 128, 128);
    // CSS: ink and chip paint inside the group, then the group mixes 50/50 with the white page.
    const group = (inside: { r: number; g: number; b: number; a: number }) => composite({ ...inside, a: 0.5 }, WHITE);
    expect(ratios['Group text']).toBeCloseTo(contrastRatio(group(BLACK), group(chip)), 3);
    const nestedInk = composite({ ...BLACK, a: 0.5 }, chip);
    expect(ratios['Nested text']).toBeCloseTo(contrastRatio(group(nestedInk), group(chip)), 3);
    // Painted aria-hidden text is still ink on a page.
    expect(ratios['Hidden from AT']).toBeCloseTo(contrastRatio(rgb(119, 119, 119), WHITE), 3);
  });

  test('a url() photo is pure white or pure black, under any gradient on the same image', async ({ page }) => {
    const ratios = await judgeFixture(page, `
      <div style="background-image:url(${GIF});padding:8px"><span style="color:#777">Bare photo</span></div>
      <div style="background-image:linear-gradient(rgba(31, 41, 55, 0.8), rgba(31, 41, 55, 0.8)), url(${GIF});padding:8px">
        <span style="color:#fff">Overlaid photo</span></div>`);
    const washed = await judgeFixture(page, `
      <div style="opacity:0.12;background-image:url(${GIF});position:fixed;inset:0"></div>
      <span style="color:#555;position:relative">Under a wash</span>`);
    const either = (ink: { r: number; g: number; b: number; a: number }, grounds: Array<{ r: number; g: number; b: number; a: number }>) =>
      Math.min(...grounds.map((ground) => contrastRatio(ink, ground)));
    expect(ratios['Bare photo']).toBeCloseTo(either(rgb(119, 119, 119), [WHITE, BLACK]), 3);
    // The SignIn case: the overlay over a white photo is the worst ground for light ink.
    const overlay = rgb(31, 41, 55, 0.8);
    expect(ratios['Overlaid photo']).toBeCloseTo(either(WHITE, [composite(overlay, WHITE), composite(overlay, BLACK)]), 3);
    // A 12% photo wash (App.tsx's route backgrounds): white or black at 12% over the page.
    const wash = [WHITE, BLACK].map((photo) => composite({ ...photo, a: 0.12 }, WHITE));
    expect(washed['Under a wash']).toBeCloseTo(either(rgb(85, 85, 85), wash), 3);
  });
});

/**
 * The BarStock pill's icons are not text, so the sampler skips them: measured
 * here against what is really under each one (the button's own fill, the
 * pill's white at 72%, the first painted ground beneath), as non-text
 * contrast (WCAG 1.4.11, 3:1). The count is text on the pill's own surface
 * (white at 72%), 19px bold, so large text: AA is 3:1 for it.
 * Both grounds: at 826×1110 the letterbox is 20px, so the sheet is under the
 * pill's midline; at 820×1400 the letterbox is taller than the pill, so the
 * studio ground is. 820×1180, the iPad the brief names, has a letterbox just
 * over the 58px midline: the studio ground there too.
 */
for (const appearance of ['light', 'dark'] as const) {
  const mode = appearance === 'light' ? 'Paper' : 'Studio';
  for (const [viewport, ground] of [
    [{ width: 826, height: 1110 }, 'sheet'],
    [{ width: 820, height: 1180 }, 'studio ground'],
    [{ width: 820, height: 1400 }, 'studio ground'],
  ] as const) {
    test(`BarStock pill icons and the count over the ${ground} (${viewport.width}×${viewport.height}, in a setlist) under ${mode}`, async ({ page }, info) => {
      await page.setViewportSize(viewport);
      await installMocks(page, appearance);
      await openBarstockInSetlist(page);
      await wakeToolbar(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', appearance);
      await settle(page);
      const measured = await page.getByTestId('barstock-toolbar').evaluate((bar) => {
        const pill = bar.querySelector('[data-testid="barstock-toolbar-pill"]') as HTMLElement;
        const painted = (el: Element) => !['rgba(0, 0, 0, 0)', 'transparent'].includes(getComputedStyle(el).backgroundColor);
        const groundAt = (x: number, y: number) => {
          const under = document.elementsFromPoint(x, y).find((el) => !bar.contains(el) && painted(el));
          return {
            color: under ? getComputedStyle(under).backgroundColor : 'none',
            is: under ? (under.classList.contains('sb-sheet') ? 'sheet' : `${under.tagName.toLowerCase()}[${under.getAttribute('data-testid') ?? ''}]`) : 'none',
          };
        };
        const icons = [...pill.querySelectorAll('button')].filter((b) => !b.closest('[data-overflow-menu] > div')).map((button) => {
          const svg = button.querySelector('svg');
          const r = (svg ?? button).getBoundingClientRect();
          return {
            name: button.getAttribute('aria-label') ?? '',
            hasIcon: !!svg,
            ink: svg ? getComputedStyle(svg).color : getComputedStyle(button).color,
            fill: getComputedStyle(button).backgroundColor,
            ground: groundAt(r.left + r.width / 2, r.top + r.height / 2),
          };
        });
        const countEl = bar.querySelector('[data-testid="barstock-toolbar-count"]') as HTMLElement | null;
        const cr = countEl?.getBoundingClientRect();
        return {
          pill: getComputedStyle(pill).backgroundColor,
          icons,
          count: countEl && cr ? {
            text: countEl.textContent,
            ink: getComputedStyle(countEl).color,
            fill: getComputedStyle(countEl).backgroundColor,
            fontSize: parseFloat(getComputedStyle(countEl).fontSize),
            fontWeight: Number(getComputedStyle(countEl).fontWeight) || 400,
            ground: groundAt(cr.left + cr.width / 2, cr.top + cr.height / 2),
          } : null,
        };
      });
      const { composite, contrastRatio, parseColor } = contrast;
      const lines: string[] = [];
      const failures: string[] = [];
      const iconsWithSvg = measured.icons.filter((i) => i.hasIcon);
      expect(iconsWithSvg.map((i) => i.name)).toEqual(expect.arrayContaining(['Metronome', 'Print', 'More options']));
      for (const icon of iconsWithSvg) {
        expect(icon.ground.is, `${icon.name}: ground under the icon`).toBe(ground === 'sheet' ? 'sheet' : 'div[barstock-viewer-root]');
        const surface = composite(parseColor(icon.fill)!, composite(parseColor(measured.pill)!, parseColor(icon.ground.color)!));
        const ratio = contrastRatio(parseColor(icon.ink)!, surface);
        lines.push(`${icon.name}: ${ratio.toFixed(2)}:1 (ink ${icon.ink} on ${icon.ground.is})`);
        if (ratio < 3) failures.push(lines[lines.length - 1]);
      }
      expect(measured.count, 'the count is drawn at 820').not.toBeNull();
      const count = measured.count!;
      expect(count.text).toBe('2/3');
      // The count is on its own surface, the pill's white at 72%, over the ground.
      expect(parseColor(count.fill)!.a, 'the count has the pill\'s surface').toBeCloseTo(0.72, 2);
      const countRatio = contrastRatio(parseColor(count.ink)!, composite(parseColor(count.fill)!, parseColor(count.ground.color)!));
      // 19px bold is large text (WCAG: 18.66px bold), so its floor is 3:1.
      const large = count.fontSize >= 24 || (count.fontSize >= 18.66 && count.fontWeight >= 700);
      expect(large, `the count is large text (${count.fontSize}px, ${count.fontWeight})`).toBe(true);
      lines.push(`count "${count.text}": ${countRatio.toFixed(2)}:1 (ink ${count.ink} on ${count.ground.is})`);
      if (countRatio < (large ? 3 : 4.5)) failures.push(lines[lines.length - 1]);
      console.log(`[pill ${ground} ${mode}] ${lines.join('; ')}`);
      info.annotations.push({ type: 'ratios', description: lines.join('; ') });
      expect(failures).toEqual([]);
    });
  }
}

for (const appearance of ['light', 'dark'] as const) {
  const mode = appearance === 'light' ? 'Paper' : 'Studio';
  for (const surface of SURFACES) {
    test(`${surface.name} reads at AA under ${mode}`, async ({ page }, info) => {
      await page.setViewportSize(surface.viewport ?? VIEWPORT);
      await installMocks(page, appearance);
      if (surface.drafts) await seedDrafts(page);
      await surface.open(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', appearance);
      await settle(page);

      // A surface that exempts text under the chrome is only meaningful with
      // the toolbar showing: one that auto-hid before sampling fails here, for
      // that reason, not later as a missing exemption.
      if (surface.underChrome) {
        await expect(page.locator('[data-viewer-toolbar]'), 'the toolbar shows while the sheet is sampled').toHaveClass(/\bopacity-100\b/);
      }
      const { samples, error } = await surface.scope(page).evaluate(sampleReadability);
      if (error) throw new Error(error);

      // Translucent chrome over the chart is ruled (docs/decisions.md
      // 2026-09-18, 2026-12-07, 2026-12-08 round 2): the pill's white tint
      // washes the sheet text under it while the toolbar shows. Only that
      // sheet text, found from the live boxes, is exempt here; the paired
      // toolbar-hidden surface at the same viewport holds it to AA.
      let exempt = new Set<number>();
      if (surface.underChrome) {
        await expect(page.locator('[data-viewer-toolbar]')).toHaveClass(/\bopacity-100\b/);
        const under = await page.evaluate(sheetTextUnderChrome);
        const overlap = (a: SheetTextUnderChrome['box'], b: SheetTextUnderChrome['box']) =>
          a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        // Only the page head (title, key/tempo line) may be exempted. Other
        // sheet text under the chrome is pinned below ('head' surfaces).
        const headUnder = under.filter((n) => n.inHead);
        exempt = new Set(samples.flatMap((s, i) =>
          headUnder.some((n) => n.text === s.text && n.where === s.where && overlap(n.box, s.box)) ? [i] : []));
        const listed = under.map((n) => `${JSON.stringify(n.text)} in ${n.where}${n.inHead ? '' : ' (not the page head: judged)'}`);
        info.annotations.push({ type: 'sheet text under the pill or Close', description: listed.join('; ') || 'none' });
        console.log(`[under chrome] ${surface.name} (${mode}): ${listed.join('; ') || 'none'}`);
        if (surface.underChrome === 'none') {
          expect(listed, `${surface.name}: no sheet text lies under the pill or Close`).toEqual([]);
        } else {
          expect(exempt.size, `${surface.name}: the page head lies under the pill or Close (measured)`).toBeGreaterThan(0);
          // Outside the page head only a section label may meet the chrome.
          // The sampler judges a text at its line's centre and skips it under
          // the opaque Close, so a chord row or lyric partly under the pill
          // could slip past it: any such box fails here outright.
          const SECTION_LABEL = /^div\.sb-slug\b/;
          const notHead = under.filter((n) => !n.inHead);
          const box = (b: SheetTextUnderChrome['box']) => `[${Math.round(b.left)},${Math.round(b.top)} – ${Math.round(b.right)},${Math.round(b.bottom)}]`;
          expect(
            notHead.filter((n) => !SECTION_LABEL.test(n.where)).map((n) => `${JSON.stringify(n.text)} in ${n.where} at ${box(n.box)}`),
            `${surface.name}: no chord row, lyric or other sheet text meets the pill or Close`,
          ).toEqual([]);
          // And each section label there is judged (it is not exempt).
          expect(
            notHead.filter((n) => !samples.some((s) => s.text === n.text && s.where === n.where && overlap(n.box, s.box)))
              .map((n) => `${JSON.stringify(n.text)} in ${n.where} at ${box(n.box)}`),
            `${surface.name}: every section label under the chrome is sampled and judged`,
          ).toEqual([]);
        }
      }

      const results = samples.map((sample) => judgeSample(sample, contrast));
      // What was measured, for the report and for whoever fixes a failure.
      writeFileSync(info.outputPath('samples.json'), JSON.stringify(results.map((r, i) =>
        ({ ...r, ...(exempt.has(i) ? { exemptUnderChrome: true } : {}), layers: samples[i].layers, overlays: samples[i].overlays })), null, 1));
      await page.screenshot({ path: info.outputPath('surface.png') });
      expect(results.map((r) => r.text)).toEqual(expect.arrayContaining(surface.expects));
      expect(results.length).toBeGreaterThanOrEqual(3);
      if (exempt.size) {
        const shown = [...exempt].map((i) => `${JSON.stringify(results[i].text)} ${floor2(results[i].ratio).toFixed(2)}:1`);
        console.log(`[exempt] ${surface.name} (${mode}): ${shown.join('; ')}`);
      }

      const failures = results.filter((r, i) => !exempt.has(i) && r.ratio < r.floor).map((r) =>
        `${JSON.stringify(r.text)} ${floor2(r.ratio).toFixed(2)}:1 (needs ${r.floor}): ink ${r.ink} on ${r.under}, text in ${r.where}`);
      expect([...new Set(failures)], `texts under AA on ${surface.name} (${mode})`).toEqual([]);
    });
  }
}
