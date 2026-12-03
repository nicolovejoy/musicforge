// Bundle redesign, Task 11: publishers. A chart's canonical id is
// `publisher/song-id`; the publisher is a slug one account claims, first come
// first served. The Firestore calls are mocked here; the rules that make the
// claim first-come-first-served are tested against the emulator in
// rules-tests/publishers.rules.test.ts.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const fs = vi.hoisted(() => ({
  doc: vi.fn((_db: unknown, ...path: string[]) => ({ path: path.join('/') })),
  collection: vi.fn((_db: unknown, name: string) => ({ name })),
  setDoc: vi.fn(async () => {}),
  getDocs: vi.fn(),
  getDoc: vi.fn(),
  query: vi.fn((...args: unknown[]) => ({ args })),
  where: vi.fn((...args: unknown[]) => ({ where: args })),
  limit: vi.fn((n: number) => ({ limit: n })),
  serverTimestamp: vi.fn(() => 'SERVER_TS'),
}));
vi.mock('firebase/firestore', () => fs);

import { claimPublisher, getMyPublisher, isValidPublisherSlug } from './publishers';

const db = {} as never;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('isValidPublisherSlug', () => {
  it.each(['eric', 'nico-lovejoy', 'a', '0day', 'a'.repeat(32), 'jazz-standards-2'])('accepts %s', (s) => {
    expect(isValidPublisherSlug(s)).toBe(true);
  });

  it.each(['', '-eric', 'Eric', 'eric_l', 'eric/x', 'eric l', 'a'.repeat(33), 'éric'])('rejects %j', (s) => {
    expect(isValidPublisherSlug(s)).toBe(false);
  });
});

describe('claimPublisher', () => {
  it('writes { uid, displayName, claimedAt } at publishers/{slug}', async () => {
    await claimPublisher(db, 'u1', 'eric', 'Eric');
    expect(fs.doc).toHaveBeenCalledWith(db, 'publishers', 'eric');
    expect(fs.setDoc).toHaveBeenCalledWith({ path: 'publishers/eric' }, { uid: 'u1', displayName: 'Eric', claimedAt: 'SERVER_TS' });
  });

  it('refuses an invalid slug without writing', async () => {
    await expect(claimPublisher(db, 'u1', 'Eric!', 'Eric')).rejects.toThrow(/lowercase/i);
    expect(fs.setDoc).not.toHaveBeenCalled();
  });

  const denied = () => Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });

  it('says "taken" on permission-denied only when the slug doc exists', async () => {
    fs.setDoc.mockRejectedValueOnce(denied());
    fs.getDoc.mockResolvedValueOnce({ exists: () => true });
    await expect(claimPublisher(db, 'u2', 'eric', 'Someone')).rejects.toThrow('That publisher name is already taken.');
    expect(fs.doc).toHaveBeenLastCalledWith(db, 'publishers', 'eric');
  });

  it('says "try again later" when denied but the slug doc is absent (rules not deployed, stale token)', async () => {
    fs.setDoc.mockRejectedValueOnce(denied());
    fs.getDoc.mockResolvedValueOnce({ exists: () => false });
    await expect(claimPublisher(db, 'u2', 'eric', 'Someone')).rejects.toThrow('Could not claim that name right now. Try again later.');
  });

  it('says "try again later" when the follow-up read is itself denied', async () => {
    fs.setDoc.mockRejectedValueOnce(denied());
    fs.getDoc.mockRejectedValueOnce(denied());
    await expect(claimPublisher(db, 'u2', 'eric', 'Someone')).rejects.toThrow('Could not claim that name right now. Try again later.');
  });

  it('rethrows any other failure unchanged', async () => {
    const boom = Object.assign(new Error('offline'), { code: 'unavailable' });
    fs.setDoc.mockRejectedValueOnce(boom);
    await expect(claimPublisher(db, 'u1', 'eric', 'Eric')).rejects.toBe(boom);
  });
});

describe('getMyPublisher', () => {
  it('queries publishers by uid, limit 1, and returns the slug + displayName', async () => {
    fs.getDocs.mockResolvedValueOnce({ empty: false, docs: [{ id: 'eric', data: () => ({ uid: 'u1', displayName: 'Eric' }) }] });
    await expect(getMyPublisher(db, 'u1')).resolves.toEqual({ slug: 'eric', displayName: 'Eric' });
    expect(fs.where).toHaveBeenCalledWith('uid', '==', 'u1');
    expect(fs.limit).toHaveBeenCalledWith(1);
    expect(fs.collection).toHaveBeenCalledWith(db, 'publishers');
  });

  it('omits a blank displayName', async () => {
    fs.getDocs.mockResolvedValueOnce({ empty: false, docs: [{ id: 'eric', data: () => ({ uid: 'u1', displayName: '' }) }] });
    await expect(getMyPublisher(db, 'u1')).resolves.toEqual({ slug: 'eric' });
  });

  it('returns null when the account has claimed nothing', async () => {
    fs.getDocs.mockResolvedValueOnce({ empty: true, docs: [] });
    await expect(getMyPublisher(db, 'u1')).resolves.toBeNull();
  });
});
