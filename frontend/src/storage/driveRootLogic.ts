import type { DriveFileMeta } from './driveTypes';

/**
 * Root-folder convergence (#556).
 *
 * A Drive account is supposed to hold exactly one `mfRoot` MusicForge folder,
 * but Drive's search index lags a create by seconds, so two sessions starting
 * at the same moment can each look, see nothing, and create one. Once that has
 * happened the two sessions must still agree, or one of them writes charts into
 * a folder the other never reads — which is indistinguishable from data loss.
 *
 * The rules, all pure and all here:
 *  - **Oldest wins** as the single write target, so every session lands on the
 *    same folder no matter what order the API returns them in.
 *  - **Read across every root**, so a stray second folder can hide nothing.
 *  - An **undated** folder (Drive omitted `createdTime`) counts as the newest,
 *    never the oldest: an unknown age must not out-rank a folder we know is
 *    old and therefore holds the user's existing charts.
 */

/** Sorts undated roots last — see the module note. */
const UNDATED = '￿';

export function sortRootsOldestFirst(roots: readonly DriveFileMeta[]): DriveFileMeta[] {
  return [...roots].sort((a, b) => {
    const byAge = (a.createdTime || UNDATED).localeCompare(b.createdTime || UNDATED);
    return byAge !== 0 ? byAge : a.id.localeCompare(b.id);
  });
}

/** The one folder every session writes to: the oldest. `null` when there is none. */
export function pickWriteRoot(roots: readonly DriveFileMeta[]): DriveFileMeta | null {
  return sortRootsOldestFirst(roots)[0] ?? null;
}

/** Every root to list charts and drafts from, oldest first. */
export function readRootIds(roots: readonly DriveFileMeta[]): string[] {
  return sortRootsOldestFirst(roots).map((r) => r.id);
}

/** Union by id, so a just-created folder that also came back from a re-lookup is counted once. */
export function mergeRoots(...groups: ReadonlyArray<readonly DriveFileMeta[]>): DriveFileMeta[] {
  const byId = new Map<string, DriveFileMeta>();
  for (const group of groups) {
    for (const root of group) if (!byId.has(root.id)) byId.set(root.id, root);
  }
  return [...byId.values()];
}
