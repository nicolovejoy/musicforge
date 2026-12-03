import { describe, expect, it } from 'vitest';
import type { GroupMember } from '@/types/group';
import type { Setlist } from '@/types/setlist';
import {
  addToSetlistPermissions,
  addToSetlistRowMode,
  firstSharedGroup,
  isSetlistOwner,
  partitionSetlists,
  setlistViewerOwnership,
  transferTargets,
} from './rethink2bLogic';

function setlist(overrides: Partial<Setlist> = {}): Setlist {
  return {
    id: 'setlist-1',
    name: 'Friday',
    ownerId: 'owner-1',
    shares: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    items: [],
    ...overrides,
  };
}

describe('rethink 2b screen logic', () => {
  it('recognizes only the owner as an editable setlist owner', () => {
    expect(isSetlistOwner(setlist(), 'owner-1')).toBe(true);
    expect(isSetlistOwner(setlist(), 'reader-1')).toBe(false);
  });

  it('partitions owned and shared setlists without dropping order', () => {
    const mine = setlist({ id: 'mine', ownerId: 'me' });
    const shared = setlist({ id: 'shared', ownerId: 'someone-else', shares: [{ kind: 'group', id: 'g1' }] });
    expect(partitionSetlists([mine, shared], 'me')).toEqual({ mine: [mine], shared: [shared] });
  });

  it('finds the group share while ignoring user shares', () => {
    expect(firstSharedGroup(setlist({ shares: [{ kind: 'user', id: 'u1' }, { kind: 'group', id: 'g1' }] }))).toBe('g1');
    expect(firstSharedGroup(setlist())).toBeNull();
  });

  it('offers transfer targets from shared-group members except the owner', () => {
    const members: GroupMember[] = [
      { userId: 'owner-1', role: 'admin', joinedAt: new Date() },
      { userId: 'member-1', role: 'member', joinedAt: new Date() },
      { userId: 'member-2', role: 'member', joinedAt: new Date() },
    ];
    expect(transferTargets(members, 'owner-1')).toEqual([members[1], members[2]]);
  });
});


describe('add-to-setlist ownership decisions', () => {
  it.each([
    { viewer: 'owner', uid: 'owner-1', shares: undefined, sourceBook: undefined, direct: true, copy: false, bound: false },
    { viewer: 'owner', uid: 'owner-1', shares: [], sourceBook: undefined, direct: true, copy: false, bound: false },
    { viewer: 'owner', uid: 'owner-1', shares: [{ kind: 'group' as const, id: 'g1' }], sourceBook: undefined, direct: true, copy: false, bound: false },
    { viewer: 'reader', uid: 'reader-1', shares: undefined, sourceBook: undefined, direct: false, copy: true, bound: false },
    { viewer: 'reader', uid: 'reader-1', shares: [], sourceBook: undefined, direct: false, copy: true, bound: false },
    { viewer: 'reader', uid: 'reader-1', shares: [{ kind: 'group' as const, id: 'g1' }], sourceBook: undefined, direct: false, copy: true, bound: false },
    { viewer: 'owner', uid: 'owner-1', shares: undefined, sourceBook: 'Book', direct: false, copy: false, bound: true },
    { viewer: 'owner', uid: 'owner-1', shares: [], sourceBook: 'Book', direct: false, copy: false, bound: true },
    { viewer: 'owner', uid: 'owner-1', shares: [{ kind: 'group' as const, id: 'g1' }], sourceBook: 'Book', direct: false, copy: false, bound: true },
    { viewer: 'reader', uid: 'reader-1', shares: undefined, sourceBook: 'Book', direct: false, copy: false, bound: true },
    { viewer: 'reader', uid: 'reader-1', shares: [], sourceBook: 'Book', direct: false, copy: false, bound: true },
    { viewer: 'reader', uid: 'reader-1', shares: [{ kind: 'group' as const, id: 'g1' }], sourceBook: 'Book', direct: false, copy: false, bound: true },
  ])('$viewer, shares=$shares, book=$sourceBook', ({ uid, shares, sourceBook, direct, copy, bound }) => {
    expect(addToSetlistPermissions({ ownerId: 'owner-1', shares, sourceBook }, uid)).toEqual({
      bookBound: bound,
      canAddDirectly: direct,
      canCopyToAdd: copy,
    });
  });

  it.each([null, undefined, ''])('offers neither path until the viewer uid is known (%s)', (uid) => {
    expect(addToSetlistPermissions({ ownerId: 'owner-1', shares: [], sourceBook: undefined }, uid)).toEqual({
      bookBound: false,
      canAddDirectly: false,
      canCopyToAdd: false,
    });
  });
});

describe('setlist viewer ownership', () => {
  it('removes giver controls when the live owner changes but the route snapshot does not', () => {
    const route = setlist({ ownerId: 'giver' });
    expect(setlistViewerOwnership(route, route, 'giver')).toEqual({ ownerId: 'giver', isOwner: true });
    expect(setlistViewerOwnership(route, { ...route, ownerId: 'receiver' }, 'giver'))
      .toEqual({ ownerId: 'receiver', isOwner: false });
  });

  it('gives the receiver controls without reloading the route', () => {
    const route = setlist({ ownerId: 'giver' });
    expect(setlistViewerOwnership(route, route, 'receiver').isOwner).toBe(false);
    expect(setlistViewerOwnership(route, { ...route, ownerId: 'receiver' }, 'receiver'))
      .toEqual({ ownerId: 'receiver', isOwner: true });
  });

  it('uses the route snapshot while the live document has not arrived', () => {
    expect(setlistViewerOwnership(setlist(), null, 'owner-1'))
      .toEqual({ ownerId: 'owner-1', isOwner: true });
  });

  it('ignores a live document from the previous route', () => {
    expect(setlistViewerOwnership(setlist(), setlist({ id: 'previous', ownerId: 'reader-1' }), 'reader-1'))
      .toEqual({ ownerId: 'owner-1', isOwner: false });
  });

  it.each([null, undefined, ''])('never grants owner controls without a signed-in uid (%s)', (uid) => {
    expect(setlistViewerOwnership(setlist(), setlist(), uid).isOwner).toBe(false);
  });
});

describe('addToSetlistRowMode', () => {
  const cur = { setlistId: 'setlist-1', itemId: 'it-1' };
  const withItem = { items: [{ id: 'it-1' } as Setlist['items'][number]] };
  it('is update for the owner of the setlist the chart came from', () => {
    expect(addToSetlistRowMode(setlist({ ownerId: 'u1', ...withItem }), 'u1', cur)).toBe('update');
  });
  it('is add when the item the chart came from has been deleted from the setlist', () => {
    expect(addToSetlistRowMode(setlist({ ownerId: 'u1', items: [] }), 'u1', cur)).toBe('add');
    expect(addToSetlistRowMode(setlist({ ownerId: 'u1', items: [{ id: 'other' } as Setlist['items'][number]] }), 'u1', cur)).toBe('add');
  });
  it('is add for an owned setlist that is not the current one', () => {
    expect(addToSetlistRowMode(setlist({ ownerId: 'u1' }), 'u1', { setlistId: 'other', itemId: 'it-1' })).toBe('add');
    expect(addToSetlistRowMode(setlist({ ownerId: 'u1' }), 'u1', null)).toBe('add');
  });
  it('is copy for a non-owner even when current', () => {
    expect(addToSetlistRowMode(setlist({ ownerId: 'u2', ...withItem }), 'u1', cur)).toBe('copy');
  });
  it('is book for a book-bound setlist even when current', () => {
    expect(addToSetlistRowMode(setlist({ ownerId: 'u1', sourceBook: 'Standards', ...withItem }), 'u1', cur)).toBe('book');
  });
});
