import { describe, expect, it } from 'vitest';
import type { ChartOptionsRegistry } from '@/types/catalog';
import { catalogMetaFromDoc, metaVerdict, type CatalogMeta, type MetaSnapshot } from './catalogMetaLogic';

// The shape lane 1 writes on prod (catalog_sync.write_catalog_meta).
const LANE1 = {
  providers: {
    standard: { id: 'standard', name: 'Eric Royer', includeVersion: 'abc123' },
    custom: { id: 'custom', name: 'Custom Charts', includeVersion: 'abc123' },
  },
  chartOptionsRegistry: {
    options: [{ name: 'noIntro', category: 'structure', type: 'toggle', description: 'Skip the intro', label: 'Skip intro' }],
    choices: [{ option: 'alternateChords', name: 'simple', description: 'Simple Chords' }],
  },
  catalogDbHash: 'h1',
  builtAt: '2026-11-09T16:51:00',
  syncedAt: { seconds: 1, nanoseconds: 0 },
};

describe('catalogMetaFromDoc', () => {
  it("lane 1's doc gives both parts unchanged", () => {
    expect(catalogMetaFromDoc(LANE1)).toEqual({
      providers: LANE1.providers,
      registry: LANE1.chartOptionsRegistry,
    });
  });

  it('empty providers are no providers', () => {
    expect(catalogMetaFromDoc({ ...LANE1, providers: {} }).providers).toBeNull();
  });

  it('one provider without an Include version voids them all', () => {
    for (const custom of [{ id: 'custom' }, { id: 'custom', includeVersion: '' }, { id: 'custom', includeVersion: 5 }]) {
      const meta = catalogMetaFromDoc({ ...LANE1, providers: { ...LANE1.providers, custom } });
      expect(meta.providers).toBeNull();
      expect(meta.registry).toEqual(LANE1.chartOptionsRegistry);
    }
  });

  it('a provider that is not an object voids them all', () => {
    expect(catalogMetaFromDoc({ ...LANE1, providers: { ...LANE1.providers, custom: null } }).providers).toBeNull();
  });

  it('no registry, or an empty or malformed one, is no registry', () => {
    const reg = LANE1.chartOptionsRegistry;
    const withoutRegistry = { ...LANE1, chartOptionsRegistry: undefined };
    const bad: unknown[] = [
      withoutRegistry,
      { ...LANE1, chartOptionsRegistry: { ...reg, options: [] } },
      { ...LANE1, chartOptionsRegistry: { ...reg, options: [{ name: 'x' }] } },
      { ...LANE1, chartOptionsRegistry: { options: reg.options } },
      { ...LANE1, chartOptionsRegistry: { ...reg, choices: [{ option: 'a' }] } },
    ];
    for (const doc of bad) {
      const meta = catalogMetaFromDoc(doc);
      expect(meta.registry).toBeNull();
      expect(meta.providers).toEqual(LANE1.providers);
    }
  });

  it('anything that is not an object gives nulls', () => {
    for (const doc of [undefined, null, 'x', []]) {
      expect(catalogMetaFromDoc(doc)).toEqual({ providers: null, registry: null });
    }
  });
});

describe('metaVerdict', () => {
  const R = LANE1.chartOptionsRegistry as unknown as ChartOptionsRegistry;
  const valid: CatalogMeta = { providers: LANE1.providers, registry: R };
  const noProviders: CatalogMeta = { providers: null, registry: R };

  const cases: Array<[string, MetaSnapshot | 'error', 'use' | 'wait' | 'route']> = [
    ['a listener error', 'error', 'route'],
    ['a valid doc from the cache', { exists: true, fromCache: true, meta: valid }, 'use'],
    ['a valid doc from the server', { exists: true, fromCache: false, meta: valid }, 'use'],
    ['no doc in the cache', { exists: false, fromCache: true, meta: null }, 'wait'],
    ['no doc on the server', { exists: false, fromCache: false, meta: null }, 'route'],
    ['a doc without providers in the cache', { exists: true, fromCache: true, meta: noProviders }, 'wait'],
    ['a doc without providers on the server', { exists: true, fromCache: false, meta: noProviders }, 'route'],
  ];

  it.each(cases)('%s', (_label, snapshot, verdict) => {
    expect(metaVerdict(snapshot)).toBe(verdict);
  });
});
