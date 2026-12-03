import type { ScoreMirror } from './scoreMirror';

// Scores written into a mirror outside a sync (#916). A bundle import writes
// its scores straight into the mirror with Drive's final updatedAt, so the
// sync after it finds them current and fetches nothing. The importer notes
// their keys here; useCatalog takes them when a sync of that mirror resolves
// and logs them beside the keys the sync fetched, so the stamp pass reads them.

const written = new WeakMap<ScoreMirror, string[]>();

/** Called after the write has landed. */
export function noteMirrorWrites(mirror: ScoreMirror, keys: readonly string[]): void {
  if (keys.length === 0) return;
  const held = written.get(mirror);
  if (held) held.push(...keys);
  else written.set(mirror, [...keys]);
}

/** The keys noted since the last take, in order (a key written twice appears twice). */
export function takeMirrorWrites(mirror: ScoreMirror): string[] {
  const held = written.get(mirror) ?? [];
  written.delete(mirror);
  return held;
}
