import { describe, it, expect } from 'vitest';
import { initialStatus, isTokenUsable, readHasConnectedHint, tokenFromResponse, writeHasConnectedHint } from './driveConnectionLogic';

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, value),
  };
}

it('starts disconnected until the server confirms a grant', () => {
  expect(initialStatus()).toBe('disconnected');
});

describe('isTokenUsable', () => {
  it('rejects null and expired tokens, honours skew', () => {
    const now = 1_000_000;
    expect(isTokenUsable(null, now)).toBe(false);
    expect(isTokenUsable({ accessToken: 't', expiresAt: now - 1 }, now)).toBe(false);
    expect(isTokenUsable({ accessToken: 't', expiresAt: now + 30_000 }, now, 60_000)).toBe(false);
    expect(isTokenUsable({ accessToken: 't', expiresAt: now + 120_000 }, now, 60_000)).toBe(true);
  });
});

describe('tokenFromResponse', () => {
  it('converts expires_in seconds to an absolute expiry', () => {
    expect(tokenFromResponse({ access_token: 'abc', expires_in: 3600 }, 1_000)).toEqual({ accessToken: 'abc', expiresAt: 3_601_000 });
  });
});

describe('has-ever-connected hint', () => {
  it('is UID-scoped and removable without representing server authority', () => {
    const local = memoryStorage();
    const storage = { local, session: memoryStorage() };
    expect(readHasConnectedHint('one', storage)).toBe(false);
    writeHasConnectedHint('one', true, storage);
    expect(readHasConnectedHint('one', storage)).toBe(true);
    expect(readHasConnectedHint('two', storage)).toBe(false);
    writeHasConnectedHint('one', false, storage);
    expect(readHasConnectedHint('one', storage)).toBe(false);
  });

  it('is absent when no UID is supplied, preserving older connection factory calls', () => {
    const storage = { local: memoryStorage(), session: memoryStorage() };
    writeHasConnectedHint(undefined, true, storage);
    expect(readHasConnectedHint(undefined, storage)).toBe(false);
    expect(storage.local.length).toBe(0);
  });
});
