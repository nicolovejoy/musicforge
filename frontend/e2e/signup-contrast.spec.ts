import { test, expect, type Page } from '@playwright/test';
import * as contrast from '../src/utils/contrast';
import { judgeSample, sampleReadability } from './readability.js';

/**
 * #831: every text on the signed-out sign-in, sign-up and join-landing screens
 * clears WCAG AA against what it really sits on, under Paper and Studio. The
 * screens draw over a dark photo, so the ground tokens must resolve to the
 * dark-ground set whatever the appearance. The photo is unknowable in a pure
 * computed-style check, so the worst case is assumed: the translucent overlay
 * over a pure white photo.
 */

async function forceSignedOut(page: Page, appearance: 'light' | 'dark') {
  await page.addInitScript((value) => {
    localStorage.setItem('e2e-force-signed-out', 'true');
    localStorage.setItem('mf.appearance', value);
  }, appearance);
}

/** Every visible text's ratio, from the shared sampler (e2e/readability.js). */
async function sweep(page: Page, scope = '#root') {
  const { samples, error } = await page.evaluate(sampleReadability, scope);
  if (error) throw new Error(error);
  return samples.map((s) => {
    const { text, ratio } = judgeSample(s, contrast);
    return { text, ratio };
  });
}

const screens = [
  { name: 'sign-in', path: '/', signUp: false },
  { name: 'sign-up', path: '/', signUp: true },
  { name: 'join landing', path: '/join/bebop-monk-cool', signUp: false },
  { name: 'join landing sign-up', path: '/join/bebop-monk-cool', signUp: true },
];

for (const appearance of ['light', 'dark'] as const) {
  for (const screen of screens) {
    test(`${screen.name} clears AA under ${appearance === 'light' ? 'Paper' : 'Studio'}`, async ({ page }, info) => {
      await forceSignedOut(page, appearance);
      await page.goto(screen.path);
      await expect(page.locator('html')).toHaveAttribute('data-theme', appearance);
      await expect(page.getByRole('button', { name: 'Continue with Apple' })).toBeVisible();
      if (screen.path.startsWith('/join/')) {
        await expect(page.getByText("You've been invited to join a band")).toBeVisible();
      }
      if (screen.signUp) {
        await page.getByRole('button', { name: 'Sign Up', exact: true }).click();
        await expect(page.getByText('Already have an account?')).toBeVisible();
      }
      await page.screenshot({ path: info.outputPath(`${info.title.replace(/[^a-z0-9]+/gi, '-')}.png`) });
      // The ::placeholder sample must really be the placeholder colour, not the input ink.
      const [phColor, inkColor] = await page.getByPlaceholder('Email').evaluate((el) => [
        getComputedStyle(el, '::placeholder').color, getComputedStyle(el).color,
      ]);
      expect(phColor).not.toBe(inkColor);
      // The primary button stays legible while hovered (it was forge-700 text-on-accent, 2.45:1).
      const submit = page.locator('form').getByRole('button', { name: screen.signUp ? 'Sign Up' : 'Sign In', exact: true });
      const restBg = await submit.evaluate((el) => getComputedStyle(el).backgroundColor);
      await submit.hover();
      await expect.poll(() => submit.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(restBg);
      const results = await sweep(page);
      expect(results.length).toBeGreaterThan(6);
      const dim = results.filter((r) => r.ratio < 4.5);
      expect(dim.map((r) => `${r.text} ${r.ratio.toFixed(2)}`)).toEqual([]);
    });
  }
}

for (const appearance of ['light', 'dark'] as const) {
  test(`the error box clears AA under ${appearance === 'light' ? 'Paper' : 'Studio'}`, async ({ page }, info) => {
    await page.route('**/identitytoolkit.googleapis.com/**', (route) => route.abort());
    await forceSignedOut(page, appearance);
    await page.goto('/');
    await page.getByPlaceholder('Email').fill('nobody@example.com');
    await page.getByPlaceholder('Password').fill('wrong-password');
    await page.getByRole('button', { name: 'Sign In', exact: true }).first().click();
    const box = page.getByRole('alert');
    await expect(box).toBeVisible();
    await page.screenshot({ path: info.outputPath(`${info.title.replace(/[^a-z0-9]+/gi, '-')}.png`) });
    const dim = (await sweep(page)).filter((r) => r.ratio < 4.5);
    expect(dim.map((r) => `${r.text} ${r.ratio.toFixed(2)}`)).toEqual([]);
  });
}

// Signed-in surfaces (the e2e seam signs in by default): the Join Band
// confirm dialog (a code that resolves to no band) and Settings -> Bands.
for (const appearance of ['light', 'dark'] as const) {
  const mode = appearance === 'light' ? 'Paper' : 'Studio';
  test(`the signed-in join dialog clears AA under ${mode}`, async ({ page }, info) => {
    await page.addInitScript((value) => localStorage.setItem('mf.appearance', value), appearance);
    // Hermetic: the code resolves to no band. Unmocked, the lookup went to a
    // live backend and the dialog sat on "Looking up band..." once that stopped
    // answering fast.
    await page.route('**/api/v2/bands/lookup**', (route) => route.fulfill({ status: 404, json: { error: 'not found' } }));
    await page.goto('/join/bebop-monk-cool');
    const dialog = page.locator('div.fixed.inset-0.z-50', { hasText: 'Band not found' });
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: info.outputPath('join-dialog.png') });
    const results = await sweep(page, 'div.fixed.inset-0.z-50');
    expect(results.length).toBeGreaterThan(1);
    expect(results.filter((r) => r.ratio < 4.5).map((r) => `${r.text} ${r.ratio.toFixed(2)}`)).toEqual([]);
  });

  test(`Settings -> Bands and its Join Band dialog clear AA under ${mode}`, async ({ page }, info) => {
    await page.addInitScript((value) => localStorage.setItem('mf.appearance', value), appearance);
    await page.goto('/settings');
    await page.getByText('No bands yet').click();
    const sheet = page.getByRole('dialog').last();
    await expect(sheet.getByText("You're not in any bands yet")).toBeVisible();
    await page.screenshot({ path: info.outputPath('bands-sheet.png') });
    const empty = await sweep(page, '[role="dialog"]');
    expect(empty.length).toBeGreaterThan(2);
    expect(empty.filter((r) => r.ratio < 4.5).map((r) => `${r.text} ${r.ratio.toFixed(2)}`)).toEqual([]);
    await sheet.getByRole('button', { name: 'Join Band' }).first().click();
    await expect(page.getByLabel('Band Code').or(page.getByText('Band Code'))).toBeVisible();
    await page.screenshot({ path: info.outputPath('bands-join.png') });
    const joinSweep = await sweep(page, '[role="dialog"]');
    expect(joinSweep.filter((r) => r.ratio < 4.5).map((r) => `${r.text} ${r.ratio.toFixed(2)}`)).toEqual([]);
  });
}

// #840: a bad song URL, signed in, lands on the song-not-found screen. It
// draws over a fixed near-black gradient, so its tokens must be the studio set
// under either appearance.
for (const appearance of ['light', 'dark'] as const) {
  const mode = appearance === 'light' ? 'Paper' : 'Studio';
  test(`the song-not-found screen clears AA under ${mode}`, async ({ page }, info) => {
    // A non-empty catalog: SongRoute waits on an empty one rather than call a slug missing.
    const song = {
      title: 'Lush Life', default_key: 'af', format: 'standard', available_params: [],
      available_options: { toggles: [], choices: {} }, has_lyrics: false, composer: 'Billy Strayhorn',
    };
    await page.route('**/api/v2/catalog**', (route) => route.fulfill({ json: { songs: [song], total: 1 } }));
    await page.route('**/api/v2/songs?**', (route) =>
      route.fulfill({ json: { songs: [song], total: 1, limit: 50, offset: 0 } }));
    await page.addInitScript((value) => localStorage.setItem('mf.appearance', value), appearance);
    await page.goto('/song/not-a-real-song-at-all');
    await expect(page.locator('html')).toHaveAttribute('data-theme', appearance);
    const screen = page.getByTestId('song-not-found');
    await expect(screen).toBeVisible({ timeout: 20_000 });
    await expect(screen).toHaveAttribute('data-ground', 'studio');
    await page.screenshot({ path: info.outputPath('song-not-found.png') });
    const results = await sweep(page, '[data-testid="song-not-found"]');
    expect(results.map((r) => r.text)).toEqual(expect.arrayContaining(['Song not found', 'Go to the catalog']));
    expect(results.filter((r) => r.ratio < 4.5).map((r) => `${r.text} ${r.ratio.toFixed(2)}`)).toEqual([]);
  });
}
