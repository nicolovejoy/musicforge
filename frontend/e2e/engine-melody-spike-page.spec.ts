import { test, expect } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The melody spike page (#1105; frontend/engine/melody-spike.html): a public-domain chart compiled
 * to MIDI by the on-device engine, read back, and played with Web Audio. This is the first proof that
 * the WASM engine hands back the MIDI file (only local LilyPond had).
 *
 * Needs the engine in public/engine/lilypond/<build>/ (from
 * `node scripts/lilypond-engine/fetch-engine.mjs`). CI's e2e job does not
 * fetch it, so there, and anywhere the engine is absent, this skips.
 */

const FRONTEND = join(dirname(fileURLToPath(import.meta.url)), '..');
const { build } = JSON.parse(readFileSync(join(FRONTEND, 'engine', 'lilypond', 'engine-pin.json'), 'utf8')) as { build: string };
const ENGINE_PRESENT = existsSync(join(FRONTEND, 'public', 'engine', 'lilypond', build, 'manifest.json'));

/** 'C#4' as MIDI note 61: the page names the melody's range this way (sharps, middle C is C4). */
function noteNumber(name: string): number {
  const match = /^([A-G]#?)(-?\d+)$/.exec(name);
  if (!match) throw new Error(`not a note name: ${name}`);
  return ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].indexOf(match[1]) + (Number(match[2]) + 1) * 12;
}

/** The lowest and highest melody pitch from a results line ("melody 57 notes, C4 to D5"). */
function melodyRange(line: string): { low: number; high: number } {
  const match = /melody [\d,]+ notes, ([A-G]#?-?\d+) to ([A-G]#?-?\d+)/.exec(line);
  if (!match) throw new Error(`no melody range in: ${line}`);
  return { low: noteNumber(match[1]), high: noteNumber(match[2]) };
}

test.describe('engine melody spike page', { tag: '@engine' }, () => {
  test.skip(!ENGINE_PRESENT, `no engine at public/engine/lilypond/${build}/: run scripts/lilypond-engine/fetch-engine.mjs`);

  test('prepares a song in two keys, plays it and stops it', async ({ page }) => {
    test.setTimeout(240_000);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    page.on('console', (message) => {
      if (message.text().startsWith('melody spike')) console.log(message.text());
    });

    await page.goto('/engine/melody-spike.html');
    await expect(page.getByRole('heading', { name: 'Melody playback spike' })).toBeVisible();
    const body = page.locator('body');
    const play = page.getByRole('button', { name: 'Play' });
    const stop = page.getByRole('button', { name: 'Stop' });
    const prepare = page.getByRole('button', { name: 'Prepare' });
    const results = page.locator('#spike-results');

    // Nothing runs until Prepare, and Play waits for a prepared tune.
    await expect(prepare).toBeEnabled();
    await expect(body).toHaveAttribute('data-melody', 'idle');
    await expect(play).toBeDisabled();
    await expect(stop).toBeDisabled();
    await expect(page.getByLabel('Chords')).toBeChecked();
    await expect(page.getByLabel('Melody')).toBeChecked();
    await expect(page.getByLabel('Tempo')).toHaveValue('100');
    await expect(page.locator('#spike-tempo-value')).toHaveText('100%');
    expect(await page.getByLabel('Song').locator('option').count()).toBe(25);
    expect(await page.getByLabel('Concert key').locator('option').count()).toBe(12);

    // The first song in its own key.
    await prepare.click();
    await expect(body).toHaveAttribute('data-melody', 'ready', { timeout: 200_000 });
    await expect(play).toBeEnabled();
    const firstLine = (await results.textContent()) ?? '';
    console.log(`first song results: ${firstLine}`);
    expect(Number(/melody ([\d,]+) notes/.exec(firstLine)?.[1].replace(/,/g, ''))).toBeGreaterThan(0);
    expect(Number(/chords ([\d,]+) notes/.exec(firstLine)?.[1].replace(/,/g, ''))).toBeGreaterThan(0);
    const firstRange = melodyRange(firstLine);
    expect(firstRange.high).toBeGreaterThan(firstRange.low);

    // Changing the key takes Play away until the new key is prepared.
    await page.getByLabel('Concert key').selectOption({ index: 3 });
    await expect(body).toHaveAttribute('data-melody', 'idle');
    await expect(play).toBeDisabled();
    await prepare.click();
    await expect(body).toHaveAttribute('data-melody', 'ready', { timeout: 200_000 });
    const secondLine = (await results.textContent()) ?? '';
    console.log(`second key results: ${secondLine}`);
    expect(Number(/melody ([\d,]+) notes/.exec(secondLine)?.[1].replace(/,/g, ''))).toBeGreaterThan(0);
    // The key reached the compile: the tune's lowest and highest notes both moved, by the same amount.
    // (Size and note counts are the same in every key, so only the range can show it.)
    const secondRange = melodyRange(secondLine);
    expect(secondRange.low).not.toBe(firstRange.low);
    expect(secondRange.high - firstRange.high).toBe(secondRange.low - firstRange.low);

    // Play, then Stop.
    await play.click();
    await expect(body).toHaveAttribute('data-melody', 'playing');
    await expect(stop).toBeEnabled();
    // Still playing a second later: the one fixed wait here is the point, since a tune that failed to
    // start or ended at once would pass through 'playing' for a moment and fool the check above.
    await page.waitForTimeout(1000);
    await expect(body).toHaveAttribute('data-melody', 'playing');
    await stop.click();
    await expect(body).toHaveAttribute('data-melody', 'ready');

    expect(pageErrors).toEqual([]);
  });
});
