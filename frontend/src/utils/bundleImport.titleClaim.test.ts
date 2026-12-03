import { describe, it, expect, vi, afterEach } from 'vitest';
import { DuplicateTitleError, InMemoryChartStore } from '@/storage/chartStore';
import { buildBundleManifest, type BundleImportPlan } from './bundle';
import { packBundle } from './bundleZip';
import { sha256Hex } from './bundleHash';
import { importBundleFile } from './bundleImport';

// The plan suffixes a title the recipient or an earlier chart already took, so
// a duplicate never reaches the writes through it. The importer still claims
// each title before its first await (the store's own check cannot see a save
// still in flight); this file forces a plan with a duplicate to prove the claim.
const planEdit = vi.hoisted(() => ({ fn: null as null | ((plan: BundleImportPlan) => BundleImportPlan) }));
vi.mock('./bundle', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./bundle')>();
  return {
    ...mod,
    planBundleImport: (...args: Parameters<typeof mod.planBundleImport>) => {
      const plan = mod.planBundleImport(...args);
      return planEdit.fn ? planEdit.fn(plan) : plan;
    },
  };
});

afterEach(() => { planEdit.fn = null; });

async function zipOf(charts: { chartId: string; title: string; text: string }[]): Promise<Uint8Array> {
  const withHash = await Promise.all(charts.map(async (c) => {
    const bytes = new TextEncoder().encode(c.text);
    return { ...c, format: 'barstock' as const, bytes, sha256: await sha256Hex(bytes) };
  }));
  const { manifest } = buildBundleManifest({ charts: withHash, setlists: [], now: '2026-11-06T00:00:00Z' });
  const files: Record<string, Uint8Array> = {};
  manifest.charts.forEach((m, i) => { files[m.path] = withHash[i].bytes; });
  return packBundle({ manifest, setlists: {}, charts: files });
}

describe('importBundleFile title claim', () => {
  it('two adds with one title in flight together: the second raises DuplicateTitleError and the first is written once', async () => {
    planEdit.fn = (plan) => ({
      steps: plan.steps.map((s) => (s.kind === 'add' && s.chartId === 'eric/blue-bossa' ? { ...s, title: ' BLUE BOSSA ' } : s)),
    });
    const store = new InMemoryChartStore();
    const saveSpy = vi.spyOn(store, 'saveImportedChart');
    const importSetlist = vi.fn(async () => 'sl');

    const err = await importBundleFile(await zipOf([
      { chartId: 'nico/blue-bossa', title: 'Blue Bossa', text: 'Title: Blue Bossa\n| Cm7 |' },
      { chartId: 'eric/blue-bossa', title: 'Blue Bossa (Eric)', text: 'Title: Blue Bossa\n| Dm7 |' },
      { chartId: 'nico/autumn-leaves', title: 'Autumn Leaves', text: 'Title: Autumn Leaves\n| Am7 |' },
    ]), { store, importSetlist }).catch((e) => e);

    expect(err).toBeInstanceOf(DuplicateTitleError);
    expect(err.title).toBe(' BLUE BOSSA ');
    expect(saveSpy.mock.calls.map((c) => c[0].title)).not.toContain(' BLUE BOSSA ');
    const held = await store.listCharts();
    expect(held.filter((c) => c.title === 'Blue Bossa')).toHaveLength(1);
    expect(importSetlist).not.toHaveBeenCalled();
  });

  it('an add whose title the folder already holds raises DuplicateTitleError before any save for it', async () => {
    planEdit.fn = (plan) => ({ steps: plan.steps.map((s) => (s.kind === 'add' ? { ...s, title: 'Held' } : s)) });
    const store = new InMemoryChartStore();
    await store.saveBarstockChart('held', 'Title: held');
    const saveSpy = vi.spyOn(store, 'saveImportedChart');

    const err = await importBundleFile(await zipOf([{ chartId: 'nico/x', title: 'X', text: 'Title: X' }]), { store, importSetlist: vi.fn() })
      .catch((e) => e);

    expect(err).toBeInstanceOf(DuplicateTitleError);
    expect(saveSpy).not.toHaveBeenCalled();
  });
});
