import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page, type Route } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';

/**
 * #970: a direct link to a chart (`/song/:slug`) must wait for "render on
 * device" to settle before it asks for the chart. Reloaded on a chart URL with
 * the render switch on, the route used to run before App had installed the
 * on-device renderer, so the open went to the server (`/api/v2/generate`):
 * online that drew the chart the slow way, offline it failed and the person
 * landed on Browse.
 *
 * The switch is forced on through the e2e seam. The library fill puts a real
 * Core in the score mirror, the first open engraves it with the real LilyPond
 * engine (public/engine/lilypond/, from scripts/lilypond-engine/fetch-engine.mjs)
 * and caches the PDF, and the reload must draw it from the device again with
 * no server request.
 *
 * What this does NOT prove: it is not a regression test for the gate. Under e2e
 * the switch is known and the mirror exists from the first render, and the
 * catalog arrives over a fetch, so the renderer is installed before SongRoute
 * can act and the spec also passes with `renderReady` forced to true. The gate
 * is covered by songRouteLogic's and SongRoute's unit tests and the prod smoke.
 * This is the end-to-end check that the offline direct-link path engraves here.
 *
 * "Offline" here is the network the app reaches out to going dark (the API, the
 * public bucket, GitHub: every request the specs mock), not Playwright's
 * `context.setOffline`: the e2e dev server has no service worker (vite.config.ts
 * devOptions), so an offline context cannot reload the page's own document.
 */

const FRONTEND = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOCK_PDF = path.join(FRONTEND, 'e2e', 'fixtures', 'mock.pdf');

// Needs the engine in public/engine/lilypond/<build>/ (git-ignored; from
// `node scripts/lilypond-engine/fetch-engine.mjs`). CI's e2e job does not fetch
// it, so there, and anywhere the engine is absent, this skips (as engine-soak-page.spec.ts).
const { build } = JSON.parse(readFileSync(path.join(FRONTEND, 'engine', 'lilypond', 'engine-pin.json'), 'utf8')) as { build: string };
const ENGINE_PRESENT = existsSync(path.join(FRONTEND, 'public', 'engine', 'lilypond', build, 'manifest.json'));
const BUCKET = 'https://musicforge-bundles.s3.amazonaws.com/neonscribe/';
const CHART_ID = 'neonscribe/all-of-me';

const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

// A Core the wrapper can engrave on its own: the wrapper includes only english.ly
// and the Core, and the Core ignores the wrapper's key variables.
const CORE_TEXT = `\\version "2.24.0"\n\\score { \\relative c' { c4 d e f } \\layout { } }\n`;
const CORE_SHA = sha256(CORE_TEXT);

// The Include set and its version, as build_catalog.py's compute_include_version names it
// (see device-library.spec.ts): sha256 of each file's name then its bytes, first 12 hex.
const INCLUDE_NAME = 'a-macros.ily';
const INCLUDE_TEXT = '% the macros\n';
const INCLUDE_ZIP = zipSync({ [`Include/${INCLUDE_NAME}`]: strToU8(INCLUDE_TEXT) });
const INCLUDE_VERSION = createHash('sha256').update(INCLUDE_NAME).update(INCLUDE_TEXT).digest('hex').slice(0, 12);

const ALL_OF_ME = {
  title: 'All of Me',
  default_key: 'c',
  format: 'standard',
  chart_id: CHART_ID,
  chart_sha256: CORE_SHA,
  available_params: [],
  available_options: { toggles: [], choices: {} },
  has_lyrics: false,
};

interface Network {
  /** False: every mocked request is refused, as with no connection. */
  up: boolean;
  /** Requests to the server's PDF route, which an on-device open never makes. */
  generate: string[];
}

async function installMocks(page: Page, net: Network) {
  // Each handler answers, or refuses the request while the network is down.
  const when = (answer: (route: Route) => Promise<void>) => (route: Route) =>
    net.up ? answer(route) : route.abort('internetdisconnected');

  await page.route('**/api/v2/catalog**', when((route) =>
    route.fulfill({ json: { songs: [ALL_OF_ME], total: 1, providers: { standard: { includeVersion: INCLUDE_VERSION } } } })
  ));
  await page.route('**/api/v2/songs?**', when((route) =>
    route.fulfill({ json: { songs: [ALL_OF_ME], total: 1, limit: 50, offset: 0 } })
  ));
  // The server draws only if the open wrongly goes to it: counted, whether or
  // not it answers, so a failure is the count and not a hung page.
  await page.route('**/api/v2/generate**', (route) => {
    net.generate.push(route.request().url());
    return when((r) => r.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } }))(route);
  });
  await page.route('**/e2e-mock.pdf', when((route) => route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' })));
  // Nothing asks GitHub for a release on load; this stays so a spec can never reach the real API.
  await page.route('https://api.github.com/**', when((route) => route.fulfill({ status: 404, json: {} })));

  const files = new Map<string, Uint8Array>([
    [`${BUCKET}includes/${INCLUDE_VERSION}.zip`, INCLUDE_ZIP],
    [`${BUCKET}cores/${CORE_SHA}.ly`, strToU8(CORE_TEXT)],
  ]);
  await page.route(`${BUCKET}**`, when((route) => {
    const body = files.get(route.request().url());
    const headers = { 'access-control-allow-origin': '*' };
    if (!body) return route.fulfill({ status: 403, headers, body: '' });
    return route.fulfill({ status: 200, headers, body: Buffer.from(body) });
  }));

  await page.addInitScript(() => {
    // An in-memory Drive that holds nothing: the library needs no Drive chart.
    localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
    localStorage.setItem('e2e-force-render-switch', 'on');
  });
}

function consoleLines(page: Page, prefix: string): string[] {
  const lines: string[] = [];
  page.on('console', (msg) => {
    if (msg.text().startsWith(prefix)) lines.push(msg.text());
  });
  return lines;
}

test('a direct link reloaded with the server unreachable is engraved on the device, not asked of the server', { tag: '@engine' }, async ({ page }) => {
  test.skip(!ENGINE_PRESENT, `no engine at public/engine/lilypond/${build}/: run scripts/lilypond-engine/fetch-engine.mjs`);
  test.setTimeout(120_000);
  const net: Network = { up: true, generate: [] };
  await installMocks(page, net);
  const libraryLines = consoleLines(page, '[library]');
  const renderLines = consoleLines(page, '[render]');
  const engravedHere = () => renderLines.some((l) => l.startsWith('[render] All of Me: engraved here'));

  // The device holds Eric's charts first: the fill reads the Core into the mirror.
  await page.goto('/');
  await expect.poll(() => libraryLines.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  expect(libraryLines[0]).toMatch(/^\[library\] fill: 1 fetched/);

  // Online, by direct link: engraved here, and the server is never asked.
  await page.goto('/song/all-of-me?key=f');
  await expect.poll(engravedHere, { timeout: 60_000 }).toBe(true);
  expect(net.generate).toEqual([]);

  // Offline, the same reload: the cached engraving, no request to the server,
  // still on the chart's URL (not bounced to Browse).
  renderLines.length = 0;
  net.up = false;
  await page.reload();
  await expect.poll(engravedHere, { timeout: 30_000 }).toBe(true);
  expect(net.generate).toEqual([]);
  await expect(page).toHaveURL(/\/song\/all-of-me/);
});
