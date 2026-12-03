/**
 * Where the chart-options registry comes from under each catalog source setting.
 * The module is imported for real; the setting and the meta-doc reader are mocked,
 * so no test here reaches src/firebase.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ source: 'firestore' as 'api' | 'firestore', read: vi.fn() }));
vi.mock('./catalogSourceSetting', () => ({
  get CATALOG_SOURCE() {
    return h.source;
  },
}));
vi.mock('./catalogMetaRead', () => ({ readCatalogMetaRegistry: h.read }));

import {
  FALLBACK,
  __resetChartOptionsRegistryCache,
  getChartOptionsRegistry,
} from './chartOptionsRegistry';

const R = {
  options: [
    { name: 'noIntro', category: 'structure', type: 'toggle', description: 'Skip the intro', label: 'Skip intro' },
  ],
  choices: [],
};
const R2 = {
  options: [
    { name: 'hideLyrics', category: 'language', type: 'toggle', description: 'Hide lyrics', label: 'Hide lyrics' },
  ],
  choices: [],
};

describe('getChartOptionsRegistry by catalog source', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    __resetChartOptionsRegistryCache();
    h.read.mockReset();
    h.source = 'firestore';
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  it("uses the meta doc's registry, with no request", async () => {
    h.read.mockResolvedValue(R);
    expect(await getChartOptionsRegistry()).toBe(R);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks the route when there is no doc', async () => {
    h.read.mockResolvedValue(null);
    fetchMock.mockResolvedValue({ ok: true, json: async () => R2 });
    expect(await getChartOptionsRegistry()).toEqual(R2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/api\/v2\/chart-options-registry$/);
  });

  it('uses FALLBACK when the read fails and the route fails', async () => {
    h.read.mockRejectedValue(new Error('offline'));
    fetchMock.mockRejectedValue(new Error('offline'));
    expect(await getChartOptionsRegistry()).toBe(FALLBACK);
  });

  it('reads once for three concurrent callers', async () => {
    h.read.mockResolvedValue(R);
    const results = await Promise.all([
      getChartOptionsRegistry(),
      getChartOptionsRegistry(),
      getChartOptionsRegistry(),
    ]);
    expect(h.read).toHaveBeenCalledTimes(1);
    expect(results).toEqual([R, R, R]);
  });

  it('never reads the doc on the api setting', async () => {
    h.source = 'api';
    fetchMock.mockResolvedValue({ ok: true, json: async () => R });
    expect(await getChartOptionsRegistry()).toEqual(R);
    expect(h.read).not.toHaveBeenCalled();
  });
});
