import { describe, it, expect } from 'vitest';
import {
  HOME_CATALOG_OPEN_STORAGE_KEY,
  homeCatalogLayout,
  clearsQueryAfterOpen,
  readHomeCatalogOpen,
  resultsOnlyControls,
  revealCatalogOnMount,
  writeHomeCatalogOpen,
} from './homeCatalogFoldLogic';

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: (k: string) => data.get(k) ?? null,
    key: (i: number) => [...data.keys()][i] ?? null,
    removeItem: (k: string) => { data.delete(k); },
    setItem: (k: string, v: string) => { data.set(k, String(v)); },
  };
}

describe('the stored fold (#1019)', () => {
  it('a fresh device is folded; unfolding and folding are both remembered', () => {
    const storage = memoryStorage();
    const get = () => storage;
    expect(readHomeCatalogOpen(get)).toBe(false);
    writeHomeCatalogOpen(true, get);
    expect(storage.getItem(HOME_CATALOG_OPEN_STORAGE_KEY)).toBe('open');
    expect(readHomeCatalogOpen(get)).toBe(true);
    writeHomeCatalogOpen(false, get);
    expect(storage.getItem(HOME_CATALOG_OPEN_STORAGE_KEY)).toBe('folded');
    expect(readHomeCatalogOpen(get)).toBe(false);
  });
  it('an unknown stored value reads as folded', () => {
    expect(readHomeCatalogOpen(() => memoryStorage({ [HOME_CATALOG_OPEN_STORAGE_KEY]: 'true' }))).toBe(false);
  });
  it('storage that throws, or no storage at all, reads as folded and a write does not throw', () => {
    const broken = memoryStorage();
    broken.getItem = () => { throw new Error('denied'); };
    broken.setItem = () => { throw new Error('quota'); };
    expect(readHomeCatalogOpen(() => broken)).toBe(false);
    expect(() => writeHomeCatalogOpen(true, () => broken)).not.toThrow();
    const blocked = () => { throw new DOMException('blocked', 'SecurityError'); };
    expect(readHomeCatalogOpen(blocked)).toBe(false);
    expect(() => writeHomeCatalogOpen(true, blocked)).not.toThrow();
    // node has no window: the default getter throws inside the try.
    expect(readHomeCatalogOpen()).toBe(false);
    expect(() => writeHomeCatalogOpen(true)).not.toThrow();
  });
});

describe('homeCatalogLayout (#1019)', () => {
  const at = (storedOpen: boolean, openForVisit: boolean, query: string, shownQuery: string) =>
    homeCatalogLayout({ storedOpen, openForVisit, query, shownQuery });
  it('a fresh device: the bar, folded, the launcher in view', () => {
    expect(at(false, false, '', '')).toEqual({ launcherHidden: false, barShown: true, listShown: false, expanded: false });
  });
  it('unfolded by the stored choice, or for this visit, the same way', () => {
    const open = { launcherHidden: false, barShown: true, listShown: true, expanded: true };
    expect(at(true, false, '', '')).toEqual(open);
    expect(at(false, true, '', '')).toEqual(open);
  });
  it('typing while folded hides the launcher and the bar and shows the list, and is not a fold change', () => {
    expect(at(false, false, 'lush', 'lush')).toEqual({ launcherHidden: true, barShown: false, listShown: true, expanded: false });
  });
  it('the first keystroke, before the deferred query catches up, mounts no list', () => {
    expect(at(false, false, 'l', '')).toEqual({ launcherHidden: true, barShown: false, listShown: false, expanded: false });
  });
  it('a query of spaces is not typing', () => {
    expect(at(false, false, '   ', '   ')).toEqual(at(false, false, '', ''));
  });
  it('clearing brings the launcher and the bar back at once, still folded', () => {
    expect(at(false, false, '', 'lush')).toMatchObject({ launcherHidden: false, barShown: true, expanded: false });
    expect(at(false, false, '', '')).toMatchObject({ listShown: false });
  });
});

describe('homeCatalogLayout, the live query against the deferred one (#1019)', () => {
  const at = (storedOpen: boolean, query: string, shownQuery: string) =>
    homeCatalogLayout({ storedOpen, openForVisit: false, query, shownQuery });
  it('folded: the list shows only when something is typed AND the deferred query has caught up', () => {
    expect(at(false, '', '').listShown).toBe(false);
    expect(at(false, 'l', 'l').listShown).toBe(true);
    expect(at(false, 'l', '').listShown).toBe(false); // first keystroke: no list yet
    expect(at(false, '', 'lush').listShown).toBe(false); // cleared: not the whole unfolded layout while the shown query lags
  });
  it('unfolded: the list is always shown; the launcher follows the live query alone', () => {
    for (const [query, shownQuery] of [['', ''], ['l', 'l'], ['l', ''], ['', 'lush']]) {
      expect(at(true, query, shownQuery)).toMatchObject({ listShown: true, expanded: true, launcherHidden: query !== '', barShown: query === '' });
    }
  });
});

describe('resultsOnlyControls (#1019)', () => {
  it('the Show row stays only while it narrows the list', () => {
    expect(resultsOnlyControls({ publicDomainAvailable: true, publicDomainOnly: true })).toEqual({ showFilter: true });
    expect(resultsOnlyControls({ publicDomainAvailable: true, publicDomainOnly: false })).toEqual({ showFilter: false });
    expect(resultsOnlyControls({ publicDomainAvailable: false, publicDomainOnly: true })).toEqual({ showFilter: false });
    expect(resultsOnlyControls({ publicDomainAvailable: false, publicDomainOnly: false })).toEqual({ showFilter: false });
  });
});

describe('clearsQueryAfterOpen (#1019)', () => {
  it('under 1024 px a chart opened from the search clears the query; at 1024 px and up it keeps it', () => {
    expect(clearsQueryAfterOpen({ wide: false })).toBe(true);
    expect(clearsQueryAfterOpen({ wide: true })).toBe(false);
  });
});

describe('revealCatalogOnMount (#1019 Phase 4)', () => {
  it('narrow, by the address, nothing typed: reveal', () => {
    expect(revealCatalogOnMount({ wide: false, openForVisit: true, query: '' })).toBe(true);
    expect(revealCatalogOnMount({ wide: false, openForVisit: true, query: '   ' })).toBe(true);
  });
  it('wide, not by the address, or something typed: no reveal', () => {
    expect(revealCatalogOnMount({ wide: true, openForVisit: true, query: '' })).toBe(false);
    expect(revealCatalogOnMount({ wide: false, openForVisit: false, query: '' })).toBe(false);
    expect(revealCatalogOnMount({ wide: false, openForVisit: true, query: 'lush' })).toBe(false);
  });
});
