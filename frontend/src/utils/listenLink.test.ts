import { describe, it, expect } from 'vitest';
import contract from '../../../tests/fixtures/listen-link-contract.json';
import {
  buildListenQuery,
  buildListenUrl,
  cleanTempoSource,
  firstPresetSinger,
  isListenService,
  DEFAULT_LISTEN_SERVICE,
  type ListenService,
} from './listenLink';

describe('listenLink contract (#328)', () => {
  for (const c of contract.queries) {
    it(`query: ${c.name}`, () => {
      expect(buildListenQuery({ title: c.title, tempoSource: c.tempoSource, singers: c.singers })).toBe(c.expected);
    });
  }
  for (const u of contract.urls) {
    it(`url: ${u.service} ${u.query}`, () => {
      expect(buildListenUrl(u.service as ListenService, u.query)).toBe(u.expected);
    });
  }
  it('default service matches the fixture', () => {
    expect(DEFAULT_LISTEN_SERVICE).toBe(contract.defaultService);
  });
});

describe('cleanTempoSource', () => {
  it('returns null for null/empty', () => {
    expect(cleanTempoSource(null)).toBeNull();
    expect(cleanTempoSource(undefined)).toBeNull();
    expect(cleanTempoSource('')).toBeNull();
  });
  it('keeps a clean source as-is (trimmed)', () => {
    expect(cleanTempoSource('  Bill Evans 1960 ')).toBe('Bill Evans 1960');
  });
  it('cuts at the first closing bracket and strips a BPM tail', () => {
    expect(cleanTempoSource('Chet Baker 1959, 54 BPM] or Medium [Artie Shaw 1939')).toBe('Chet Baker 1959');
  });
});

describe('helpers', () => {
  it('isListenService guards unknown values (stored prefs may be stale)', () => {
    expect(isListenService('youtube')).toBe(true);
    expect(isListenService('spotify')).toBe(true);
    expect(isListenService('appleMusic')).toBe(true);
    expect(isListenService('tidal')).toBe(false);
    expect(isListenService(undefined)).toBe(false);
  });
  it('firstPresetSinger flattens preset singers in catalog order', () => {
    expect(firstPresetSinger([{ singers: [] }, { singers: ['Blossom Dearie', 'X'] }, { singers: ['Y'] }]))
      .toEqual(['Blossom Dearie', 'X', 'Y']);
    expect(firstPresetSinger(undefined)).toEqual([]);
  });
});
