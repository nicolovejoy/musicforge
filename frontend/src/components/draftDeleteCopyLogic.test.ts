import { describe, it, expect } from 'vitest';
import { armedDeleteLabel, deletedNotice, deletePlan, isGoneFromCatalog, DRIVE_TRASH_URL } from './draftDeleteCopyLogic';

describe('isGoneFromCatalog (#947)', () => {
  const httpError = (message: string, status?: number) => Object.assign(new Error(message), status === undefined ? {} : { status });

  it('is true for the unpublish route\'s 404 "Song not found"', () => {
    expect(isGoneFromCatalog(httpError('Song not found: Smoke Lane 2', 404))).toBe(true);
  });
  it('is false for a 404 without that text (a missing route)', () => {
    expect(isGoneFromCatalog(httpError('Unpublish failed', 404))).toBe(false);
  });
  it('is false for every other failure', () => {
    expect(isGoneFromCatalog(httpError('You can only unpublish your own songs', 403))).toBe(false);
    expect(isGoneFromCatalog(httpError('Firestore not available', 503))).toBe(false);
    expect(isGoneFromCatalog(httpError('Song not found: Smoke Lane 2'))).toBe(false);
    expect(isGoneFromCatalog(new TypeError('Failed to fetch'))).toBe(false);
    expect(isGoneFromCatalog({ status: 404, message: 'Song not found: X' })).toBe(false);
    expect(isGoneFromCatalog(undefined)).toBe(false);
  });
});

describe('deletePlan (one decision for every delete path)', () => {
  const base = { id: 'd1', title: 'Tune' };

  it('Firestore draft, unpublished: just the draft, no confirm', () => {
    expect(deletePlan({ ...base, source: 'firestore', catalogStatus: 'draft' })).toEqual({ companion: null, confirmText: null });
  });

  it('Firestore draft, published: unpublish from the catalog by title, confirm first', () => {
    expect(deletePlan({ ...base, source: 'firestore', catalogStatus: 'saved', catalogTitle: 'Tune' })).toEqual({
      companion: { kind: 'catalog', title: 'Tune' },
      confirmText: '"Tune" is in the catalog. Delete this draft AND remove the song from the catalog?',
    });
  });

  it('Drive draft, never saved to My Charts: just the draft, no confirm', () => {
    expect(deletePlan({ ...base, source: 'drive', catalogStatus: 'draft' })).toEqual({ companion: null, confirmText: null });
  });

  it('Drive draft saved to My Charts: trash the linked chart too, never call the catalog API', () => {
    expect(deletePlan({ ...base, source: 'drive', catalogStatus: 'saved', catalogTitle: 'Tune', catalogChartId: 'c9' })).toEqual({
      companion: { kind: 'drive-chart', fileId: 'c9' },
      confirmText: '"Tune" is in My Charts. Move this draft AND that chart to Drive Trash?',
    });
  });

  it('Drive draft marked saved but with no chart id: just the draft (no catalog call)', () => {
    expect(deletePlan({ ...base, source: 'drive', catalogStatus: 'saved', catalogTitle: 'Tune' })).toEqual({ companion: null, confirmText: null });
  });
});

describe('armedDeleteLabel', () => {
  it('names Drive Trash for Drive drafts', () => {
    expect(armedDeleteLabel('drive')).toBe('Tap again to move to Drive Trash');
  });
  it('keeps the plain delete wording for Firestore drafts', () => {
    expect(armedDeleteLabel('firestore')).toBe('Tap again to delete');
  });
});

describe('deletedNotice', () => {
  it('links Drive deletes to the Drive Trash', () => {
    expect(deletedNotice('drive')).toEqual({
      text: 'Moved to your Google Drive Trash. Restorable there for 30 days.',
      href: DRIVE_TRASH_URL,
    });
  });
  it('is silent for Firestore deletes', () => {
    expect(deletedNotice('firestore')).toBeNull();
  });
  it('points at the real Drive Trash URL', () => {
    expect(DRIVE_TRASH_URL).toBe('https://drive.google.com/drive/trash');
  });
});
