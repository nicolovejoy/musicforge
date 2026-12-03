import { describe, it, expect } from 'vitest';
import { copiedSetlistName } from './setlistNaming';

describe('copiedSetlistName (#548)', () => {
  // Shared by SetlistContext.duplicateSetlist and SetlistViewer's Copy (which
  // write the name) and the modal's Copy to add (which reports it via
  // onAdded), so all three agree.
  it('suffixes the source name', () => {
    expect(copiedSetlistName('Friday Gig')).toBe('Friday Gig (Copy)');
  });
  it('falls back when the source is unknown', () => {
    expect(copiedSetlistName(undefined)).toBe('Copied Setlist');
  });
});
