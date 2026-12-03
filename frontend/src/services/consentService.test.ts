// #580: one batched write records consent and marks the profile.
// Mock shape follows userProfileService.mailingLists.test.ts (FieldPath as a
// segments-capturing class); doc() returns its path so the batch calls can be read back.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const batch = vi.hoisted(() => ({
  set: vi.fn(),
  update: vi.fn(),
  commit: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn((_db: unknown, ...segments: string[]) => segments.join('/')),
  writeBatch: vi.fn(() => batch),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
  FieldPath: class {
    segments: string[];
    constructor(...segments: string[]) {
      this.segments = segments;
    }
  },
}));

import { writeBatch } from 'firebase/firestore';
import { recordConsent } from './consentService';

describe('recordConsent (#580)', () => {
  beforeEach(() => {
    batch.set.mockClear();
    batch.update.mockClear();
    batch.commit.mockClear();
    vi.mocked(writeBatch).mockClear();
  });

  it('writes the record and the profile mark in one batch', async () => {
    const heardAbout = { choice: 'friend', detail: 'Pat' };
    await recordConsent('u1', { termsVersion: '1', heardAbout, emailOptIn: true, build: 'b' });

    expect(writeBatch).toHaveBeenCalledTimes(1);
    expect(batch.set).toHaveBeenCalledTimes(1);
    expect(batch.set).toHaveBeenCalledWith('consents/u1/acceptances/1', {
      termsVersion: '1',
      acceptedAt: 'SERVER_TS',
      heardAbout,
      emailOptIn: true,
      build: 'b',
    });
    expect(batch.update).toHaveBeenCalledTimes(1);
    expect(batch.update).toHaveBeenCalledWith(
      'users/u1',
      'acceptedTermsVersion',
      '1',
      { segments: ['mailingLists', 'productUpdates'] },
      true,
      'updatedAt',
      'SERVER_TS',
    );
    expect(batch.commit).toHaveBeenCalledTimes(1);
  });

  it('a renewal carries no heardAbout, no emailOptIn and leaves mailingLists alone', async () => {
    await recordConsent('u1', { termsVersion: '2', build: 'b' });

    const [, record] = batch.set.mock.calls[0];
    expect(record).toEqual({ termsVersion: '2', acceptedAt: 'SERVER_TS', build: 'b' });
    expect('heardAbout' in record).toBe(false);
    expect('emailOptIn' in record).toBe(false);
    expect(batch.update).toHaveBeenCalledWith(
      'users/u1',
      'acceptedTermsVersion',
      '2',
      'updatedAt',
      'SERVER_TS',
    );
    expect(batch.commit).toHaveBeenCalledTimes(1);
  });

  it('records an explicit opt-out as false on both the record and the profile', async () => {
    await recordConsent('u1', { termsVersion: '1', emailOptIn: false, build: 'b' });

    expect(batch.set.mock.calls[0][1].emailOptIn).toBe(false);
    expect(batch.update).toHaveBeenCalledWith(
      'users/u1',
      'acceptedTermsVersion',
      '1',
      { segments: ['mailingLists', 'productUpdates'] },
      false,
      'updatedAt',
      'SERVER_TS',
    );
  });
});
