// Pure storage/migration logic for per-user history keying (#320).
//
// Before #320, web history lived in ONE device-global localStorage key
// (`musicforge_history_v2`), so logging out as user A and in as user B showed
// (and appended to) A's history. Fix: namespace the key by uid, with a
// one-time migration that assigns the legacy un-namespaced entries to the
// first user who signs in after the fix lands (the best available guess on a
// mostly-single-user device), then deletes the legacy key.
//
// History is a sequential log — no dedupe-by-title, ever (standing product
// ruling; see CLAUDE.md "History is a sequential log"). The migration merge
// therefore concatenates and orders by timestamp; it never dedupes.

import type { HistoryEntry } from '@/types/history';
import { MAX_HISTORY_ITEMS } from './historyLogic';

/** Pre-#320 device-global key. Read once per uid at migration, then deleted. */
export const LEGACY_UNSCOPED_KEY = 'musicforge_history_v2';

/** Pre-R-4 v1 key. Wiped on sight (entries lack a non-optional chartRendition). */
export const LEGACY_V1_KEY = 'musicforge_history';

/** Per-user history key. */
export function historyStorageKey(uid: string): string {
  return `${LEGACY_UNSCOPED_KEY}_${uid}`;
}

/** Tolerant parse: invalid JSON or a non-array yields [] rather than throwing. */
export function parseHistoryJson(raw: string | null): HistoryEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

export interface HistoryLoadResult {
  /** Entries to show, most-recent-first, capped at MAX_HISTORY_ITEMS. */
  entries: HistoryEntry[];
  /** JSON to persist under the user's namespaced key, or null when storage is
   *  already correct (no migration happened). */
  persist: string | null;
  /** Whether the legacy un-namespaced key should be deleted. */
  removeLegacyUnscoped: boolean;
}

/**
 * Decide what a signed-in user's history load does, given the raw stored
 * values. Pure — the hook performs the localStorage reads/writes.
 *
 * Migration semantics (runs at most once, guaranteed by deleting the legacy
 * key): if the legacy un-namespaced key holds entries, MERGE them into the
 * user's namespaced log (both lists are most-recent-first; the merge is a
 * stable sort by timestamp descending), persist the merged log, and delete
 * the legacy key. Merging (not prefer-existing) is deliberate: on a
 * mostly-single-user device the legacy entries belong to this user, and
 * history is a log so duplicates are correct, not noise.
 */
export function loadHistoryForUser(
  namespacedRaw: string | null,
  legacyUnscopedRaw: string | null,
): HistoryLoadResult {
  const namespaced = parseHistoryJson(namespacedRaw);
  const hasLegacyKey = legacyUnscopedRaw !== null;
  const legacy = parseHistoryJson(legacyUnscopedRaw);

  if (!hasLegacyKey) {
    // Normal path: cap on load (data persisted before the cap, or written by
    // other code, shouldn't survive forever). In-memory cap only — matches
    // pre-#320 behavior of not rewriting storage on plain loads.
    return {
      entries: namespaced.slice(0, MAX_HISTORY_ITEMS),
      persist: null,
      removeLegacyUnscoped: false,
    };
  }

  // Migration: merge legacy entries in, newest first. Stable sort keeps each
  // source's internal order for equal timestamps. NO dedupe — history is a
  // sequential log.
  const merged = [...namespaced, ...legacy]
    .sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))
    .slice(0, MAX_HISTORY_ITEMS);

  return {
    entries: merged,
    persist: JSON.stringify(merged),
    removeLegacyUnscoped: true,
  };
}
