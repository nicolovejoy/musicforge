import { test, expect } from '@playwright/test';

/**
 * The pedal test page (public issue 156; frontend/engine/pedal-test.html): what a page-turner pedal
 * delivers to a web page, shown for one screenshot on a musician's iPad. It imports nothing from the
 * app, so it loads signed out with no engine and no backend.
 *
 * PEDAL_TEST_SCREENSHOT=<path> saves a screenshot at 768 by 1024 after the three interactions.
 */

const counter = (page: import('@playwright/test').Page, id: string) => ({
  count: page.locator(`#${id} .count`),
  last: page.locator(`#${id} .last`),
});

test.describe('pedal test page', () => {
  test('loads signed out with no console error and no request after load', async ({ page }) => {
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(String(error)));
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(message.text());
    });
    await page.goto('/engine/pedal-test.html');
    await expect(page.getByRole('heading', { name: 'Pedal test', level: 1 })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
    await expect(page.locator('#pt-env')).toContainText('Gamepad API');
    await expect(page.getByLabel('Text field')).toHaveValue('0123456789');
    // The no-keyboard field takes focus by code on load; the read-only field is there to tap.
    await expect(page.getByLabel('No keyboard')).toHaveAttribute('inputmode', 'none');
    await expect(page.getByLabel('No keyboard')).toBeFocused();
    await expect(page.getByLabel('Read-only')).toHaveAttribute('readonly', '');
    await expect(page.locator('#pt-log')).toContainText('focus by code on the no-keyboard field: took');
    await expect(page.locator('#pt-box')).toHaveAttribute('tabindex', '0');
    for (const id of ['pt-window', 'pt-field', 'pt-gamepad']) await expect(counter(page, id).count).toHaveText('0');

    const late: string[] = [];
    page.on('request', (request) => late.push(request.url()));
    await page.waitForTimeout(500);
    expect(late).toEqual([]);
    expect(problems).toEqual([]);
  });

  test('counts a key at the window, a key in a field, and a gamepad button', async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __padDown?: boolean };
      navigator.getGamepads = () =>
        [
          {
            id: 'Stub Pedal',
            index: 0,
            mapping: 'standard',
            connected: true,
            axes: [0, 0],
            buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === 14 && !!w.__padDown, touched: false, value: 0 })),
          },
        ] as unknown as (Gamepad | null)[];
    });
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(String(error)));
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('/engine/pedal-test.html');
    const windowKeys = counter(page, 'pt-window');
    const fieldKeys = counter(page, 'pt-field');
    const gamepad = counter(page, 'pt-gamepad');
    const log = page.locator('#pt-log');

    // Before any tap the no-keyboard field holds focus by code: a key counts there, under its name.
    await page.keyboard.press('ArrowLeft');
    await expect(fieldKeys.count).toHaveText('1');
    await expect(fieldKeys.last).toHaveText('ArrowLeft / ArrowLeft / 37 in no-keyboard field');
    await expect(windowKeys.count).toHaveText('0');

    // A key in the read-only field counts there too.
    await page.getByLabel('Read-only').click();
    await page.keyboard.press('ArrowLeft');
    await expect(fieldKeys.count).toHaveText('2');
    await expect(fieldKeys.last).toContainText('in read-only field');
    await expect(log).toContainText('focusout INPUT#pt-none');

    // A key with nothing focused counts at the window only.
    await page.getByLabel('Read-only').blur();
    await page.keyboard.press('ArrowRight');
    await expect(windowKeys.count).toHaveText('1');
    await expect(windowKeys.last).toHaveText('ArrowRight / ArrowRight / 39');
    await expect(fieldKeys.count).toHaveText('2');

    // A key in the text field counts there, and the caret move shows as its own line.
    await page.getByLabel('Text field').click();
    await page.keyboard.press('ArrowLeft');
    await expect(fieldKeys.count).toHaveText('3');
    await expect(fieldKeys.last).toContainText('ArrowLeft / ArrowLeft / 37');
    await expect(fieldKeys.last).toContainText('in text field');
    await expect(windowKeys.count).toHaveText('1');
    await expect(log).toContainText('selectionchange in text field, caret at 9');

    // A pad's button 14 going down is read from the Gamepad API.
    await page.evaluate(() => {
      (window as unknown as { __padDown?: boolean }).__padDown = true;
    });
    await expect(gamepad.count).toHaveText('1');
    await expect(gamepad.last).toHaveText('button 14');
    await expect(page.locator('#pt-gamepad .pad')).toContainText('Stub Pedal');
    await expect(log).toContainText('gamepad button 14');

    // The first three blocks fit one portrait iPad screen without scrolling.
    const fits = await page.evaluate(() => {
      const bottom = document.getElementById('pt-gamepad')!.getBoundingClientRect().bottom;
      return { bottom, height: window.innerHeight };
    });
    expect(fits.bottom).toBeLessThanOrEqual(fits.height);

    if (process.env.PEDAL_TEST_SCREENSHOT) await page.screenshot({ path: process.env.PEDAL_TEST_SCREENSHOT });

    // Copy log carries the counters above the log; a refused clipboard leaves the text selected in the box.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('refused')) }, configurable: true });
    });
    await page.getByRole('button', { name: 'Copy log' }).click();
    const copied = page.locator('#pt-fallback');
    await expect(copied).toBeVisible();
    await expect(copied).toHaveValue(/Keys at the window: 1 \(ArrowRight \/ ArrowRight \/ 39\)\nKeys in a field: 3 .*\nGamepad: 1 \(button 14\)\n\nLog, newest first\n/);
    await page.getByRole('button', { name: 'Clear' }).click();
    await expect(copied).toBeHidden();

    expect(problems).toEqual([]);
  });
});
