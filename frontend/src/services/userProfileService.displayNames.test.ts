import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn((_db, collection, id) => ({ path: `${collection}/${id}`, id })),
  getDoc: vi.fn(),
  // Model the upcoming rules: known document reads work, all queries fail.
  getDocs: vi.fn().mockRejectedValue(new Error('permission-denied: list')),
  collection: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
  documentId: vi.fn(),
}));

import { getDoc, getDocs } from 'firebase/firestore';
import { getUserDisplayNames } from './userProfileService';

function snapshot(id: string, data?: Record<string, unknown>) {
  return { id, exists: () => data !== undefined, data: () => data } as Awaited<ReturnType<typeof getDoc>>;
}

describe('getUserDisplayNames compatibility (B9)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getDoc).mockReset();
  });

  it('resolves names with document reads when profile listing is denied', async () => {
    vi.mocked(getDoc).mockResolvedValue(snapshot('user-1', { displayName: 'Nico' }));

    expect(await getUserDisplayNames(['user-1'])).toEqual(new Map([['user-1', 'Nico']]));
    expect(getDoc).toHaveBeenCalledWith({ path: 'users/user-1', id: 'user-1' });
    expect(getDocs).not.toHaveBeenCalled();
  });

  it('preserves display name, email, existing-ID and missing-ID fallbacks', async () => {
    vi.mocked(getDoc)
      .mockResolvedValueOnce(snapshot('named-user', { displayName: 'Nico', email: 'ignored@example.com' }))
      .mockResolvedValueOnce(snapshot('email-user', { displayName: '', email: 'eric@example.com' }))
      .mockResolvedValueOnce(snapshot('empty-profile', { displayName: '', email: '' }))
      .mockResolvedValueOnce(snapshot('missing-profile'));

    expect(await getUserDisplayNames(['named-user', 'email-user', 'empty-profile', 'missing-profile']))
      .toEqual(new Map([
        ['named-user', 'Nico'], ['email-user', 'eric'],
        ['empty-profile', 'empty-pr'], ['missing-profile', 'missing-...'],
      ]));
  });

  it('returns an empty map without reading when no IDs are supplied', async () => {
    expect(await getUserDisplayNames([])).toEqual(new Map());
    expect(getDoc).not.toHaveBeenCalled();
    expect(getDocs).not.toHaveBeenCalled();
  });

  it('reads only the first 30 distinct IDs and supplies fallbacks for the rest', async () => {
    const ids = Array.from({ length: 31 }, (_, i) => `profile-${i}`);
    vi.mocked(getDoc).mockImplementation(async (ref) => snapshot(ref.id, { displayName: `Name ${ref.id}` }));

    const names = await getUserDisplayNames(ids);

    expect(getDoc).toHaveBeenCalledTimes(30);
    expect(getDoc).not.toHaveBeenCalledWith({ path: 'users/profile-30', id: 'profile-30' });
    expect(names.size).toBe(31);
    expect(names.get('profile-29')).toBe('Name profile-29');
    expect(names.get('profile-30')).toBe('profile-...');
  });

  it('starts all document reads before waiting for any to resolve', async () => {
    let resolveFirst!: (value: Awaited<ReturnType<typeof getDoc>>) => void;
    vi.mocked(getDoc)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce(snapshot('second', { displayName: 'Second' }));

    const result = getUserDisplayNames(['first', 'second']);
    const startedReads = vi.mocked(getDoc).mock.calls.length;
    // Always settle the pending request, including on a serial-read regression.
    resolveFirst?.(snapshot('first', { displayName: 'First' }));
    expect(await result).toEqual(new Map([['first', 'First'], ['second', 'Second']]));
    expect(startedReads).toBe(2);
  });

  it('falls back to truncated IDs when all document reads fail', async () => {
    vi.mocked(getDoc).mockRejectedValue(new Error('unavailable'));

    expect(await getUserDisplayNames(['failed-profile'])).toEqual(new Map([['failed-profile', 'failed-p...']]));
  });

  it('keeps cached names available offline when another profile is not cached', async () => {
    vi.mocked(getDoc)
      .mockResolvedValueOnce(snapshot('cached-profile', { displayName: 'Cached member' }))
      .mockRejectedValueOnce(Object.assign(new Error('Failed to get document because the client is offline.'), { code: 'unavailable' }))
      .mockResolvedValueOnce(snapshot('another-cached', { email: 'eric@example.com' }));

    expect(await getUserDisplayNames(['cached-profile', 'uncached-profile', 'another-cached']))
      .toEqual(new Map([
        ['cached-profile', 'Cached member'], ['uncached-profile', 'uncached...'], ['another-cached', 'eric'],
      ]));
  });

  it('deduplicates before the 30-ID cap so repeated owners do not displace other members', async () => {
    const ids = Array.from({ length: 31 }, (_, i) => `profile-${i}`);
    vi.mocked(getDoc).mockImplementation(async (ref) => snapshot(ref.id, { displayName: `Name ${ref.id}` }));

    const names = await getUserDisplayNames(['profile-0', ...ids]);

    expect(getDoc).toHaveBeenCalledTimes(30);
    expect(vi.mocked(getDoc).mock.calls.filter(([ref]) => ref.id === 'profile-0')).toHaveLength(1);
    expect(names.size).toBe(31);
    expect(names.get('profile-29')).toBe('Name profile-29');
    expect(names.get('profile-30')).toBe('profile-...');
  });
});
