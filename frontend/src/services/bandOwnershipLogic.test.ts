import { describe, it, expect } from 'vitest';
import { isBandOwner, memberBadge, leaveBlockedReason, resolveActiveGroupId } from './bandOwnershipLogic';

const m = (userId: string, role: 'admin' | 'member' = 'member') => ({ userId, role, joinedAt: new Date() });

describe('isBandOwner', () => {
  it('is true only for the recorded ownerId', () => {
    expect(isBandOwner({ ownerId: 'a' }, 'a')).toBe(true);
    expect(isBandOwner({ ownerId: 'a' }, 'b')).toBe(false);
    expect(isBandOwner({}, 'a')).toBe(false);
    expect(isBandOwner({ ownerId: 'a' }, null)).toBe(false);
  });
});

describe('memberBadge', () => {
  it('shows owner over admin, admin otherwise, nothing for plain members', () => {
    expect(memberBadge({ ownerId: 'a' }, m('a', 'admin'))).toBe('owner');
    expect(memberBadge({ ownerId: 'a' }, m('b', 'admin'))).toBe('admin');
    expect(memberBadge({ ownerId: 'a' }, m('c'))).toBeNull();
    expect(memberBadge({}, m('a', 'admin'))).toBe('admin');
  });
});

describe('leaveBlockedReason', () => {
  it('blocks the owner while others remain', () => {
    expect(leaveBlockedReason({ ownerId: 'a' }, [m('a', 'admin'), m('b')], 'a'))
      .toBe('Transfer ownership to another member before leaving.');
  });
  it('points a lone owner at disband', () => {
    expect(leaveBlockedReason({ ownerId: 'a' }, [m('a', 'admin')], 'a'))
      .toBe('Delete the band instead — you are its only member.');
  });
  it('lets everyone else leave', () => {
    expect(leaveBlockedReason({ ownerId: 'a' }, [m('a', 'admin'), m('b')], 'b')).toBeNull();
    expect(leaveBlockedReason({}, [m('a', 'admin')], 'a')).toBeNull();
  });
});

describe('resolveActiveGroupId', () => {
  it('returns the stored id when it is present in the list', () => {
    expect(resolveActiveGroupId('b', ['a', 'b', 'c'])).toBe('b');
  });

  it('falls back to the first group when the stored id is absent', () => {
    expect(resolveActiveGroupId('stale', ['a', 'b'])).toBe('a');
  });

  it('returns null when the stored id is absent and the list is empty', () => {
    expect(resolveActiveGroupId('stale', [])).toBeNull();
  });

  it('falls back to the first group when there is no stored id', () => {
    expect(resolveActiveGroupId(undefined, ['a', 'b'])).toBe('a');
    expect(resolveActiveGroupId(null, ['a', 'b'])).toBe('a');
  });

  it('returns null when there is no stored id and the list is empty', () => {
    expect(resolveActiveGroupId(undefined, [])).toBeNull();
  });
});
