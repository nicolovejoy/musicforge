import { describe, it, expect } from 'vitest';
import { setlistWriteNoticeText, type SetlistWriteNotice } from './setlistWriteNotice';

const base = { songTitle: 'All of Me', setlistName: 'Smoke 2', at: 0 };

function notice(over: Partial<SetlistWriteNotice>): SetlistWriteNotice {
  return { outcome: 'saved', ...base, ...over };
}

describe('setlistWriteNoticeText', () => {
  it('saved', () => {
    expect(setlistWriteNoticeText(notice({}), 'Nico')).toEqual({
      text: 'Updated All of Me in Smoke 2.',
      tone: 'ink',
    });
  });

  it('failed carries the reason in the danger tone', () => {
    expect(setlistWriteNoticeText(notice({ outcome: 'failed', reason: 'offline' }), 'Nico')).toEqual({
      text: "Couldn't update All of Me in Smoke 2: offline.",
      tone: 'danger',
    });
  });

  it('failed with no reason has no dangling colon', () => {
    expect(setlistWriteNoticeText(notice({ outcome: 'failed' }), null).text)
      .toBe("Couldn't update All of Me in Smoke 2.");
  });

  it('read-only names the signed-in user and the owner', () => {
    expect(setlistWriteNoticeText(notice({ outcome: 'read-only', ownerName: 'Eric' }), 'Nico')).toEqual({
      text: 'Signed in as Nico. Smoke 2 belongs to Eric, so this change is kept for this view only.',
      tone: 'ink',
    });
  });

  it('read-only with no signed-in name says "you"', () => {
    expect(setlistWriteNoticeText(notice({ outcome: 'read-only', ownerName: 'Eric' }), null).text)
      .toBe('Signed in as you. Smoke 2 belongs to Eric, so this change is kept for this view only.');
  });

  it('book-held', () => {
    expect(setlistWriteNoticeText(notice({ outcome: 'book-held' }), 'Nico')).toEqual({
      text: 'Smoke 2 follows a book, so the key is kept as your own preference.',
      tone: 'ink',
    });
  });

  it('falls back for a missing setlist or owner name', () => {
    expect(setlistWriteNoticeText(notice({ setlistName: undefined }), null).text)
      .toBe('Updated All of Me in this setlist.');
    expect(setlistWriteNoticeText(notice({ outcome: 'read-only', ownerName: null }), 'Nico').text)
      .toBe('Signed in as Nico. Smoke 2 belongs to someone else, so this change is kept for this view only.');
  });

  it('offline: names the setlist', () => {
    expect(setlistWriteNoticeText(notice({ outcome: 'offline' }), 'Nico')).toEqual({
      text: "Saved on this device; it reaches Smoke 2 when you're back online.",
      tone: 'ink',
    });
  });
});
