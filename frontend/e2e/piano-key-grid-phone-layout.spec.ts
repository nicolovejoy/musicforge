import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * #396: phone-width layout for the Chart Options piano key picker, plus the
 * stale-key capsule-guard regression the same final review turned up.
 *
 * PianoKeyGrid.test.tsx (happy-dom, no layout) pins the CSS grid-column
 * math that keeps black keys structurally centred on their boundary, and
 * that gridTemplateColumns always reads minmax(0, 1fr) (never bare 1fr,
 * which resolves to minmax(auto, 1fr) and lets a column's min-content force
 * it wider than its share of the track). Neither catches actual overflow at
 * a real width, because happy-dom does no layout — this spec measures real
 * getBoundingClientRect() geometry in a real browser, at the two viewports
 * that matter: 390px (the phone-width failure Nico reported) and 1024px
 * (iPad, must not regress).
 *
 * The geometry tests use a dedicated e2e-only harness route
 * (src/e2e/PianoKeyGridHarness.tsx) instead of the real ChartOptionsModal,
 * so no catalog/song/API mocks are needed. The harness's wrapper matches
 * the real ChartOptionsModal panel's full horizontal width chain (border,
 * max-h/overflow-y-auto included), not just its padding — see the
 * harness's own doc comment. The capsule-guard regression test (bottom
 * describe block) DOES need the real modal, since the bug is in
 * PDFViewer's onUpdateRenditionWithCapsule wiring, not in PianoKeyGrid.
 *
 * Per viewport, three tests run: the ambitus grid's containment check
 * (the reported failure, worst case — one SVG per key), the ambitus grid's
 * black-key centering check, and a lighter containment-only check against
 * the plain grid (no ambitus, no clef glyph) — exactly the shape
 * BarstockViewer's key picker renders, so that inheritance claim has real
 * coverage rather than resting on the ambitus grid alone.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(__dirname, 'fixtures', 'mock.pdf');

test.describe('piano key grid — phone-width layout (#396)', () => {
  const viewports = [
    { width: 390, height: 844, label: '390px phone' },
    { width: 1024, height: 768, label: '1024px iPad' },
  ];

  for (const viewport of viewports) {
    test.describe(viewport.label, () => {
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto('/e2e/piano-key-grid');
      });

      test('no key or ambitus staff overflows its own column', async ({ page }) => {
        const grid = page.locator('[data-testid="ambitus-grid"] > div.grid');
        const gridBox = await grid.boundingBox();
        expect(gridBox).not.toBeNull();

        const keys = grid.locator('button');
        expect(await keys.count()).toBe(12); // 7 white + 5 black

        for (let i = 0; i < 12; i++) {
          const key = keys.nth(i);
          const keyBox = await key.boundingBox();
          expect(keyBox).not.toBeNull();
          // The key itself must not spill past the grid container's edges —
          // this is the min-content overflow #396 reports for the grid
          // track itself.
          expect(keyBox!.x).toBeGreaterThanOrEqual(gridBox!.x - 0.5);
          expect(keyBox!.x + keyBox!.width).toBeLessThanOrEqual(gridBox!.x + gridBox!.width + 0.5);

          // Every key here has an ambitus, so it has exactly one SVG. The
          // SVG must not spill past ITS OWN parent button — this is the
          // specific bug the issue reports (AmbitusView's old fixed 52px
          // width vs. a ~31-34px shrunk column).
          const svg = key.locator('svg');
          expect(await svg.count()).toBe(1);
          const svgBox = await svg.boundingBox();
          expect(svgBox).not.toBeNull();
          expect(svgBox!.x).toBeGreaterThanOrEqual(keyBox!.x - 0.5);
          expect(svgBox!.x + svgBox!.width).toBeLessThanOrEqual(keyBox!.x + keyBox!.width + 0.5);
        }
      });

      test('plain grid (no ambitus, barstock\'s shape): no key overflows its own column', async ({ page }) => {
        // BarstockViewer's key picker (BarstockViewer.tsx:144-148) renders
        // PianoKeyGrid with only blackKeys/whiteKeys/onSelect — no ambitus,
        // no clef glyph. That's exactly this harness's plain-grid variant.
        // The design doc claims barstock "inherits this fix with no
        // separate change"; this test is what actually backs that claim,
        // rather than leaving the plain grid asserted on nowhere (#396
        // final review, finding 2). No SVG assertion here — there are no
        // ambitus staffs in this variant, so that isn't the failure mode to
        // pin; the containment check is what carries over from the ambitus
        // grid's fix.
        const grid = page.locator('[data-testid="plain-grid"] > div.grid');
        const gridBox = await grid.boundingBox();
        expect(gridBox).not.toBeNull();

        const keys = grid.locator('button');
        expect(await keys.count()).toBe(12); // 7 white + 5 black
        expect(await grid.locator('svg').count()).toBe(0);

        for (let i = 0; i < 12; i++) {
          const key = keys.nth(i);
          const keyBox = await key.boundingBox();
          expect(keyBox).not.toBeNull();
          expect(keyBox!.x).toBeGreaterThanOrEqual(gridBox!.x - 0.5);
          expect(keyBox!.x + keyBox!.width).toBeLessThanOrEqual(gridBox!.x + gridBox!.width + 0.5);
        }
      });

      test('black keys stay centred on the white-key boundary', async ({ page }) => {
        const grid = page.locator('[data-testid="ambitus-grid"] > div.grid');
        const c = await grid.getByRole('button', { name: 'C', exact: true }).boundingBox();
        const d = await grid.getByRole('button', { name: 'D', exact: true }).boundingBox();
        const dFlat = await grid.getByRole('button', { name: 'D♭', exact: true }).boundingBox();
        expect(c).not.toBeNull();
        expect(d).not.toBeNull();
        expect(dFlat).not.toBeNull();

        // D♭'s horizontal centre must land within 2px of the boundary
        // between C's right edge and D's left edge (they're adjacent, so
        // that boundary is a single point up to grid rounding).
        const boundary = (c!.x + c!.width + d!.x) / 2;
        const dFlatCenter = dFlat!.x + dFlat!.width / 2;
        expect(Math.abs(dFlatCenter - boundary)).toBeLessThanOrEqual(2);
      });
    });
  }
});

test.describe('stale-key capsule guard regression (#396)', () => {
  // #660: in landscape at ≥1000px Chart Options docks and a key tap keeps it
  // open; this case reads the centred modal's close, so it runs portrait.
  test.use({ viewport: { width: 900, height: 1100 } });

  const LUSH_LIFE = {
    title: 'Lush Life',
    default_key: 'af',
    format: 'standard',
    available_params: [],
    available_options: { toggles: [], choices: {} },
    has_lyrics: false,
    composer: 'Billy Strayhorn',
  };

  // Longer than every assertion deadline in the test below, and than the
  // capsule's stay (it holds until the drawing lands) — a never-resolving Promise in
  // a route handler risked hanging Playwright's context teardown, so this
  // uses the same finite-stall pattern as chart-options-inflight-close.spec.ts
  // instead of the brief's `await new Promise(() => {})`. The test's only
  // requirement is that metadata.key has not updated by the time we assert,
  // which a 20s stall satisfies just as well as "never".
  const GENERATE_STALL_MS = 20000;

  async function installMocks(page: Page) {
    await page.route('**/api/v2/catalog**', (route) =>
      route.fulfill({ json: { songs: [LUSH_LIFE], total: 1 } })
    );
    await page.route('**/api/v2/songs?**', (route) =>
      route.fulfill({ json: { songs: [LUSH_LIFE], total: 1, limit: 50, offset: 0 } })
    );
    let firstGenerate = true;
    await page.route('**/api/v2/generate', async (route) => {
      if (firstGenerate) {
        // Initial song-open generate returns fast so the viewer comes up.
        firstGenerate = false;
        await route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } });
        return;
      }
      // Every generate from a key pick below stalls well past this test's
      // assertions — metadata.key stays frozen at 'af' (Lush Life's default
      // key) for the rest of the test, reproducing "before it lands" from
      // the #396 spec's worked example without a race against a timer.
      await new Promise((r) => setTimeout(r, GENERATE_STALL_MS));
      await route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } });
    });
    await page.route('**/e2e-mock.pdf', (route) =>
      route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' })
    );
  }

  test('a re-pick of the ORIGINAL key, while a different pick is still generating, still shows a capsule', async ({ page }) => {
    await installMocks(page);
    await page.goto('/browse');
    await page.getByRole('heading', { name: 'Lush Life' }).click();
    await expect(page).toHaveURL(/\/song\/lush-life$/);
    await page.getByRole('button', { name: 'Chart Options' }).click();
    const modal = page.locator('div.fixed.inset-0.bg-black\\/80');
    await expect(modal).toBeVisible();

    // Pick C. Applies-and-closes immediately (#302); the generation for 'c'
    // never resolves in time, so metadata.key stays 'af' from here on.
    await modal.getByRole('button', { name: 'C', exact: true }).click();
    await expect(modal).not.toBeVisible();
    const capsule = page.getByTestId('key-change-capsule');
    await expect(capsule).toHaveText('Changing key to C');
    // The capsule stays until the drawing is in, and that generate is held:
    // past the one-second floor the words are still there.
    await page.waitForTimeout(1500);
    await expect(capsule).toHaveText('Changing key to C');

    // Reopen and pick A♭ again — Lush Life's ORIGINAL key, and the value
    // metadata.key has been stuck on this whole time (the 'c' generate
    // hasn't landed). Before #396, comparing against metadata.key read this
    // as a no-op (sameKey('af', 'af')) and showed nothing. The fix compares
    // against lastAppliedKeyRef (last set to 'c' above), so this correctly
    // reads as a real change and shows a second capsule.
    await page.getByRole('button', { name: 'Chart Options' }).click();
    await expect(modal).toBeVisible();
    await modal.getByRole('button', { name: 'A♭', exact: true }).click();
    await expect(modal).not.toBeVisible();
    await expect(capsule).toHaveText('Changing key to A♭');
  });
});
