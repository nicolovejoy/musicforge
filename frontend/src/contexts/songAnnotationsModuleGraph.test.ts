/**
 * #288 follow-up — the CI-red-twice class, pinned.
 *
 * `src/firebase.ts` calls `initializeApp` at module load. That throws
 * `auth/invalid-api-key` wherever there is no `frontend/.env` — which is CI —
 * and because it happens at import time the whole spec FILE fails to load, not
 * one assertion. So any consumer-side module that ends up with a static import
 * path to it takes every spec that touches it down, and a local `.env` masks
 * the whole thing.
 *
 * The fix was structural: `SongAnnotationsContext` holds only the context and
 * the hook, `SongAnnotationsProvider` holds the Firestore-backed store, and
 * only `main.tsx` imports the provider. This test walks the real static import
 * graph and refuses to let that collapse back — including through some future
 * innocent-looking helper three hops down.
 *
 * Static analysis rather than a runtime import: importing the module for real
 * proves nothing locally (a developer .env makes Firebase initialize happily),
 * and the failure being asserted is precisely the one that only appears where
 * that file is absent.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Value edges only, in both directions a module can create one:
 *   import … from 'x'        (but not `import type`, which is erased)
 *   export { a } from 'x'    (a real runtime edge — the module is evaluated)
 *   export * from 'x'        (likewise; used elsewhere in this codebase, e.g.
 *                             src/services/perSongPrefs.ts)
 * `export type { … } from` is erased like its import counterpart.
 */
const IMPORT_RE =
  /(?:^|\n)\s*(?:import|export)\s+(?!type\s)(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/g;

function resolveModule(spec: string, fromFile: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = resolve(SRC, spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(fromFile), spec);
  else return null; // bare specifier — node_modules, not ours to walk

  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
  ]) {
    if (existsSync(candidate) && !candidate.endsWith('/')) {
      try {
        readFileSync(candidate, 'utf8');
        return candidate;
      } catch {
        /* a directory — keep looking */
      }
    }
  }
  return null;
}

/** Every first-party file reachable by static value imports from `entry`. */
function moduleGraph(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(IMPORT_RE)) {
      const next = resolveModule(match[1], file);
      if (next && !seen.has(next)) queue.push(next);
    }
  }
  return seen;
}

const FIREBASE = resolve(SRC, 'firebase.ts');

function reachesFirebase(entry: string): boolean {
  return moduleGraph(resolve(SRC, entry)).has(FIREBASE);
}

describe('song annotations — the consumer side stays Firebase-free (#288)', () => {
  it('the provider DOES reach firebase (positive control — the walker works)', () => {
    // Without this, a broken resolver would make every assertion below pass
    // vacuously and the guard would be decorative.
    expect(reachesFirebase('contexts/SongAnnotationsProvider.tsx')).toBe(true);
  });

  it('the context module does not', () => {
    expect(reachesFirebase('contexts/SongAnnotationsContext.tsx')).toBe(false);
  });

  it('nor does SongNote, which is what the viewers actually mount', () => {
    expect(reachesFirebase('components/SongNote.tsx')).toBe(false);
  });

  it('main.tsx is the only production importer of the provider', () => {
    // The split only holds while the provider has exactly one call site. A
    // second one somewhere in the component tree would drag Firebase back into
    // that component's specs, which is the failure this whole file exists for.
    const importers = filesImportingProvider();
    expect(importers).toEqual(['main.tsx']);
  });

  it('the provider is reachable from main.tsx — it is actually mounted', () => {
    expect(moduleGraph(resolve(SRC, 'main.tsx')).has(resolve(SRC, 'contexts/SongAnnotationsProvider.tsx'))).toBe(
      true
    );
  });
});

/** Non-test source files under src/ that import SongAnnotationsProvider, as src-relative paths. */
function filesImportingProvider(): string[] {
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = resolve(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        if (/from\s+['"][^'"]*SongAnnotationsProvider['"]/.test(readFileSync(full, 'utf8'))) {
          hits.push(relative(SRC, full));
        }
      }
    }
  };
  walk(SRC);
  return hits.sort();
}
