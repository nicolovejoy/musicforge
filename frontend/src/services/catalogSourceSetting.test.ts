import { describe, it, expect } from 'vitest';
import { CATALOG_SOURCE, DEFAULT_CATALOG_SOURCE, parseCatalogSource } from './catalogSourceSetting';

describe('parseCatalogSource', () => {
  it.each([
    ['firestore', 'production', 'firestore'],
    [' Firestore ', 'development', 'firestore'],
    ['api', 'production', 'api'],
    ['API', 'production', 'api'],
  ] as const)('%j in %s mode is %s', (raw, mode, want) => {
    expect(parseCatalogSource(raw, mode)).toBe(want);
  });

  it.each([undefined, '', 'fire', 'firestore,api', true, 1])('%j is the default', (raw) => {
    expect(parseCatalogSource(raw, 'production')).toBe(DEFAULT_CATALOG_SOURCE);
  });

  it('e2e is always the route, whatever the variable says', () => {
    expect(parseCatalogSource('firestore', 'e2e')).toBe('api');
  });

  it('defaults to Firestore since the flip', () => {
    expect(DEFAULT_CATALOG_SOURCE).toBe('firestore');
  });

  it('the unit suite is pinned to the route (vitest.config.ts test.env)', () => {
    expect(CATALOG_SOURCE).toBe('api');
  });
});
