import { test, expect, type Page } from '@playwright/test';

/**
 * #267 P3 pickup-word alignment, exercised live (#738 item 7).
 *
 * `barstock-lyrics-only.spec.ts` pinned this on the scroll viewer, which went
 * with #734, and the Groove Sync follower's scrolling chart went with #824.
 * `ChartPreview` (chartRendering.tsx) still draws the SongForge preview, with
 * the same per-line shrink-to-fit (#129): the pickup span (.bs-lead) must
 * shrink WITH its line and sit on the lyric baseline, and measure 1 must start
 * at the same x on every line whether or not the line has a pickup. Unit
 * tests cannot see any of this (no layout engine); this can. The surface is
 * the SongForge editor's preview: New Draft opens on an in-memory template
 * (#727) and the Drive seam takes the first write, so the chart is typed
 * straight into the editor.
 */

const CHART = `Title: Lyrics Size Song
Key: C
Tempo: 120
Time: 4/4

[A]
| Cm | Eb7 |
^People are crazy, our ^memories are hazy
| Dm7b5 | G7b9 |
we're ^this line runs a bit too long ^to fit at the full size
| Cm | Eb7 |
^brains
| Cm | Cm |
`;

async function openPreviewWith(page: Page, chart: string) {
  await page.addInitScript(() => {
    localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
  });
  await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [], total: 0 } }));
  await page.route('**/api/v2/songs?**', (route) => route.fulfill({ json: { songs: [], total: 0, limit: 50, offset: 0 } }));
  await page.goto('/songforge');
  await page.getByRole('button', { name: /New Draft/ }).first().click();
  const editor = page.getByPlaceholder(/Title: My Song/);
  await expect(editor).toBeVisible();
  await editor.fill(chart);
  await expect(page.locator('.bs-chart-line').first()).toBeVisible();
  await expect(page.locator('.bs-lead').first()).toBeVisible();
}

test('chords mode: pickup word shrinks with its line and sits on the lyric baseline', async ({ page }) => {
  // Narrow viewport: below `md` the editor and preview stack, so the preview
  // is the window's width, and the long fixture line has to really shrink.
  await page.setViewportSize({ width: 560, height: 900 });
  await openPreviewWith(page, CHART);

  const probe = await page.evaluate(() => {
    const lead = document.querySelector<HTMLElement>('.bs-lead');
    if (!lead) return null;
    const line = lead.closest<HTMLElement>('.bs-chart-line');
    const lyric = line?.querySelector<HTMLElement>('.bs-lyric');
    // An unshrunk reference from a different, short line ("brains").
    const nominal = Array.from(document.querySelectorAll<HTMLElement>('.bs-lyric'))
      .find((el) => (el.textContent ?? '').trim() === 'brains');
    if (!line || !lyric || !nominal) return null;
    const leadStyle = getComputedStyle(lead);
    return {
      leadPx: parseFloat(leadStyle.fontSize),
      lyricPx: parseFloat(getComputedStyle(lyric).fontSize),
      nominalPx: parseFloat(getComputedStyle(nominal).fontSize),
      // Glyph-box bottoms: subtract each element's own bottom padding.
      leadBottom: lead.getBoundingClientRect().bottom - parseFloat(leadStyle.paddingBottom),
      lyricBottom: lyric.getBoundingClientRect().bottom,
    };
  });
  expect(probe).not.toBeNull();
  // Sanity: the fixture's long line really shrinks relative to a short line.
  expect(probe!.lyricPx).toBeLessThan(probe!.nominalPx * 0.95);
  // The pickup must shrink to exactly the same size as its line's lyrics
  // (the bug left it at nominal size — larger AND lower than its neighbors).
  expect(Math.abs(probe!.leadPx - probe!.lyricPx)).toBeLessThanOrEqual(0.2);
  expect(Math.abs(probe!.leadBottom - probe!.lyricBottom)).toBeLessThanOrEqual(2);

  // Shared pickup gutter: measure 1 starts at the same x on every line —
  // with and without a pickup — instead of each pickup shoving its own
  // line's barline grid right.
  const grid = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('.bs-chart-line'))
      .map((line) => {
        const m = line.querySelector<HTMLElement>(':scope > .bs-measure');
        const lead = line.querySelector<HTMLElement>(':scope > .bs-lead');
        return m
          ? {
              measureLeft: m.getBoundingClientRect().left,
              leadRight: lead ? lead.getBoundingClientRect().right : null,
            }
          : null;
      })
      .filter((x): x is { measureLeft: number; leadRight: number | null } => x !== null)
  );
  expect(grid.length).toBeGreaterThanOrEqual(4);
  const lefts = grid.map((g) => g.measureLeft);
  expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThanOrEqual(1);
  // The pickup right-aligns flush against its barline.
  for (const g of grid) {
    if (g.leadRight != null) expect(Math.abs(g.leadRight - g.measureLeft)).toBeLessThanOrEqual(1);
  }
});
