import { describe, it, expect } from 'vitest';
import { profileContentEqual } from './profileEquality';
import type { UserProfile } from '@/types/userProfile';

const base = (over: Partial<UserProfile> = {}): UserProfile => ({
  instrument: 'piano',
  displayName: 'Nico',
  preferredKeys: { 'All of Me': 'g' },
  groups: ['band1', 'band2'],
  lastUsedGroupId: 'band1',
  metronomeAutoStart: true,
  metronomeSettings: { 'All of Me': { bpm: 120 } },
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-07-08T16:50:19Z'),
  ...over,
});

describe('profileContentEqual', () => {
  it('same reference is equal', () => {
    const p = base();
    expect(profileContentEqual(p, p)).toBe(true);
  });

  it('null handling', () => {
    expect(profileContentEqual(null, null)).toBe(true);
    expect(profileContentEqual(base(), null)).toBe(false);
    expect(profileContentEqual(null, base())).toBe(false);
  });

  it('touch-only write (updatedAt bumped, content identical) is equal', () => {
    expect(
      profileContentEqual(base(), base({ updatedAt: new Date('2026-07-08T16:50:20Z') }))
    ).toBe(true);
  });

  it('real content change is not equal', () => {
    expect(profileContentEqual(base(), base({ instrument: 'bass' }))).toBe(false);
    expect(
      profileContentEqual(base(), base({ preferredKeys: { 'All of Me': 'c' } }))
    ).toBe(false);
    expect(
      profileContentEqual(base(), base({ metronomeSettings: { 'All of Me': { bpm: 121 } } }))
    ).toBe(false);
  });

  it('added and removed song-keyed entries are not equal', () => {
    expect(
      profileContentEqual(base(), base({ preferredKeys: { 'All of Me': 'g', Corcovado: 'd' } }))
    ).toBe(false);
    expect(profileContentEqual(base(), base({ preferredKeys: undefined }))).toBe(false);
  });

  it('key order inside maps does not matter', () => {
    const a = base({ preferredKeys: { A: 'c', B: 'd' } });
    const b = base({ preferredKeys: { B: 'd', A: 'c' } });
    expect(profileContentEqual(a, b)).toBe(true);
  });

  it('group order matters (arrays are positional)', () => {
    expect(profileContentEqual(base(), base({ groups: ['band2', 'band1'] }))).toBe(false);
  });
});
