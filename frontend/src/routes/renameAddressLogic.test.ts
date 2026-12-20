import { describe, it, expect } from 'vitest';
import { addressAfterRename } from './renameAddressLogic';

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
