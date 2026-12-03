// Person view logic (#542, PR c): the person key, the iPad/web merge by
// resolved display name, the per-section shapers, and the grouped Errors /
// PDF failures. Pure functions over TelemetryDoc / ClientErrorDoc.
import { describe, it, expect } from 'vitest';
import {
  personKeyFor,
  personPath,
  personLabel,
  resolvePersonKey,
  mergePersonRows,
  personDevices,
  platformDeviceLabel,
  activityPerDay,
  peoplePerDay,
  personSessions,
  personSongs,
  personGrooveSessions,
  grooveSessions,
  groupClientErrors,
  groupPdfFailures,
  activityPeople,
  enrichTelemetryNames,
  SESSION_GAP_MS,
  type ClientErrorDoc,
  type TelemetryDoc,
} from './usageDashboardLogic';

const at = (iso: string) => new Date(iso);
const doc = (over: Partial<TelemetryDoc>): TelemetryDoc =>
  ({ event: 'song_open', receivedAt: at('2026-09-15T18:00:00Z'), ...over });

const IPAD_UA = 'MusicForge/94 (iPad; iOS 18.0)';
const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605 Safari/605';
const IPAD_SAFARI_UA = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit Safari';

describe('personKeyFor (person view identity, #542)', () => {
  it('prefers the resolved display name, then uid, then anonId — each prefixed', () => {
    expect(personKeyFor({ displayName: 'Sam', uid: 'u1', anonId: 'a1' })).toBe('name:Sam');
    expect(personKeyFor({ uid: 'u1', anonId: 'a1' })).toBe('uid:u1');
    expect(personKeyFor({ anonId: 'a1' })).toBe('anon:a1');
  });

  it('trims, and treats blank values as missing', () => {
    expect(personKeyFor({ displayName: '  Sam ', uid: 'u1' })).toBe('name:Sam');
    expect(personKeyFor({ displayName: ' ', uid: ' u1 ' })).toBe('uid:u1');
    expect(personKeyFor({ displayName: '', uid: '', anonId: '' })).toBeUndefined();
    expect(personKeyFor({})).toBeUndefined();
  });
});

describe('personPath / personLabel', () => {
  it('URL-encodes the key once, so names with spaces, slashes and colons survive a route param', () => {
    expect(personPath('name:Sam Jones')).toBe('/dashboard/person/name%3ASam%20Jones');
    expect(personPath('name:AC/DC')).toBe('/dashboard/person/name%3AAC%2FDC');
    expect(personPath('uid:abc')).toBe('/dashboard/person/uid%3Aabc');
  });

  it('never prints a raw uid or anonId — prefix labels only', () => {
    expect(personLabel('name:Sam Jones')).toBe('Sam Jones');
    expect(personLabel('uid:KzlTHsP7Q9YPiRPv7QkgT30S03X2')).toBe('User KzlTHsP7');
    expect(personLabel('anon:0123456789abcdef')).toBe('Device 01234567');
    expect(personLabel('garbage')).toBe('Unknown');
    expect(personLabel('')).toBe('Unknown');
  });
});

describe('resolvePersonKey', () => {
  it('rewrites a uid key to the name key once the lookup has resolved it', () => {
    expect(resolvePersonKey('uid:u1', { u1: 'Sam' })).toBe('name:Sam');
    expect(resolvePersonKey('uid:u1', { u1: '  Sam ' })).toBe('name:Sam');
  });

  it('leaves the key alone when there is nothing to resolve', () => {
    expect(resolvePersonKey('uid:u1', {})).toBe('uid:u1');
    expect(resolvePersonKey('uid:u1', { u1: '' })).toBe('uid:u1');
    expect(resolvePersonKey('name:Sam', { u1: 'Other' })).toBe('name:Sam');
    expect(resolvePersonKey('anon:a1', { a1: 'Not a uid' })).toBe('anon:a1');
  });
});

describe('mergePersonRows (iPad app rows + web rows by resolved name)', () => {
  const ipad = (over: Partial<TelemetryDoc> = {}) =>
    doc({ event: 'app_open', displayName: 'Sam', anonId: 'ipad-1', platform: 'ios', userAgent: IPAD_UA, ...over });
  const web = (over: Partial<TelemetryDoc> = {}) =>
    doc({ event: 'song_open', uid: 'u-sam', anonId: 'mac-1', userAgent: MAC_UA, songTitle: 'Sunny', ...over });

  it('merges iPad rows (displayName + anonId) with web rows (uid) once the uid resolves to the same name', () => {
    const names = { 'u-sam': 'Sam' };
    const docs = enrichTelemetryNames([ipad(), web(), doc({ event: 'song_open', uid: 'u-other', songTitle: 'Con Alma' })], names);
    const merged = mergePersonRows(docs, 'name:Sam');
    expect(merged.docs).toHaveLength(2);
    expect(merged.docs.map((d) => d.anonId)).toEqual(['ipad-1', 'mac-1']);
    expect(merged.matchedByName).toBe(true);
    expect(merged.identities).toBe(2);
  });

  it('leaves signin_done rows out: no event, no device sighting, no identity (#815)', () => {
    const signin = doc({ event: 'signin_done', provider: 'google', uid: 'u-sam', anonId: 'new-phone', userAgent: MAC_UA });
    const docs = enrichTelemetryNames([web(), signin], { 'u-sam': 'Sam' });
    const merged = mergePersonRows(docs, 'name:Sam');
    expect(merged.docs.map((d) => d.event)).toEqual(['song_open']);
    expect(merged.identities).toBe(1);
    // A person whose only row in the window is a sign-in has no page at all.
    expect(mergePersonRows(enrichTelemetryNames([signin], { 'u-sam': 'Sam' }), 'name:Sam').docs).toEqual([]);
  });

  it('is not "matched by name" when every row is one identity — one web account on one uid', () => {
    const docs = enrichTelemetryNames([web(), web({ anonId: 'phone-1', songTitle: 'All of Me' })], { 'u-sam': 'Sam' });
    const merged = mergePersonRows(docs, 'name:Sam');
    expect(merged.docs).toHaveLength(2);
    expect(merged.matchedByName).toBe(false);
    expect(merged.identities).toBe(1);
  });

  it('two iPads under one name merge and say so — two people sharing a name is accepted', () => {
    const merged = mergePersonRows([ipad(), ipad({ anonId: 'ipad-2' })], 'name:Sam');
    expect(merged.docs).toHaveLength(2);
    expect(merged.matchedByName).toBe(true);
    expect(merged.identities).toBe(2);
  });

  it('does not merge on a uid key, and never says matched by name for one', () => {
    // Lookup failed: the web rows still carry only the uid.
    const merged = mergePersonRows([ipad(), web()], 'uid:u-sam');
    expect(merged.docs.map((d) => d.uid)).toEqual(['u-sam']);
    expect(merged.matchedByName).toBe(false);
  });

  it('keys a signed-out device on its anonId and returns nothing for an unknown key', () => {
    const stranger = doc({ event: 'page_view', anonId: 'stranger', path: '/how-it-works' });
    expect(mergePersonRows([stranger, web()], 'anon:stranger').docs).toEqual([stranger]);
    expect(mergePersonRows([stranger, web()], 'name:Nobody')).toEqual({ docs: [], matchedByName: false, identities: 0 });
  });

  it('keeps every event type for the person — groove and pdf diagnostics included', () => {
    const merged = mergePersonRows(
      [
        ipad({ event: 'groove_follow', groupId: 'g1' }),
        ipad({ event: 'pdf_load_failed', songTitle: 'Sunny', kind: 'timeout' }),
        ipad({ event: 'pdf_load_ok', songTitle: 'Sunny', ms: '900', source: 'tap' }),
      ],
      'name:Sam'
    );
    expect(merged.docs.map((d) => d.event)).toEqual(['groove_follow', 'pdf_load_failed', 'pdf_load_ok']);
  });
});

describe('platformDeviceLabel / personDevices', () => {
  it('labels the iOS app and web devices the way the people list does', () => {
    expect(platformDeviceLabel({ userAgent: IPAD_UA, platform: 'ios' })).toBe('iOS app / iPad');
    expect(platformDeviceLabel({ userAgent: MAC_UA })).toBe('Web / Mac');
    expect(platformDeviceLabel({ userAgent: IPAD_SAFARI_UA })).toBe('Web / iPad');
    expect(platformDeviceLabel({})).toBe('Web');
  });

  it('counts events per platform/device label with the latest time, most events first', () => {
    const rows = personDevices([
      doc({ userAgent: MAC_UA, receivedAt: at('2026-09-15T18:00:00Z') }),
      doc({ userAgent: MAC_UA, receivedAt: at('2026-09-15T19:00:00Z') }),
      doc({ userAgent: IPAD_UA, platform: 'ios', receivedAt: at('2026-09-15T20:00:00Z') }),
      doc({ event: 'pdf_load_ok', userAgent: MAC_UA, receivedAt: at('2026-09-15T17:00:00Z') }),
    ]);
    expect(rows).toEqual([
      { label: 'Web / Mac', events: 3, lastSeen: at('2026-09-15T19:00:00Z'), builds: ['unknown'] },
      { label: 'iOS app / iPad', events: 1, lastSeen: at('2026-09-15T20:00:00Z'), builds: ['94'] },
    ]);
    expect(personDevices([])).toEqual([]);
  });

  it('#547: collects the distinct builds seen per device, unknown sorted last', () => {
    const rows = personDevices([
      doc({ userAgent: MAC_UA, build: 'abc1234@2026-09-16T00:00' }),
      doc({ userAgent: MAC_UA, build: 'abc1234@2026-09-16T00:00' }),
      doc({ userAgent: MAC_UA, build: 'def5678@2026-09-16T01:00' }),
      doc({ userAgent: MAC_UA }), // pre-#547 beacon, no build field
      doc({ userAgent: IPAD_UA, platform: 'ios' }), // MusicForge/94
      doc({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0)', platform: 'ios' }), // unparseable UA
    ]);
    const mac = rows.find((r) => r.label === 'Web / Mac');
    expect(mac?.builds).toEqual(['abc1234@2026-09-16T00:00', 'def5678@2026-09-16T01:00', 'unknown']);
    const ios = rows.find((r) => r.label === 'iOS app / iPad');
    expect(ios?.builds).toEqual(['94', 'unknown']);
  });
});

describe('activityPerDay', () => {
  const now = at('2026-09-15T12:00:00Z'); // Pacific day 2026-09-15

  it('enumerates the same days as peoplePerDay and counts activity events per day', () => {
    const docs = [
      doc({ event: 'app_open', receivedAt: at('2026-09-13T20:00:00Z') }),
      doc({ event: 'song_open', receivedAt: at('2026-09-13T21:00:00Z') }),
      doc({ event: 'song_open', receivedAt: at('2026-09-14T21:00:00Z') }),
      // Diagnostics are not activity.
      doc({ event: 'pdf_load_ok', receivedAt: at('2026-09-14T21:00:00Z') }),
      doc({ event: 'groove_follow', receivedAt: at('2026-09-14T21:00:00Z') }),
      // Outside the range.
      doc({ event: 'song_open', receivedAt: at('2026-09-10T21:00:00Z') }),
    ];
    expect(activityPerDay(docs, 3, now)).toEqual([
      { day: '2026-09-13', count: 2 },
      { day: '2026-09-14', count: 1 },
      { day: '2026-09-15', count: 0 },
    ]);
    expect(activityPerDay([], 3, now).map((d) => d.day)).toEqual(peoplePerDay([], 3, now).map((d) => d.day));
  });

  it('returns exactly 30 distinct labels across the fall-back DST transition, like peoplePerDay', () => {
    const result = activityPerDay([], 30, at('2026-11-02T07:30:00Z'));
    expect(result).toHaveLength(30);
    expect(new Set(result.map((r) => r.day)).size).toBe(30);
    expect(result[0].day).toBe('2026-10-03');
    expect(result[29].day).toBe('2026-11-01');
  });
});

describe('personSessions', () => {
  const t = (h: number, m = 0) => at(`2026-09-15T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);

  it('splits on the same 1h gap as the people list, newest first, with songs and platforms', () => {
    const docs = [
      doc({ event: 'app_open', userAgent: IPAD_UA, platform: 'ios', receivedAt: t(8) }),
      doc({ event: 'song_open', songTitle: 'Sunny', userAgent: IPAD_UA, platform: 'ios', receivedAt: t(8, 30) }),
      doc({ event: 'song_open', songTitle: 'Sunny', userAgent: IPAD_UA, platform: 'ios', receivedAt: t(9, 20) }),
      // Exactly SESSION_GAP_MS later: still the same session.
      doc({ event: 'song_open', songTitle: 'Con Alma', userAgent: MAC_UA, receivedAt: new Date(t(9, 20).getTime() + SESSION_GAP_MS) }),
      // A diagnostic row never starts or extends a session.
      doc({ event: 'pdf_load_ok', receivedAt: t(12) }),
      // Over the gap: a new session.
      doc({ event: 'song_open', songTitle: 'All of Me', userAgent: MAC_UA, receivedAt: t(14) }),
    ];
    const sessions = personSessions(docs);
    expect(sessions).toEqual([
      { start: t(14), end: t(14), events: 1, songOpens: 1, songs: ['All of Me'], platforms: ['Web / Mac'] },
      {
        start: t(8),
        end: t(10, 20),
        events: 4,
        songOpens: 3,
        songs: ['Sunny', 'Con Alma'],
        platforms: ['iOS app / iPad', 'Web / Mac'],
      },
    ]);
    // Same count the Activity panel's people list reports for the person.
    const named = docs.map((d) => ({ ...d, displayName: 'Sam' }));
    expect(activityPeople(named)[0].sessions).toBe(sessions.length);
  });

  it('is empty with no activity events', () => {
    expect(personSessions([])).toEqual([]);
    expect(personSessions([doc({ event: 'pdf_load_failed' })])).toEqual([]);
  });
});

describe('personSongs', () => {
  it('lists songs by opens with the keys seen, the last open, and the median load time', () => {
    const rows = personSongs([
      doc({ songTitle: 'Sunny', concertKey: 'Eb', receivedAt: at('2026-09-15T18:00:00Z') }),
      doc({ songTitle: 'Sunny', concertKey: 'F', receivedAt: at('2026-09-15T19:00:00Z') }),
      doc({ songTitle: 'Sunny', concertKey: 'Eb', receivedAt: at('2026-09-15T17:00:00Z') }),
      doc({ songTitle: 'Con Alma', receivedAt: at('2026-09-15T20:00:00Z') }),
      doc({ event: 'pdf_load_ok', songTitle: 'Sunny', ms: '400', source: 'tap' }),
      doc({ event: 'pdf_load_ok', songTitle: 'Sunny', ms: '1200', source: 'tap' }),
      doc({ event: 'pdf_load_ok', songTitle: 'Sunny', ms: '9000', source: 'prefetch' }),
      // Non-numeric ms is skipped, as pdfLatencyRows skips it.
      doc({ event: 'pdf_load_ok', songTitle: 'Sunny', ms: 'Infinity', source: 'tap' }),
      // A load for a title the person never opened is not a song row.
      doc({ event: 'pdf_load_ok', songTitle: 'Stray', ms: '10', source: 'prefetch' }),
      // No title: nothing to list.
      doc({ songTitle: '' }),
    ]);
    expect(rows).toEqual([
      { title: 'Sunny', opens: 3, keys: ['Eb', 'F'], lastOpened: at('2026-09-15T19:00:00Z'), loads: 3, p50Ms: 1200 },
      { title: 'Con Alma', opens: 1, keys: [], lastOpened: at('2026-09-15T20:00:00Z'), loads: 0, p50Ms: undefined },
    ]);
  });

  it('breaks an opens tie by the most recent open', () => {
    const rows = personSongs([
      doc({ songTitle: 'A', receivedAt: at('2026-09-15T18:00:00Z') }),
      doc({ songTitle: 'B', receivedAt: at('2026-09-15T19:00:00Z') }),
    ]);
    expect(rows.map((r) => r.title)).toEqual(['B', 'A']);
    expect(personSongs([])).toEqual([]);
  });
});

describe('personGrooveSessions', () => {
  const g = (over: Partial<TelemetryDoc>): TelemetryDoc =>
    ({ event: 'groove_lead', groupId: 'g1', receivedAt: at('2026-09-15T20:00:00Z'), ...over });

  it('grooveSessions rows carry person keys for the leader and each participant', () => {
    const rows = grooveSessions([
      g({ displayName: 'Sam', uid: 'u-sam', leaderId: 'u-sam' }),
      g({ event: 'groove_follow', displayName: 'Alex', anonId: 'ipad-alex', receivedAt: at('2026-09-15T20:10:00Z') }),
      g({ event: 'groove_follow', uid: 'u-web', receivedAt: at('2026-09-15T20:11:00Z') }),
      g({ event: 'groove_follow', receivedAt: at('2026-09-15T20:12:00Z') }),
    ]);
    expect(rows[0].leaderKey).toBe('name:Sam');
    expect(rows[0].participants).toEqual(['Alex', 'User u-web', 'Unknown']);
    expect(rows[0].participantKeys).toEqual(['name:Alex', 'uid:u-web', undefined]);
  });

  it('splits the sessions a person led from the ones they joined, over the whole window', () => {
    const docs = [
      g({ displayName: 'Sam', uid: 'u-sam', leaderId: 'u-sam', songTitle: 'Sunny', receivedAt: at('2026-09-15T20:00:00Z') }),
      g({ event: 'groove_follow', displayName: 'Alex', anonId: 'ipad-alex', receivedAt: at('2026-09-15T20:10:00Z') }),
      g({ displayName: 'Alex', anonId: 'ipad-alex', songTitle: 'Con Alma', receivedAt: at('2026-09-15T21:00:00Z') }),
      g({ event: 'groove_follow', displayName: 'Sam', uid: 'u-sam', receivedAt: at('2026-09-15T21:05:00Z') }),
      g({ displayName: 'Dana', groupId: 'g2', receivedAt: at('2026-09-15T22:00:00Z') }),
    ];
    const alex = personGrooveSessions(docs, 'name:Alex');
    expect(alex.led.map((r) => r.firstSong)).toEqual(['Con Alma']);
    expect(alex.joined.map((r) => [r.leader, r.firstSong])).toEqual([['Sam', 'Sunny']]);
    const dana = personGrooveSessions(docs, 'name:Dana');
    expect(dana.led).toHaveLength(1);
    expect(dana.joined).toEqual([]);
    expect(personGrooveSessions(docs, 'name:Nobody')).toEqual({ led: [], joined: [] });
  });
});

describe('groupClientErrors (enriched Errors panel)', () => {
  const err = (over: Partial<ClientErrorDoc>): ClientErrorDoc =>
    ({ id: 'e', message: 'boom', receivedAt: at('2026-09-15T18:00:00Z'), ...over });

  it('groups by message + source with a count, the latest time, and who/device/page — newest group first', () => {
    const groups = groupClientErrors(
      [
        err({ id: '1', message: 'boom', source: 'window.onerror', uid: 'u1', userAgent: MAC_UA, url: 'https://www.musicforge.org/setlist/abc?x=1', receivedAt: at('2026-09-15T18:00:00Z') }),
        err({ id: '2', message: 'boom', source: 'window.onerror', uid: 'u2', userAgent: IPAD_SAFARI_UA, url: 'https://www.musicforge.org/history', receivedAt: at('2026-09-15T19:00:00Z') }),
        err({ id: '3', message: 'boom', source: 'window.onerror', claimedUid: 'claimed-only', receivedAt: at('2026-09-15T17:00:00Z') }),
        err({ id: '4', message: 'other', receivedAt: at('2026-09-15T20:00:00Z') }),
        // Same message, different source: its own group.
        err({ id: '5', message: 'boom', source: 'unhandledrejection', receivedAt: at('2026-09-15T16:00:00Z') }),
      ],
      { u1: 'Sam' }
    );
    expect(groups.map((g) => [g.message, g.source, g.count])).toEqual([
      ['other', undefined, 1],
      ['boom', 'window.onerror', 3],
      ['boom', 'unhandledrejection', 1],
    ]);
    const boom = groups[1];
    expect(boom.latest).toEqual(at('2026-09-15T19:00:00Z'));
    // Newest first. A resolved name links to the person; an unresolved
    // verified uid links by uid; a client-claimed uid is a label only, never
    // a link.
    expect(boom.people).toEqual([
      { key: 'uid:u2', label: 'u2' },
      { key: 'name:Sam', label: 'Sam' },
      { key: undefined, label: 'claimed-' },
    ]);
    expect(boom.devices).toEqual(['Web / iPad', 'Web / Mac']);
    expect(boom.pages).toEqual(['/history', '/setlist/abc']);
    expect(groups[0].people).toEqual([{ key: undefined, label: 'anonymous' }]);
    expect(groups[0].devices).toEqual([]);
    expect(groups[0].pages).toEqual([]);
  });

  it('dedupes people, devices and pages within a group and keeps a relative url as-is', () => {
    const groups = groupClientErrors(
      [
        err({ id: '1', uid: 'u1', userAgent: MAC_UA, url: '/setlists' }),
        err({ id: '2', uid: 'u1', userAgent: MAC_UA, url: '/setlists', receivedAt: at('2026-09-15T18:30:00Z') }),
        err({ id: '3', uid: 'u1', userAgent: MAC_UA, url: 'not a url' }),
      ],
      {}
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].count).toBe(3);
    expect(groups[0].people).toEqual([{ key: 'uid:u1', label: 'u1' }]);
    expect(groups[0].devices).toEqual(['Web / Mac']);
    expect(groups[0].pages).toEqual(['/setlists', 'not a url']);
    expect(groupClientErrors([], {})).toEqual([]);
  });
});

describe('groupPdfFailures (enriched PDF failures panel)', () => {
  const fail = (over: Partial<TelemetryDoc>): TelemetryDoc =>
    doc({ event: 'pdf_load_failed', songTitle: 'Blue in Green', kind: 'http', status: '500', ms: '1234', source: 'follow', ...over });

  it('groups by song + failure label with count, latest, people, devices, sources — newest first', () => {
    const groups = groupPdfFailures([
      fail({ displayName: 'Sam', anonId: 'ipad-1', platform: 'ios', userAgent: IPAD_UA, receivedAt: at('2026-09-15T18:00:00Z') }),
      fail({ uid: 'u-web', userAgent: MAC_UA, source: 'tap', ms: '80', receivedAt: at('2026-09-15T19:00:00Z') }),
      fail({ anonId: 'stranger', receivedAt: at('2026-09-15T17:00:00Z') }),
      // A different failure kind on the same song: its own group.
      fail({ kind: 'timeout', status: undefined, receivedAt: at('2026-09-15T20:00:00Z') }),
      // Not a failure.
      doc({ event: 'pdf_load_ok', songTitle: 'Blue in Green', ms: '10' }),
    ]);
    expect(groups.map((g) => [g.songTitle, g.label, g.count])).toEqual([
      ['Blue in Green', 'timed out', 1],
      ['Blue in Green', 'HTTP 500', 3],
    ]);
    const http = groups[1];
    expect(http.latest).toEqual(at('2026-09-15T19:00:00Z'));
    expect(http.ms).toBe(80); // the latest row's ms
    // Newest first throughout.
    expect(http.sources).toEqual(['tap', 'follow']);
    expect(http.people).toEqual([
      { key: 'uid:u-web', label: 'User u-web' },
      { key: 'name:Sam', label: 'Sam' },
      { key: 'anon:stranger', label: 'Device stranger' },
    ]);
    expect(http.devices).toEqual(['Web / Mac', 'iOS app / iPad', 'Web']);
    expect(groups[0].ms).toBe(1234);
  });

  it('falls back to "Unknown song" and dedupes people across repeats', () => {
    const groups = groupPdfFailures([
      fail({ songTitle: undefined, uid: 'u1', receivedAt: at('2026-09-15T18:00:00Z') }),
      fail({ songTitle: undefined, uid: 'u1', ms: undefined, receivedAt: at('2026-09-15T19:00:00Z') }),
    ]);
    expect(groups).toEqual([
      {
        key: 'Unknown song\nHTTP 500',
        songTitle: 'Unknown song',
        label: 'HTTP 500',
        count: 2,
        latest: at('2026-09-15T19:00:00Z'),
        ms: undefined,
        sources: ['follow'],
        people: [{ key: 'uid:u1', label: 'User u1' }],
        devices: ['Web'],
      },
    ]);
    expect(groupPdfFailures([])).toEqual([]);
  });
});

describe('activityPeople carries the person-view key', () => {
  it('links a named row by name, a uid-only row by uid, and a signed-out row by anonId', () => {
    const people = activityPeople([
      doc({ event: 'app_open', displayName: 'Sam', anonId: 'ipad-1', receivedAt: at('2026-09-15T20:00:00Z') }),
      doc({ event: 'song_open', uid: 'u-web', anonId: 'mac-1', songTitle: 'Sunny', receivedAt: at('2026-09-15T19:00:00Z') }),
      doc({ event: 'page_view', anonId: 'stranger', path: '/how-it-works', receivedAt: at('2026-09-15T18:00:00Z') }),
    ]);
    expect(people.map((p) => [p.name, p.personKey])).toEqual([
      ['Sam', 'name:Sam'],
      ['User u-web', 'uid:u-web'],
      ['Anonymous visitor', 'anon:stranger'],
    ]);
  });

  it('uid rows link by the name enrichment resolved, and stay uid-keyed when it did not', () => {
    const rows = [
      doc({ event: 'app_open', uid: 'u1', receivedAt: at('2026-09-15T18:00:00Z') }),
      doc({ event: 'song_open', uid: 'u1', songTitle: 'Sunny', receivedAt: at('2026-09-15T19:00:00Z') }),
    ];
    const resolved = activityPeople(enrichTelemetryNames(rows, { u1: 'Sam' }));
    expect(resolved).toHaveLength(1);
    expect(resolved[0].personKey).toBe('name:Sam');
    const unresolved = activityPeople(rows);
    expect(unresolved).toHaveLength(1);
    expect(unresolved[0]).toMatchObject({ name: 'User u1', personKey: 'uid:u1' });
  });
});
