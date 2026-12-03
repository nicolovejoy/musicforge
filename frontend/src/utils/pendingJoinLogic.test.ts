import { describe, it, expect, vi } from 'vitest';
import {
  parseJoinCodeFromPath,
  serializePendingJoin,
  deserializePendingJoin,
  deserializePendingJoinRecord,
  nextPendingJoin,
  PENDING_JOIN_MAX_AGE_MS,
} from './pendingJoinLogic';

describe('the landing flag (a join with no confirm)', () => {
  const NOW = 1_000_000;

  it('reads a record with no flag as a plain join', () => {
    const raw = JSON.stringify({ code: 'abc', savedAt: NOW });
    expect(deserializePendingJoinRecord(raw, NOW)).toEqual({ code: 'abc', sawLanding: false });
  });

  it('counts only the literal true', () => {
    const raw = JSON.stringify({ code: 'abc', savedAt: NOW, sawLanding: 'yes' });
    expect(deserializePendingJoinRecord(raw, NOW)?.sawLanding).toBe(false);
  });

  it('records the landing when the visit was signed out', () => {
    const raw = nextPendingJoin(null, 'abc', true, NOW);
    expect(deserializePendingJoinRecord(raw, NOW)).toEqual({ code: 'abc', sawLanding: true });
  });

  it('keeps the landing when the same code is saved again signed in', () => {
    const first = nextPendingJoin(null, 'abc', true, NOW);
    const second = nextPendingJoin(first, 'abc', false, NOW + 5);
    expect(deserializePendingJoinRecord(second, NOW + 5)?.sawLanding).toBe(true);
  });

  it('does not carry the landing to a different code', () => {
    const first = nextPendingJoin(null, 'abc', true, NOW);
    const second = nextPendingJoin(first, 'xyz', false, NOW + 5);
    expect(deserializePendingJoinRecord(second, NOW + 5)).toEqual({ code: 'xyz', sawLanding: false });
  });

  it('does not carry the landing from an expired record', () => {
    const first = nextPendingJoin(null, 'abc', true, NOW);
    const later = NOW + PENDING_JOIN_MAX_AGE_MS + 1;
    const second = nextPendingJoin(first, 'abc', false, later);
    expect(deserializePendingJoinRecord(second, later)?.sawLanding).toBe(false);
  });
});

describe('parseJoinCodeFromPath', () => {
  it('extracts the code from /join/:code', () => {
    expect(parseJoinCodeFromPath('/join/bebop-monk-cool')).toBe('bebop-monk-cool');
  });

  it('extracts the code with a trailing slash', () => {
    expect(parseJoinCodeFromPath('/join/bebop-monk-cool/')).toBe('bebop-monk-cool');
  });

  it('decodes URI-encoded codes', () => {
    expect(parseJoinCodeFromPath('/join/foo%20bar')).toBe('foo bar');
  });

  it('returns null for non-join paths', () => {
    expect(parseJoinCodeFromPath('/browse')).toBeNull();
    expect(parseJoinCodeFromPath('/')).toBeNull();
    expect(parseJoinCodeFromPath('/join')).toBeNull();
    expect(parseJoinCodeFromPath('/join/')).toBeNull();
  });

  it('returns null when the segment after /join/ is empty/whitespace', () => {
    expect(parseJoinCodeFromPath('/join/%20')).toBeNull();
  });

  it('rejects a nested path (not a bare code)', () => {
    expect(parseJoinCodeFromPath('/join/foo/bar')).toBeNull();
  });
});

describe('serializePendingJoin / deserializePendingJoin round trip', () => {
  it('round-trips a fresh record', () => {
    const now = 1_000_000;
    const raw = serializePendingJoin('bebop-monk-cool', now);
    expect(deserializePendingJoin(raw, now)).toBe('bebop-monk-cool');
  });

  it('stays valid just under the max age', () => {
    const savedAt = 1_000_000;
    const raw = serializePendingJoin('bebop-monk-cool', savedAt);
    const now = savedAt + PENDING_JOIN_MAX_AGE_MS - 1;
    expect(deserializePendingJoin(raw, now)).toBe('bebop-monk-cool');
  });

  it('expires past the max age (browser left open through a whole camp weekend)', () => {
    const savedAt = 1_000_000;
    const raw = serializePendingJoin('bebop-monk-cool', savedAt);
    const now = savedAt + PENDING_JOIN_MAX_AGE_MS + 1;
    expect(deserializePendingJoin(raw, now)).toBeNull();
  });

  it('honors a custom max age', () => {
    const savedAt = 1_000_000;
    const raw = serializePendingJoin('bebop-monk-cool', savedAt);
    expect(deserializePendingJoin(raw, savedAt + 5000, 1000)).toBeNull();
    expect(deserializePendingJoin(raw, savedAt + 500, 1000)).toBe('bebop-monk-cool');
  });
});

describe('deserializePendingJoin — malformed/absent input', () => {
  it('returns null for null input (nothing pending)', () => {
    expect(deserializePendingJoin(null, 1_000_000)).toBeNull();
  });

  it('returns null for invalid JSON', () => {
    expect(deserializePendingJoin('not json', 1_000_000)).toBeNull();
  });

  it('returns null for a JSON value missing the expected shape', () => {
    expect(deserializePendingJoin(JSON.stringify({ foo: 'bar' }), 1_000_000)).toBeNull();
    expect(deserializePendingJoin(JSON.stringify({ code: 'x' }), 1_000_000)).toBeNull();
    expect(deserializePendingJoin(JSON.stringify('bebop-monk-cool'), 1_000_000)).toBeNull();
    expect(deserializePendingJoin(JSON.stringify(null), 1_000_000)).toBeNull();
  });

  it('returns null for an empty code', () => {
    expect(deserializePendingJoin(JSON.stringify({ code: '  ', savedAt: 1 }), 2)).toBeNull();
  });

  it('rejects a record from the future (clock skew / corrupted write)', () => {
    const raw = serializePendingJoin('bebop-monk-cool', 2_000_000);
    expect(deserializePendingJoin(raw, 1_000_000)).toBeNull();
  });
});

// #372: the installed app signs in through a redirect, which leaves the page
// and comes back to a fresh module graph. The pending join lives in
// localStorage, so a fresh import over the same storage must still read it.
describe('pending join across a redirect round trip (#372)', () => {
  it('a code saved before the redirect is loadable from fresh module state', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });
    try {
      const before = await import('./pendingJoinLogic');
      before.savePendingJoinCode('swing');

      vi.resetModules();
      const after = await import('./pendingJoinLogic');
      expect(after).not.toBe(before);
      expect(after.loadPendingJoinCode()).toBe('swing');
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});
