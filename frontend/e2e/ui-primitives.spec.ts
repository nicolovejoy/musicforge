import { test, expect, type Locator } from '@playwright/test';

const FIXTURE = '/e2e/fixtures/ui-primitives.html';

// Resolve the semantic color independently of the CSS property under test.
async function tokenColor(locator: Locator, token: string) {
  return locator.evaluate((element, name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    element.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, token);
}

for (const ground of ['paper', 'studio']) {
  test.describe(`${ground} primitives`, () => {
    test.beforeEach(async ({ page }) => { await page.goto(FIXTURE); });

    test('one label activates the enabled field from padding and icon; disabled stays inert', async ({ page }) => {
      const section = page.getByTestId(ground);
      const reset = section.getByRole('button', { name: 'Reset focus' });
      const input = section.getByRole('textbox', { name: 'Title', exact: true });
      const disabled = section.getByRole('textbox', { name: 'Disabled title', exact: true });
      for (const field of [input, disabled, section.getByRole('textbox', { name: 'Search songs' })]) {
        expect(await field.evaluate((el) => (el as HTMLInputElement).labels?.length)).toBe(1);
      }
      for (const [field, icon, enabled] of [[input, 'enabled-icon', true], [disabled, 'disabled-icon', false]] as const) {
        const box = field.locator('..');
        for (const target of ['padding', 'icon']) {
          await reset.click();
          await expect(reset).toBeFocused();
          if (target === 'padding') {
            // x=4 is inside the drawn box but outside the input and icon.
            // Force only bypasses Playwright's disabled-label actionability
            // check; Chromium still dispatches the real pointer event.
            await box.click({ position: { x: 4, y: 22 }, force: !enabled });
          } else {
            await section.getByTestId(icon).click({ force: !enabled });
          }
          if (enabled) await expect(field).toBeFocused();
          else await expect(field).not.toBeFocused();
        }
      }
      await expect(disabled).toBeDisabled();
    });

    test('keyboard focus paints one ring around the drawn box', async ({ page }) => {
      const section = page.getByTestId(ground);
      const input = section.getByRole('textbox', { name: 'Title', exact: true });
      const box = input.locator('..');
      await section.getByRole('button', { name: 'Reset focus' }).click();
      await page.keyboard.press('Tab');
      await expect(input).toBeFocused();
      expect(await input.evaluate((el) => el.matches(':focus-visible'))).toBe(true);
      await expect(box).toHaveCSS('outline-style', 'solid');
      await expect(box).toHaveCSS('outline-width', '2px');
      await expect(box).toHaveCSS('outline-offset', '2px');
      await expect(box).toHaveCSS('outline-color', await tokenColor(box, '--mf-focus'));
      // Tailwind outline-none keeps a transparent forced-colors outline.
      await expect(input).toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)');
    });

    test('root sizing, value typography and disabled appearance reach their intended elements', async ({ page }) => {
      const section = page.getByTestId(ground);
      for (const name of ['Title', 'Search songs']) {
        const input = section.getByRole('textbox', { name, exact: true });
        const root = input.locator('xpath=ancestor::label');
        await expect(root).toHaveCSS('width', '256px');
        await expect(input.locator('..')).toHaveCSS('height', '44px');
      }
      const input = section.getByRole('textbox', { name: 'Title', exact: true });
      await expect(input).toHaveCSS('font-size', '18px');
      const placeholder = await input.evaluate((el) => getComputedStyle(el, '::placeholder').color);
      expect(placeholder).toBe(await tokenColor(input.locator('..'), '--mf-text-dim'));
      const disabled = section.getByRole('textbox', { name: 'Disabled title', exact: true });
      const disabledBox = disabled.locator('..');
      const faint = await tokenColor(disabledBox, '--mf-text-faint');
      await expect(disabledBox).toHaveCSS('border-top-style', 'dotted');
      await expect(disabledBox).toHaveCSS('border-top-color', faint);
      await expect(disabledBox).toHaveCSS('cursor', 'not-allowed');
      await expect(disabled).toHaveCSS('color', faint);
    });

    test('micro labels compute to IBM Plex Mono', async ({ page }) => {
      const label = page.getByTestId(ground).getByText('Section', { exact: true }).first();
      expect(await label.evaluate((el) => getComputedStyle(el).fontFamily)).toContain('IBM Plex Mono');
    });

    test('a hover-capable pointer still inverts primary and danger buttons', async ({ page }) => {
      expect(await page.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(true);
      const section = page.getByTestId(ground);
      for (const [name, token] of [['Reset focus', '--mf-text-strong'], ['Delete', '--mf-danger']]) {
        const button = section.getByRole('button', { name, exact: true });
        await button.hover();
        await expect(button).toHaveCSS('background-color', await tokenColor(button, token));
      }
    });

    test('badges use token ink and hairlines, with asymmetric padding only on the pill', async ({ page }) => {
      const section = page.getByTestId(ground);
      for (const [label, ink, border] of [
        ['PDF', '--mf-text-strong', '--mf-text-strong'],
        ['Muted', '--mf-text-muted', '--mf-border-strong'],
        // The ember as small text (readability sweep, 2026-10-29).
        ['Live', '--mf-accent-ink', '--mf-accent-line'],
        ['Failed', '--mf-danger', '--mf-danger-line'],
      ]) {
        const badge = section.getByText(label, { exact: true });
        await expect(badge).toHaveCSS('height', '44px');
        await expect(badge).toHaveCSS('border-top-width', '1px');
        await expect(badge).toHaveCSS('border-radius', '4px');
        await expect(badge).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await expect(badge).toHaveCSS('color', await tokenColor(badge, ink));
        await expect(badge).toHaveCSS('border-top-color', await tokenColor(badge, border));
        await expect(badge).toHaveCSS('padding-left', '12px');
      }
      const pill = section.getByText('Gm', { exact: true });
      await expect(pill).toHaveCSS('border-radius', '9999px');
      await expect(pill).toHaveCSS('padding-left', '18px');
      await expect(pill).toHaveCSS('padding-right', '12px');
    });

    test('selection paints an inset ember outline without moving either row', async ({ page }) => {
      const section = page.getByTestId(ground);
      const row = section.getByRole('button', { name: 'Select Autumn Leaves' });
      const next = section.getByText('Blue Bossa', { exact: true });
      await row.scrollIntoViewIfNeeded();
      const before = [await row.boundingBox(), await next.boundingBox()];
      await row.click();
      await page.mouse.move(0, 0);
      await expect(row).toHaveAttribute('aria-current', 'true');
      await expect(row).toHaveCSS('outline-style', 'solid');
      await expect(row).toHaveCSS('outline-width', '2px');
      await expect(row).toHaveCSS('outline-offset', '-2px');
      await expect(row).toHaveCSS('outline-color', await tokenColor(row, '--mf-accent-strong'));
      await expect(row).toHaveCSS('color', await tokenColor(row, '--mf-text-strong'));
      await expect(row).toHaveCSS('font-weight', '600');
      await expect(row).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(row).toHaveCSS('height', '60px');
      await expect(row).toHaveCSS('border-bottom-width', '1px');
      expect([await row.boundingBox(), await next.boundingBox()]).toEqual(before);
      await row.click();
      await expect(row).not.toHaveAttribute('aria-current');
      expect([await row.boundingBox(), await next.boundingBox()]).toEqual(before);
    });

    test('row hover washes only rest state on a hover-capable pointer', async ({ page }) => {
      expect(await page.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(true);
      const row = page.getByTestId(ground).getByRole('button', { name: 'Select Autumn Leaves' });
      await row.hover();
      await expect(row).toHaveCSS('background-color', await tokenColor(row, '--mf-surface'));
      await row.click();
      await expect(row).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    });

    test('keyboard focus remains distinct from the selected row outline', async ({ page }) => {
      const section = page.getByTestId(ground);
      const row = section.getByRole('button', { name: 'Select Autumn Leaves' });
      const reset = section.getByRole('button', { name: 'Reset row focus' });
      await reset.click();
      await page.keyboard.press('Tab');
      await expect(row).toBeFocused();
      await expect(row).toHaveCSS('outline-color', await tokenColor(row, '--mf-focus'));
      await expect(row).toHaveCSS('outline-offset', '2px');
      await page.keyboard.press('Enter');
      await expect(row).toHaveAttribute('aria-current', 'true');
      await expect(row).toHaveCSS('outline-color', await tokenColor(row, '--mf-accent-strong'));
      await expect(row).toHaveCSS('outline-offset', '-2px');
      const ring = await row.evaluate((el) => getComputedStyle(el).boxShadow);
      expect(ring).toContain(await tokenColor(row, '--mf-focus'));
      expect(ring).toContain('0px 0px 0px 4px');
      await page.keyboard.press('Tab');
      await expect(row).not.toBeFocused();
      expect(await row.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe(ring);
      await expect(row).toHaveCSS('outline-color', await tokenColor(row, '--mf-accent-strong'));
    });

    test('sheet inherits its ground, traps focus, and restores the opener after every dismissal', async ({ page }) => {
      const section = page.getByTestId(ground);
      const opener = section.getByRole('button', { name: 'Open Set Break' });
      for (const dismissal of ['escape', 'close', 'backdrop']) {
        await opener.click();
        const dialog = page.getByRole('dialog', { name: 'Set Break', exact: true });
        const close = dialog.getByRole('button', { name: 'Close', exact: true });
        const last = dialog.getByRole('button', { name: 'Done' });
        await expect(dialog).toHaveAttribute('aria-modal', 'true');
        await expect(dialog).toHaveCSS('background-color', await tokenColor(section, '--mf-ground'));
        await expect(dialog).toHaveCSS('border-top-color', await tokenColor(section, '--mf-border'));
        await expect(dialog).toHaveCSS('border-top-width', '1px');
        await expect(dialog).toHaveCSS('border-radius', '6px');
        await expect(dialog).toHaveCSS('box-shadow', 'none');
        await expect(close).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(last).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(close).toBeFocused();
        await dialog.getByText('All of Me', { exact: true }).click();
        await expect(dialog).toBeVisible();
        if (dismissal === 'escape') await page.keyboard.press('Escape');
        else if (dismissal === 'close') await close.click();
        else await page.getByTestId('sheet-backdrop').click({ position: { x: 5, y: 5 } });
        await expect(dialog).toHaveCount(0);
        await expect(opener).toBeFocused();
      }
    });

    test('toast uses the inverted token pairs and announces without taking focus', async ({ page }) => {
      const section = page.getByTestId(ground);
      const trigger = section.getByRole('button', { name: 'Show confirmation' });
      await trigger.click();
      await expect(trigger).toBeFocused();
      for (const [message, fill, ink] of [
        ['Added to rehearsal', '--mf-text-strong', '--mf-ground'],
        ['Could not save', '--mf-danger-strong', '--mf-on-accent'],
      ]) {
        const toast = section.getByRole('status').filter({ hasText: message });
        await expect(toast).toHaveAttribute('aria-live', 'polite');
        await expect(toast).toHaveCSS('height', '44px');
        await expect(toast).toHaveCSS('background-color', await tokenColor(toast, fill));
        await expect(toast).toHaveCSS('color', await tokenColor(toast, ink));
      }
    });

    test('sheet width respects normal and wide caps on desktop', async ({ page }) => {
      const section = page.getByTestId(ground);
      for (const [name, width] of [['Open Set Break', '448px'], ['Open Wide Set Break', '576px']]) {
        await section.getByRole('button', { name, exact: true }).click();
        const dialog = page.getByRole('dialog', { name: 'Set Break', exact: true });
        await expect(dialog).toHaveCSS('width', width);
        await expect(dialog).toHaveCSS('max-height', `${page.viewportSize()!.height * 0.85}px`);
        await page.keyboard.press('Escape');
      }
    });
  });
}

test.describe('touch-only primitive hover', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 768, height: 1024 } });

  test('tapping primary and danger buttons does not leave a filled hover state', async ({ page }) => {
    await page.goto(FIXTURE);
    expect(await page.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(false);
    for (const ground of ['paper', 'studio']) {
      const section = page.getByTestId(ground);
      for (const name of ['Reset focus', 'Delete']) {
        const button = section.getByRole('button', { name, exact: true });
        await button.tap();
        await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      }
    }
  });

  test('touch row selection never acquires a sticky hover wash', async ({ page }) => {
    await page.goto(FIXTURE);
    expect(await page.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(false);
    for (const ground of ['paper', 'studio']) {
      const row = page.getByTestId(ground).getByRole('button', { name: 'Select Autumn Leaves' });
      await row.tap();
      await expect(row).toHaveAttribute('aria-current', 'true');
      await expect(row).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await row.tap();
      await expect(row).not.toHaveAttribute('aria-current');
      await expect(row).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    }
  });
});

test.describe('phone sheet layout', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('both sheet sizes fit a phone and retain a 44px close target', async ({ page }) => {
    await page.goto(FIXTURE);
    const section = page.getByTestId('paper');
    for (const name of ['Open Set Break', 'Open Wide Set Break']) {
      await section.getByRole('button', { name, exact: true }).tap();
      const dialog = page.getByRole('dialog', { name: 'Set Break', exact: true });
      const box = await dialog.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(16);
      expect(box!.x + box!.width).toBeLessThanOrEqual(374);
      const close = dialog.getByRole('button', { name: 'Close' });
      await expect(close).toHaveCSS('width', '44px');
      await expect(close).toHaveCSS('height', '44px');
      await close.tap();
      await expect(dialog).toHaveCount(0);
    }
  });
});
