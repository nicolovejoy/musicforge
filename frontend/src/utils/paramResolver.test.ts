import { describe, it, expect } from 'vitest';
import { resolveLyricsLanguage } from './paramResolver';

describe('resolveLyricsLanguage', () => {
  it('returns explicit param when provided', () => {
    expect(resolveLyricsLanguage({ explicit: 'french' })).toBe('french');
  });

  it('returns setlist item language when no explicit param', () => {
    expect(resolveLyricsLanguage({ setlistItem: 'portuguese' })).toBe('portuguese');
  });

  it('returns user preference when no explicit or setlist', () => {
    expect(resolveLyricsLanguage({ userPref: 'french' })).toBe('french');
  });

  it('returns undefined when nothing is set (backend decides)', () => {
    expect(resolveLyricsLanguage({})).toBeUndefined();
  });

  it('explicit overrides user preference', () => {
    expect(resolveLyricsLanguage({ explicit: 'french', userPref: 'portuguese' })).toBe('french');
  });

  it('explicit overrides setlist item', () => {
    expect(resolveLyricsLanguage({ explicit: 'english', setlistItem: 'french' })).toBe('english');
  });

  it('setlist item overrides user preference', () => {
    expect(resolveLyricsLanguage({ setlistItem: 'english', userPref: 'french' })).toBe('english');
  });

  it('ignores undefined values in priority chain', () => {
    expect(resolveLyricsLanguage({ explicit: undefined, setlistItem: undefined, userPref: 'french' })).toBe('french');
  });
});
