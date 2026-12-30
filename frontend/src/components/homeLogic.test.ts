import { describe, it, expect } from 'vitest';
import type { SongSummary } from '@/types/catalog';
import type { HistoryEntry } from '@/types/history';
import type { Setlist } from '@/types/setlist';
import type { GrooveSyncSession } from '@/services/grooveSyncService';
import {
  recentSongs,
  recentSetlists,
  homeJoinRows,
  joinableSessions,
  liveSessionLabel,
  whatsNewLine,
  getHomeSearchKeyAction,
  setlistSubtitle,
  recentsToDraw,
  WIDE_RECENT_COUNT,
} from './homeLogic';

function song(title: string, extra: Partial<SongSummary> = {}): SongSummary {
  return { title, default_key: 'c', ...extra } as SongSummary;
}

function entry(songTitle: string, timestamp: number, extra: Partial<HistoryEntry> = {}): HistoryEntry {
  return {
    id: `${songTitle}-${timestamp}`,
    songTitle,
    concertKey: 'c',
    instrumentId: 'piano',
    octaveOffset: 0,
    timestamp,
    chartRendition: { concertKey: 'c', octaveOffset: 0 },
    ...extra,
  } as HistoryEntry;
}

function setlist(id: string, name: string, updatedAt: Date, items = 0): Setlist {
  return {
    id,
    name,
    ownerId: 'u1',
    createdAt: new Date(0),
    updatedAt,
    items: Array.from({ length: items }, (_, i) => ({
      id: `i${i}`,
      songTitle: `Song ${i}`,
      position: i,
      notes: null,
    })),
  } as Setlist;
}

function session(overrides: Partial<GrooveSyncSession> = {}): GrooveSyncSession {
  return {
    groupId: 'g1',
    leaderId: 'eric',
    leaderName: 'Eric',
    startedAt: new Date(0),
    // Fresh liveness by default: joinableSessions now drops stale-leader
    // sessions (multi-leader zombie filter), and most cases here are about
    // the ownership/leading rules, not staleness.
    lastActivityAt: new Date(),
    currentSong: null,
    participants: {},
    songStartedAt: null,
    docId: overrides.leaderId ?? 'eric',
    ...overrides,
  };
}

describe('recentSongs', () => {
  const catalog = [
    song('All of Me', { song_id: 'id-all' }),
    song('Autumn Leaves', { song_id: 'id-autumn' }),
  ];

  it('is empty until the catalog loads', () => {
    expect(recentSongs([entry('All of Me', 5)], undefined)).toEqual([]);
    expect(recentSongs([entry('All of Me', 5)], [])).toEqual([]);
  });

  it('collapses the log to one row per song, keeping the most recent', () => {
    const history = [
      entry('All of Me', 300),
      entry('All of Me', 200),
      entry('Autumn Leaves', 100),
    ];
    const result = recentSongs(history, catalog);
    expect(result.map((r) => r.song.title)).toEqual(['All of Me', 'Autumn Leaves']);
    expect(result[0].entry.timestamp).toBe(300);
  });

  it('collapses by songID even when the title drifted', () => {
    const history = [
      entry('All of Me', 300, { songID: 'id-all' }),
      entry('All Of Me (old title)', 200, { songID: 'id-all' }),
    ];
    expect(recentSongs(history, catalog)).toHaveLength(1);
  });

  it('drops entries whose song has left the catalog', () => {
    const history = [entry('Deleted Tune', 300), entry('All of Me', 200)];
    expect(recentSongs(history, catalog).map((r) => r.song.title)).toEqual(['All of Me']);
  });

  it('honors the limit', () => {
    const history = [entry('All of Me', 300), entry('Autumn Leaves', 200)];
    expect(recentSongs(history, catalog, 1).map((r) => r.song.title)).toEqual(['All of Me']);
  });

  it('keeps nine of twelve distinct songs by default', () => {
    const many = Array.from({ length: 12 }, (_, i) => song(`Song ${i}`));
    const history = many.map((s, i) => entry(s.title, 1000 - i));
    expect(recentSongs(history, many)).toHaveLength(9);
  });
});

describe('recentSetlists', () => {
  it('sorts by updatedAt, most recent first, and caps the count', () => {
    const lists = [
      setlist('a', 'Older', new Date(1000)),
      setlist('b', 'Newest', new Date(3000)),
      setlist('c', 'Middle', new Date(2000)),
    ];
    expect(recentSetlists(lists).map((s) => s.name)).toEqual(['Newest', 'Middle', 'Older']);
    expect(recentSetlists(lists, 2).map((s) => s.name)).toEqual(['Newest', 'Middle']);
  });

  it('does not mutate the input array', () => {
    const lists = [setlist('a', 'A', new Date(1000)), setlist('b', 'B', new Date(3000))];
    recentSetlists(lists);
    expect(lists.map((s) => s.name)).toEqual(['A', 'B']);
  });

  it('falls back to createdAt when updatedAt is missing', () => {
    const withoutUpdated = {
      ...setlist('a', 'No updatedAt', new Date(0)),
      updatedAt: undefined,
      createdAt: new Date(5000),
    } as unknown as Setlist;
    const other = setlist('b', 'Has updatedAt', new Date(1000));
    expect(recentSetlists([other, withoutUpdated]).map((s) => s.name)).toEqual([
      'No updatedAt',
      'Has updatedAt',
    ]);
  });
});

describe('joinableSessions', () => {
  it('on a device that leads: excludes the viewer’s own sessions and the group they are leading', () => {
    const sessions = [
      session({ groupId: 'g1', leaderId: 'eric' }),
      session({ groupId: 'g2', leaderId: 'me' }),
      session({ groupId: 'g3', leaderId: 'bob' }),
      session({ groupId: 'g3', leaderId: 'me' }),
    ];
    expect(joinableSessions(sessions, 'me', 'g3').map((s) => s.groupId)).toEqual(['g1']);
  });

  it('on a device that does not lead: offers the viewer’s own session, led from another device (#1073)', () => {
    const sessions = [session({ groupId: 'g1', leaderId: 'eric' }), session({ groupId: 'g2', leaderId: 'me' })];
    expect(joinableSessions(sessions, 'me', null).map((s) => s.leaderId)).toEqual(['eric', 'me']);
  });

  it('keeps every foreign session when the viewer is not leading', () => {
    const sessions = [session({ groupId: 'g1' }), session({ groupId: 'g2', leaderId: 'bob' })];
    expect(joinableSessions(sessions, 'me', null)).toHaveLength(2);
  });

  it('drops sessions whose leader is stale (multi-leader zombie filter)', () => {
    const now = Date.now();
    const sessions = [
      session({ groupId: 'g1', leaderId: 'eric', lastActivityAt: new Date(now - 30_000) }),
      session({ groupId: 'g2', leaderId: 'bob', lastActivityAt: new Date(now - 10 * 60_000) }),
    ];
    expect(joinableSessions(sessions, 'me', null, { now }).map((s) => s.leaderId)).toEqual(['eric']);
  });

  it('prefers the injected registry liveness over the delivered (gated) fields', () => {
    const now = Date.now();
    const stale = session({ groupId: 'g1', leaderId: 'eric', lastActivityAt: new Date(now - 10 * 60_000) });
    const result = joinableSessions([stale], 'me', null, {
      now,
      livenessFor: () => ({ lastActivityAt: new Date(now - 5_000), leaderHeartbeatAt: null }),
    });
    expect(result).toHaveLength(1);
  });
});

describe('homeJoinRows', () => {
  const sessions = [
    session({ groupId: 'g1', leaderId: 'eric' }),
    session({ groupId: 'g2', leaderId: 'bob', leaderName: 'Bob' }),
  ];
  const keys = (rows: GrooveSyncSession[]) => rows.map((s) => `${s.groupId}:${s.leaderId}`);

  it('following nothing: every joinable session has a row', () => {
    expect(keys(homeJoinRows(sessions, null))).toEqual(['g1:eric', 'g2:bob']);
  });

  it('drops the session the account already follows and keeps the others', () => {
    expect(keys(homeJoinRows(sessions, { groupId: 'g1', leaderId: 'eric' }))).toEqual(['g2:bob']);
  });

  it('matches by band and leader, not by name or by the object: a fresh snapshot of the followed session is still dropped', () => {
    const followed = session({ groupId: 'g2', leaderId: 'bob', leaderName: 'Robert', lastActivityAt: new Date(1) });
    expect(keys(homeJoinRows(sessions, followed))).toEqual(['g1:eric']);
  });

  it('following a session that is not in the list changes nothing', () => {
    expect(keys(homeJoinRows(sessions, { groupId: 'g9', leaderId: 'zed' }))).toEqual(['g1:eric', 'g2:bob']);
  });

  it('the followed leader’s session in another band keeps its row', () => {
    const both = [session({ groupId: 'g1', leaderId: 'eric' }), session({ groupId: 'g2', leaderId: 'eric' })];
    expect(keys(homeJoinRows(both, { groupId: 'g1', leaderId: 'eric' }))).toEqual(['g2:eric']);
  });

  it('another leader in the followed band keeps their row', () => {
    const both = [session({ groupId: 'g1', leaderId: 'eric' }), session({ groupId: 'g1', leaderId: 'bob' })];
    expect(keys(homeJoinRows(both, { groupId: 'g1', leaderId: 'eric' }))).toEqual(['g1:bob']);
  });

  it('following one’s own session from a second device (#1073): its row goes too', () => {
    const own = joinableSessions([session({ groupId: 'g1', leaderId: 'me' }), ...sessions.slice(1)], 'me', null);
    expect(keys(homeJoinRows(own, { groupId: 'g1', leaderId: 'me' }))).toEqual(['g2:bob']);
  });

  it('a device that leads follows nothing: the leading rules of joinableSessions stand unchanged', () => {
    const all = [...sessions, session({ groupId: 'g3', leaderId: 'me' }), session({ groupId: 'g3', leaderId: 'amy' })];
    expect(keys(homeJoinRows(joinableSessions(all, 'me', 'g3'), null))).toEqual(['g1:eric', 'g2:bob']);
  });

  it('does not change the list it is given', () => {
    const before = sessions.slice();
    homeJoinRows(sessions, { groupId: 'g1', leaderId: 'eric' });
    expect(sessions).toEqual(before);
  });
});

describe('liveSessionLabel', () => {
  it('names the chart when the leader has one open', () => {
    const s = session({
      currentSong: { title: 'Sunny', concertKey: 'am', source: 'barstock', octaveOffset: 0 },
    } as Partial<GrooveSyncSession>);
    expect(liveSessionLabel(s)).toBe('Eric is leading Sunny');
  });

  it('falls back when no chart is on screen yet', () => {
    expect(liveSessionLabel(session())).toBe('Eric is leading a session');
  });

  it('falls back when the leader has no name', () => {
    expect(liveSessionLabel(session({ leaderName: '' }))).toBe('Someone is leading a session');
  });
});

describe('whatsNewLine', () => {
  it('is null with no changes', () => {
    expect(whatsNewLine(null)).toBeNull();
    expect(whatsNewLine({ newSongs: [], updatedSongs: [] })).toBeNull();
  });

  it('counts new and updated together and lists the first few titles', () => {
    const line = whatsNewLine({
      newSongs: [song('One'), song('Two')],
      updatedSongs: [song('Three')],
    });
    expect(line).toEqual({ count: 3, text: '3 charts added or updated — One, Two, Three' });
  });

  it('summarizes the overflow', () => {
    const line = whatsNewLine({
      newSongs: [song('One'), song('Two'), song('Three'), song('Four'), song('Five')],
      updatedSongs: [],
    });
    expect(line?.text).toBe('5 charts added or updated — One, Two, Three and 2 more');
  });

  it('uses the singular for one change', () => {
    const line = whatsNewLine({ newSongs: [song('One')], updatedSongs: [] });
    expect(line?.text).toBe('1 chart added or updated — One');
  });
});

describe('getHomeSearchKeyAction (#1019)', () => {
  it('Enter opens when something is typed', () => {
    expect(getHomeSearchKeyAction('Enter', 'lush')).toBe('open');
    expect(getHomeSearchKeyAction('Enter', '   ')).toBeNull();
    expect(getHomeSearchKeyAction('Enter', '')).toBeNull();
  });
  it('Escape clears anything in the box, spaces included', () => {
    expect(getHomeSearchKeyAction('Escape', '  ')).toBe('clear');
    expect(getHomeSearchKeyAction('Escape', '')).toBeNull();
  });
  it('other keys, arrows included, are the field\'s own', () => {
    expect(getHomeSearchKeyAction('ArrowDown', 'lush')).toBeNull();
    expect(getHomeSearchKeyAction('a', 'lush')).toBeNull();
  });
});

describe('recentsToDraw (#1019 Phase 5)', () => {
  const nine = Array.from({ length: 9 }, (_, i) => i);

  it('wide draws the first eight (two across, four rows); narrow draws all nine', () => {
    expect(recentsToDraw(nine, true)).toEqual(nine.slice(0, WIDE_RECENT_COUNT));
    expect(recentsToDraw(nine, true)).toHaveLength(8);
    expect(recentsToDraw(nine, false)).toEqual(nine);
  });

  it('draws what there is when there are fewer', () => {
    expect(recentsToDraw([1, 2, 3], true)).toEqual([1, 2, 3]);
    expect(recentsToDraw([1, 2, 3], false)).toEqual([1, 2, 3]);
  });
});

describe('setlistSubtitle', () => {
  it('pluralizes the item count', () => {
    expect(setlistSubtitle(setlist('a', 'A', new Date(0), 0))).toBe('0 songs');
    expect(setlistSubtitle(setlist('a', 'A', new Date(0), 1))).toBe('1 song');
    expect(setlistSubtitle(setlist('a', 'A', new Date(0), 12))).toBe('12 songs');
  });
});
