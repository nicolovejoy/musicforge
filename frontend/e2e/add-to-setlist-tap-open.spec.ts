import { test, expect } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mockPdf = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/mock.pdf');

// #309 close gate, both viewers: Add to Setlist opens from the keyboard, stays
// up while the pointer sweeps a wide arc (the hover dropdown it replaced
// vanished on the first pixel of drift), and closes on Escape or a backdrop tap.
for (const format of ['standard', 'barstock']) {
  test(`${format}: Add to Setlist is keyboard-reachable and ignores pointer drift (#309)`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const song = { title: 'Tap Open', default_key: 'c', format, tempo_bpm: 120, time_signature: '4/4', chart_content: 'Title: Tap Open\nKey: C\nTempo: 120\nTime: 4/4\n\n[A]\n| C | G |', available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false };
    await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [song], total: 1 } }));
    await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [song], total: 1 } }));
    await page.route('**/api/v2/generate', route => route.fulfill({ json: { url: '/tap-open.pdf', cached: true, generation_time_ms: 1 } }));
    await page.route('**/tap-open.pdf', route => route.fulfill({ path: mockPdf, contentType: 'application/pdf' }));
    await page.goto('/browse');
    await page.getByRole('heading', { name: song.title }).click();

    const trigger = page.getByRole('button', { name: 'Add to Setlist', exact: true });
    const heading = page.getByRole('heading', { name: 'Add to Setlist' });
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');

    // Keyboard: Tab to it (real keyboard arrival), Enter opens it.
    await tabTo(page, trigger);
    await page.keyboard.press('Enter');
    await expect(heading).toBeVisible();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');

    // I1: it is a labelled modal dialog, focus moves into it, and Tab stays
    // there rather than walking the toolbar hidden under the scrim.
    const dialog = page.getByRole('dialog', { name: 'Add to Setlist' });
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect.poll(() => dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);

    // A wide arc, off to the left and back, never closes it.
    for (const [x, y] of [[640, 120], [80, 200], [40, 500], [300, 800], [900, 700], [640, 450]]) {
      await page.mouse.move(x, y, { steps: 8 });
    }
    await expect(heading).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(heading).toHaveCount(0);
    // Focus goes back to the trigger that opened it.
    await expect.poll(() => trigger.evaluate(el => el === document.activeElement)).toBe(true);

    // Space opens it too: the trigger was Tabbed to, so its keyboard stamp
    // survives the open/close round trip. A tap on the backdrop closes it.
    await page.keyboard.press('Space');
    await expect(heading).toBeVisible();
    await page.mouse.click(8, 890);
    await expect(heading).toHaveCount(0);
  });
}

// #309 fix round 1 (C1/I2): Space after a MOUSE click on a toolbar button is
// still the metronome's — Chromium makes a clicked button match
// :focus-visible as soon as any key is pressed, so the decision tracks how
// focus arrived instead. Space after a KEYBOARD Tab is the button's, and the
// metronome must not also toggle.
const PLAYING = 'rgb(51, 179, 77)';
const PAUSED = 'rgb(255, 128, 0)';

async function openWithMetronomePlaying(page: import('@playwright/test').Page, format: string) {
  await page.setViewportSize({ width: 1280, height: 900 });
  const song = { title: 'Space Owner', default_key: 'c', format, tempo_bpm: 120, time_signature: '4/4', chart_content: 'Title: Space Owner\nKey: C\nTempo: 120\nTime: 4/4\n\n[A]\n| C | G | C | G |\n| C | G | C | G |', available_params: [], available_options: { toggles: [], choices: {} }, has_lyrics: false };
  await page.route('**/api/v2/catalog**', route => route.fulfill({ json: { songs: [song], total: 1 } }));
  await page.route('**/api/v2/songs?**', route => route.fulfill({ json: { songs: [song], total: 1 } }));
  await page.route('**/api/v2/generate', route => route.fulfill({ json: { url: '/space-owner.pdf', cached: true, generation_time_ms: 1 } }));
  await page.route('**/space-owner.pdf', route => route.fulfill({ path: mockPdf, contentType: 'application/pdf' }));
  await page.goto('/browse');
  // PDFViewer starts at scale 1.5 and resets it to the fit value when the
  // document loads (onDocumentLoadSuccess logs, then sets the scale). A zoom
  // click that lands before that is overwritten, so a standard chart waits for
  // the load before returning. Registered before the open so it cannot be missed.
  const pdfLoaded = format === 'standard'
    ? page.waitForEvent('console', { predicate: msg => msg.text().includes('[PDFViewer] PDF loaded successfully'), timeout: 30_000 })
    : null;
  await page.getByRole('heading', { name: song.title }).click();
  if (pdfLoaded) {
    await pdfLoaded;
    await expect(page.locator('.react-pdf__Page__canvas').first()).toBeVisible();
  }
  const metronome = page.getByRole('button', { name: 'Metronome', exact: true });
  await metronome.click(); // settings open
  await metronome.click(); // play; settings close
  await expect(page.locator('[data-metronome-overlay]')).toHaveCount(0);
  await expect(metronome.locator('svg')).toHaveCSS('color', PLAYING);
  return metronome;
}

/** Tab until `target` holds focus (keyboard arrival), or fail. */
async function tabTo(page: import('@playwright/test').Page, target: import('@playwright/test').Locator) {
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    if (await target.evaluate(el => el === document.activeElement)) return;
  }
  throw new Error('Tab never reached the target');
}

test.describe('Space: mouse-clicked button vs keyboard-focused button (#309 C1)', () => {
  // (The mouse-click-then-Space case is the Add to Setlist one below: a
  // mouse click leaves Space with the metronome.)
  for (const format of ['standard', 'barstock']) {
    test(`${format}: after Tab to Add to Setlist, Space opens it and the metronome keeps playing`, async ({ page }) => {
      const metronome = await openWithMetronomePlaying(page, format);
      const trigger = page.getByRole('button', { name: 'Add to Setlist', exact: true });
      await tabTo(page, trigger);
      await page.keyboard.press('Space');
      await expect(page.getByRole('heading', { name: 'Add to Setlist' })).toBeVisible();
      await expect(metronome.locator('svg')).toHaveCSS('color', PLAYING);
    });
  }

  // Final review I-2: a MOUSE-opened modal closed with Escape restores focus
  // to the trigger. That restore follows a key press, but it is not keyboard
  // arrival — so the next Space is the metronome's, not a re-open (which
  // looped: every Space toggled the modal and none reached the metronome).
  for (const format of ['standard', 'barstock']) {
    test(`${format}: after mouse-open and Escape, Space pauses the metronome and does not re-open Add to Setlist`, async ({ page }) => {
      const metronome = await openWithMetronomePlaying(page, format);
      const trigger = page.getByRole('button', { name: 'Add to Setlist', exact: true });
      const heading = page.getByRole('heading', { name: 'Add to Setlist' });
      await trigger.click();
      await expect(heading).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(heading).toHaveCount(0);
      await expect.poll(() => trigger.evaluate(el => el === document.activeElement)).toBe(true);
      await page.keyboard.press('Space');
      await expect(metronome.locator('svg')).toHaveCSS('color', PAUSED);
      await expect(heading).toHaveCount(0);
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    });
  }
});
