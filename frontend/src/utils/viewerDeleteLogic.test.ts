import { describe, it, expect } from 'vitest';
import { viewerDeletePlan, deletedChartNotice, draftsSavedTo, isLastCollectionEntry, viewerDeletedNotice } from './viewerDeleteLogic';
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

describe('viewerDeletePlan: one song of a PDF with many songs', () => {
  const ENTRY = { holding: 'drive:pdf' as const, songID: 'drv:abc#p7-12', title: 'Wave', collectionEntryId: 'e2', collectionTitle: 'Standards Vol 1' };

  it('removes that song from the contents file, never trashes the PDF', () => {
    const plan = viewerDeletePlan(ENTRY);
    expect(plan).toEqual({
      kind: 'collectionEntry', collectionId: 'abc', entryId: 'e2', title: 'Wave', collectionTitle: 'Standards Vol 1',
      confirmText: 'Remove "Wave" from Standards Vol 1? The PDF stays in your Drive.',
    });
    expect(plan).not.toMatchObject({ kind: 'drive' });
    expect(plan).not.toHaveProperty('fileId');
  });

  it('the last song says the PDF goes to Drive Trash', () => {
    expect(viewerDeletePlan({ ...ENTRY, lastEntry: true })?.confirmText)
      .toBe('Remove "Wave"? It is the last song of Standards Vol 1, so the PDF moves to Drive Trash.');
  });

  it('with no PDF title, says "this PDF"', () => {
    expect(viewerDeletePlan({ ...ENTRY, collectionTitle: null })?.confirmText)
      .toBe('Remove "Wave" from this PDF? The PDF stays in your Drive.');
  });

  it('a title holding a slot or a $ pattern is shown as written', () => {
    expect(viewerDeletePlan({ ...ENTRY, title: '$& {pdf}', collectionTitle: 'A $1 PDF' })?.confirmText)
      .toBe('Remove "$& {pdf}" from A $1 PDF? The PDF stays in your Drive.');
  });

  it('a page-range song id with no entry id offers no Delete, rather than the whole file', () => {
    expect(viewerDeletePlan({ ...ENTRY, collectionEntryId: null })).toBeNull();
    expect(viewerDeletePlan({ ...ENTRY, collectionEntryId: undefined })).toBeNull();
  });

  it('the entry-id form of the song id (2026-12-07) plans the same removal, and never the whole file', () => {
    const minted = { ...ENTRY, songID: 'drv:abc#p7-12.e2' };
    expect(viewerDeletePlan(minted)).toEqual(viewerDeletePlan(ENTRY));
    expect(viewerDeletePlan(minted)).toMatchObject({ kind: 'collectionEntry', collectionId: 'abc', entryId: 'e2' });
    // The entry to remove is the resolved row's, never read out of the song id.
    expect(viewerDeletePlan({ ...minted, collectionEntryId: null })).toBeNull();
  });

  it('while following, no Delete', () => {
    expect(viewerDeletePlan({ ...ENTRY, following: true })).toBeNull();
  });

  it('a plain uploaded PDF is unchanged by an entry id it should not have', () => {
    expect(viewerDeletePlan({ holding: 'drive:pdf', songID: 'drv:p9', title: 'NMS roadmap', collectionEntryId: null }))
      .toEqual({ kind: 'drive', fileId: 'p9', confirmText: 'Move "NMS roadmap" to Drive Trash?' });
  });
});

describe('isLastCollectionEntry', () => {
  const row = (id: string, collection_id?: string) => ({ song_id: id, collection_id, ...(collection_id ? { pdf_pages: { first: 1, last: 2 }, collection_entry_id: `e-${id}` } : {}) });
  it('true only when no other shelf row is a song of the same PDF', () => {
    const a = row('drv:abc#p1-2', 'abc');
    expect(isLastCollectionEntry([a, row('drv:other'), row('drv:xyz#p1-1', 'xyz')], a)).toBe(true);
    expect(isLastCollectionEntry([a, row('drv:abc#p3-4', 'abc')], a)).toBe(false);
  });
  it('two songs on one page (one song id) are two entries: removing one is not the last', () => {
    const one = { song_id: 'drv:abc#p5-5', collection_id: 'abc', collection_entry_id: 'e1', pdf_pages: { first: 5, last: 5 } };
    const two = { ...one, collection_entry_id: 'e2' };
    expect(isLastCollectionEntry([one, two], one)).toBe(false);
    expect(isLastCollectionEntry([one], one)).toBe(true);
  });
  it('false for a row that is not an entry', () => {
    expect(isLastCollectionEntry([row('drv:p9')], row('drv:p9'))).toBe(false);
    expect(isLastCollectionEntry([], undefined)).toBe(false);
  });
});

describe('viewerDeletedNotice: what App shows after a delete', () => {
  const ENTRY_PLAN = {
    kind: 'collectionEntry' as const, collectionId: 'abc', entryId: 'e2', title: 'Wave', collectionTitle: 'Standards Vol 1', confirmText: 'x',
  };
  it('a Drive delete: the Drive Trash notice', () => {
    expect(viewerDeletedNotice({ kind: 'drive', fileId: 'f1', confirmText: 'x' })).toEqual(deletedChartNotice());
  });
  it('a removed song: says it left the PDF, with no Drive Trash link', () => {
    expect(viewerDeletedNotice(ENTRY_PLAN, { pdfTrashed: false })).toEqual({ text: 'Removed "Wave" from Standards Vol 1.' });
    expect(viewerDeletedNotice({ ...ENTRY_PLAN, collectionTitle: null })).toEqual({ text: 'Removed "Wave" from this PDF.' });
  });
  it('the last song removed: the PDF went to Drive Trash, so the Drive Trash notice', () => {
    expect(viewerDeletedNotice(ENTRY_PLAN, { pdfTrashed: true })).toEqual(deletedChartNotice());
  });
  it('a catalog delete: no notice', () => {
    expect(viewerDeletedNotice({ kind: 'catalog', title: 'All of Me', confirmText: 'x' })).toBeNull();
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
