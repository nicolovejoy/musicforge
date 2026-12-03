import { describe, it, expect } from 'vitest';
import {
  MAC_DATA_ACCESS_COPY,
  MAC_DATA_ACCESS_NOTICE_SEEN_KEY,
  macDataAccessNoticeHeldBack,
  markMacDataAccessNoticeSeen,
  readMacDataAccessNoticeSeen,
  shouldShowMacDataAccessNotice,
} from './macDataAccessNoticeLogic';

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    key: (i: number) => Array.from(data.keys())[i] ?? null,
    removeItem: (k: string) => { data.delete(k); },
    setItem: (k: string, v: string) => { data.set(k, String(v)); },
  };
}

function throwingStorage(): Storage {
  const fail = () => { throw new Error('SecurityError'); };
  return {
    get length() { return fail(); },
    clear: fail,
    getItem: fail,
    key: fail,
    removeItem: fail,
    setItem: fail,
  } as unknown as Storage;
}

describe('shouldShowMacDataAccessNotice (#537)', () => {
  const cases: Array<[boolean, boolean, boolean, boolean]> = [
    // standalone, macDesktop, seen, expected
    [true, true, false, true],
    [true, true, true, false],
    [true, false, false, false],
    [true, false, true, false],
    [false, true, false, false],
    [false, true, true, false],
    [false, false, false, false],
    [false, false, true, false],
  ];
  it.each(cases)('standalone=%s macDesktop=%s seen=%s → %s', (standalone, macDesktop, seen, expected) => {
    expect(shouldShowMacDataAccessNotice({ standalone, macDesktop, seen })).toBe(expected);
  });
});

describe('macDataAccessNoticeHeldBack (#537)', () => {
  const clear = { viewerOpen: false, followerViewOpen: false, whatsNewOpen: false, pathname: '/' };

  it('is not held back on a plain page', () => {
    expect(macDataAccessNoticeHeldBack(clear)).toBe(false);
  });

  it('is held back while a viewer is open', () => {
    expect(macDataAccessNoticeHeldBack({ ...clear, viewerOpen: true })).toBe(true);
  });

  it('is held back while the follower view is open', () => {
    expect(macDataAccessNoticeHeldBack({ ...clear, followerViewOpen: true })).toBe(true);
  });

  it("is held back while What's New is open", () => {
    expect(macDataAccessNoticeHeldBack({ ...clear, whatsNewOpen: true })).toBe(true);
  });

  it('is held back on the setlist print route', () => {
    expect(macDataAccessNoticeHeldBack({ ...clear, pathname: '/setlist/abc/print' })).toBe(true);
    expect(macDataAccessNoticeHeldBack({ ...clear, pathname: '/setlist/abc' })).toBe(false);
  });
});

describe('the seen flag (#537)', () => {
  it('uses the mf.macDataAccessNoticeSeen key', () => {
    expect(MAC_DATA_ACCESS_NOTICE_SEEN_KEY).toBe('mf.macDataAccessNoticeSeen');
  });

  it('reads unseen when the key is absent and seen when it is set', () => {
    expect(readMacDataAccessNoticeSeen(memoryStorage())).toBe(false);
    expect(readMacDataAccessNoticeSeen(memoryStorage({ [MAC_DATA_ACCESS_NOTICE_SEEN_KEY]: '1' }))).toBe(true);
  });

  it('reads seen when storage throws, so the notice never shows every launch', () => {
    expect(readMacDataAccessNoticeSeen(throwingStorage())).toBe(true);
  });

  it('reads seen when there is no storage at all', () => {
    expect(readMacDataAccessNoticeSeen(undefined)).toBe(true);
  });

  it('marking writes the key, and a throwing storage is swallowed', () => {
    const storage = memoryStorage();
    markMacDataAccessNoticeSeen(storage);
    expect(storage.getItem(MAC_DATA_ACCESS_NOTICE_SEEN_KEY)).not.toBeNull();
    expect(() => markMacDataAccessNoticeSeen(throwingStorage())).not.toThrow();
    expect(() => markMacDataAccessNoticeSeen(undefined)).not.toThrow();
  });
});

describe('MAC_DATA_ACCESS_COPY (#537)', () => {
  it('carries the ruled words', () => {
    expect(MAC_DATA_ACCESS_COPY.title).toBe('A macOS prompt you may see once');
    expect(MAC_DATA_ACCESS_COPY.body).toBe(
      'macOS may say that MusicForge tried to access data from other apps and was blocked. '
      + "That is expected: the installed app runs on your browser's own files, not your documents. "
      + 'Allowing it under System Settings → Privacy & Security → Files & Folders is the right choice, '
      + 'and MusicForge works either way.',
    );
    expect(MAC_DATA_ACCESS_COPY.dismiss).toBe('Dismiss');
    expect(MAC_DATA_ACCESS_COPY.howItWorksHeading).toBe('Installing on a Mac');
  });
});
