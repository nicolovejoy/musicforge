// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { e2eSeededGroups } from './groupsFixture';

afterEach(() => localStorage.clear());

describe('e2eSeededGroups', () => {
  it('is empty with no seed', () => {
    expect(e2eSeededGroups()).toEqual([]);
  });

  it('turns each seeded { id, name } into a band', () => {
    localStorage.setItem('e2e-groups', JSON.stringify([{ id: 'g1', name: 'Friday Band' }]));
    expect(e2eSeededGroups()).toEqual([
      { id: 'g1', name: 'Friday Band', code: 'g1', createdAt: new Date(0), updatedAt: new Date(0) },
    ]);
  });

  it('is empty when the seed is not JSON', () => {
    localStorage.setItem('e2e-groups', 'not json');
    expect(e2eSeededGroups()).toEqual([]);
  });
});
