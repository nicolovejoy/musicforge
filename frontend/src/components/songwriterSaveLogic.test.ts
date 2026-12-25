import { describe, it, expect } from 'vitest';
import { saveButtonLabel, existingChartIdForDraft, saveWhereLine, showSaveControls, needsPublishConfirm, saveConfirmation, openChartLabel, savedBadgeLabel, canUnpublishRow } from './songwriterSaveLogic';
import copy from '@/content/songforge.json';

describe('saveWhereLine', () => {
  it('says where a Drive draft goes, before and after its first save', () => {
    expect(saveWhereLine({ source: 'drive', catalogStatus: 'draft' })).toBe(copy.whereLine.drive.first);
    expect(saveWhereLine({ source: 'drive', catalogStatus: 'saved' })).toBe(copy.whereLine.drive.update);
  });
  it('says where a MusicForge draft goes, before and after its first save', () => {
    expect(saveWhereLine({ source: 'firestore', catalogStatus: 'draft' })).toBe(copy.whereLine.catalog.first);
    expect(saveWhereLine({ source: 'firestore', catalogStatus: 'saved' })).toBe(copy.whereLine.catalog.update);
  });
});

describe('showSaveControls', () => {
  it('shows the save button and the where line for a draft that has a file and some content', () => {
    expect(showSaveControls({ id: 'd-1' }, true)).toBe(true);
  });
  it('is hidden for a draft with no file yet, whose destination is not chosen', () => {
    expect(showSaveControls({ id: '' }, true)).toBe(false);
  });
  it('is hidden with no content', () => {
    expect(showSaveControls({ id: 'd-1' }, false)).toBe(false);
  });
});

describe('needsPublishConfirm', () => {
  it('asks before the first publish of a MusicForge draft to the catalog', () => {
    expect(needsPublishConfirm({ source: 'firestore', catalogStatus: 'draft' })).toBe(true);
  });
  it('does not ask for an update of a published chart', () => {
    expect(needsPublishConfirm({ source: 'firestore', catalogStatus: 'saved' })).toBe(false);
  });
  it('does not ask for a Drive save, first or update', () => {
    expect(needsPublishConfirm({ source: 'drive', catalogStatus: 'draft' })).toBe(false);
    expect(needsPublishConfirm({ source: 'drive', catalogStatus: 'saved' })).toBe(false);
  });
});

describe('saveConfirmation', () => {
  it('confirms a Drive save and a Drive update; the setlist flag is ignored', () => {
    expect(saveConfirmation('drive', false, false)).toBe(copy.confirmation.drive.first);
    expect(saveConfirmation('drive', false, true)).toBe(copy.confirmation.drive.first);
    expect(saveConfirmation('drive', true, false)).toBe(copy.confirmation.drive.update);
  });
  it('confirms a first catalog save, with the My Compositions clause only when filed', () => {
    expect(saveConfirmation('firestore', false, true)).toBe(copy.confirmation.catalog.firstWithSetlist);
    expect(saveConfirmation('firestore', false, false)).toBe(copy.confirmation.catalog.first);
  });
  it('confirms a catalog update without the clause', () => {
    expect(saveConfirmation('firestore', true, true)).toBe(copy.confirmation.catalog.update);
    expect(saveConfirmation('firestore', true, false)).toBe(copy.confirmation.catalog.update);
  });
});

describe('openChartLabel', () => {
  it('reads Open chart for Drive and View in Catalog otherwise', () => {
    expect(openChartLabel('drive')).toBe('Open chart');
    expect(openChartLabel('firestore')).toBe('View in Catalog');
  });
});

describe('savedBadgeLabel', () => {
  it('reads In my charts for a Drive chart and In Catalog otherwise', () => {
    expect(savedBadgeLabel('drive')).toBe('In my charts');
    expect(savedBadgeLabel('firestore')).toBe('In Catalog');
  });
});

describe('canUnpublishRow', () => {
  it('is true for a published MusicForge row with a catalog title', () => {
    expect(canUnpublishRow({ source: 'firestore', catalogStatus: 'saved', catalogTitle: 'All of Me' })).toBe(true);
  });
  it('is false for a saved Drive row: it is in no catalog', () => {
    expect(canUnpublishRow({ source: 'drive', catalogStatus: 'saved', catalogTitle: 'All of Me' })).toBe(false);
  });
  it('is false for an unsaved row or one with no catalog title', () => {
    expect(canUnpublishRow({ source: 'firestore', catalogStatus: 'draft', catalogTitle: undefined })).toBe(false);
    expect(canUnpublishRow({ source: 'firestore', catalogStatus: 'saved', catalogTitle: undefined })).toBe(false);
  });
});

describe('saveButtonLabel', () => {
  it('uses catalog wording for Firestore drafts', () => {
    expect(saveButtonLabel({ source: 'firestore', catalogStatus: 'draft' }, false)).toBe('Add to Catalog');
    expect(saveButtonLabel({ source: 'firestore', catalogStatus: 'saved' }, false)).toBe('Update in Catalog');
    expect(saveButtonLabel({ source: 'firestore', catalogStatus: 'draft' }, true)).toBe('Publishing...');
  });
  it('uses my-charts wording for Drive drafts', () => {
    expect(saveButtonLabel({ source: 'drive', catalogStatus: 'draft' }, false)).toBe('Save to my charts');
    expect(saveButtonLabel({ source: 'drive', catalogStatus: 'saved' }, false)).toBe('Update my chart');
    expect(saveButtonLabel({ source: 'drive', catalogStatus: 'draft' }, true)).toBe('Saving…');
  });
});

describe('existingChartIdForDraft', () => {
  const charts = [{ id: 'c1', title: 'All of Me', format: 'barstock' as const, createdAt: '', updatedAt: '' }];
  it('finds the chart by the saved catalogTitle, case-insensitive', () => {
    expect(existingChartIdForDraft(charts, { catalogStatus: 'saved', catalogTitle: 'all of me' })).toBe('c1');
  });
  it('is undefined for an unsaved draft', () => {
    expect(existingChartIdForDraft(charts, { catalogStatus: 'draft', catalogTitle: undefined })).toBeUndefined();
  });
  it('prefers the saved chart id over a title match, so a rename does not orphan the chart', () => {
    // catalogTitle recomputes live from the draft's current title (autosave), so
    // after a rename it no longer matches the chart's actual (unrenamed) title —
    // catalogChartId must still resolve to the same chart.
    expect(existingChartIdForDraft(charts, { catalogStatus: 'saved', catalogTitle: 'Something Else Now', catalogChartId: 'c1' })).toBe('c1');
  });
  it('falls back to the title match when no chart id is stored', () => {
    expect(existingChartIdForDraft(charts, { catalogStatus: 'saved', catalogTitle: 'All of Me', catalogChartId: undefined })).toBe('c1');
  });
  it('falls back to the title match when the stored chart id no longer exists', () => {
    expect(existingChartIdForDraft(charts, { catalogStatus: 'saved', catalogTitle: 'All of Me', catalogChartId: 'deleted-id' })).toBe('c1');
  });
  it('is undefined when neither the id nor the title resolve to an existing chart', () => {
    expect(existingChartIdForDraft(charts, { catalogStatus: 'saved', catalogTitle: 'Nonexistent', catalogChartId: 'deleted-id' })).toBeUndefined();
  });
});

describe('songforge.json copy', () => {
  it('holds the where lines', () => {
    expect(copy.whereLine.drive.first).toBe('Goes to the MusicForge folder in your Google Drive. Only you can see it.');
    expect(copy.whereLine.drive.update).toBe('Updates the chart in your Google Drive. Only you can see it.');
    expect(copy.whereLine.catalog.first).toBe('Publishes to the MusicForge catalog. Everyone signed in can find it.');
    expect(copy.whereLine.catalog.update).toBe('Updates the chart in the MusicForge catalog. Everyone signed in can find it.');
  });
  it('holds the confirmations', () => {
    expect(copy.confirmation.drive.first).toBe('Saved to your charts. It is in the MusicForge folder in your Google Drive, and only you can see it.');
    expect(copy.confirmation.drive.update).toBe('Updated in your charts.');
    expect(copy.confirmation.catalog.firstWithSetlist).toBe('Added to the catalog. Everyone signed in to MusicForge can find it, and it is in your My Compositions setlist.');
    expect(copy.confirmation.catalog.first).toBe('Added to the catalog. Everyone signed in to MusicForge can find it.');
    expect(copy.confirmation.catalog.update).toBe('Updated in the catalog.');
    expect(copy.confirmation.dismiss).toBe('Dismiss');
  });
  it('holds the status, list badges and open buttons', () => {
    expect(copy.status.saved).toBe('Draft saved');
    expect(copy.listBadge).toEqual({ drive: 'In my charts', catalog: 'In Catalog' });
    expect(copy.openButton).toEqual({ drive: 'Open chart', catalog: 'View in Catalog' });
  });
});
