import { describe, it, expect } from 'vitest';
import { describeSetlistWriteError, describeSetlistWriteFailure } from './setlistWriteErrorLogic';

describe('describeSetlistWriteError', () => {
  it('names the owner rule on a permission-denied delete', () => {
    expect(describeSetlistWriteError({ code: 'permission-denied' }, 'delete'))
      .toBe("Only the setlist's owner can delete it.");
  });
  it('names the owner rule on a permission-denied rename', () => {
    expect(describeSetlistWriteError({ code: 'permission-denied' }, 'rename'))
      .toBe("Only the setlist's owner can rename it.");
  });
  it('returns null for any other error', () => {
    expect(describeSetlistWriteError(new Error('offline'), 'delete')).toBeNull();
    expect(describeSetlistWriteError({ code: 'unavailable' }, 'rename')).toBeNull();
    expect(describeSetlistWriteError(undefined, 'delete')).toBeNull();
  });
});

// #548: a failed create (or the add that follows an inline create) used to be
// console.error only — the user saw nothing. Every failure now reads as a
// sentence; permission-denied names the rule behind it.
describe('describeSetlistWriteError — create and add (#548)', () => {
  it('reads a permission-denied create cause-neutrally', () => {
    // A denied create has several scheduled causes — the merge-day write
    // fence, an abort back to rules that require a groupId, any future
    // rules-side validation — and a lapsed sign-in is the rare one (the SDK
    // refreshes tokens; a null user throws before Firestore). So the copy
    // names no cause, only the way out.
    expect(describeSetlistWriteError({ code: 'permission-denied' }, 'create'))
      .toBe("Couldn't create the setlist right now. Reload the page and try again.");
  });
  it('reads a permission-denied add cause-neutrally (the modal only offers a direct add to the owner)', () => {
    expect(describeSetlistWriteError({ code: 'permission-denied' }, 'add'))
      .toBe("Couldn't add the song right now. Reload the page and try again.");
  });
});

describe('describeSetlistWriteFailure (#548)', () => {
  it('uses the permission-denied sentence when there is one', () => {
    expect(describeSetlistWriteFailure({ code: 'permission-denied' }, 'create'))
      .toBe("Couldn't create the setlist right now. Reload the page and try again.");
    expect(describeSetlistWriteFailure({ code: 'permission-denied' }, 'add'))
      .toBe("Couldn't add the song right now. Reload the page and try again.");
  });
  it('falls back to a retry sentence for any other error — never null', () => {
    expect(describeSetlistWriteFailure(new Error('offline'), 'create'))
      .toBe("Couldn't create the setlist. Check your connection and try again.");
    expect(describeSetlistWriteFailure({ code: 'unavailable' }, 'add'))
      .toBe("Couldn't add the song to the setlist. Check your connection and try again.");
    expect(describeSetlistWriteFailure(undefined, 'copy'))
      .toBe("Couldn't copy the setlist. Check your connection and try again.");
  });
  it('copy has no permission-denied sentence of its own (source unshared vs sign-in is ambiguous)', () => {
    expect(describeSetlistWriteFailure({ code: 'permission-denied' }, 'copy'))
      .toBe("Couldn't copy the setlist. Check your connection and try again.");
  });
});

describe('update (viewer toast, #886)', () => {
  it('says what to do on permission-denied, else the network line', async () => {
    const { describeSetlistWriteFailure } = await import('./setlistWriteErrorLogic');
    expect(describeSetlistWriteFailure({ code: 'permission-denied' }, 'update')).toBe('reload the page and try again');
    expect(describeSetlistWriteFailure(new Error('x'), 'update')).toBe('check your connection and try again');
  });
});
