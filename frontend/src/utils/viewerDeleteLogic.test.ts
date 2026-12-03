import { describe, it, expect } from 'vitest';
import { viewerDeletePlan, deletedChartNotice, draftsSavedTo } from './viewerDeleteLogic';
import { deletedNotice, DRIVE_TRASH_URL } from '@/components/draftDeleteCopyLogic';

describe('viewerDeletePlan (#718)', () => {
  it('a Drive BarStock chart moves to Drive Trash, even though its summary names the viewer as owner', () => {
    // Every Drive summary carries owner_id: uid (catalogMergeLogic.ts), which
    // is what made the old Delete reach api.unpublishSong by title.
    expect(viewerDeletePlan({ holding: 'drive:barstock', songID: 'drv:f1', title: 'Smoke 717', ownerId: 'u1', uid: 'u1' })).toEqual({
      kind: 'drive', fileId: 'f1', confirmText: 'Move "Smoke 717" to Drive Trash?',
    });
  });

  it('an uploaded PDF and a Drive-held LilyPond chart move to Drive Trash with no ownership check', () => {
    expect(viewerDeletePlan({ holding: 'drive:pdf', songID: 'drv:p9', title: 'NMS roadmap' })).toEqual({
      kind: 'drive', fileId: 'p9', confirmText: 'Move "NMS roadmap" to Drive Trash?',
    });
    expect(viewerDeletePlan({ holding: 'drive:lilypond', songID: 'drv:l2', title: 'My Tune', ownerId: 'someone-else', uid: 'u1' })).toEqual({
      kind: 'drive', fileId: 'l2', confirmText: 'Move "My Tune" to Drive Trash?',
    });
  });

  it('a Drive kind with no drv: songID yields no plan rather than a bad file id', () => {
    expect(viewerDeletePlan({ holding: 'drive:pdf', songID: 'abc', title: 'X' })).toBeNull();
    expect(viewerDeletePlan({ holding: 'drive:barstock', songID: null, title: 'X' })).toBeNull();
  });

  it('a hosted BarStock chart the person owns unpublishes from the catalog, with the wording it always had', () => {
    expect(viewerDeletePlan({ holding: 'hosted:barstock', songID: 'id-1', title: 'All of Me', ownerId: 'u1', uid: 'u1' })).toEqual({
      kind: 'catalog', title: 'All of Me', confirmText: 'Delete "All of Me" from the catalog?',
    });
  });

  it('a hosted BarStock chart the person does not own has no delete', () => {
    expect(viewerDeletePlan({ holding: 'hosted:barstock', songID: 'id-1', title: 'All of Me', ownerId: 'eric', uid: 'u1' })).toBeNull();
    expect(viewerDeletePlan({ holding: 'hosted:barstock', songID: 'id-1', title: 'All of Me', ownerId: null, uid: 'u1' })).toBeNull();
    expect(viewerDeletePlan({ holding: 'hosted:barstock', songID: 'id-1', title: 'All of Me', ownerId: 'u1', uid: null })).toBeNull();
  });

  it('a hosted LilyPond chart never deletes', () => {
    expect(viewerDeletePlan({ holding: 'hosted:lilypond', songID: 'id-1', title: 'All of Me', ownerId: 'u1', uid: 'u1' })).toBeNull();
  });

  it('a derived chart never deletes, whatever it claims about ownership or store', () => {
    expect(viewerDeletePlan({ holding: 'hosted:barstock', songID: 'id-1', title: 'X', ownerId: 'u1', uid: 'u1', derived: true })).toBeNull();
    expect(viewerDeletePlan({ holding: 'drive:barstock', songID: 'drv:f1', title: 'X', derived: true })).toBeNull();
  });

  it('while following a Groove Sync session there is no delete, for a Drive chart or an owned catalog chart (#771)', () => {
    expect(viewerDeletePlan({ holding: 'drive:barstock', songID: 'drv:f1', title: 'Smoke 717', following: true })).toBeNull();
    expect(viewerDeletePlan({ holding: 'drive:pdf', songID: 'drv:p9', title: 'NMS roadmap', following: true })).toBeNull();
    expect(viewerDeletePlan({ holding: 'drive:lilypond', songID: 'drv:l2', title: 'My Tune', following: true })).toBeNull();
    expect(viewerDeletePlan({ holding: 'hosted:barstock', songID: 'id-1', title: 'All of Me', ownerId: 'u1', uid: 'u1', following: true })).toBeNull();
  });

  it('not following (unset or false, as when leading a session) leaves the plan as it was', () => {
    const drive = { kind: 'drive', fileId: 'f1', confirmText: 'Move "Smoke 717" to Drive Trash?' };
    expect(viewerDeletePlan({ holding: 'drive:barstock', songID: 'drv:f1', title: 'Smoke 717', following: false })).toEqual(drive);
    expect(viewerDeletePlan({ holding: 'drive:barstock', songID: 'drv:f1', title: 'Smoke 717' })).toEqual(drive);
  });
});

describe('deletedChartNotice', () => {
  it('says exactly what a draft delete says, with the Drive Trash link', () => {
    expect(deletedChartNotice()).toEqual(deletedNotice('drive'));
    expect(deletedChartNotice().href).toBe(DRIVE_TRASH_URL);
    expect(deletedChartNotice().text).toBe('Moved to your Google Drive Trash. Restorable there for 30 days.');
  });
});

describe('draftsSavedTo (#769)', () => {
  const drafts = [
    { id: 'd-saved', source: 'drive' as const, catalogStatus: 'saved' as const, catalogChartId: 'f1' },
    { id: 'd-other', source: 'drive' as const, catalogStatus: 'saved' as const, catalogChartId: 'f2' },
    { id: 'd-already-draft', source: 'drive' as const, catalogStatus: 'draft' as const, catalogChartId: 'f1' },
    { id: 'd-firestore', source: 'firestore' as const, catalogStatus: 'saved' as const, catalogChartId: 'f1' },
    { id: 'd-unlinked', source: 'drive' as const, catalogStatus: 'saved' as const, catalogChartId: undefined },
  ];
  it('names the saved Drive drafts that point at the trashed chart, and only those', () => {
    expect(draftsSavedTo(drafts, 'f1')).toEqual(['d-saved']);
  });
  it('is empty when nothing points at the file', () => {
    expect(draftsSavedTo(drafts, 'f9')).toEqual([]);
    expect(draftsSavedTo([], 'f1')).toEqual([]);
  });
});
