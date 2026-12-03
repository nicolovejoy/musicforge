import { describe, it, expect } from 'vitest';
import { BAND_ACTIONS_COPY, disbandConfirmText, memberRowActions, shouldCloseDeleteDialog, timedOutAs } from './bandActionsLogic';

const m = (userId: string) => ({ userId, role: 'member' as const, joinedAt: new Date() });

describe('disbandConfirmText', () => {
  const setlist = (id: string, title: string) => ({ id, title, ownerId: `owner-${id}` });

  it('plainly explains that an empty group deletes no setlists', () => {
    expect(disbandConfirmText('Empty', 2, { count: 0, setlists: [] })).toBe(
      'Delete band "Empty"? This deletes the band and removes 2 members. No setlists are shared with this band, and no setlist will be deleted.',
    );
  });

  it('names one setlist and says it stays with its owner', () => {
    expect(disbandConfirmText('Duo', 1, {
      count: 1,
      setlists: [setlist('s1', 'Blue Bossa')],
    })).toBe(
      'Delete band "Duo"? This deletes the band and removes 1 member. These setlists will stop being shared with the band: "Blue Bossa". No setlist will be deleted; each will stay with its owner.',
    );
  });

  it('preserves literal quotes in group and setlist names', () => {
    const text = disbandConfirmText('The "A" Train', 2, {
      count: 1, setlists: [setlist('s1', 'The "B" Train')],
    });
    expect(text).toContain('"The "A" Train"');
    expect(text).toContain('"The "B" Train"');
  });

  it('names all eight setlists at the display limit', () => {
    const setlists = Array.from({ length: 8 }, (_, i) => setlist(`s${i + 1}`, `Title ${i + 1}`));
    expect(disbandConfirmText('Octet', 8, { count: 8, setlists })).toContain(
      '"Title 1", "Title 2", "Title 3", "Title 4", "Title 5", "Title 6", "Title 7", "Title 8".',
    );
    expect(disbandConfirmText('Octet', 8, { count: 8, setlists })).not.toContain('more');
  });

  it('names eight setlists and summarizes the remainder', () => {
    const setlists = Array.from({ length: 11 }, (_, i) => setlist(`s${i + 1}`, `Title ${i + 1}`));
    const text = disbandConfirmText('Big Group', 12, { count: 11, setlists });
    expect(text).toContain(
      '"Title 1", "Title 2", "Title 3", "Title 4", "Title 5", "Title 6", "Title 7", "Title 8", and 3 more.',
    );
    expect(text).not.toContain('Title 9');
    expect(text).toContain('No setlist will be deleted; each will stay with its owner.');
  });
});

describe('memberRowActions', () => {
  it('only the owner gets actions, never on themselves', () => {
    expect(memberRowActions({ ownerId: 'a' }, m('b'), 'a')).toEqual(['makeOwner', 'remove']);
    expect(memberRowActions({ ownerId: 'a' }, m('a'), 'a')).toEqual([]);
    expect(memberRowActions({ ownerId: 'a' }, m('a'), 'b')).toEqual([]);
    expect(memberRowActions({}, m('b'), 'a')).toEqual([]);
  });
});

describe('timedOutAs (#822)', () => {
  it('turns a timeout into an Error carrying the timed-out line', () => {
    const out = timedOutAs(Object.assign(new Error('Request timed out'), { mfTimeout: true }), BAND_ACTIONS_COPY.deleteTimedOut);
    expect(out).toBeInstanceOf(Error);
    expect((out as Error).message).toBe('The server took too long to answer. Refreshing the list…');
  });

  it('passes any other rejection through untouched', () => {
    const err = new Error("Only the band's owner can do that");
    expect(timedOutAs(err, BAND_ACTIONS_COPY.deleteTimedOut)).toBe(err);
    expect(timedOutAs('nope', BAND_ACTIONS_COPY.deleteTimedOut)).toBe('nope');
  });
});

describe('shouldCloseDeleteDialog (#829)', () => {
  const g = (id: string) => ({ id });
  const base = { openId: 'b1', loaded: true, refreshing: false, error: null, groups: [g('b2')] };

  it('closes when open, loaded, settled and the band is absent', () => {
    expect(shouldCloseDeleteDialog(base)).toBe(true);
  });
  it('keeps the dialog while the list is refreshing', () => {
    expect(shouldCloseDeleteDialog({ ...base, refreshing: true })).toBe(false);
  });
  it('keeps the dialog while the band is still listed', () => {
    expect(shouldCloseDeleteDialog({ ...base, groups: [g('b1')] })).toBe(false);
  });
  it('keeps the dialog when the load reported an error (a partial read)', () => {
    expect(shouldCloseDeleteDialog({ ...base, error: "Some bands couldn't be loaded. 1 of 2 are shown." })).toBe(false);
  });
  it('keeps the dialog before the list has loaded', () => {
    expect(shouldCloseDeleteDialog({ ...base, loaded: false, groups: [] })).toBe(false);
  });
  it('does nothing when no dialog is open', () => {
    expect(shouldCloseDeleteDialog({ ...base, openId: null })).toBe(false);
  });
});
