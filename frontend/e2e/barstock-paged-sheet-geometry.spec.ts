import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  EVERY_MORNING_SONG,
  EVERY_MORNING_TITLE,
  MONDAY_SONG,
  MONDAY_TITLE,
  routeCatalog,
} from './fixtures/barstockSongs';

/**
 * The songbook sheet's rendered geometry, on the paged BarStock viewer (#781).
 *
 * These six cases pinned the sheet through the Compact songbook print layout
 * until #772 removed that layout. The sheet itself stays: it is the paged
 * viewer's page (`songbookLayout.tsx`, drawn by `BarstockPagedBody.tsx`), so
 * the cases now measure `.sbv-page .sb-*` boxes on screen. `songbookLayout.test.tsx`
 * runs under happy-dom, which lays nothing out, so only a browser can see
 * these positions.
 *
 * The page is drawn true size and scaled to the screen by a transform
 * (`--sbv-scale`), so bounding boxes are in scaled pixels. The thresholds are
 * either ratios or a few pixels against gaps that are many times larger.
 *
 * Hermetic: `vite --mode e2e`, catalog mocked through `routeCatalog`.
 */

type Size = { width: number; height: number };
const PORTRAIT: Size = { width: 768, height: 1024 };
const IPAD_LANDSCAPE: Size = { width: 1024, height: 768 };
/** A wide desktop window, where a `cqw` that wrongly resolved against the
 *  viewport (1600px) instead of the 816px page would be twice too large. */
const WIDE: Size = { width: 1600, height: 1000 };

/** Opens `title` in the paged viewer, by default at an iPad portrait size. */
async function openSong(page: Page, title: string, size: Size = PORTRAIT, opts: { profile?: object } = {}) {
  if (opts.profile) await page.addInitScript(p => localStorage.setItem('e2e-profile-overrides', JSON.stringify(p)), opts.profile);
  // The viewer scales from the device's short side; pin the screen to the
  // window (Playwright resets `screen` to the viewport on every resize).
  await page.addInitScript((sz) => {
    Object.defineProperty(Screen.prototype, 'width', { get: () => sz.width, configurable: true });
    Object.defineProperty(Screen.prototype, 'height', { get: () => sz.height, configurable: true });
  }, size);
  await routeCatalog(page, [EVERY_MORNING_SONG, MONDAY_SONG]);
  await page.setViewportSize(size);
  await page.goto('/browse');
  const card = page.getByRole('heading', { name: title });
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.locator('.sbv-page').first()).toBeVisible();
  await expect(page.getByTestId('barstock-page-indicator')).toBeVisible();
}

const indicator = (page: Page) => page.getByTestId('barstock-page-indicator');

async function pageCount(page: Page): Promise<number> {
  const text = (await indicator(page).textContent()) ?? '';
  if (/\(1 page\)/.test(text)) return 1;
  const m = text.match(/\(page \d+ of (\d+)\)/);
  if (!m) throw new Error(`Unrecognised page indicator: "${text}"`);
  return Number(m[1]);
}

/** The viewer draws one page at a time: turn pages until `target` is on it. */
async function turnTo(page: Page, target: Locator) {
  const n = await pageCount(page);
  for (let p = 1; p <= n; p++) {
    if ((await target.count()) > 0) return;
    if (p < n) {
      await page.keyboard.press('ArrowRight');
      await expect(indicator(page)).toHaveText(`(page ${p + 1} of ${n})`);
    }
  }
  await expect(target.first(), 'not on any page').toBeVisible();
}

const sheet = (page: Page) => page.locator('.sbv-page');

test.describe('Songbook sheet geometry on the paged viewer (#258, #316, #781)', () => {
  test.use({ hasTouch: true });

  // Nico's 2026-08-16 prod smoke on "Monday Comes too Early" reported two
  // position-level defects in its Interlude: a chord-only row drifting right
  // of the column's left edge (defect A) and a beat-offset caret ("^. words")
  // drawn flush under its chord instead of pushed right (defect B).

  test('a chord-only interlude row is left-flush, not centred in the column (#258 defect A)', async ({ page }) => {
    await openSong(page, MONDAY_TITLE);
    const row = sheet(page).locator('.sb-interlude-row').first();
    await turnTo(page, sheet(page).locator('.sb-interlude-row'));
    await expect(row).toBeVisible();
    // Every .sb-line sits flush at its own block's left edge; the interlude
    // row must too, and its first chord carries no phantom left margin.
    // Comparing the row's own box to its first cell's needs no knowledge of
    // which column either landed in.
    const rowBox = (await row.boundingBox())!;
    const firstCellBox = (await row.locator('.sb-cell').first().boundingBox())!;
    const firstChordBox = (await row.locator('.sb-chord-static').first().boundingBox())!;
    expect(firstCellBox.x).toBeLessThan(rowBox.x + 3);
    expect(firstChordBox.x).toBeLessThan(rowBox.x + 3);
  });

  test('a beat-offset caret pushes its lyric right of the chord (#258 defect B)', async ({ page }) => {
    await openSong(page, MONDAY_TITLE);
    // "^... Where did my ^purpose ^go?" carries a three-dot offset; the
    // player pads that lyric right of its chord (beatPadding), and so must
    // the sheet (songbookBeatOffsetEm).
    const offsetCell = sheet(page).locator('.sb-cell', { has: page.getByText('Where did my', { exact: true }) }).first();
    await turnTo(page, sheet(page).locator('.sb-cell', { has: page.getByText('Where did my', { exact: true }) }));
    const offsetChord = (await offsetCell.locator('.sb-chord').boundingBox())!;
    const offsetLyric = (await offsetCell.locator('.sb-lyric').boundingBox())!;

    // Control: the Intro's "Monday comes too" has no offset, so its lyric
    // stays flush under its chord. It is on page 1.
    await page.keyboard.press('Home');
    const plainCell = sheet(page).locator('.sb-cell', { has: page.getByText('Monday comes too', { exact: true }) }).first();
    await turnTo(page, sheet(page).locator('.sb-cell', { has: page.getByText('Monday comes too', { exact: true }) }));
    const plainChord = (await plainCell.locator('.sb-chord').boundingBox())!;
    const plainLyric = (await plainCell.locator('.sb-lyric').boundingBox())!;

    expect(Math.abs(plainLyric.x - plainChord.x)).toBeLessThan(3);
    expect(offsetLyric.x - offsetChord.x).toBeGreaterThan(5);
  });

  test('a chord-only cell inside a lyric line stays on the chord line and clear of the next lyric (#316)', async ({ page }) => {
    await openSong(page, MONDAY_TITLE);
    // Interlude, verbatim: "^ ^to yourself". The first bar's chord has no
    // lyric at all. Collapsed, its cell dropped the chord to the lyric
    // baseline, jammed into "to yourself".
    const rows = sheet(page).locator('.sb-line', { has: page.getByText('to yourself', { exact: true }) });
    await turnTo(page, rows);
    const row = rows.first();
    const chordOnly = (await row.locator('.sb-cell').nth(0).locator('.sb-chord').boundingBox())!;
    const nextChord = (await row.locator('.sb-cell').nth(1).locator('.sb-chord').boundingBox())!;
    const nextLyric = (await row.locator('.sb-cell').nth(1).locator('.sb-lyric').boundingBox())!;
    await expect(row.locator('.sb-cell').nth(0)).toHaveClass(/sb-cell-chord-only/);
    // Same chord line, and the lyric starts right of the chord-only glyph.
    expect(Math.abs(chordOnly.y - nextChord.y)).toBeLessThan(3);
    expect(nextLyric.x).toBeGreaterThan(chordOnly.x + chordOnly.width - 1);
  });

  test('a continuation page opens with a section slug, top-aligned under the header (#258 round 3)', async ({ page }) => {
    // Since #864 Monday fits one iPad portrait page at the default size; one
    // text step up it spills again.
    await openSong(page, MONDAY_TITLE, PORTRAIT, { profile: { barstockDefaults: { pageTextStep: 1 } } });
    const n = await pageCount(page);
    expect(n).toBeGreaterThanOrEqual(2);
    for (let p = 2; p <= n; p++) {
      await page.keyboard.press('ArrowRight');
      await expect(indicator(page)).toHaveText(`(page ${p} of ${n})`);
      // Pagination breaks at a section boundary, so the page opens on a slug.
      await expect(sheet(page).locator('.sb-columns [data-block]').first(), `page ${p}`).toHaveClass(/sb-slug/);
      // A sparse continuation page top-aligns rather than floating mid-sheet.
      const stage = sheet(page).locator('.sb-stage');
      await expect(stage).toHaveClass(/sb-stage-continuation/);
      const stageBox = (await stage.boundingBox())!;
      const columnsBox = (await sheet(page).locator('.sb-columns').boundingBox())!;
      expect(columnsBox.y - stageBox.y, `page ${p}`).toBeLessThanOrEqual(stageBox.height * 0.1);
    }
  });

  // #864: pages pack column by column with no safety margin, so Monday at the
  // default size fills about 94% of an iPad portrait page. The viewer's stage
  // is centred and clipped (#258): an over-full page would clip at both edges
  // and run toward the header. One page on the Mac's and the iPad's fonts
  // (Futura); on every platform, every block of every page inside the stage.
  for (const [label, size] of [['iPad portrait', PORTRAIT], ['iPad landscape', IPAD_LANDSCAPE]] as const) {
    test(`Monday at the default size: every block inside the stage (#864), ${label}`, async ({ page }) => {
      await openSong(page, MONDAY_TITLE, size);
      const n = await pageCount(page);
      if (process.platform === 'darwin') expect(n, 'Monday\'s page count').toBe(1);
      for (let p = 1; p <= n; p++) {
        if (p > 1) {
          await page.keyboard.press('ArrowRight');
          await expect(indicator(page)).toHaveText(`(page ${p} of ${n})`);
        }
        const stage = (await sheet(page).locator('.sb-stage').boundingBox())!;
        const blocks = await sheet(page).locator('.sb-columns [data-block]').evaluateAll((els) =>
          els.map((el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; }));
        expect(blocks.length, `page ${p} has content`).toBeGreaterThan(0);
        const outside = blocks.filter((b) =>
          b.left < stage.x - 1 || b.right > stage.x + stage.width + 1 || b.top < stage.y - 1 || b.bottom > stage.y + stage.height + 1);
        expect(outside, `page ${p} of ${n}: blocks outside the stage`).toEqual([]);
      }
    });
  }

  for (const [label, size] of [['iPad portrait', PORTRAIT], ['wide window', WIDE]] as const) {
    test(`a real-length song fills most of its page, not the smallest type step (#258), ${label}`, async ({ page }) => {
      await openSong(page, EVERY_MORNING_TITLE, size);
      // The pre-fix bug: the hidden measuring containers had no query
      // container, so their cqw sizes resolved against the viewport,
      // over-measured every row and forced the smallest type step onto a
      // near-empty page. Only a viewport far from the 816px page shows it,
      // hence the wide window. 0.55 leaves room for font differences between
      // the Mac and the CI runner (see the print spec's history).
      const columnsBox = (await sheet(page).locator('.sb-columns').boundingBox())!;
      const stageBox = (await sheet(page).locator('.sb-stage').boundingBox())!;
      const ratio = columnsBox.height / stageBox.height;
      test.info().annotations.push({ type: 'fill', description: ratio.toFixed(3) });
      expect(ratio).toBeGreaterThanOrEqual(0.55);
    });
  }

  // #710 ruling 1: the metronome's floating control is 40px tall (the key
  // chip's size) and sits 16px from the bottom and right edges in landscape
  // (#823 keeps that), which in the paged viewer is the band the page
  // reserves at its foot (PAGE_INDICATOR_BAND_PX, 40px plus 12px bottom plus
  // 4px clearance): it must clear the footer and every row. On a landscape
  // viewport at least 1000px wide it is larger (56px) and 32px in from the
  // corner, and the band follows it (`pagedBandPx`, 32 + 56 + 4). Measured at
  // Nico's 1192×774 window (large) and at 960×700 (regular, landscape).
  for (const [label, size, control] of [
    ['regular, 960×700', { width: 960, height: 700 }, { height: 40, inset: 16 }],
    ['large, 1192×774', { width: 1192, height: 774 }, { height: 56, inset: 32 }],
  ] as const) {
    test(`the metronome floating control is ${control.height}px tall, ${control.inset}px in, and clears the footer and every row, ${label} (#710)`, async ({ page }) => {
      await openSong(page, EVERY_MORNING_TITLE, size, { profile: { metronomeAutoStart: true } });
      // Space starts the metronome (auto-start, tempo known): a session, no panel.
      await page.keyboard.press(' ');
      const wrapper = page.getByTestId('metronome-floating-control-anchor');
      const controlEl = wrapper.locator('[data-metronome-floating-control]');
      await expect(controlEl).toBeVisible();
      await expect(controlEl.getByRole('slider', { name: /^Tempo 60 BPM/ })).toBeVisible();

      const box = (await controlEl.boundingBox())!;
      test.info().annotations.push({ type: 'control', description: `${Math.round(box.width)}×${Math.round(box.height)} at y=${Math.round(box.y)}` });
      expect(Math.round(box.height)).toBe(control.height);
      // `inset` above the viewport's bottom edge and from its right edge
      // (#823 moves the right one in further only in portrait).
      expect(Math.round(size.height - (box.y + box.height))).toBe(control.inset);
      expect(Math.round(size.width - (box.x + box.width))).toBe(control.inset);

      // Inside the band: the footer and every row end above the control.
      const footer = (await sheet(page).locator('.sb-foot').boundingBox())!;
      expect(footer.y + footer.height, 'footer above the control').toBeLessThanOrEqual(box.y + 0.5);
      const rows = sheet(page).locator('.sb-line[data-measure-start]');
      const count = await rows.count();
      expect(count).toBeGreaterThan(0);
      for (let i = 0; i < count; i++) {
        const r = (await rows.nth(i).boundingBox())!;
        expect(r.y + r.height, `row ${i} above the control`).toBeLessThanOrEqual(box.y + 0.5);
      }
      // At this size the page fills the body, so the control floats over the
      // sheet (ruling 2 reads the ground from this: the dark floating ink).
      const pageBox = (await page.locator('.sbv-page-wrap').boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(pageBox.y);
      expect(box.y + box.height).toBeLessThanOrEqual(pageBox.y + pageBox.height + 0.5);
      await expect(controlEl).toHaveClass(/viewer-floating-ink/);
    });
  }

  // #710 review: on a current iPad in portrait (here iPad Pro 11, standalone)
  // the letter page is shorter than the body and the control's band is the
  // letterbox under it, the viewer's dark ground: the control takes the light
  // floating ink there, decided from the letterbox, not a per-host constant.
  // #823: and it sits half an inch further in from the right edge (64px, not
  // 16), so the options caret is not flush with the screen edge.
  test('on a portrait iPad the control floats in the letterbox under the page, takes the light ink and clears the right edge (#710, #823)', async ({ page }) => {
    await openSong(page, EVERY_MORNING_TITLE, { width: 834, height: 1194 }, { profile: { metronomeAutoStart: true } });
    await page.keyboard.press(' ');
    const control = page.getByTestId('metronome-floating-control-anchor').locator('[data-metronome-floating-control]');
    await expect(control).toBeVisible();
    const box = (await control.boundingBox())!;
    const rightInset = 834 - (box.x + box.width);
    test.info().annotations.push({ type: 'right inset', description: `${Math.round(rightInset)}px` });
    expect(rightInset, 'at least 48px in from the right edge').toBeGreaterThanOrEqual(48);
    expect(Math.round(rightInset)).toBe(64);
    const options = (await control.getByRole('button', { name: 'Metronome options' }).boundingBox())!;
    expect(834 - (options.x + options.width), 'the options caret clears the edge').toBeGreaterThanOrEqual(48);
    const pageBox = (await page.locator('.sbv-page-wrap').boundingBox())!;
    test.info().annotations.push({ type: 'letterbox', description: `${Math.round(1194 - (pageBox.y + pageBox.height))}px under the page; control top at ${Math.round(box.y)}` });
    expect(box.y).toBeGreaterThanOrEqual(pageBox.y + pageBox.height - 0.5);
    await expect(control).toHaveClass(/viewer-floating-ink-light/);
    await expect(control).not.toHaveClass(/viewer-floating-ink /);
  });

  // #710 ruling 3: a horizontal drag on the readout sets the tempo, 1 BPM per
  // 4px; the hook's debounced write-back reaches Chart Options.
  test('dragging the readout 80px right raises the tempo by 20 and Chart Options shows it (#710)', async ({ page }) => {
    await openSong(page, EVERY_MORNING_TITLE, { width: 1192, height: 774 }, { profile: { metronomeAutoStart: true } });
    await page.keyboard.press(' ');
    const readout = page.locator('[data-metronome-floating-control]').getByRole('slider', { name: /^Tempo 60 BPM/ });
    await expect(readout).toBeVisible();
    const box = (await readout.boundingBox())!;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 80, cy + 30, { steps: 8 }); // a little vertical drift is ignored
    await page.mouse.up();
    const after = page.locator('[data-metronome-floating-control]').getByRole('slider', { name: /^Tempo 80 BPM/ });
    await expect(after).toHaveText('80');
    // The hook's 250ms debounce writes the rendition once the drag settles;
    // the sheet's header reads that rendition, and Chart Options seeds its
    // Tempo row from it when it opens (docked at this size, not a dialog).
    await expect(sheet(page).getByText('♩ = 80')).toBeVisible();
    await page.getByRole('button', { name: 'Chart Options', exact: true }).click();
    await expect(page.getByLabel('Tempo BPM')).toHaveValue('80');
  });

  test('the chord font stays about 0.84 of the lyric font (#258 mockup ratio)', async ({ page }) => {
    await openSong(page, EVERY_MORNING_TITLE);
    const chordFont = await sheet(page).locator('.sb-line .sb-chord').first()
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const lyricFont = await sheet(page).locator('.sb-line .sb-lyric').first()
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(chordFont / lyricFont).toBeGreaterThan(0.8);
    expect(chordFont / lyricFont).toBeLessThan(0.88);
  });
});
