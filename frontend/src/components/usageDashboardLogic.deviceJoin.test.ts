// #547: the device join (uid-less rows attributed to the uid their anonId
// carried elsewhere in the loaded window), the Groove Sync band cell (groupId
// resolved to a band name, "Deleted band" for one that is gone), and the
// iPad-led "First song —" tooltip's input (the lead's platform).
import { describe, it, expect } from 'vitest';
import {
  activityPeople,
  attributeByDevice,
  grooveBandCell,
  grooveSessions,
  type TelemetryDoc,
} from './usageDashboardLogic';
import { DASHBOARD_COPY } from './dashboardShared';

const at = (iso: string) => new Date(iso);
const doc = (over: Partial<TelemetryDoc>): TelemetryDoc =>
  ({ event: 'page_view', receivedAt: at('2026-10-20T18:00:00Z'), ...over });

describe('attributeByDevice (#547, "matched by device")', () => {
  it('gives a uid-less row the uid its device carried later in the window, and marks it', () => {
    const early = doc({ event: 'song_open', anonId: 'mac-1', songTitle: 'Sunny', receivedAt: at('2026-10-20T17:00:00Z') });
    const later = doc({ event: 'song_open', anonId: 'mac-1', uid: 'u-sam', songTitle: 'Con Alma', receivedAt: at('2026-10-20T18:00:00Z') });
    const out = attributeByDevice([early, later]);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({ ...early, uid: 'u-sam', matchedByDevice: true });
    // The row that already carried the uid is untouched — same object.
    expect(out[1]).toBe(later);
  });

  it('also joins when the uid row came EARLIER than the uid-less one — the window, not the order, decides', () => {
    const out = attributeByDevice([
      doc({ anonId: 'mac-1', uid: 'u-sam', receivedAt: at('2026-10-20T17:00:00Z') }),
      doc({ anonId: 'mac-1', receivedAt: at('2026-10-20T18:00:00Z') }),
    ]);
    expect(out[1].uid).toBe('u-sam');
    expect(out[1].matchedByDevice).toBe(true);
  });

  it('keeps the rows separate when one device was seen with two uids, and says how many', () => {
    const shared = doc({ anonId: 'shared-ipad', receivedAt: at('2026-10-20T16:00:00Z') });
    const out = attributeByDevice([
      shared,
      doc({ anonId: 'shared-ipad', uid: 'u-a' }),
      doc({ anonId: 'shared-ipad', uid: 'u-b' }),
    ]);
    expect(out[0].uid).toBeUndefined();
    expect(out[0].matchedByDevice).toBeUndefined();
    expect(out[0].deviceAccounts).toBe(2);
  });

  it('leaves a device never seen with a uid as a device-person', () => {
    const anon = doc({ anonId: 'stranger' });
    const out = attributeByDevice([anon, doc({ anonId: 'mac-1', uid: 'u-sam' })]);
    expect(out[0]).toBe(anon);
    expect(out[0].uid).toBeUndefined();
    expect(out[0].deviceAccounts).toBeUndefined();
  });

  it('ignores blank ids and rows with no anonId', () => {
    const noDevice = doc({ event: 'song_open', songTitle: 'Sunny' });
    const blank = doc({ anonId: '  ' });
    const out = attributeByDevice([noDevice, blank, doc({ anonId: '  ', uid: 'u-x' })]);
    expect(out[0]).toBe(noDevice);
    expect(out[1]).toBe(blank);
  });

  it('a device whose uid rows all name the same account joins on that one uid (duplicates do not count twice)', () => {
    const out = attributeByDevice([
      doc({ anonId: 'mac-1' }),
      doc({ anonId: 'mac-1', uid: 'u-sam' }),
      doc({ anonId: 'mac-1', uid: 'u-sam' }),
    ]);
    expect(out[0].uid).toBe('u-sam');
    expect(out[0].deviceAccounts).toBeUndefined();
  });

  it('is idempotent — joining twice changes nothing', () => {
    const once = attributeByDevice([doc({ anonId: 'mac-1' }), doc({ anonId: 'mac-1', uid: 'u-sam' })]);
    expect(attributeByDevice(once)).toEqual(once);
  });
});

describe('activityPeople carries the device-join flags (#547)', () => {
  const t = (h: number) => at(`2026-10-20T${String(h).padStart(2, '0')}:00:00Z`);

  it('folds a matched row into the account and flags the person "matched by device"', () => {
    const people = activityPeople(
      attributeByDevice([
        doc({ event: 'song_open', anonId: 'mac-1', songTitle: 'Sunny', receivedAt: t(1) }),
        doc({ event: 'song_open', anonId: 'mac-1', uid: 'u-sam', songTitle: 'Con Alma', receivedAt: t(2) }),
      ])
    );
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({ key: 'u-sam', songOpens: 2, matchedByDevice: true, sharedDeviceAccounts: 0 });
  });

  it('a person with no joined rows is not flagged', () => {
    const people = activityPeople([doc({ event: 'song_open', anonId: 'mac-1', uid: 'u-sam', receivedAt: t(1) })]);
    expect(people[0]).toMatchObject({ matchedByDevice: false, sharedDeviceAccounts: 0 });
  });

  it('a device-person whose device is shared by two accounts says so', () => {
    const people = activityPeople(
      attributeByDevice([
        doc({ event: 'page_view', anonId: 'shared', receivedAt: t(1) }),
        doc({ event: 'page_view', anonId: 'shared', uid: 'u-a', receivedAt: t(2) }),
        doc({ event: 'page_view', anonId: 'shared', uid: 'u-b', receivedAt: t(3) }),
      ])
    );
    // Three rows: the two accounts and the unattributed device row.
    expect(people.map((p) => [p.key, p.matchedByDevice, p.sharedDeviceAccounts])).toEqual([
      ['u-b', false, 0],
      ['u-a', false, 0],
      ['shared', false, 2],
    ]);
  });
});

describe('grooveSessions carries the groupId and the lead platform (#547)', () => {
  it('exposes groupId and bandCode separately from the fallback band label', () => {
    const [row] = grooveSessions([
      doc({ event: 'groove_lead', groupId: 'group-abcdefgh-1', bandCode: 'swing-band', displayName: 'Sam' }),
    ]);
    expect(row.groupId).toBe('group-abcdefgh-1');
    expect(row.bandCode).toBe('swing-band');
    expect(row.band).toBe('swing-band');
    expect(row.leadPlatform).toBe('web');
  });

  it('marks an iPad-app lead so the table can explain the missing first song', () => {
    const [ios] = grooveSessions([
      doc({ event: 'groove_lead', groupId: 'g1', displayName: 'Sam', platform: 'ios', userAgent: 'MusicForge/94 (iPad)' }),
    ]);
    expect(ios.leadPlatform).toBe('ios');
    expect(ios.firstSong).toBeUndefined();
    const [oldIos] = grooveSessions([
      doc({ event: 'groove_lead', groupId: 'g1', displayName: 'Sam', userAgent: 'MusicForge/88 (iPad)' }),
    ]);
    expect(oldIos.leadPlatform).toBe('ios');
  });
});

describe('grooveBandCell (#547)', () => {
  const row = (over: Partial<TelemetryDoc> = {}) =>
    grooveSessions([doc({ event: 'groove_lead', groupId: 'group-abcdefgh-1', displayName: 'Sam', ...over })])[0];

  it('shows the band name once the lookup resolves, with the id (and code) in the tooltip', () => {
    expect(grooveBandCell(row(), { 'group-abcdefgh-1': 'Nico Solo' })).toEqual({
      kind: 'name',
      label: 'Nico Solo',
      secondary: undefined,
      title: 'Band id group-abcdefgh-1',
    });
    expect(grooveBandCell(row({ bandCode: 'swing-band' }), { 'group-abcdefgh-1': 'Nico Solo' })).toEqual({
      kind: 'name',
      label: 'Nico Solo',
      secondary: undefined,
      title: 'Band id group-abcdefgh-1 · code swing-band',
    });
  });

  it('says "Deleted band" with the short id when the group no longer exists', () => {
    expect(grooveBandCell(row(), { 'group-abcdefgh-1': null })).toEqual({
      kind: 'deleted',
      label: DASHBOARD_COPY.deletedBand,
      secondary: 'group-ab',
      title: 'Band id group-abcdefgh-1 — no longer exists',
    });
  });

  it('falls back to the code or the short id while the lookup is pending or failed', () => {
    expect(grooveBandCell(row(), {})).toEqual({
      kind: 'fallback',
      label: 'Group group-ab',
      secondary: undefined,
      title: 'Band id group-abcdefgh-1',
    });
    expect(grooveBandCell(row({ bandCode: 'swing-band' }), {})).toEqual({
      kind: 'fallback',
      label: 'swing-band',
      secondary: undefined,
      title: 'Band id group-abcdefgh-1',
    });
  });

  it('a lead with no groupId keeps the em dash and has no tooltip', () => {
    const [noGroup] = grooveSessions([doc({ event: 'groove_lead', displayName: 'Sam' })]);
    expect(grooveBandCell(noGroup, {})).toEqual({ kind: 'fallback', label: '—', secondary: undefined, title: undefined });
  });
});
