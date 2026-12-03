// Usage: SMOKE_PROFILE=<profile> tools/smoke/open-profile.sh (in the background), then node tools/smoke/readability-sweep.mjs [base-url] [--with-charts]
//   Read-only AA sweep of prod (default https://www.musicforge.org) under Paper and Studio; SMOKE_CDP_PORT (default 9333). Exit 1 on any failure.
//   By default it opens no chart: every /song/* route (the PDF viewer, the BarStock viewer, the bad song URL) is skipped.
//   --with-charts opts back in. WARNING: that loads the prod render service. A chart open goes through
//   /api/v2/generate, which can compile LilyPond, and the backend shares its 8 request slots with those
//   compiles (it stopped answering 19:25-19:49 UTC on 2026-10-29, right after a run that opened charts).
//   Use it once, deliberately, never in a loop.
//
// The same sampler as frontend/e2e/readability-sweep.spec.ts (frontend/e2e/readability.js) and the same
// ratio maths (frontend/src/utils/contrast.ts, transpiled here since this is plain Node). It walks routes,
// and with --with-charts opens the two viewers; it clicks nothing but the chart (to show the viewer toolbar,
// which only a chart click does) and opens no modal, so About (a Settings sheet), Chart Options, Add to Setlist
// and the overflow menu are e2e-only. Opening a viewer does log a
// History entry in this browser, as any visit would. The appearance it found is put back at the end.
import { readFileSync } from 'node:fs';

const frontend = new URL('../../frontend/', import.meta.url);
const { chromium } = await import(new URL('node_modules/playwright/index.mjs', frontend));
const { default: ts } = await import(new URL('node_modules/typescript/lib/typescript.js', frontend));
const { judgeSample, floor2, sampleReadability } = await import(new URL('e2e/readability.js', frontend));
const { showViewerToolbar } = await import(new URL('e2e/viewerChrome.js', frontend));

/** Import one dependency-free TS module from frontend/src (no loader in plain Node). */
async function importTs(path) {
  const source = readFileSync(new URL(path, frontend), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
}
const contrast = await importTs('src/utils/contrast.ts');
const { toSongSlug } = await importTs('src/utils/songSlug.ts');

const args = process.argv.slice(2);
const withCharts = args.includes('--with-charts');
const unknown = args.filter((a) => a.startsWith('--') && a !== '--with-charts');
if (unknown.length) throw new Error(`unknown flag(s): ${unknown.join(' ')} (the only flag is --with-charts)`);
const base = (args.find((a) => !a.startsWith('--')) ?? 'https://www.musicforge.org').replace(/\/$/, '');
const port = process.env.SMOKE_CDP_PORT ?? '9333';
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const ctx = browser.contexts()[0];
const page = ctx.pages().find((p) => p.url().startsWith('http')) ?? ctx.pages()[0] ?? await ctx.newPage();

const settle = () => page.waitForFunction(() => document.getAnimations().every((a) =>
  a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity), null, { timeout: 10_000 }).catch(() => {});
// #853: the viewer toolbar shows on a click on the chart, not on mouse movement.
const wakeToolbar = () => showViewerToolbar(page);

/** Find one LilyPond and one BarStock song in the live catalog: Browse's own
 *  request, or, when the app boots from its cached copy and makes none, that copy. */
async function pickSongs() {
  const catalog = page.waitForResponse((r) => r.url().includes('/api/v2/catalog') && r.ok(), { timeout: 15_000 })
    .then((r) => r.json()).catch(() => null);
  await page.goto(`${base}/browse`);
  const fetched = await catalog;
  const { songs } = fetched ?? await page.evaluate(async () => {
    const cached = await (await caches.open('musicforge-catalog-v1')).match('/__catalog-cache/v1');
    return cached ? cached.json() : { songs: [] };
  });
  const pdf = songs.find((s) => s.format === 'standard');
  const barstock = songs.find((s) => s.format === 'barstock');
  return { pdf: pdf && toSongSlug(pdf.title), barstock: barstock && toSongSlug(barstock.title) };
}

const ROUTE_WAIT_MS = 2500;
function routes(songs) {
  // Without --with-charts no /song/* route is visited at all (see the usage note).
  // Names match the e2e spec's surfaces; `scope` is what is sampled, `ready` what is waited for.
  const at = (path, scope = 'main', ready = 'main') => ({ path, scope, ready });
  return [
    { name: '/', ...at('/', 'body') },
    { name: '/browse', ...at('/browse') },
    { name: '/setlists', ...at('/setlists') },
    { name: '/history', ...at('/history') },
    { name: '/songforge', ...at('/songforge') },
    { name: '/settings', ...at('/settings') },
    withCharts && { name: 'bad song URL', ...at('/song/not-a-real-song-at-all', '[data-testid="song-not-found"]', '[data-testid="song-not-found"]') },
    withCharts && songs.pdf && { name: 'PDF viewer', viewer: true, ...at(`/song/${songs.pdf}`, 'body', '.react-pdf__Page__canvas') },
    withCharts && songs.barstock && { name: 'BarStock viewer', viewer: true, ...at(`/song/${songs.barstock}`, 'body', '.sbv-page') },
  ].filter(Boolean);
}

const failures = [];
/** Routes that never rendered: a walk that skipped them proved nothing, so they fail the run too. */
let unreached = 0;
const notes = ['/about: not a route (it redirects to /); About is a Settings sheet, which this read-only walk does not open.'];
if (!withCharts) notes.push('charts: skipped every /song/* route (PDF viewer, BarStock viewer, bad song URL); pass --with-charts to open them (loads the prod render service).');
const found = await page.evaluate(() => localStorage.getItem('mf.appearance')).catch(() => null);
const startUrl = page.url();
try {
  const songs = withCharts ? await pickSongs() : {};
  if (withCharts && !songs.pdf) { unreached++; notes.push('PDF viewer: no LilyPond song in the catalog.'); }
  if (withCharts && !songs.barstock) { unreached++; notes.push('BarStock viewer: no BarStock song in the catalog.'); }
  for (const appearance of ['light', 'dark']) {
    const mode = appearance === 'light' ? 'Paper' : 'Studio';
    await page.evaluate((value) => localStorage.setItem('mf.appearance', value), appearance);
    for (const route of routes(songs)) {
      await page.goto(`${base}${route.path}`);
      const theme = await page.locator('html').getAttribute('data-theme');
      if (theme !== appearance) throw new Error(`${route.name}: html[data-theme] is ${theme}, expected ${appearance}`);
      try {
        await page.locator(route.ready).first().waitFor({ timeout: 30_000 });
      } catch {
        unreached++;
        notes.push(`${route.name} (${mode}): ${route.ready} never appeared; skipped.`);
        continue;
      }
      await page.waitForTimeout(ROUTE_WAIT_MS); // live data (Firestore, Drive) lands after first paint
      if (route.viewer) await wakeToolbar();
      await settle();
      const { samples, error } = await page.locator(route.scope).first().evaluate(sampleReadability);
      if (error) throw new Error(`${route.name}: ${error}`);
      const results = samples.map((s) => judgeSample(s, contrast));
      const below = results.filter((r) => r.ratio < r.floor);
      console.log(`${below.length ? 'FAIL' : 'ok  '}  ${route.name.padEnd(16)} ${mode.padEnd(6)} ${String(results.length).padStart(4)} texts, ${below.length} below AA`);
      const seen = new Map();
      for (const r of below) {
        const key = `${r.text}|${floor2(r.ratio)}`;
        if (seen.has(key)) { seen.get(key).count++; continue; }
        const row = { route: route.name, mode, ratio: floor2(r.ratio), floor: r.floor, text: r.text, ink: r.ink, where: r.where, count: 1 };
        seen.set(key, row);
        failures.push(row);
      }
    }
  }
} finally {
  await page.waitForLoadState().catch(() => {}); // a navigation in flight would swallow the restore
  await page.evaluate((value) => {
    if (value === null) localStorage.removeItem('mf.appearance');
    else localStorage.setItem('mf.appearance', value);
  }, found).catch(() => {});
  await page.goto(startUrl.startsWith('http') ? startUrl : `${base}/`).catch(() => {});
}

console.log('');
for (const f of failures) {
  const text = f.text.length > 60 ? `${f.text.slice(0, 57)}...` : f.text;
  console.log(`${f.route} | ${f.mode} | ${f.ratio.toFixed(2)}:1 (needs ${f.floor}) | ${JSON.stringify(text)}${f.count > 1 ? ` x${f.count}` : ''} | ink ${f.ink} | ${f.where.slice(0, 90)}`);
}
for (const note of notes) console.log(`note: ${note}`);
console.log(`\n${failures.length} distinct failure(s), ${unreached} route(s) not reached; appearance restored to ${found ?? '(unset)'}.`);
// Exit without closing: the browser stays open, as with cdp-run.mjs.
process.exit(failures.length || unreached ? 1 : 0);
