import { describe, expect, it } from 'vitest';
import {
  driveListingSource,
  keptChartsRecord,
  keptCollectionsRecord,
  parseKeptCharts,
  parseKeptCollections,
  shouldClearKeptListing,
} from './keptListingLogic';
import type { StoredChart, StoredCollection } from './driveTypes';

const chart = { id: 'f1', title: 'Blue Bossa', format: 'pdf-upload', createdAt: '', updatedAt: '' } as StoredChart;
const coll = { id: 'c1', title: 'Fake Book', contentsId: 'k1', entries: [{ id: 'e1', title: 'Wave', first: 3, last: 5 }], nextEntry: 2, createdAt: '', updatedAt: '' } as StoredCollection;

it('a record round-trips for its own uid', () => {
  expect(parseKeptCharts(keptChartsRecord('u1', [chart], 5), 'u1')).toEqual([chart]);
  expect(parseKeptCollections(keptCollectionsRecord('u1', [coll], 5), 'u1')).toEqual([coll]);
});
it('another uid, or a record that does not parse, reads as absent', () => {
  expect(parseKeptCharts(keptChartsRecord('u1', [chart], 5), 'u2')).toBeNull();
  for (const bad of [undefined, null, 'x', {}, { key: 'charts', uid: 'u1', listedAt: 5 }, { key: 'charts', uid: 'u1', listedAt: 5, charts: 'no' },
    { key: 'charts', uid: 'u1', listedAt: 5, charts: [{ title: 'no id' }] }, { key: 'collections', uid: 'u1', listedAt: 5, charts: [chart] }]) {
    expect(parseKeptCharts(bad, 'u1')).toBeNull();
  }
  expect(parseKeptCollections({ key: 'collections', uid: 'u1', listedAt: 5, collections: [{ id: 'c1', title: 'x' }] }, 'u1')).toBeNull();
});
it('an empty good listing is kept as empty, not as absent', () => {
  expect(parseKeptCharts(keptChartsRecord('u1', [], 5), 'u1')).toEqual([]);
});
describe('driveListingSource', () => {
  const base = { listedThisSession: false, listFailed: false, hasKept: true };
  it("is 'kept' on 'error' with a record", () => expect(driveListingSource({ ...base, status: 'error' })).toBe('kept'));
  it("is 'none' on 'error' with no record", () => expect(driveListingSource({ ...base, status: 'error', hasKept: false })).toBe('none'));
  it("is 'none' while 'connecting', record or not", () => expect(driveListingSource({ ...base, status: 'connecting' })).toBe('none'));
  it("is 'kept' when a connected store's listing rejected before any good one", () =>
    expect(driveListingSource({ ...base, status: 'connected', listFailed: true })).toBe('kept'));
  it("is 'none' while a connected store is still listing", () => expect(driveListingSource({ ...base, status: 'connected' })).toBe('none'));
  it("is 'drive' once a listing came back this session, whatever happens after", () => {
    for (const status of ['connected', 'error', 'connecting'] as const) {
      expect(driveListingSource({ status, listedThisSession: true, listFailed: true, hasKept: true })).toBe('drive');
    }
  });
  it("is 'none' when disconnected or unconfigured", () => {
    expect(driveListingSource({ ...base, status: 'disconnected' })).toBe('none');
    expect(driveListingSource({ ...base, status: 'unconfigured' })).toBe('none');
  });
});
describe('shouldClearKeptListing', () => {
  it('clears when the server said there is no grant', () => expect(shouldClearKeptListing('disconnected', false)).toBe(true));
  it('clears when Drive is not set up', () => expect(shouldClearKeptListing('unconfigured', null)).toBe(true));
  it('does not clear on the boot or sign-out blip', () => {
    expect(shouldClearKeptListing('disconnected', null)).toBe(false);
    expect(shouldClearKeptListing('disconnected', undefined)).toBe(false);
    expect(shouldClearKeptListing('disconnected', true)).toBe(false);
  });
  it('never clears on error, connecting or connected', () => {
    for (const s of ['error', 'connecting', 'connected'] as const) expect(shouldClearKeptListing(s, false)).toBe(false);
  });
});
