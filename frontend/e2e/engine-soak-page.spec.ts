import { test, expect } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The Gate C soak page (render on device, Task 3.6; frontend/engine/soak.html):
 * 5 real compiles through the LilyPond engine in one page session, then the
 * results on the clipboard as JSON.
 *
 * Needs the engine in public/engine/lilypond/<build>/ (from
 * `node scripts/lilypond-engine/fetch-engine.mjs`). CI's e2e job does not
 * fetch it, so there, and anywhere the engine is absent, this skips.
 */

const FRONTEND = join(dirname(fileURLToPath(import.meta.url)), '..');
const { build } = JSON.parse(readFileSync(join(FRONTEND, 'engine', 'lilypond', 'engine-pin.json'), 'utf8')) as { build: string };
const ENGINE_PRESENT = existsSync(join(FRONTEND, 'public', 'engine', 'lilypond', build, 'manifest.json'));
const COUNT = 5;

test.describe('engine soak page', { tag: '@engine' }, () => {
  test.skip(!ENGINE_PRESENT, `no engine at public/engine/lilypond/${build}/: run scripts/lilypond-engine/fetch-engine.mjs`);

  test('runs 5 compiles with no failures and copies the table as JSON', async ({ page, context }) => {
    test.setTimeout(300_000);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));

    await page.goto('/engine/soak.html');
    await expect(page.getByRole('heading', { name: 'LilyPond engine soak' })).toBeVisible();
    await expect(page.locator('body')).toHaveAttribute('data-soak', 'idle');
    await expect(page.getByLabel('Compiles')).toHaveValue('300');
    // Never auto-runs: nothing in the table until Start.
    await expect(page.locator('#soak-rows tr')).toHaveCount(0);

    await page.getByLabel('Compiles').fill(String(COUNT));
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.locator('body')).toHaveAttribute('data-soak', 'finished', { timeout: 280_000 });

    const rows = page.locator('#soak-rows tr');
    await expect(rows).toHaveCount(COUNT);
    for (let i = 0; i < COUNT; i += 1) await expect(rows.nth(i).locator('td').last()).toHaveText('ok');
    await expect(page.locator('#soak-summary')).toContainText(`Done ${COUNT} of ${COUNT} · failed 0 · slowest`);

    await page.getByRole('button', { name: 'Copy results' }).click();
    await expect(page.getByRole('status')).toHaveText('Copied the results to the clipboard as JSON.');
    const copied = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
    expect(copied).toMatchObject({ build, count: COUNT, summary: { done: COUNT, failed: 0 } });
    expect(copied.rows).toHaveLength(COUNT);
    for (const row of copied.rows) {
      // One worker for the whole run: no reload time, no stage, and the tab stayed in front.
      expect(row).toMatchObject({ pass: 1, ok: true, workers: 1 });
      expect(row.bytes).toBeGreaterThan(1000);
      for (const absent of ['loadMs', 'hidden', 'stage']) expect(row).not.toHaveProperty(absent);
    }
    expect(copied.engine).toEqual({ compiles: COUNT, failures: 0, workersStarted: 1, loads: 1 });
    // The tab log: no stall and no hide on a run that stayed in front.
    expect(Array.isArray(copied.events)).toBe(true);
    for (const event of copied.events) expect(['wake-lock-held', 'wake-lock-refused', 'wake-lock-unavailable', 'wake-lock-released']).toContain(event.type);
    expect(pageErrors).toEqual([]);
  });
});
