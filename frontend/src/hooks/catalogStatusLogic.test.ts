import { describe, it, expect } from 'vitest';
import {
  nextCatalogStatus,
  isServingCachedCatalog,
  catalogOutageNotice,
  browseCatalogState,
  type CatalogStatus,
} from './catalogStatusLogic';

const ALL_STATUSES: CatalogStatus[] = ['loading', 'live', 'cached', 'unavailable'];

describe('nextCatalogStatus (#291)', () => {
  it('a successful fetch is live', () => {
    expect(nextCatalogStatus({ ok: true })).toBe('live');
  });

  it('a failed fetch that the cache answered is cached, not unavailable', () => {
    expect(nextCatalogStatus({ ok: false, cached: true })).toBe('cached');
  });

  // The 2026-08-09 case: `putCachedCatalog` only writes after a prior SUCCESS,
  // so a browser whose first load hit the dead backend has nothing to fall
  // back to. That has to be its own state.
  it('a failed fetch with no snapshot is unavailable', () => {
    expect(nextCatalogStatus({ ok: false, cached: false })).toBe('unavailable');
  });

  it('a later success clears a prior failure', () => {
    expect(nextCatalogStatus({ ok: false, cached: false })).toBe('unavailable');
    expect(nextCatalogStatus({ ok: true })).toBe('live');
  });
});

describe('isServingCachedCatalog', () => {
  it('is true only for cached', () => {
    expect(ALL_STATUSES.filter(isServingCachedCatalog)).toEqual(['cached']);
  });
});

describe('catalogOutageNotice', () => {
  it('says nothing while loading or live', () => {
    expect(catalogOutageNotice('loading')).toBeNull();
    expect(catalogOutageNotice('live')).toBeNull();
  });

  it('warns without alarming when cached data is being served', () => {
    const notice = catalogOutageNotice('cached');
    expect(notice?.tone).toBe('degraded');
    expect(notice?.message).toMatch(/can't reach the server/i);
    // The load-bearing half: the reader has to know the list may be stale.
    expect(notice?.message).toMatch(/out of date/i);
  });

  // A "showing cached data" message from a session that HAS no cache would be
  // a lie, and a reassuring one — the exact failure #291 was filed about.
  it('does not claim cached data when there is none', () => {
    const notice = catalogOutageNotice('unavailable');
    expect(notice?.tone).toBe('offline');
    expect(notice?.message).not.toMatch(/showing/i);
    expect(notice?.message).toMatch(/no saved copy|nothing saved/i);
  });

  it('gives every status a defined answer', () => {
    for (const status of ALL_STATUSES) {
      expect(() => catalogOutageNotice(status)).not.toThrow();
    }
  });
});

describe('browseCatalogState', () => {
  it('is loading only before the first fetch settles, with nothing in hand', () => {
    expect(browseCatalogState('loading', 0)).toBe('loading');
  });

  it('draws the list as soon as there are songs, whatever the status', () => {
    for (const status of ALL_STATUSES) {
      expect(browseCatalogState(status, 820)).toBe('ready');
    }
  });

  // The regression this whole slice exists for: before #291, Browse read
  // `isLoading: catalog.length === 0`, so a failed fetch with no cache spun a
  // loading indicator forever with no message and no way out.
  it('is unavailable — not loading — when the fetch failed and left nothing', () => {
    expect(browseCatalogState('unavailable', 0)).toBe('unavailable');
  });

  // getCachedCatalog can hand back a snapshot whose songs array is empty. That
  // is a fallback that answered nothing, and it must not spin either.
  it('treats an empty cached snapshot as unavailable, not as loading', () => {
    expect(browseCatalogState('cached', 0)).toBe('unavailable');
  });

  it('renders an empty list, not a spinner, when the server really has no songs', () => {
    expect(browseCatalogState('live', 0)).toBe('ready');
  });
});
