import { defineConfig, devices } from '@playwright/test';

/**
 * The e2e dev-server port. 5180 unless PLAYWRIGHT_PORT says otherwise, so two
 * worktrees can run Playwright at once without the second silently testing the
 * first one's server (2026-10-17). `npm run dev:e2e` reads the same variable.
 */
const PORT = Number(process.env.PLAYWRIGHT_PORT) || 5180;
const BASE_URL = `http://localhost:${PORT}`;

/**
 * Playwright config for the web E2E smoke suite (#101).
 *
 * The web server runs `vite --mode e2e`, which flips the compile-time `IS_E2E`
 * seam (see src/e2e/seam.ts) so Firebase auth + Firestore are bypassed and the
 * app boots straight into the catalog with a mock user/profile. The tests mock
 * all `/api/*` traffic, so no backend is required.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE_URL,
    // Local runs record no trace screenshots: on macOS, WebKit captures while the
    // display sleeps pile up window buffers until WindowServer aborts (fleet rule,
    // 2026-11-10). CI on Linux keeps them.
    trace: process.env.CI ? 'on-first-retry' : { mode: 'on-first-retry', screenshots: false },
  },
  projects: [
    // Local runs drive Microsoft Edge so a test window is visibly not Nico's
    // Chrome (shared convention, 2026-10-15). CI has no Edge: bundled Chromium.
    {
      name: 'chromium',
      // --mute-audio: a headless browser still plays sound. The metronome specs
      // click through the Mac's speakers without it (heard 2026-12-24). Any
      // browser a test or smoke launches gets this flag.
      use: {
        ...devices['Desktop Chrome'],
        ...(process.env.CI ? {} : { channel: 'msedge' }),
        launchOptions: { args: ['--mute-audio'] },
      },
    },
    // #856: WebKit runs only on demand (`PW_WEBKIT=1 … --project=webkit
    // --workers=2`), locally, for the BarStock raster spike and the BarStock
    // print as page images, the section-label keep (#869: WebKit ignores
    // break-after inside columns, barstock-slug-keep.spec.ts), and the Home
    // specs (#1019: the pane's scroll, the pinned controls, the rotation and the address are the iPad's), and Upload a PDF, which connects Drive first on the iPad too. CI and the default local run stay chromium-only
    // (CI minutes; CI's Linux WebKit has different fonts from the iPad
    // anyway). More than 2 workers stall WebKit on the app's web font load.
    ...(process.env.PW_WEBKIT
      ? [{ name: 'webkit', use: { ...devices['Desktop Safari'] }, testMatch: /barstock-(raster|print|slug-keep)|home-(launcher|wide|narrow|browse-address)|drive-upload/ }]
      : []),
  ],
  webServer: {
    command: 'npm run dev:e2e',
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
