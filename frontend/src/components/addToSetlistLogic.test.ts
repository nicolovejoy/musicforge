import { describe, it, expect } from 'vitest';
import { resolveAddedSetlist } from './addToSetlistLogic';
import type { Setlist } from '@/types/setlist';

function makeSetlist(id: string, name: string): Setlist {
  return { id, name, ownerId: 'u1', shares: [], createdAt: new Date(), updatedAt: new Date(), items: [] };
}

// #548: after an inline create the modal looked the new setlist up in its
// `setlists` snapshot, which the subscription had not delivered yet — so
// `onAdded` never fired. The id + name the modal just wrote pass straight
// through instead.
describe('resolveAddedSetlist (#548)', () => {
  it('passes a just-created setlist straight through, even when the snapshot lacks it', () => {
    expect(resolveAddedSetlist('sl-new', [], { id: 'sl-new', name: 'New Setlist' }))
      .toEqual({ id: 'sl-new', name: 'New Setlist' });
  });
  it('prefers the just-created name over a snapshot row with the same id', () => {
    expect(resolveAddedSetlist('sl-new', [makeSetlist('sl-new', 'Stale')], { id: 'sl-new', name: 'Fresh' }))
      .toEqual({ id: 'sl-new', name: 'Fresh' });
  });
  it('looks an existing setlist up in the snapshot', () => {
    expect(resolveAddedSetlist('sl-1', [makeSetlist('sl-1', 'Friday Gig')]))
      .toEqual({ id: 'sl-1', name: 'Friday Gig' });
  });
  it('ignores a just-created ref for a different id', () => {
    expect(resolveAddedSetlist('sl-1', [makeSetlist('sl-1', 'Friday Gig')], { id: 'sl-2', name: 'Other' }))
      .toEqual({ id: 'sl-1', name: 'Friday Gig' });
  });
  it('returns null when the setlist is neither just created nor in the snapshot', () => {
    expect(resolveAddedSetlist('sl-x', [])).toBeNull();
  });
});
