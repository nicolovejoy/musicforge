/**
 * One way to build a Groove Sync session in a test (#1073).
 *
 * The session's shared song and playhead go over the wire and back through
 * the real codecs (`serializeSharedSong` -> `parseSharedSong`,
 * `serializePlayhead` -> `parsePlayhead`), so a fixture holds only what a
 * follower can actually receive: an API-form key, no malformed field. The
 * service's `toSession` is not exported; the rest of what it does is copying
 * fields, done here the same way.
 *
 * The real service is loaded with `vi.importActual`, so this works in a file
 * that mocks `@/services/grooveSyncService`. That module imports
 * `@/firebase`, which cannot load in a unit test, so EVERY file that imports
 * this helper must mock it:
 *
 *   vi.mock('@/firebase', () => ({ db: {}, auth: {} }));
 */
import { vi } from 'vitest';
import type { GrooveSyncSession, SharedSong } from '@/services/grooveSyncService';

const { serializeSharedSong, parseSharedSong, serializePlayhead, parsePlayhead } =
  await vi.importActual<typeof import('@/services/grooveSyncService')>('@/services/grooveSyncService');

type RawSong = Parameters<typeof parseSharedSong>[0];
type RawPlayhead = Parameters<typeof parsePlayhead>[0];

/** A shared song as a follower reads it off the session doc. */
export function wireSong(song: SharedSong): SharedSong {
  const parsed = parseSharedSong(serializeSharedSong(song) as RawSong);
  if (!parsed) throw new Error('wireSong: the song did not parse');
  return parsed;
}

const DEFAULT_SONG: SharedSong = {
  title: 'Blue Bossa',
  concertKey: 'c',
  source: 'standard',
  octaveOffset: 0,
  currentPage: 0,
  pageCount: 2,
};

/**
 * A session as the listener delivers it. Defaults: group `group1`, leader
 * `leader1` named Eric (the only participant), Blue Bossa in C on page 1 of 2,
 * no playhead, the doc id equal to the leader's uid. Any field can be
 * overridden; `currentSong` and `playhead` overrides go through the codecs.
 */
export function makeSession(overrides: Partial<GrooveSyncSession> = {}): GrooveSyncSession {
  const leaderId = overrides.leaderId ?? 'leader1';
  const now = new Date();
  const base: GrooveSyncSession = {
    groupId: 'group1',
    leaderId,
    leaderName: 'Eric',
    startedAt: now,
    lastActivityAt: now,
    currentSong: DEFAULT_SONG,
    participants: {
      [leaderId]: { name: overrides.leaderName ?? 'Eric', joinedAt: now, lastHeartbeatAt: now },
    },
    songStartedAt: now,
    docId: leaderId,
  };
  const session: GrooveSyncSession = { ...base, ...overrides };
  session.currentSong = session.currentSong ? wireSong(session.currentSong) : null;
  if ('playhead' in overrides) {
    const ph = overrides.playhead;
    session.playhead = ph
      ? parsePlayhead({ ...serializePlayhead(ph), originAt: { toDate: () => ph.originAt } } as RawPlayhead)
      : ph;
  }
  return session;
}
