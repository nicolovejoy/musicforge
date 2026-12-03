import { describe, it, expect } from 'vitest';
import { mergeDrafts, mergeDriveDrafts, storedDraftToDraft } from './songwriterDraftsLogic';
import type { SongwriterDraft } from '@/types/songwriter';
import type { StoredDraft } from '@/storage/driveTypes';

const fs = (id: string, updated: string): SongwriterDraft =>
  ({ id, ownerId: 'u', title: id, content: '', source: 'firestore', createdAt: new Date(updated), updatedAt: new Date(updated) });

describe('storedDraftToDraft', () => {
  it('maps fields and marks the source', () => {
    const d = storedDraftToDraft({ id: 'f', title: 'T', content: 'Title: T\n', catalogStatus: 'saved', createdAt: '2026-09-01T00:00:00Z', updatedAt: '2026-09-02T00:00:00Z' }, 'u');
    expect(d).toMatchObject({ id: 'f', ownerId: 'u', title: 'T', content: 'Title: T\n', catalogStatus: 'saved', catalogTitle: 'T', source: 'drive' });
    expect(d.updatedAt.toISOString()).toBe('2026-09-02T00:00:00.000Z');
  });

  it('maps the stored chart id to catalogChartId', () => {
    const withId = storedDraftToDraft({ id: 'f', title: 'T', content: '', catalogStatus: 'saved', savedChartFileId: 'c1', createdAt: '', updatedAt: '' }, 'u');
    expect(withId.catalogChartId).toBe('c1');
    const withoutId = storedDraftToDraft({ id: 'f', title: 'T', content: '', catalogStatus: 'draft', createdAt: '', updatedAt: '' }, 'u');
    expect(withoutId.catalogChartId).toBeUndefined();
  });
});

describe('mergeDrafts', () => {
  it('interleaves by updatedAt desc', () => {
    const merged = mergeDrafts([fs('a', '2026-09-01T00:00:00Z'), fs('c', '2026-09-03T00:00:00Z')],
      [{ id: 'b', title: 'b', content: '', catalogStatus: 'draft', createdAt: '', updatedAt: '2026-09-02T00:00:00Z' }], 'u');
    expect(merged.map((d) => d.id)).toEqual(['c', 'b', 'a']);
  });
});

describe('mergeDriveDrafts', () => {
  const drive = (id: string, updatedAt: string, extra: Partial<StoredDraft> = {}): StoredDraft =>
    ({ id, title: id, content: id, catalogStatus: 'draft', createdAt: '', updatedAt, ...extra });

  it('keeps the newer local entry over a stale fetch', () => {
    const prev = [drive('a', '2026-09-03T00:00:00Z', { content: 'local edit' })];
    const fetched = [drive('a', '2026-09-01T00:00:00Z', { content: 'stale server' })];
    expect(mergeDriveDrafts(prev, fetched)).toEqual([drive('a', '2026-09-03T00:00:00Z', { content: 'local edit' })]);
  });

  it('replaces an older local entry with the fresher fetched one', () => {
    const prev = [drive('a', '2026-09-01T00:00:00Z', { content: 'stale local' })];
    const fetched = [drive('a', '2026-09-03T00:00:00Z', { content: 'fresh server' })];
    expect(mergeDriveDrafts(prev, fetched)).toEqual(fetched);
  });

  it('drops drafts absent from the fetched list', () => {
    const prev = [drive('a', '2026-09-01T00:00:00Z'), drive('b', '2026-09-01T00:00:00Z')];
    const fetched = [drive('a', '2026-09-02T00:00:00Z')];
    expect(mergeDriveDrafts(prev, fetched).map((d) => d.id)).toEqual(['a']);
  });

  it('adds new fetched drafts that are not present locally', () => {
    const prev = [drive('a', '2026-09-01T00:00:00Z')];
    const fetched = [drive('a', '2026-09-01T00:00:00Z'), drive('b', '2026-09-02T00:00:00Z')];
    expect(mergeDriveDrafts(prev, fetched).map((d) => d.id)).toEqual(['a', 'b']);
  });
});
