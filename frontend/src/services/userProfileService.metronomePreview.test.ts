//
// Mock shape matches userProfileService.mailingLists.test.ts (FieldPath as a
// plain segments-capturing class; updateDoc's varargs form captured as
// [ref, ...fieldsAndValues]).
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({})),
  updateDoc: vi.fn().mockResolvedValue(undefined),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
  FieldPath: class {
    segments: string[];
    constructor(...segments: string[]) {
      this.segments = segments;
    }
  },
}));

import { updateDoc } from 'firebase/firestore';
import { setMetronomePreviewItem } from './userProfileService';

describe('metronome preview profile writes (features plan 2026-09-25)', () => {
  beforeEach(() => {
    vi.mocked(updateDoc).mockClear();
  });

  it('writes exactly one FieldPath leaf per control, so the others survive', async () => {
    await setMetronomePreviewItem('uid1', 'audio', true);
    await setMetronomePreviewItem('uid1', 'measures', 3);

    expect(updateDoc).toHaveBeenCalledTimes(2);
    const [, ...first] = vi.mocked(updateDoc).mock.calls[0];
    expect(first).toEqual([{ segments: ['metronomePreview', 'audio'] }, true, 'updatedAt', 'SERVER_TS']);
    const [, ...second] = vi.mocked(updateDoc).mock.calls[1];
    expect(second).toEqual([{ segments: ['metronomePreview', 'measures'] }, 3, 'updatedAt', 'SERVER_TS']);
  });
});
