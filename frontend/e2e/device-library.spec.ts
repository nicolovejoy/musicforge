import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';

/**
 * Device library, Phase 2 (docs/superpowers/plans/2026-11-14-device-library-phase-2-the-device-loop.md):
 * on the switch, a signed-in account fills its score mirror with the catalog
 * owner's Cores from the public bucket, by hash, and keeps it current. There is
 * no LilyPond engine here: the spec proves the fill (requests, console line, the
 * mirror's IndexedDB), not the drawing.
 */

const MOCK_PDF = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'mock.pdf');
const BUCKET = 'https://musicforge-bundles.s3.amazonaws.com/neonscribe/';
const MIRROR_DB = 'musicforge-mirror-e2e-test-user';

const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

// The Include set and its version, as build_catalog.py's compute_include_version names it:
// the sha256 of each file's name (no folder) then its bytes, in name order, first 12 hex.
const INCLUDE_FILES: Record<string, string> = {
  'Include/a-macros.ily': '% the macros\n',
  'Include/b-layout.ily': '% the layout\n',
};
const INCLUDE_ZIP = zipSync(Object.fromEntries(Object.entries(INCLUDE_FILES).map(([n, t]) => [n, strToU8(t)])));
const INCLUDE_VERSION = (() => {
  const hash = createHash('sha256');
  for (const name of Object.keys(INCLUDE_FILES).sort()) {
    hash.update(name.slice('Include/'.length));
    hash.update(INCLUDE_FILES[name]);
  }
  return hash.digest('hex').slice(0, 12);
})();

const coreText = (n: number, rev = 0) => `\\version "2.24.0"\n% Library Song ${n}, revision ${rev}\n`;
const ids = [1, 2, 3].map((n) => `neonscribe/library-song-${n}`);

const formUrlOf = (coreSha256: string) => `${BUCKET}forms/v1/${coreSha256}.json`;
const isForm = (url: string) => url.includes('/forms/');
const nonFormRequests = (stub: Stub) => stub.requests.filter((u) => !isForm(u));
const formRequests = (stub: Stub) => [...new Set(stub.requests.filter(isForm))].sort();

// The smallest file parseCoreForm accepts (src/lib/coreForm.ts): the library holds it, nothing here draws it.
const formFor = (coreSha256: string, n: number) => JSON.stringify({
  schema: 1, title: `Library Song ${n}`, key: 'c', coreSha256,
  measures: [], order: [], sections: [], texts: [], unresolved: [],
});

interface Stub {
  /** Revision of each of the three Cores the catalog names. */
  revs: number[];
  /** Core hashes the bucket answers 403 for. */
  missing: Set<string>;
  /** Core hashes whose form file the bucket answers 403 for. */
  missingForms: Set<string>;
  /** Bucket requests seen. */
  requests: string[];
}

const newStub = (): Stub => ({ revs: [0, 0, 0], missing: new Set(), missingForms: new Set(), requests: [] });

async function installMocks(page: Page, stub: Stub) {
  await page.route('**/api/v2/catalog**', (route) => {
    const songs = [1, 2, 3].map((n, i) => ({
      title: `Library Song ${n}`,
      default_key: 'c',
      format: 'standard',
      chart_id: ids[i],
      chart_sha256: sha256(coreText(n, stub.revs[i])),
    }));
    return route.fulfill({ json: { songs, total: songs.length, providers: { standard: { includeVersion: INCLUDE_VERSION } } } });
  });
  await page.route('**/api/v2/songs?**', (route) => route.fulfill({ json: { songs: [], total: 0, limit: 50, offset: 0 } }));
  // Nothing asks GitHub for a release on load; this stays so a spec can never reach the real API.
  await page.route('https://api.github.com/**', (route) => route.fulfill({ status: 404, json: {} }));

  const files = new Map<string, Uint8Array>();
  files.set(`${BUCKET}includes/${INCLUDE_VERSION}.zip`, INCLUDE_ZIP);
  for (const n of [1, 2, 3]) {
    for (const rev of [0, 1]) {
      const bytes = strToU8(coreText(n, rev));
      const hash = sha256(bytes);
      files.set(`${BUCKET}cores/${hash}.ly`, bytes);
      files.set(formUrlOf(hash), strToU8(formFor(hash, n)));
    }
  }
  await page.route(`${BUCKET}**`, (route) => {
    const url = route.request().url();
    stub.requests.push(url);
    const headers = { 'access-control-allow-origin': '*' };
    const body = files.get(url);
    const hash = /cores\/([0-9a-f]{64})\.ly$/.exec(url)?.[1];
    const formHash = /forms\/v1\/([0-9a-f]{64})\.json$/.exec(url)?.[1];
    // The bucket grants no listing, so a file it does not have answers 403.
    if (!body || (hash && stub.missing.has(hash)) || (formHash && stub.missingForms.has(formHash))) return route.fulfill({ status: 403, headers, body: '' });
    return route.fulfill({ status: 200, headers, body: Buffer.from(body) });
  });

  // An in-memory Drive that holds nothing: the library needs no Drive chart.
  await page.addInitScript(() => {
    localStorage.setItem('e2e-drive-seed', JSON.stringify({ charts: [], drafts: [] }));
  });
}

const forceSwitchOn = (page: Page) =>
  page.addInitScript(() => { localStorage.setItem('e2e-force-render-switch', 'on'); });

function libraryLines(page: Page): string[] {
  const lines: string[] = [];
  page.on('console', (msg) => {
    if (msg.text().startsWith('[library]')) lines.push(msg.text());
  });
  return lines;
}

/** The mirror's `rel:` scores (key → version, Include version) and its Include versions. */
async function readMirror(page: Page) {
  return page.evaluate((name) => new Promise<{ scores: Record<string, { version: string; includeVersion?: string }>; includes: string[] }>((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['scores', 'includes'], 'readonly');
      const scores = tx.objectStore('scores').getAll();
      const includes = tx.objectStore('includes').getAllKeys();
      tx.oncomplete = () => {
        const out: Record<string, { version: string; includeVersion?: string }> = {};
        for (const s of scores.result as { key: string; version: string; includeVersion?: string }[]) {
          if (s.key.startsWith('rel:')) out[s.key] = { version: s.version, includeVersion: s.includeVersion };
        }
        db.close();
        resolve({ scores: out, includes: includes.result as string[] });
      };
      tx.onerror = () => reject(tx.error);
    };
  }), MIRROR_DB);
}

/** The forms database's keys (the form pass stores one form per Core hash), [] before the database exists. */
async function readFormKeys(page: Page): Promise<string[]> {
  return page.evaluate(async (name) => {
    if (!(await indexedDB.databases()).some((d) => d.name === name)) return [];
    return new Promise<string[]>((resolve, reject) => {
      const req = indexedDB.open(name);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('forms')) { db.close(); resolve([]); return; }
        const keys = db.transaction('forms', 'readonly').objectStore('forms').getAllKeys();
        keys.onsuccess = () => { db.close(); resolve((keys.result as IDBValidKey[]).map(String)); };
        keys.onerror = () => reject(keys.error);
      };
    });
  }, `${MIRROR_DB}-forms`);
}

/** The form pass runs after the Core pass's line: wait until it holds a form for each of these Cores. */
async function waitForForms(page: Page, coreSha256s: string[]) {
  await expect.poll(async () => (await readFormKeys(page)).sort(), { timeout: 15_000 }).toEqual([...coreSha256s].sort());
}

/**
 * Load the app and wait for the first fill's line. The dev server runs React's
 * StrictMode, which fetches the catalog twice: the second answer is a new row
 * list and runs one more pass, silent unless a Core is missing (it is asked again).
 */
async function loadAndFill(page: Page, lines: string[]) {
  await page.goto('/');
  await expect.poll(() => lines.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
}

/** Give a pass that should say nothing the time to have said something. */
async function settle(page: Page, catalogSeen: () => boolean) {
  await expect.poll(catalogSeen, { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(2_000);
}

test('an account with no Drive fills the device library on load', async ({ page }) => {
  const stub = newStub();
  await installMocks(page, stub);
  await forceSwitchOn(page);
  const lines = libraryLines(page);

  await loadAndFill(page, lines);
  expect(lines[0]).toMatch(/^\[library\] fill: 3 fetched \(0 changed\)/);
  expect(lines[0]).toContain(`Include ${INCLUDE_VERSION}`);
  expect(nonFormRequests(stub)).toHaveLength(4);
  expect(stub.requests.filter((u) => u.includes('/cores/'))).toHaveLength(3);
  expect(stub.requests.filter((u) => u.endsWith(`/includes/${INCLUDE_VERSION}.zip`))).toHaveLength(1);
  // The form pass follows the Core pass: one form per row, by the Core's hash.
  await waitForForms(page, [1, 2, 3].map((n) => sha256(coreText(n))));
  expect(formRequests(stub)).toEqual([1, 2, 3].map((n) => formUrlOf(sha256(coreText(n)))).sort());

  const mirror = await readMirror(page);
  expect(mirror.includes).toEqual([INCLUDE_VERSION]);
  expect(mirror.scores).toEqual(Object.fromEntries([1, 2, 3].map((n, i) => [
    `rel:${ids[i]}`, { version: sha256(coreText(n)), includeVersion: INCLUDE_VERSION },
  ])));
  expect(lines).toHaveLength(1);
});

test('a reload fetches nothing and says nothing', async ({ page }) => {
  const stub = newStub();
  await installMocks(page, stub);
  await forceSwitchOn(page);
  const lines = libraryLines(page);
  await loadAndFill(page, lines);
  // The steady state starts once the forms are held too.
  await waitForForms(page, [1, 2, 3].map((n) => sha256(coreText(n))));

  stub.requests.length = 0;
  lines.length = 0;
  let catalogSeen = false;
  page.on('response', (r) => { if (r.url().includes('/api/v2/catalog')) catalogSeen = true; });
  await page.reload();
  await settle(page, () => catalogSeen);
  // Any request to the bucket, a form included, would show here.
  expect(stub.requests).toEqual([]);
  expect(lines).toEqual([]);
  expect(Object.keys((await readMirror(page)).scores)).toHaveLength(3);
});

test('a changed row is fetched alone', async ({ page }) => {
  const stub = newStub();
  await installMocks(page, stub);
  await forceSwitchOn(page);
  const lines = libraryLines(page);
  await loadAndFill(page, lines);
  await waitForForms(page, [1, 2, 3].map((n) => sha256(coreText(n))));

  stub.requests.length = 0;
  lines.length = 0;
  stub.revs = [0, 1, 0];
  await page.reload();
  await expect.poll(() => lines.length, { timeout: 15_000 }).toBe(1);
  expect(lines[0]).toMatch(/^\[library\] update: 1 fetched \(1 changed\)/);
  expect(nonFormRequests(stub)).toEqual([`${BUCKET}cores/${sha256(coreText(2, 1))}.ly`]);
  // The changed Core's form is fetched alone too; the other two are held, and the old one is dropped.
  await waitForForms(page, [sha256(coreText(1)), sha256(coreText(2, 1)), sha256(coreText(3))]);
  expect(formRequests(stub)).toEqual([formUrlOf(sha256(coreText(2, 1)))]);
  expect((await readMirror(page)).scores[`rel:${ids[1]}`].version).toBe(sha256(coreText(2, 1)));
});

test('a file the bucket does not have is left to the server', async ({ page }) => {
  const stub = newStub();
  stub.missing.add(sha256(coreText(3)));
  await installMocks(page, stub);
  await forceSwitchOn(page);
  const lines = libraryLines(page);

  await loadAndFill(page, lines);
  expect(lines[0]).toMatch(/^\[library\] fill: 2 fetched \(0 changed\)/);
  expect(lines[0]).toContain('1 missing');
  expect(Object.keys((await readMirror(page)).scores).sort()).toEqual([`rel:${ids[0]}`, `rel:${ids[1]}`]);
});

test('a form the bucket does not have is asked again on the next pass', async ({ page }) => {
  const stub = newStub();
  const missingForm = sha256(coreText(2));
  stub.missingForms.add(missingForm);
  await installMocks(page, stub);
  await forceSwitchOn(page);
  const lines = libraryLines(page);

  await loadAndFill(page, lines);
  await waitForForms(page, [sha256(coreText(1)), sha256(coreText(3))]);
  // The Cores are all held: the missing form is the only thing left to ask for.
  expect((await readMirror(page)).scores).toHaveProperty([`rel:${ids[1]}`]);

  stub.requests.length = 0;
  await page.reload();
  await expect.poll(() => formRequests(stub), { timeout: 15_000 }).toEqual([formUrlOf(missingForm)]);
  expect(nonFormRequests(stub)).toEqual([]);
  expect(await readFormKeys(page)).not.toContain(missingForm);
});

test('with the device library off nothing is fetched and the server draws', async ({ page }) => {
  const stub = newStub();
  await installMocks(page, stub);
  await forceSwitchOn(page);
  // The server draws once the library is off: the same PDF mock as smoke.spec.ts.
  await page.route('**/api/v2/generate**', (route) =>
    route.fulfill({ json: { url: '/e2e-mock.pdf', cached: false, generation_time_ms: 1 } })
  );
  await page.route('**/e2e-mock.pdf', (route) =>
    route.fulfill({ path: MOCK_PDF, contentType: 'application/pdf' })
  );
  const lines = libraryLines(page);
  const renderLines: string[] = [];
  page.on('console', (m) => { if (m.text().startsWith('[render]')) renderLines.push(m.text()); });
  await loadAndFill(page, lines);
  expect(Object.keys((await readMirror(page)).scores)).toHaveLength(3);

  await page.evaluate(() => localStorage.setItem('e2e-force-device-library', 'off'));
  // One row has changed since the fill, so a loop that was running would fetch
  // that Core: the empty request list and no `[library]` line prove the loop is
  // stopped (App.tsx passes `enabled: false`), not merely that nothing was due.
  stub.revs[1] = 1;
  stub.requests.length = 0;
  lines.length = 0;
  let catalogSeen = false;
  page.on('response', (r) => { if (r.url().includes('/api/v2/catalog')) catalogSeen = true; });
  await page.reload();
  await settle(page, () => catalogSeen);
  expect(stub.requests).toEqual([]);
  expect(lines).toEqual([]);
  // Off deletes nothing.
  expect(Object.keys((await readMirror(page)).scores)).toHaveLength(3);

  await page.goto('/browse');
  await page.getByText('Library Song 1', { exact: true }).first().click();
  await expect.poll(() => renderLines).toContain('[render] Library Song 1: server (device library off)');
});

test('off the switch nothing is fetched', async ({ page }) => {
  const stub = newStub();
  await installMocks(page, stub);
  const lines = libraryLines(page);
  let catalogSeen = false;
  page.on('response', (r) => { if (r.url().includes('/api/v2/catalog')) catalogSeen = true; });

  await page.goto('/');
  await settle(page, () => catalogSeen);
  expect(stub.requests).toEqual([]);
  expect(lines).toEqual([]);
  const names = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
  expect(names).not.toContain(MIRROR_DB);
});
