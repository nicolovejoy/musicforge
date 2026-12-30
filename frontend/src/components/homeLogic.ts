/** Pure logic behind the home launcher (#278).
 *
 *  Home's recents, setlists, live Groove Sync row and what's-new assembly, and
 *  the search box's keys. HomePage.tsx stays a thin shell. The catalog search
 *  itself is `filterCatalogRows` (the one Browse's list uses), driven by
 *  Home's one box at every width (#1019).
 */

import type { SongSummary } from '@/types/catalog';
import type { HistoryEntry } from '@/types/history';
import type { Setlist } from '@/types/setlist';
import type { GrooveSyncSession, SessionLiveness } from '@/services/grooveSyncService';
import type { CatalogChanges } from '@/hooks/whatsNewLogic';
import { resolveCatalogEntry } from '@/utils/catalogResolve';
import { sessionLeaderStale } from '@/utils/grooveSyncMultiLeader';

export const RECENT_SONG_LIMIT = 9;
/** How many recents wide Home shows (two across, four rows) and how many a phone shows (one a row) (#1019 Phase 5). */
export const WIDE_RECENT_COUNT = 8;
export const PHONE_RECENT_COUNT = 5;
export const RECENT_SETLIST_LIMIT = 4;
export const WHATS_NEW_TITLE_LIMIT = 3;

export interface RecentSong {
  entry: HistoryEntry;
  song: SongSummary;
}

/** Most recently opened songs, one row per song.
 *
 *  History is a sequential log with no dedupe at the data layer (see
 *  `docs/data-model.md`) — every key change and octave bump is its own row.
 *  Collapsing to one tile per song is a UI concern, so it happens here.
 *  Entries whose song has left the catalog are dropped, same rule as
 *  `visibleHistory`. */
export function recentSongs(
  history: readonly HistoryEntry[],
  catalog: readonly SongSummary[] | undefined,
  limit: number = RECENT_SONG_LIMIT,
): RecentSong[] {
  if (!catalog || catalog.length === 0) return [];
  const seen = new Set<string>();
  const out: RecentSong[] = [];
  for (const entry of history) {
    if (out.length >= limit) break;
    const song = resolveCatalogEntry(catalog, entry);
    if (!song) continue;
    const key = song.song_id ?? song.title;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ entry, song });
  }
  return out;
}

function toMillis(value: Date | undefined | null): number {
  if (!value) return 0;
  const ms = value.getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

/** The recents Home draws: wide, the first WIDE_RECENT_COUNT; narrow, all (CSS hides past PHONE_RECENT_COUNT under 640 px). */
export function recentsToDraw<T>(recents: readonly T[], wide: boolean): T[] {
  return wide ? recents.slice(0, WIDE_RECENT_COUNT) : recents.slice();
}

/** Most recently touched setlists first, falling back to creation time for
 *  docs written before `updatedAt` existed. */
export function recentSetlists(
  setlists: readonly Setlist[],
  limit: number = RECENT_SETLIST_LIMIT,
): Setlist[] {
  return setlists
    .slice()
    .sort((a, b) => {
      const bTime = toMillis(b.updatedAt) || toMillis(b.createdAt);
      const aTime = toMillis(a.updatedAt) || toMillis(a.createdAt);
      return bTime - aTime;
    })
    .slice(0, limit);
}

/** Sessions this user could join right now: on a device that leads, not
 *  their own and not in the group it is leading; on a device that does not
 *  lead, their own too, so a person can follow themselves on a second device
 *  (#1073; that follower writes nothing to the doc, see the reducer). And,
 *  multi-leader, not led by a STALE leader (>2 min
 *  without a liveness signal). A crashed leader's doc that nobody follows
 *  lingers (the listener hides it after 15 min and never deletes it, #1073);
 *  the picker must not offer those zombies. `livenessFor` injects the service's
 *  registry-fresh liveness (heartbeat-only writes are gated out of snapshot
 *  delivery, so the session object's own timestamps go stale by design);
 *  absent, the session's delivered fields are used. */
export function joinableSessions(
  sessions: readonly GrooveSyncSession[],
  uid: string | undefined,
  leadingGroupId: string | null,
  opts?: {
    now?: number;
    livenessFor?: (session: GrooveSyncSession) => SessionLiveness | null;
  },
): GrooveSyncSession[] {
  const now = opts?.now ?? Date.now();
  return sessions.filter(
    (s) =>
      (leadingGroupId === null || (s.leaderId !== uid && s.groupId !== leadingGroupId)) &&
      !sessionLeaderStale(s, opts?.livenessFor?.(s) ?? null, now),
  );
}

/** The identity of one live session: one leader in one band. A leader has one
 *  session doc per band (the doc id is the leader's uid), and the reducer finds
 *  the followed session in a snapshot by this same pair. */
export type SessionIdentity = Pick<GrooveSyncSession, 'groupId' | 'leaderId'>;

/** The live rows Home draws: the joinable sessions less the one this account
 *  already follows, which the nav's session pill speaks for (Return, Leave).
 *  Matched by band and leader, never by name: the followed leader's session in
 *  another band, and another leader's in the followed band, keep their rows.
 *  The follower view being up or minimized does not enter: up, it covers Home. */
export function homeJoinRows(
  joinable: readonly GrooveSyncSession[],
  following: SessionIdentity | null,
): GrooveSyncSession[] {
  if (!following) return joinable.slice();
  return joinable.filter((s) => s.groupId !== following.groupId || s.leaderId !== following.leaderId);
}

/** One-line description of a live session. Falls back when the leader has a
 *  session open but no chart on screen yet. */
export function liveSessionLabel(session: GrooveSyncSession): string {
  const leader = session.leaderName || 'Someone';
  const title = session.currentSong?.title;
  return title ? `${leader} is leading ${title}` : `${leader} is leading a session`;
}

export interface WhatsNewLine {
  count: number;
  text: string;
}

/** Slim what's-new line built from the same catalog diff the What's New modal
 *  uses. Returns null when there is nothing to say. */
export function whatsNewLine(
  changes: CatalogChanges | null | undefined,
  limit: number = WHATS_NEW_TITLE_LIMIT,
): WhatsNewLine | null {
  if (!changes) return null;
  const songs = [...changes.newSongs, ...changes.updatedSongs];
  if (songs.length === 0) return null;

  const shown = songs.slice(0, limit).map((s) => s.title);
  const noun = songs.length === 1 ? 'chart' : 'charts';
  const rest = songs.length - shown.length;
  const tail = rest > 0 ? `${shown.join(', ')} and ${rest} more` : shown.join(', ');
  return { count: songs.length, text: `${songs.length} ${noun} added or updated — ${tail}` };
}

/** Keys in Home's box at every width (#1019): Enter opens the first row the typed text shows (when
 *  something is typed), Escape clears (when anything is in the box). */
export function getHomeSearchKeyAction(key: string, query: string): 'open' | 'clear' | null {
  if (key === 'Enter') return query.trim().length > 0 ? 'open' : null;
  if (key === 'Escape') return query.length > 0 ? 'clear' : null;
  return null;
}

/** Item count line for a setlist tile. */
export function setlistSubtitle(setlist: Setlist): string {
  const n = setlist.items?.length ?? 0;
  return `${n} song${n === 1 ? '' : 's'}`;
}
