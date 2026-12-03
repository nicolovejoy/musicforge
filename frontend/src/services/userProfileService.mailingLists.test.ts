//
// Mock shape matches perSongPrefs.test.ts / groupService.auditFireAndForget.test.ts
// (FieldPath as a plain segments-capturing class; updateDoc's varargs form
// captured as [ref, ...fieldsAndValues]).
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
import { setMailingListItem } from './userProfileService';

describe('mailing list profile writes (#398)', () => {
  // updateDoc is a module-level mock; clear it so each case reads calls[0]
  // as its own call rather than the previous test's.
  beforeEach(() => {
    vi.mocked(updateDoc).mockClear();
  });

  it('setMailingListItem writes exactly one FieldPath leaf', async () => {
    await setMailingListItem('uid1', 'productUpdates', false);

    expect(updateDoc).toHaveBeenCalledTimes(1);
    const [, ...fieldsAndValues] = vi.mocked(updateDoc).mock.calls[0];
    expect(fieldsAndValues).toEqual([
      { segments: ['mailingLists', 'productUpdates'] },
      false,
      'updatedAt',
      'SERVER_TS',
    ]);
  });
});
