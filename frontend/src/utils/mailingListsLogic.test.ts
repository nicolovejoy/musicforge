import { describe, it, expect } from 'vitest';
import { resolveMailingListSubscriptions, MAILING_LISTS } from './mailingListsLogic';

describe('resolveMailingListSubscriptions (#398, one list after #433, opt-in since #580)', () => {
  it('Product updates is the only list, and it defaults OFF', () => {
    expect(MAILING_LISTS.map(l => l.id)).toEqual(['productUpdates']);
    expect(resolveMailingListSubscriptions(undefined).productUpdates).toBe(false);
    expect(resolveMailingListSubscriptions(undefined)).toEqual({ productUpdates: false });
    expect(resolveMailingListSubscriptions(null)).toEqual(resolveMailingListSubscriptions({}));
  });

  it('the label names the sender and the channel', () => {
    expect(MAILING_LISTS[0].label).toBe('Occasional product updates from Nico, by email');
  });

  it('a stored true opts the list in', () => {
    expect(resolveMailingListSubscriptions({ productUpdates: true })).toEqual({
      productUpdates: true,
    });
  });

  it('a stored false opts the list out', () => {
    expect(resolveMailingListSubscriptions({ productUpdates: false })).toEqual({
      productUpdates: false,
    });
  });

  it('a non-boolean stored value falls back to the default (off), never reads as on', () => {
    const prefs = { productUpdates: 'yes' } as unknown as Parameters<typeof resolveMailingListSubscriptions>[0];
    expect(resolveMailingListSubscriptions(prefs).productUpdates).toBe(false);
    expect(resolveMailingListSubscriptions(prefs)).toEqual(resolveMailingListSubscriptions({}));
  });

  // #433: bandAnnouncements is gone from the registry. Existing profiles may
  // still carry the key (ruled 2026-09-07: leave stored data alone), so the
  // resolver must ignore it rather than surface it.
  it('a retired list key stored on a profile is ignored, not resolved', () => {
    const prefs = { bandAnnouncements: false } as unknown as Parameters<typeof resolveMailingListSubscriptions>[0];
    expect(resolveMailingListSubscriptions(prefs)).toEqual({ productUpdates: false });
  });

  it('every registry entry has a resolved entry and vice versa', () => {
    const keys = MAILING_LISTS.map(l => l.id).sort();
    expect(Object.keys(resolveMailingListSubscriptions({})).sort()).toEqual(keys);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
