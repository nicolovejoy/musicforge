import { test, expect, type Page, type Locator } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * #183: the follower's standing notes ("Your copy differs from the leader's",
 * and the stand-in line in the same slot) clear the "Following <leader>" pill
 * and every control of the toolbar row, at a phone, a tablet and a laptop
 * width, over an uploaded PDF and over a BarStock chart.
 *
 * The e2e seam has no Firestore, so no live session can exist:
 * /e2e/groove-sync-follower mounts the real follower view over a session
 * handed to it through the real context (src/e2e/GrooveSyncFollowerHarness.tsx).
 * The two-account smoke on production is in the PR body.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const MOCK_PDF = path.join(here, 'fixtures', 'mock.pdf');

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1366, height: 768 },
];

const DIFFERS = "Your copy differs from the leader's";

const CASES = [
  { name: 'differs, uploaded PDF', query: 'differs-pdf', testId: 'follower-differs', text: DIFFERS },
  { name: 'differs, BarStock', query: 'differs-barstock', testId: 'follower-differs', text: DIFFERS },
  { name: 'stand-in, uploaded PDF', query: 'stand-in-pdf', testId: 'follower-stand-in', text: "Your own chart of Autumn Leaves: yours in Am, the leader's in Gm" },
  { name: 'stand-in, BarStock', query: 'stand-in-barstock', testId: 'follower-stand-in', text: 'Your own chart of Blue Bossa' },
];

// A short leader name and a long one: the pill's width is the leader's name.
const LEADERS = ['Nico', 'Bartholomew Fitzgerald'];

interface Box { x: number; y: number; width: number; height: number }

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

async function boxOf(el: Locator): Promise<Box> {
  const box = await el.boundingBox();
  expect(box).not.toBeNull();
  return box!;
}

async function openFollower(page: Page, query: string, leader: string) {
  await page.route('**/api/**', (route) => route.fulfill({ json: { songs: [], total: 0 } }));
  await page.route('**/e2e-follower-harness.pdf', (route) => route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' }));
  await page.goto(`/e2e/groove-sync-follower?case=${query}&leader=${encodeURIComponent(leader)}`);
}

/** The note overlaps neither the pill nor any button of the toolbar row, and sits inside the screen. */
async function expectNoteClear(page: Page, note: Locator, width: number) {
  const noteBox = await boxOf(note);
  const pill = page.getByTestId('follower-leader-pill');
  expect(overlaps(noteBox, await boxOf(pill)), 'the note overlaps the "Following" pill').toBe(false);
  const toolbar = page.locator('[data-viewer-toolbar]');
  expect(overlaps(noteBox, await boxOf(toolbar.getByRole('button', { name: 'Metronome', exact: true }))), 'the note overlaps the Metronome button').toBe(false);
  for (const button of await toolbar.getByRole('button').all()) {
    const label = (await button.textContent())?.trim() || (await button.getAttribute('title')) || 'a toolbar button';
    expect(overlaps(noteBox, await boxOf(button)), `the note overlaps ${label}`).toBe(false);
  }
  expect(noteBox.x).toBeGreaterThanOrEqual(0);
  expect(noteBox.x + noteBox.width).toBeLessThanOrEqual(width);
}

test.describe('Groove Sync follower: the standing notes clear the toolbar row (#183)', () => {
  for (const viewport of VIEWPORTS) {
    for (const c of CASES) {
      for (const leader of LEADERS) {
        test(`${c.name}, following ${leader}, at ${viewport.width}px`, async ({ page }) => {
          await page.setViewportSize(viewport);
          await openFollower(page, c.query, leader);

          const note = page.getByTestId(c.testId);
          await expect(note).toBeVisible();
          await expect(note).toHaveText(c.text);
          await expect(page.getByTestId('follower-leader-pill')).toContainText(`Following ${leader}`);
          await expectNoteClear(page, note, viewport.width);

          // It never takes a tap: a tap on it lands on what is under it.
          await expect(note).toHaveCSS('pointer-events', 'none');
          const box = await boxOf(note);
          const hit = await page.evaluate(
            ([x, y]) => document.elementFromPoint(x, y)?.closest('[data-testid="follower-differs"], [data-testid="follower-stand-in"]') !== null,
            [box.x + box.width / 2, box.y + box.height / 2],
          );
          expect(hit).toBe(false);

          // Chrome over a chart stays translucent: the backdrop is not opaque.
          const alpha = await note.evaluate((el) => {
            const m = getComputedStyle(el).backgroundColor.match(/[\d.]+/g) ?? [];
            // rgb(r g b) has no alpha: opaque. Otherwise the last number is it (rgba or `/ a`).
            return m.length >= 4 ? Number(m[m.length - 1]) : 1;
          });
          expect(alpha).toBeGreaterThan(0);
          expect(alpha).toBeLessThan(1);

          // The controls auto-hide after 3 s without activity; the note stays, where it was.
          const toolbar = page.locator('[data-viewer-toolbar]');
          await expect(toolbar).toHaveCSS('opacity', '0', { timeout: 8000 });
          await expect(note).toBeVisible();
          await expect(note).toHaveCSS('opacity', '1');
          expect(await boxOf(note)).toEqual(box);
        });
      }
    }
  }
});
