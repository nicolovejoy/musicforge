import { describe, it, expect } from 'vitest';
import { addressAfterRename, versionParamAfterRename } from './renameAddressLogic';
import type { SongSummary } from '@/types/catalog';
import type { SongGroup } from '@/utils/songVersionsLogic';

const at = (pathname: string, search = '', hash = '') => ({ pathname, search, hash });

describe('addressAfterRename', () => {
  it('moves the old title\'s address to the new title\'s', () => {
    expect(addressAfterRename({ ...at('/song/mock-wave'), fromTitle: 'Mock Wave', toTitle: 'Mock Wave Renamed' }))
      .toBe('/song/mock-wave-renamed');
  });

  it('keeps the query string and the hash as they were', () => {
    expect(addressAfterRename({ ...at('/song/wave', '?key=c&v=drv%3Af1', '#p2'), fromTitle: 'Wave', toTitle: 'Wave (Bb)' }))
      .toBe('/song/wave-bb?key=c&v=drv%3Af1#p2');
  });

  it('reads the address as the catalog lookup does: any case, a trailing slash', () => {
    expect(addressAfterRename({ ...at('/song/Mock-Wave/'), fromTitle: 'Mock Wave', toTitle: 'Tide' })).toBe('/song/tide');
  });

  it('leaves an address that is not a song\'s alone: a chart open over a setlist, Home or SongForge', () => {
    for (const pathname of ['/setlist/abc', '/', '/browse', '/songforge', '/song', '/song/wave/print']) {
      expect(addressAfterRename({ ...at(pathname), fromTitle: 'Wave', toTitle: 'Tide' })).toBeNull();
    }
  });

  it('leaves another song\'s address alone', () => {
    expect(addressAfterRename({ ...at('/song/lush-life'), fromTitle: 'Wave', toTitle: 'Tide' })).toBeNull();
  });

  it('does nothing when both titles make the same address', () => {
    expect(addressAfterRename({ ...at('/song/wave'), fromTitle: 'Wave', toTitle: 'WAVE!' })).toBeNull();
    expect(addressAfterRename({ ...at('/song/wave'), fromTitle: 'Wave', toTitle: 'Wave' })).toBeNull();
  });

  it('does nothing when the new title makes no address', () => {
    expect(addressAfterRename({ ...at('/song/wave'), fromTitle: 'Wave', toTitle: '???' })).toBeNull();
  });

  it('does nothing with no title to move from', () => {
    expect(addressAfterRename({ ...at('/song/wave'), fromTitle: null, toTitle: 'Tide' })).toBeNull();
    expect(addressAfterRename({ ...at('/song/wave'), fromTitle: '', toTitle: 'Tide' })).toBeNull();
  });

  it('a malformed escape in the address names no title', () => {
    expect(addressAfterRename({ ...at('/song/%E0%A4%A'), fromTitle: 'Wave', toTitle: 'Tide' })).toBeNull();
  });
});

describe('addressAfterRename with a version', () => {
  const rename = { fromTitle: 'Wave', toTitle: 'Lush Life' };

  it('adds v after the parameters already there', () => {
    expect(addressAfterRename({ ...at('/song/wave', '?key=c'), ...rename, version: 'drv:f1' })).toBe('/song/lush-life?key=c&v=drv%3Af1');
    expect(addressAfterRename({ ...at('/song/wave'), ...rename, version: 'drv:f1' })).toBe('/song/lush-life?v=drv%3Af1');
  });

  it('replaces a v already there and leaves every other parameter byte for byte', () => {
    expect(addressAfterRename({ ...at('/song/wave', '?v=old&key=B%62&x', '#p2'), ...rename, version: 'drv:f1' }))
      .toBe('/song/lush-life?key=B%62&x&v=drv%3Af1#p2');
  });

  it('null removes v and keeps the rest', () => {
    expect(addressAfterRename({ ...at('/song/wave', '?key=c&v=drv%3Af1'), ...rename, version: null })).toBe('/song/lush-life?key=c');
    expect(addressAfterRename({ ...at('/song/wave', '?v=drv%3Af1'), ...rename, version: null })).toBe('/song/lush-life');
  });

  it('a parameter that only starts with v is not v', () => {
    expect(addressAfterRename({ ...at('/song/wave', '?view=2&v=a'), ...rename, version: null })).toBe('/song/lush-life?view=2');
  });
});

describe('versionParamAfterRename', () => {
  const own = { title: 'Wave', default_key: 'f', format: 'pdf-upload', song_id: 'drv:f1', pdf_file_id: 'f1' } as SongSummary;
  const lush = { title: 'Lush Life', default_key: 'af', format: 'standard', song_id: 'lush-life-catalog' } as SongSummary;
  const hostedWave = { title: 'Wave', default_key: 'f', format: 'standard', song_id: 'wave-catalog' } as SongSummary;
  const first = (group: SongGroup) => group.versions[0];
  const open = { songID: 'drv:f1', fromTitle: 'Wave' };

  it('renamed onto a title another chart has: the Drive chart is named, whichever version is preferred', () => {
    expect(versionParamAfterRename([lush, own], open, 'Lush Life', first)).toBe('drv:f1');
    expect(versionParamAfterRename([lush, own], open, 'Lush Life', (g) => g.versions[g.versions.length - 1])).toBe('drv:f1');
  });

  it('renamed to a title of its own: no v, also when it leaves a song with two versions', () => {
    expect(versionParamAfterRename([lush, own], open, 'Tide', first)).toBeNull();
    expect(versionParamAfterRename([hostedWave, own], open, 'Tide', first)).toBeNull();
  });

  it('staying in a song with two versions after the shelf already re-listed: still named', () => {
    expect(versionParamAfterRename([lush, { ...own, title: 'Lush Life' }], { songID: 'drv:f1', fromTitle: 'Wave' }, 'Lush Life', first)).toBe('drv:f1');
  });

  it('a chart the shelf does not hold: no v', () => {
    expect(versionParamAfterRename([lush], open, 'Lush Life', first)).toBeNull();
    expect(versionParamAfterRename([lush, own], { songID: null, fromTitle: 'Wave' }, 'Lush Life', first)).toBeNull();
  });

  it('two songs of one PDF on one page share a plain id: the one renamed is the one named by its title', () => {
    const a = { title: 'First', default_key: 'c', format: 'pdf-upload', song_id: 'drv:abc#p5-5', pdf_file_id: 'abc', collection_id: 'abc', collection_entry_id: 'e1', pdf_pages: { first: 5, last: 5 } } as SongSummary;
    const b = { ...a, title: 'Second', collection_entry_id: 'e2' } as SongSummary;
    expect(versionParamAfterRename([lush, a, b], { songID: 'drv:abc#p5-5', fromTitle: 'Second' }, 'Lush Life', first)).toBe('drv:abc#p5-5');
    expect(versionParamAfterRename([lush, a, b], { songID: 'drv:abc#p5-5', fromTitle: 'Second' }, 'Tide', first)).toBeNull();
  });
});
