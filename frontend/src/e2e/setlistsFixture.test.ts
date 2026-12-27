// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { e2eSeededSetlists } from './setlistsFixture';

afterEach(() => localStorage.clear());

describe('e2eSeededSetlists', () => {
  it('is empty with no seed', () => {
    expect(e2eSeededSetlists('me')).toEqual([]);
  });

  it('owns a seeded setlist by default, shares it with its group, and revives the date', () => {
    localStorage.setItem('e2e-setlists', JSON.stringify([{ id: 's1', name: 'Gig', groupId: 'g1', updatedAt: '2026-12-01T12:00:00Z' }]));
    expect(e2eSeededSetlists('me')).toEqual([
      {
        id: 's1',
        name: 'Gig',
        ownerId: 'me',
        shares: [{ kind: 'group', id: 'g1' }],
        createdAt: new Date('2026-12-01T12:00:00Z'),
        updatedAt: new Date('2026-12-01T12:00:00Z'),
        items: [],
      },
    ]);
  });

  it('gives owned: false another owner, with no share', () => {
    localStorage.setItem('e2e-setlists', JSON.stringify([{ id: 's2', name: 'Theirs', owned: false }]));
    const [setlist] = e2eSeededSetlists('me');
    expect(setlist.ownerId).not.toBe('me');
    expect(setlist.shares).toEqual([]);
  });

  it('is empty when the seed is not JSON', () => {
    localStorage.setItem('e2e-setlists', 'not json');
    expect(e2eSeededSetlists('me')).toEqual([]);
  });
});
