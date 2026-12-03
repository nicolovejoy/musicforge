/**
 * Trash tombstones for the Drive chart store.
 *
 * Google Drive's search index lags a `trashed: true` PATCH by seconds to
 * minutes, so a `trashed = false` listing issued right after a delete (the
 * `version` bump re-list, or a page reload) still returns the file and the
 * UI resurrects it. Remember every id this client trashed for a bounded
 * window and drop those from listings; persist the window in localStorage so
 * a reload inside it is covered too.
 *
 * Known tradeoff: a file the user restores from Drive Trash within the
 * window stays hidden until the tombstone expires.
 */

export const TOMBSTONE_TTL_MS = 15 * 60 * 1000;
export const TOMBSTONE_KEY = 'mf-drive-tombstones';

/** fileId -> epoch ms when it was trashed */
export type Tombstones = Record<string, number>;

export function addTombstone(t: Tombstones, id: string, now: number): Tombstones {
  return { ...t, [id]: now };
}

export function pruneTombstones(t: Tombstones, now: number): Tombstones {
  const out: Tombstones = {};
  for (const [id, at] of Object.entries(t)) if (now - at < TOMBSTONE_TTL_MS) out[id] = at;
  return out;
}

export function filterTombstoned<T extends { id: string }>(items: T[], t: Tombstones, now: number): T[] {
  const live = pruneTombstones(t, now);
  return items.filter((i) => !(i.id in live));
}

export function readTombstones(storage: Pick<Storage, 'getItem'>): Tombstones {
  try {
    const raw = storage.getItem(TOMBSTONE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Tombstones = {};
    for (const [id, at] of Object.entries(parsed as Record<string, unknown>)) if (typeof at === 'number') out[id] = at;
    return out;
  } catch {
    return {};
  }
}

export function writeTombstones(storage: Pick<Storage, 'setItem'>, t: Tombstones): void {
  try { storage.setItem(TOMBSTONE_KEY, JSON.stringify(t)); } catch { /* private mode / quota: in-memory copy still works this session */ }
}
