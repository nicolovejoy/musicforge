import { test, expect, type Page } from '@playwright/test';

/**
 * The public pages (/about, /how-it-works, /privacy, /terms) share one shell
 * and must load for a signed-out visitor with no sign-in wall. /camp is retired
 * and redirects to /how-it-works.
 *
 * `e2e-force-signed-out` is the spec-only seam that makes the `!user` branch of
 * App.tsx reachable under `vite --mode e2e` (see join-link-landing.spec.ts).
 */

async function forceSignedOut(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('e2e-force-signed-out', 'true');
  });
}

const PAGES = [
  { path: '/about', heading: 'Lead sheets by Eric, an app by Nico', navLabel: 'About' },
  { path: '/how-it-works', heading: 'The right chart, in your key, the moment the leader picks a song.', navLabel: 'How it works' },
  // One page at two addresses: /privacy opens it at the Privacy part.
  { path: '/privacy', heading: 'Terms and privacy', navLabel: 'Privacy' },
  { path: '/terms', heading: 'Terms and privacy', navLabel: 'Terms' },
  // /camp redirects (client side, and at the edge on Vercel) to /how-it-works.
  { path: '/camp', heading: 'The right chart, in your key, the moment the leader picks a song.', navLabel: 'How it works' },
];

for (const { path, heading, navLabel } of PAGES) {
  test(`signed-out ${path} shows its page inside the public shell, no sign-in wall`, async ({ page }) => {
    await forceSignedOut(page);
    await page.goto(path);

    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'MusicForge pages' });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('link', { name: navLabel })).toHaveAttribute('aria-current', 'page');
    // Signed out, the back link is "Sign in", and the sign-in screen is not shown.
    await expect(page.getByRole('link', { name: /Sign in/ })).toBeVisible();
    await expect(page.getByText('Sign in for your charts, setlists, and bands')).not.toBeVisible();
  });
}

test('signed out, the shell\'s MusicForge brand is a link home', async ({ page }) => {
  await forceSignedOut(page);
  await page.goto('/about');
  await expect(page.getByRole('link', { name: 'MusicForge', exact: true })).toHaveAttribute('href', '/');
});

/**
 * Signed in (the e2e seam mocks auth and a profile by default), the four pages
 * open inside the app: the usual TopNav, no second brand, no back link, and the
 * app's own <main>. Only the page nav, the content and the footer are the
 * shell's. Settings reads as the current tab since About is reached from there.
 */

const SONG = {
  title: 'Lush Life',
  default_key: 'af',
  format: 'standard',
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: false,
  composer: 'Billy Strayhorn',
};

async function installMocks(page: Page) {
  await page.route('**/api/v2/catalog**', (route) =>
    route.fulfill({ json: { songs: [SONG], total: 1 } })
  );
  await page.route('**/api/v2/songs?**', (route) =>
    route.fulfill({ json: { songs: [SONG], total: 1, limit: 50, offset: 0 } })
  );
}

for (const { path, heading, navLabel } of PAGES.filter((p) => p.path !== '/camp')) {
  test(`signed-in ${path} opens inside the app, under TopNav, with Settings current`, async ({ page }) => {
    await installMocks(page);
    await page.goto(path);

    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    // The app's TopNav is there, and Settings is the current tab.
    const topNav = page.locator('header', { has: page.getByRole('link', { name: 'Forge Songs' }) });
    await expect(topNav).toBeVisible();
    await expect(topNav.getByRole('link', { name: 'Settings' })).toHaveClass(/text-accent/);
    await expect(topNav.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
    await expect(topNav.getByRole('link', { name: 'Home' })).not.toHaveClass(/text-accent/);
    await expect(topNav.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current');
    // No light-shell frame: no back link, no second MusicForge brand, one <main>.
    await expect(page.getByRole('link', { name: /Back to the app|Sign in/ })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'MusicForge', exact: true })).toHaveCount(1);
    await expect(page.getByRole('main')).toHaveCount(1);
    // The row of four page links stays, with the current one marked.
    const nav = page.getByRole('navigation', { name: 'MusicForge pages' });
    await expect(nav.getByRole('link')).toHaveText(['About', 'How it works', 'Privacy', 'Terms']);
    await expect(nav.getByRole('link', { name: navLabel })).toHaveAttribute('aria-current', 'page');
    // The footer stays; the floating launcher does not double it.
    await expect(page.getByRole('button', { name: 'Send feedback' })).toHaveCount(1);
  });
}

/**
 * Signed in but with no profile yet (onboarding): the person must still be able
 * to read the pages, in the light shell, and neither the onboarding modal nor
 * the app's TopNav may take over. `e2e-force-no-profile` is the spec-only seam
 * (src/e2e/seam.ts) that keeps the e2e user signed in and drops the mock
 * profile. The first case is the control: at "/" the same setup does show the
 * onboarding modal, so the seam really does produce "user, no profile".
 */
async function forceNoProfile(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('e2e-force-no-profile', 'true');
  });
}

test('control: signed in with no profile, the app itself shows the onboarding modal', async ({ page }) => {
  await installMocks(page);
  await forceNoProfile(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome to MusicForge' })).toBeVisible();
});

for (const { path, heading } of PAGES.filter((p) => p.path !== '/camp')) {
  test(`signed in with no profile, ${path} shows the light shell with "Back to the app", no TopNav, no onboarding`, async ({ page }) => {
    await installMocks(page);
    await forceNoProfile(page);
    await page.goto(path);

    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    // The standalone shell: its back link says "Back to the app" (a known user), not "Sign in".
    await expect(page.getByRole('link', { name: 'Back to the app' })).toHaveAttribute('href', '/');
    await expect(page.getByRole('link', { name: /Sign in/ })).toHaveCount(0);
    // No app TopNav, no onboarding modal, no sign-in wall.
    await expect(page.getByRole('link', { name: 'Forge Songs' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Welcome to MusicForge' })).toHaveCount(0);
    await expect(page.getByText('Sign in for your charts, setlists, and bands')).toHaveCount(0);
    // The shell's own pieces: one <main>, the page nav, the footer's feedback button.
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.getByRole('navigation', { name: 'MusicForge pages' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send feedback' })).toHaveCount(1);
  });
}

test('signed-in footer Send feedback opens exactly one feedback dialog', async ({ page }) => {
  await installMocks(page);
  await page.goto('/about');
  await page.getByRole('button', { name: 'Send feedback' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(1);
});

test('signed-in, the page links move between public pages without leaving the app', async ({ page }) => {
  await installMocks(page);
  await page.goto('/settings');
  await page.getByRole('button', { name: 'About' }).click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.getByRole('heading', { level: 1, name: PAGES[0].heading })).toBeVisible();
  await page.getByRole('navigation', { name: 'MusicForge pages' }).getByRole('link', { name: 'Privacy' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Terms and privacy' })).toBeVisible();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole('link', { name: 'Forge Songs' })).toBeVisible();
});
