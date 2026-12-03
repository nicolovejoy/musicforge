// @vitest-environment happy-dom
//
// The "Render on device, by account" panel (#1051): nothing is read until it
// is opened, profiles and own flags are read by id (never listed), an own flag
// the rules refuse falls back to the inferred display for that account, and a
// read that failed or has not finished is never shown as a value. Run for both
// values of OWN_SWITCH_DEFAULT, in words.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DeviceRenderAccounts } from './DeviceRenderAccounts';
import { DEVICE_RENDER_COPY as C } from './dashboardShared';
import type { TelemetryDoc } from './usageDashboardLogic';

vi.mock('../firebase', () => ({ db: {} }));

let ownDefault = false;
vi.mock('@/contexts/globalSwitchLogic', async (original) => {
  const actual = await original<typeof import('@/contexts/globalSwitchLogic')>();
  return { ...actual, get OWN_SWITCH_DEFAULT() { return ownDefault; } };
});

/** By path, the docs that exist; a path in `denied` is refused, one in `held` waits for its release. */
let docs: Record<string, Record<string, unknown>> = {};
let denied: Set<string> = new Set();
let held: Map<string, Promise<void>> = new Map();
/** A path in `cached` answers from the local cache, as an offline getDoc does. */
let cached: Set<string> = new Set();
let reads: string[] = [];

vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...path: string[]) => ({ path: path.join('/') }),
  getDoc: async ({ path }: { path: string }) => {
    reads.push(path);
    await held.get(path);
    if (denied.has(path)) throw new Error('Missing or insufficient permissions.');
    return { exists: () => path in docs, data: () => docs[path], metadata: { fromCache: cached.has(path) } };
  },
}));

const hold = (path: string) => {
  let release = () => {};
  held.set(path, new Promise<void>((resolve) => { release = resolve; }));
  return () => act(async () => release());
};

const VIEWER = 'viewer-uid';
const CREATED = new Date('2026-09-01T00:00:00Z');
const user = (extra: Record<string, unknown> = {}) => ({ instrument: 'bb-trumpet', displayName: 'x', createdAt: CREATED, updatedAt: CREATED, ...extra });
const row = (event: TelemetryDoc['event'], uid: string, extra: Partial<TelemetryDoc> = {}): TelemetryDoc => ({
  event, uid, receivedAt: new Date('2026-11-21T20:00:00Z'), ...extra,
});

const panel = (extra: Partial<Parameters<typeof DeviceRenderAccounts>[0]> = {}) => (
  <MemoryRouter>
    <DeviceRenderAccounts
      activity={[row('app_open', VIEWER), row('app_open', 'ann')]}
      recent={[]}
      names={{ [VIEWER]: 'Vera', ann: 'Ann', bob: 'Bob' }}
      viewerUid={VIEWER}
      loaded
      recentFailed={false}
      capped={false}
      {...extra}
    />
  </MemoryRouter>
);

/** Renders the panel, opens it, and lets the reads that are not held finish. */
async function open(extra: Parameters<typeof panel>[0] = {}) {
  const view = render(panel(extra));
  await act(async () => { fireEvent.click(screen.getByRole('button')); });
  return view;
}
const cells = (name: string) =>
  within(screen.getByRole('link', { name }).closest('tr')!).getAllByRole('cell').map((c) => c.textContent);
const status = () => {
  const el = screen.getByRole('status');
  return [...el.children].map((line) => line.textContent).join(' ') || el.textContent;
};

beforeEach(() => {
  ownDefault = false;
  docs = {
    [`users/${VIEWER}`]: user({ deviceRenderNoticeSeenAt: '2026-11-22T04:30:00.000Z' }),
    'users/ann': user({ lastImportedRelease: { ordinal: 12, tag: 'bundle-12', importedAt: '2026-11-22T05:00:00.000Z' } }),
    [`renderFlags/${VIEWER}`]: { renderOnDevice: true },
    'catalogMeta/switches': { renderOnDevice: true, deviceLibrary: true },
  };
  // Most tests run as before the rules that let the dashboard read other accounts' flags are deployed.
  denied = new Set(['renderFlags/ann', 'renderFlags/bob']);
  held = new Map();
  cached = new Set();
  reads = [];
});
afterEach(cleanup);

describe('DeviceRenderAccounts', () => {
  it('reads nothing until it is opened, then each profile and own flag by id, and the switches', async () => {
    const view = render(panel());
    expect(screen.getByRole('button', { name: C.show(2) })).toBeTruthy();
    expect(reads).toEqual([]);
    await act(async () => { fireEvent.click(screen.getByRole('button')); });
    view.rerender(panel({ activity: [row('song_open', 'ann'), row('app_open', VIEWER), row('app_open', 'ann')] }));
    expect([...reads].sort()).toEqual(['catalogMeta/switches', 'renderFlags/ann', `renderFlags/${VIEWER}`, 'users/ann', `users/${VIEWER}`]);
  });

  describe('with the rules deployed, every own flag is read', () => {
    beforeEach(() => { denied = new Set(); });

    it('shows the flag of another account exactly, against the signs, and counts it as known', async () => {
      docs['renderFlags/ann'] = { renderOnDevice: false };
      await open();
      // An import is a sign it was on; the flag says off, and the flag wins.
      expect(cells('Ann')[0]).toBe('off (own flag)');
      expect(cells('Ann')[3]).toBe('the server');
      docs['renderFlags/ann'] = { renderOnDevice: true };
      cleanup();
      await open();
      expect(cells('Ann')[0]).toBe('on (own flag)');
      expect(status()).toBe('Of the accounts seen in the last 30 days, 1 known to be on the switch has not seen the notice.');
    });

    it('an own flag that says off shows when it was set, and marks a chart drawn on the device after it (#1051)', async () => {
      const setAt = new Date('2026-11-21T19:00:00Z');
      docs['renderFlags/ann'] = { renderOnDevice: false, setAt: { toDate: () => setAt } };
      await open({ recent: [row('pdf_load_ok', 'ann', { engravedHere: true })] });
      expect(cells('Ann')[0]).toBe(
        'off (own flag, set 2026-11-21 11:00 AM)' + C.edgeDrewWhileOff('2026-11-21 12:00 PM'),
      );
      expect(status()).toContain(C.withEdges(1));
    });

    it('an account with no flag doc is off by the default, not "not known"', async () => {
      await open();
      expect(cells('Ann')[0]).toBe('off (no flag of its own)');
      expect(cells('Ann')[3]).toBe('the server');
    });

    it('one account refused beside one read: only the refused one falls back to the signs, and never to off', async () => {
      denied.add('renderFlags/ann');
      docs['renderFlags/bob'] = { renderOnDevice: false };
      docs['users/bob'] = user();
      await open({ activity: [row('app_open', VIEWER), row('app_open', 'ann'), row('app_open', 'bob')] });
      expect(cells('Ann')[0]).toBe('on as of 2026-11-21 9:00 PM (imported)');
      expect(cells('Bob')[0]).toBe('off (own flag)');
      expect(cells('Vera')[0]).toBe('on (own flag)');
    });

    it('a flag snapshot from the local cache is not a read: the inferred display stands, never the cached value', async () => {
      docs['renderFlags/ann'] = { renderOnDevice: false };
      cached.add('renderFlags/ann');
      await open();
      expect(cells('Ann')[0]).toBe('on as of 2026-11-21 9:00 PM (imported)');
      expect(cells('Vera')[0]).toBe('on (own flag)');
    });

    it('another account\'s flag read that never settles holds the panel on Loading, as a held profile does', async () => {
      const release = hold('renderFlags/ann');
      await open();
      expect(screen.queryByRole('table')).toBeNull();
      expect(screen.getByText(C.loading)).toBeTruthy();
      await release();
      expect(cells('Ann')[0]).toBe('off (no flag of its own)');
    });

    it('a refused account with no sign reads not known, and is counted as maybe on, not off', async () => {
      denied.add('renderFlags/ann');
      docs['users/ann'] = user();
      await open();
      expect(cells('Ann')[0]).toBe('not known (off unless its own flag says on)');
      expect(status()).toContain('1 more has not seen it and may be on: its own flag could not be read');
    });
  });

  it('shows the answers per account, in Pacific time, with no uid in the page', async () => {
    const { container } = await open({
      recent: [row('pdf_load_ok', 'ann', { engravedHere: true, receivedAt: new Date('2026-11-21T20:00:00Z') }), row('pdf_load_ok', 'ann')],
    });
    expect(cells('Vera')).toEqual(['on (own flag)', 'seen 2026-11-21 8:30 PM', '—', 'the device', '—']);
    expect(cells('Ann')).toEqual([
      'on as of 2026-11-21 9:00 PM (imported)',
      'not seen',
      'bundle-12, imported 2026-11-21 9:00 PM',
      'its Drive copies, the device for the rest',
      '1 here, 1 by the server',
    ]);
    expect(status()).toBe('Of the accounts seen in the last 30 days, 1 known to be on the switch has not seen the notice.');
    expect(container.innerHTML).not.toContain(VIEWER);
    expect(screen.queryByText(C.offNowNote)).toBeNull();
  });

  it('a fallback alone is the device path, not a chart drawn', async () => {
    docs['users/ann'] = user();
    await open({ recent: [row('engrave_fallback', 'ann')] });
    expect(cells('Ann')[0]).toBe('on as of 2026-11-21 12:00 PM (used the device path)');
    expect(cells('Ann')[4]).toBe('0 here, 0 by the server');
  });

  it('a stamp made at sign-up, a missing profile, and a viewer with no flag doc say what they are', async () => {
    docs['users/ann'] = user({ deviceRenderNoticeSeenAt: CREATED.toISOString() });
    delete docs[`users/${VIEWER}`];
    delete docs[`renderFlags/${VIEWER}`];
    await open();
    expect(cells('Ann')[1]).toBe('stamped at sign-up (within 2 minutes)');
    expect(cells('Vera').slice(0, 3)).toEqual(['off (no flag of its own)', 'no profile', 'no profile']);
    expect(status()).toContain('1 account has no profile.');
  });

  it('with the device library off, says so, and how to spot a notice closed after it went off', async () => {
    docs['catalogMeta/switches'] = { renderOnDevice: true, deviceLibrary: false };
    await open();
    expect(cells('Vera')[3]).toBe('the server');
    expect(screen.getByText(C.globalLibrary(false), { exact: false })).toBeTruthy();
    expect(screen.getByText(C.offNowNote)).toBeTruthy();
  });

  it('refused switches count as on and say so; a refused own flag leaves the signs', async () => {
    denied.add('catalogMeta/switches').add(`renderFlags/${VIEWER}`);
    await open();
    expect(screen.getByText(C.globalFailed, { exact: false })).toBeTruthy();
    expect(cells('Vera')[0]).toBe('on as of 2026-11-21 8:30 PM (saw the notice)');
    expect(cells('Vera')[3]).toBe('the device');
  });

  it('marks Drew not read when the 48h stream failed, and says so when the 30-day activity was cut', async () => {
    await open({ recentFailed: true, capped: true });
    expect(cells('Ann')[4]).toBe('not read');
    expect(screen.getByText(C.capped)).toBeTruthy();
  });

  it('waits for the streams', () => {
    render(panel({ loaded: false }));
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe.each([
  [false, 'not known (off unless its own flag says on)', 'the server, by the default',
    '1 more has not seen it and may be on: its own flag could not be read (off unless its own flag says on).'],
  [true, 'not known (on unless its own flag says off)', 'the device, by the default',
    '1 more has not seen it and may be on: its own flag could not be read (on unless its own flag says off).'],
])('DeviceRenderAccounts, the default being %s', (value, switchWords, pathWords, countWords) => {
  beforeEach(() => { ownDefault = value; });

  it('an account with no readable flag and no sign is not known, and is counted apart', async () => {
    docs['users/ann'] = user();
    await open();
    expect([cells('Ann')[0], cells('Ann')[3]]).toEqual([switchWords, pathWords]);
    expect(status()).toBe(
      `Of the accounts seen in the last 30 days, 0 known to be on the switch have not seen the notice. ${countWords}`,
    );
  });

  it('a readable flag doc that is missing reads as the default, and is exact', async () => {
    denied.clear();
    await open();
    expect(cells('Ann')[0]).toBe(`${value ? 'on' : 'off'} (no flag of its own)`);
  });

  it('a refused profile is not read in every column it decides, and is counted', async () => {
    denied.add('users/ann');
    await open();
    expect(cells('Ann').slice(0, 4)).toEqual(['not read', 'not read', 'not read', 'not read']);
    expect(status()).toContain('1 profile could not be read.');
  });

  it('a profile not finished shows no value: not on opening, and not for an account that appears later', async () => {
    const releaseAnn = hold('users/ann');
    const view = await open();
    expect(screen.queryByRole('table')).toBeNull();
    await releaseAnn();
    expect(cells('Ann')[0]).toContain('on as of');

    const releaseBob = hold('users/bob');
    docs['users/bob'] = user();
    await act(async () => view.rerender(panel({ activity: [row('app_open', VIEWER), row('app_open', 'ann'), row('app_open', 'bob')] })));
    expect(cells('Bob').slice(0, 4)).toEqual(['Loading…', 'Loading…', 'Loading…', 'Loading…']);
    expect(status()).toBe('Loading…');
    await releaseBob();
    expect(cells('Bob')[0]).toBe(switchWords);
  });

  it('the viewer’s row and the count wait for the viewer’s own flag', async () => {
    docs[`users/${VIEWER}`] = user();
    const release = hold(`renderFlags/${VIEWER}`);
    await open();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    await release();
    expect(cells('Vera')[0]).toBe('on (own flag)');
  });
});
