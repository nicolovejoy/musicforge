/**
 * The Firestore catalog source (subscribeFirestoreCatalog, readCatalogMetaRegistry)
 * against the Firestore emulator and the repository firestore.rules.
 *
 * Run: npm run test:emulator (starts the emulator on 8181, runs every emulator suite).
 *
 * Part A writes docs with the rules-bypassing fixtures client. Part B has lane 1's
 * own tool (tools/sync_catalog.py --apply) write them, run as a child process with
 * this process's env (emulators:exec sets FIRESTORE_EMULATOR_HOST), and checks that
 * a signed-in reader gets the rows and providers the /api/v2/catalog route would serve.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { doc, setDoc, Timestamp, type Firestore, type FirestoreError } from 'firebase/firestore';
import contract from '../../../tests/fixtures/catalog-row-contract.json';
import type { SongSummary } from '@/types/catalog';
import type { MetaSnapshot } from '@/hooks/catalogMetaLogic';
import { createEmulatorClients } from '../test/firestoreEmulator';
import { subscribeFirestoreCatalog } from './firestoreCatalogSource';

const clients = createEmulatorClients();
const fixtureDb = clients.fixtures();
const emulatorDb = clients.asUser('reader');

// catalogMetaRead reads the app's db; point it at the reader.
vi.mock('@/firebase', () => ({
  get db() { return emulatorDb; },
  auth: {},
}));

const { readCatalogMetaRegistry } = await import('./catalogMetaRead');

const SERVER_TIMEOUT_MS = 10_000;
/** Part A cases: past the helpers' 10 s, so a hang reports the helper's message. */
const PART_A_TIMEOUT = { timeout: 20_000 };

// argv 1 is the repo root, argv 2 the temp dir (tests/test_catalog_sync_emulator.py:96-111).
const BUILD_CATALOG_PY = `
import json, sys
from pathlib import Path
root, out = Path(sys.argv[1]), Path(sys.argv[2])
sys.path.insert(0, str(root / 'tests'))
sys.path.insert(0, str(root))
import build_catalog
from test_catalog_sync_emulator import song_rows
conn = build_catalog.create_database(out / 'catalog.db')
for row in song_rows():
    build_catalog.insert_song(conn, row)
conn.execute("INSERT INTO metadata (key, value) VALUES ('providers', ?)", (json.dumps({'standard': {'id': 'standard', 'name': 'Eric Royer', 'includeVersion': 'abc123'}, 'custom': {'id': 'custom', 'name': 'Custom Charts', 'includeVersion': 'abc123'}}),))
conn.execute("INSERT INTO metadata (key, value) VALUES ('built_at', '2026-11-09T16:51:00')")
conn.commit()
conn.close()
(out / 'Wrappers').mkdir()
(out / 'Wrappers' / 'options.json').write_text('[{"name": "noIntro", "type": "toggle", "description": "Skip the intro"}]')
(out / 'Wrappers' / 'choices.json').write_text('[]')
`;

// The shape lane 1 writes (catalog_sync.write_catalog_meta); as in catalogMetaLogic.test.ts.
const LANE1 = {
  providers: {
    standard: { id: 'standard', name: 'Eric Royer', includeVersion: 'abc123' },
    custom: { id: 'custom', name: 'Custom Charts', includeVersion: 'abc123' },
  },
  chartOptionsRegistry: {
    options: [{ name: 'noIntro', category: 'structure', type: 'toggle', description: 'Skip the intro', label: 'Skip intro' }],
    choices: [{ option: 'alternateChords', name: 'simple', description: 'Simple Chords' }],
  },
  catalogDbHash: 'h1',
  builtAt: '2026-11-09T16:51:00',
};

/** The contract fixture's `{ __timestamp__: iso }` values as Firestore Timestamps (as in catalogRowLogic.test.ts). */
function revive(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(revive);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (Object.keys(o).length === 1 && typeof o.__timestamp__ === 'string') return Timestamp.fromMillis(Date.parse(o.__timestamp__));
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, revive(x)]));
  }
  return v;
}

function contractCase(name: string) {
  const c = contract.rows.find((r) => r.name === name);
  if (!c) throw new Error(`no contract row named ${name}`);
  return c;
}

const noop = () => {};

/** The rows as of the first snapshot the server answered; rejects on a listener error or after 10 s. */
function firstServerRows(db: Firestore): Promise<SongSummary[]> {
  return new Promise((resolve, reject) => {
    let latest: SongSummary[] | null = null;
    let unsub = noop;
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fn();
      // The first callback can arrive before subscribe returns; unsubscribe after it does.
      queueMicrotask(() => unsub());
    };
    const timer = setTimeout(() => finish(() => reject(new Error('no server rows snapshot within 10 s'))), SERVER_TIMEOUT_MS);
    unsub = subscribeFirestoreCatalog(db, {
      onRows: (snap) => {
        if (snap.rows) latest = snap.rows;
        if (!snap.fromCache && latest) {
          const rows = latest;
          finish(() => resolve(rows));
        }
      },
      onRowsError: (err) => finish(() => reject(err)),
      onMeta: noop,
      onMetaError: noop,
    });
    if (done) unsub();
  });
}

/** The meta doc as of the first snapshot the server answered; rejects on a listener error or after 10 s. */
function firstServerMeta(db: Firestore): Promise<MetaSnapshot> {
  return new Promise((resolve, reject) => {
    let unsub = noop;
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fn();
      queueMicrotask(() => unsub());
    };
    const timer = setTimeout(() => finish(() => reject(new Error('no server meta snapshot within 10 s'))), SERVER_TIMEOUT_MS);
    unsub = subscribeFirestoreCatalog(db, {
      onRows: noop,
      onRowsError: noop,
      onMeta: (snap) => {
        if (!snap.fromCache) finish(() => resolve(snap));
      },
      onMetaError: (err) => finish(() => reject(err)),
    });
    if (done) unsub();
  });
}

describe('firestoreCatalogSource (emulator)', () => {
  beforeEach(async () => {
    await clients.clear();
  });

  afterAll(async () => {
    await clients.cleanup();
  });

  // --- Part A: docs written by the test

  it('a signed-in reader gets the public rows, mapped and in route order', PART_A_TIMEOUT, async () => {
    const allOfMe = contractCase('a standard chart, every field set');
    const monday = contractCase('a BarStock chart with content and an edit time');
    const bare = contractCase('a doc missing every optional field');
    await Promise.all([
      setDoc(doc(fixtureDb, 'publishedSongs', 'all-of-me'), revive(allOfMe.doc) as Record<string, unknown>),
      setDoc(doc(fixtureDb, 'publishedSongs', 'monday'), revive(monday.doc) as Record<string, unknown>),
      setDoc(doc(fixtureDb, 'publishedSongs', 'bare'), revive(bare.doc) as Record<string, unknown>),
      setDoc(doc(fixtureDb, 'publishedSongs', 'hidden'), { title: 'Hidden', audiences: [] }),
    ]);

    const rows = await firstServerRows(emulatorDb);

    // Also proves the Timestamp round trip: Monday's updated_at is the route's
    // '2026-10-01T12:00:00.123000+00:00'.
    expect(rows).toEqual([allOfMe.row, bare.row, monday.row]);
    expect(rows.map((r) => r.title)).not.toContain('Hidden');
  });

  it('the meta doc arrives with its providers and registry', PART_A_TIMEOUT, async () => {
    await setDoc(doc(fixtureDb, 'catalogMeta', 'current'), { ...LANE1, syncedAt: Timestamp.now() });

    const snap = await firstServerMeta(emulatorDb);

    expect(snap.exists).toBe(true);
    expect(snap.meta?.providers).toEqual(LANE1.providers);
    expect(snap.meta?.registry).toEqual(LANE1.chartOptionsRegistry);
  });

  it('no meta doc reads as missing from the server', PART_A_TIMEOUT, async () => {
    expect(await firstServerMeta(emulatorDb)).toEqual({ exists: false, fromCache: false, meta: null });
  });

  it("readCatalogMetaRegistry reads the registry through the app's db", PART_A_TIMEOUT, async () => {
    expect(await readCatalogMetaRegistry()).toBeNull();

    await setDoc(doc(fixtureDb, 'catalogMeta', 'current'), { ...LANE1, syncedAt: Timestamp.now() });

    expect(await readCatalogMetaRegistry()).toEqual(LANE1.chartOptionsRegistry);
  });

  it('a signed-out client is refused on both listeners', PART_A_TIMEOUT, async () => {
    const errors = await new Promise<{ rows: FirestoreError; meta: FirestoreError }>((resolve, reject) => {
      const got: { rows?: FirestoreError; meta?: FirestoreError } = {};
      const timer = setTimeout(() => reject(new Error('both listeners did not error within 10 s')), SERVER_TIMEOUT_MS);
      const check = () => {
        if (got.rows && got.meta) {
          clearTimeout(timer);
          resolve({ rows: got.rows, meta: got.meta });
        }
      };
      // An errored listener is closed by the SDK; nothing to unsubscribe.
      subscribeFirestoreCatalog(clients.unauthenticated(), {
        onRows: noop,
        onRowsError: (err) => { got.rows = err; check(); },
        onMeta: noop,
        onMetaError: (err) => { got.meta = err; check(); },
      });
    });

    expect(errors.rows.code).toBe('permission-denied');
    expect(errors.meta.code).toBe('permission-denied');
  });

  // --- Part B: docs written by lane 1's sync tool

  it('what tools/sync_catalog.py --apply writes maps to the rows and providers the route would serve', async () => {
    // $PYTHON, else python3. Unlike scripts/run-emulator-tests.mjs this does not
    // fall back to a repo .venv; set PYTHON to pick an interpreter.
    const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
    const python = process.env.PYTHON || 'python3';
    const tmp = mkdtempSync(join(tmpdir(), 'catalog-sync-'));
    const tail = (r: ReturnType<typeof spawnSync>) =>
      `exit ${r.status}${r.error ? ` (${r.error.message})` : ''}\n--- stdout\n${String(r.stdout ?? '').slice(-2000)}\n--- stderr\n${String(r.stderr ?? '').slice(-2000)}`;

    // The sync tool writes to the emulator only when this is set; never let it reach a real project.
    expect(process.env.FIRESTORE_EMULATOR_HOST).toMatch(/^(127\.0\.0\.1|localhost):8181$/);

    try {
      // Builds catalog.db and Wrappers/ exactly as test_catalog_sync_emulator.py's setUp does.
      const build = spawnSync(python, ['-c', BUILD_CATALOG_PY, repoRoot, tmp], { cwd: repoRoot, env: process.env, encoding: 'utf8' });
      expect(build.status, tail(build)).toBe(0);

      const sync = spawnSync(python, [
        join(repoRoot, 'tools', 'sync_catalog.py'),
        '--project', 'demo-musicforge',
        '--db', join(tmp, 'catalog.db'),
        '--wrappers', join(tmp, 'Wrappers'),
        '--apply', '--min-rows', '3',
      ], { cwd: repoRoot, env: process.env, encoding: 'utf8' });
      expect(sync.status, tail(sync)).toBe(0);
      expect(sync.stdout, tail(sync)).toContain('target: emulator at');
      expect(sync.stdout, tail(sync)).toContain('read-back passed');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }

    const rows = await firstServerRows(emulatorDb);
    expect(rows.map((r) => r.title)).toEqual(['All of Me', 'Body and Soul', 'Cherokee']);
    for (const r of rows) {
      expect(r.format).toBe('standard');
      expect(r).not.toHaveProperty('chart_content');
      expect(r).not.toHaveProperty('updated_at');
    }
    const [allOfMe, bodyAndSoul, cherokee] = rows;

    expect(allOfMe).toMatchObject({
      default_key: 'c',
      whatkey_octave: -1,
      has_lyrics: false,
      public: false,
      available_params: ['key', 'octave', 'noIntro'],
      available_options: { toggles: ['noIntro', 'noOutro'], choices: { singerGender: ['male', 'female'], clef: ['treble', 'bass'] } },
      tempo_bpm: 132,
    });
    // song_rows()'s two presets.
    expect(allOfMe.presets).toEqual([
      { name: 'Ballad', params: { tempo: 66, noIntro: true } },
      { name: 'Up', params: { tempo: 200, noIntro: false } },
    ]);
    expect(allOfMe).not.toHaveProperty('chart_id');

    expect(bodyAndSoul).toMatchObject({
      default_key: 'df',
      public: true,
      song_id: 'song-123',
      chart_id: 'chart-456',
      chart_sha256: 'ab'.repeat(32),
      first_published_at: '2025-03-04T05:06:07.123Z',
      whatkey_octave: 1,
    });

    expect(cherokee).toMatchObject({
      default_key: 'bf',
      whatkey_octave: 0,
      has_lyrics: true,
      public: false,
    });

    const meta = await firstServerMeta(emulatorDb);
    expect(meta.exists).toBe(true);
    expect(meta.meta?.providers?.standard?.includeVersion).toBe('abc123');
    expect(meta.meta?.providers?.custom?.includeVersion).toBe('abc123');
    expect(meta.meta?.registry?.options[0]).toMatchObject({ name: 'noIntro', label: 'Skip intro' });
  }, 120_000);
});
