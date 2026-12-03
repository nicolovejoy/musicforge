import { test, expect } from '@playwright/test';

/**
 * #55: a follower's End for everyone, in a real browser. The e2e seam has no
 * Firestore, so no live session can exist; /e2e/groove-sync-end mounts the
 * follower view's real control with the names a session of Nico (leading)
 * and Pseudo Nico (following) gives it. The Firestore write and the leader
 * timeout are covered by GrooveSyncContext.test.tsx and the rules tests; the
 * two-account prod smoke is in the PR body.
 */
test.describe('Groove Sync End for everyone (#55)', () => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    test(`confirmation lists everyone, says it ends for all, and goes through the dialog stack at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto('/e2e/groove-sync-end');

      const opener = page.getByRole('button', { name: 'End for everyone' });
      await opener.focus();
      await opener.press('Enter');

      const dialog = page.getByRole('dialog', { name: 'End this session for everyone?' });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('This ends the session for everyone in it, including the leader.');
      await expect(dialog.getByRole('listitem')).toHaveText(['Nico (leader)', 'Pseudo Nico']);

      // No scrolling: the whole panel fits in the viewport.
      const box = await dialog.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
      const scrolls = await dialog.evaluate((el) => el.scrollHeight > el.clientHeight);
      expect(scrolls).toBe(false);

      // Focus moved in and Tab stays inside.
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press('Tab');
        expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
      }

      // Escape closes it, nothing is ended, focus is back on the opener.
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();
      await expect(page.getByTestId('ended-count')).toHaveText('0');

      // Cancel closes it too.
      await opener.click();
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByTestId('ended-count')).toHaveText('0');

      // Confirming ends it, once.
      await opener.click();
      await dialog.getByRole('button', { name: 'End for everyone' }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByTestId('ended-count')).toHaveText('1');
    });
  }
});
