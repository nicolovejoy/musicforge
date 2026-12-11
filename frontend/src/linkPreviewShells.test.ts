import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * how-it-works.html is an extra app shell, served only at its own path by a
 * vercel.json rewrite, so link scrapers (which read static HTML and never run
 * the SPA) get a page-specific preview card. These tests pin three things:
 * the shell carries a DISTINCT card from index.html, it is otherwise the same
 * shell as index.html (a drift there would give those visitors a subtly
 * different app), and the rewrite sits ahead of the SPA catch-all — behind
 * it, the rewrite is dead and the page silently falls back to the site card.
 */
const root = path.resolve(__dirname, '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

const index = read('index.html');

/** The first-paint appearance stamp, whole: both shells must carry the same text (#563). */
const bootScript = read('index.html').match(/<script data-appearance-boot>[\s\S]*?<\/script>/)?.[0] ?? '';
const vercel = JSON.parse(read('vercel.json')) as {
  rewrites: { source: string; destination: string }[];
};

/** Every shell other than index.html, with the route it must be served at. */
const SHELLS = [
  { file: 'how-it-works.html', route: '/how-it-works', image: 'og-how-it-works.png' },
] as const;

function meta(html: string, attr: 'property' | 'name', key: string): string | undefined {
  const re = new RegExp(`<meta\\s+${attr}="${key}"\\s+content="([^"]*)"`);
  return html.match(re)?.[1];
}

describe.each(SHELLS)('$file link-preview shell', ({ file, route, image }) => {
  const shell = read(file);
  const origin = 'https://www.musicforge.org';

  it('declares its own Open Graph + Twitter image, distinct from the site card', () => {
    expect(meta(index, 'property', 'og:image')).toBe(`${origin}/og.png`);
    expect(meta(shell, 'property', 'og:image')).toBe(`${origin}/${image}`);
    expect(meta(shell, 'name', 'twitter:image')).toBe(`${origin}/${image}`);
    expect(meta(shell, 'property', 'og:url')).toBe(`${origin}${route}`);
    expect(meta(shell, 'property', 'og:title')).not.toBe(meta(index, 'property', 'og:title'));
    expect(meta(shell, 'name', 'twitter:card')).toBe('summary_large_image');
  });

  it('is otherwise the same app shell as index.html', () => {
    expect(bootScript).toContain('data-appearance-boot');
    for (const marker of [
      '<script type="module" src="/src/main.tsx"></script>',
      '<div id="root"></div>',
      '<link rel="manifest" href="/manifest.json" />',
      '<meta name="apple-mobile-web-app-capable" content="yes" />',
      'https://prompt-labs.org/beacon.js',
      'name="theme-color"',
      bootScript,
    ]) {
      expect(shell, marker).toContain(marker);
      expect(index, marker).toContain(marker);
    }
  });

  it('self-hosts its typeface — no Google Fonts link in either shell', () => {
    for (const html of [index, shell]) {
      expect(html).not.toContain('fonts.googleapis.com');
      expect(html).not.toContain('fonts.gstatic.com');
      expect(html).not.toContain('Barlow');
    }
  });

  it('paints the paper ground before React mounts', () => {
    expect(meta(index, 'name', 'theme-color')).toBe('#F7F4EE');
    expect(meta(shell, 'name', 'theme-color')).toBe('#F7F4EE');
  });

  it('is what Vercel serves at its route, ahead of the SPA catch-all', () => {
    const sources = vercel.rewrites.map((r) => r.source);
    const idx = sources.indexOf(route);
    // The SPA catch-all: every path but /engine/ (a missing engine file is a 404, #834)
    // and /assets/ (a missing hashed build file is a 404).
    const catchAll = sources.indexOf('/((?!engine/|assets/).*)');
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(vercel.rewrites[idx].destination).toBe(`/${file}`);
    expect(idx).toBeLessThan(catchAll);
  });
});

describe('link-preview shells as a set', () => {
  it('keeps installed-app launch colors on the paper ground before the shell loads', () => {
    const manifest = JSON.parse(read('public/manifest.json'));
    expect(manifest.background_color).toBe('#F7F4EE');
    expect(manifest.theme_color).toBe('#F7F4EE');
  });

  it('no two shells share a card — sibling links in one thread must be told apart', () => {
    const images = SHELLS.map(({ file }) => meta(read(file), 'property', 'og:image'));
    expect(new Set(images).size).toBe(images.length);
  });

  it('the cross-origin beacon tag opts into CORS in every shell — #360', () => {
    // Without crossorigin="anonymous" the browser masks any error thrown by a
    // cross-origin script as a bare "Script error." with no message, file or
    // stack, which is exactly the opaque card the dashboard Errors panel was
    // full of. The attribute must sit on the beacon TAG — asserting the bare
    // string appears somewhere in the file would also be satisfied by the
    // unrelated `<link rel="preconnect" ... crossorigin>` or by a comment.
    const beaconTag = /<script\b[^>]*\bcrossorigin="anonymous"[^>]*\bsrc="https:\/\/prompt-labs\.org\/beacon\.js"[^>]*>/;
    for (const file of ['index.html', ...SHELLS.map((s) => s.file)]) {
      expect(read(file), file).toMatch(beaconTag);
    }
  });

  it('every extra shell is a Vite build input — otherwise it never reaches dist/', () => {
    // A shell that exists, is rewritten to, and is never built is the one
    // failure the other tests all pass through: Vercel would rewrite /route to
    // a file that isn't in dist/, i.e. a 404 where a page used to be.
    // Match the rollup input entry specifically — a bare filename substring is
    // also satisfied by the block comment above those entries, which made an
    // earlier version of this test pass with the input line deleted.
    const viteConfig = read('vite.config.ts');
    for (const { file } of SHELLS) {
      expect(viteConfig, file).toMatch(
        new RegExp(`path\\.resolve\\(__dirname, ['"]${file.replace('.', '\\.')}['"]\\)`)
      );
    }
  });
});
