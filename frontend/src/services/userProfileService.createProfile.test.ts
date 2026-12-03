// #999: finishing onboarding must never replace users/{uid}. A profile can
// exist with no usable instrument (the backend's band create and join repair
// write the document with a merge; an instrument id can leave the list), and
// onboarding shows for it. The write then changes the form's fields and
// nothing else: bands, per-song keys, the accepted terms version and the email
// choice all keep their values.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn((_db: unknown, ...path: string[]) => ({ path: path.join('/') })),
  getDoc: vi.fn(), getDocs: vi.fn(), setDoc: vi.fn(),
  updateDoc: vi.fn().mockResolvedValue(undefined),
  runTransaction: vi.fn(),
  onSnapshot: vi.fn(), serverTimestamp: vi.fn(() => 'SERVER_TS'), query: vi.fn(), collection: vi.fn(),
  documentId: vi.fn(), where: vi.fn(), FieldPath: class {},
}));

import { runTransaction, setDoc, updateDoc } from 'firebase/firestore';
import { createProfile } from './userProfileService';

const tx = { get: vi.fn(), set: vi.fn(), update: vi.fn() };

/** The stored document the transaction reads, or null for none. */
function stored(data: Record<string, unknown> | null) {
  tx.get.mockResolvedValue({ exists: () => data !== null, data: () => data ?? undefined });
}

const FORM = { instrument: 'trumpet', displayName: 'Nico' };

describe('createProfile (#999)', () => {
  beforeEach(() => {
    tx.get.mockReset();
    tx.set.mockReset();
    tx.update.mockReset();
    vi.mocked(setDoc).mockClear();
    vi.mocked(updateDoc).mockClear();
    vi.mocked(runTransaction).mockReset();
    vi.mocked(runTransaction).mockImplementation(async (_db, fn) => fn(tx as never));
  });

  it('with no document, writes the four fields', async () => {
    stored(null);
    await createProfile('uid1', FORM);
    expect(tx.update).not.toHaveBeenCalled();
    expect(tx.set).toHaveBeenCalledTimes(1);
    const [ref, data, options] = tx.set.mock.calls[0];
    expect(ref).toEqual({ path: 'users/uid1' });
    // A merge even here: no call this function makes can replace a document.
    expect(options).toEqual({ merge: true });
    // And the seen stamp of the device-render notice (device library, Phase 3):
    // a new account never sees it. Its own cases are in
    // userProfileService.deviceRenderNotice.test.ts.
    expect(data).toEqual({
      instrument: 'trumpet',
      displayName: 'Nico',
      createdAt: 'SERVER_TS',
      updatedAt: 'SERVER_TS',
      deviceRenderNoticeSeenAt: expect.any(String),
    });
  });

  it('with a document present, changes only instrument, displayName and updatedAt', async () => {
    stored({
      instrument: 'kazoo',
      displayName: 'Old name',
      createdAt: new Date(0),
      acceptedTermsVersion: '1',
      mailingLists: { productUpdates: true },
      groups: ['g1'],
      preferredKeys: { 'All of Me': 'f' },
    });
    await createProfile('uid1', FORM);
    // Nothing that could replace the document: no set of any kind.
    expect(tx.set).not.toHaveBeenCalled();
    expect(setDoc).not.toHaveBeenCalled();
    expect(tx.update).toHaveBeenCalledTimes(1);
    const [ref, patch] = tx.update.mock.calls[0];
    expect(ref).toEqual({ path: 'users/uid1' });
    expect(patch).toEqual({ instrument: 'trumpet', displayName: 'Nico', updatedAt: 'SERVER_TS' });
    expect(patch).not.toHaveProperty('createdAt');
  });

  it('gives a present document a createdAt only when it has none', async () => {
    // The shape the backend band repair leaves: a document with no profile fields.
    stored({ groups: ['g1'] });
    await createProfile('uid1', FORM);
    expect(tx.set).not.toHaveBeenCalled();
    expect(tx.update).toHaveBeenCalledTimes(1);
    expect(tx.update.mock.calls[0][1]).toEqual({
      instrument: 'trumpet',
      displayName: 'Nico',
      createdAt: 'SERVER_TS',
      updatedAt: 'SERVER_TS',
    });
  });

  it('never writes outside the transaction, so the read and the write cannot be split', async () => {
    stored(null);
    await createProfile('uid1', FORM);
    expect(setDoc).not.toHaveBeenCalled();
    expect(updateDoc).not.toHaveBeenCalled();
  });

  it('passes a failed write on to the caller', async () => {
    vi.mocked(runTransaction).mockRejectedValue(new Error('unavailable'));
    await expect(createProfile('uid1', FORM)).rejects.toThrow('unavailable');
  });
});
