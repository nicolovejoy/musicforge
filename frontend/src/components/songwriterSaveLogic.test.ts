import { describe, it, expect } from 'vitest';
import { saveButtonLabel, existingChartIdForDraft } from './songwriterSaveLogic';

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
