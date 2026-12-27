import { describe, it, expect } from 'vitest';
import { keyChangeCapsuleLabel, KEY_CHANGE_CAPSULE_MS, keyChangeCapsuleRemainingMs, chartOpenCapsuleLabel, CHART_OPEN_CAPSULE_MS } from './keyChangeCapsuleLogic';

const C = { transposition: 'C' } as const;
const Bb = { transposition: 'Bb' } as const;
const Eb = { transposition: 'Eb' } as const;

describe('keyChangeCapsuleLabel (#389)', () => {
  it('concert instrument: one key, no parenthetical', () => {
    expect(keyChangeCapsuleLabel('g', C)).toBe('Changing key to G');
    expect(keyChangeCapsuleLabel('ef', C)).toBe('Changing key to E♭');
  });

  it('Bb instrument: written key first, concert in parentheses', () => {
    expect(keyChangeCapsuleLabel('g', Bb)).toBe('Changing key to A (concert G)');
  });

  it('Eb instrument, minor: suffix kept on both', () => {
    // Concert D minor is written B minor for an E♭ horn (#351).
    expect(keyChangeCapsuleLabel('dm', Eb)).toBe('Changing key to Bm (concert Dm)');
  });

  it('flat spelling wraps: concert B♭ on an E♭ horn is written G', () => {
    expect(keyChangeCapsuleLabel('bf', Eb)).toBe('Changing key to G (concert B♭)');
  });

  it('empty key: empty label, caller shows nothing', () => {
    expect(keyChangeCapsuleLabel('', Bb)).toBe('');
  });

  it('shows for at least one second', () => {
    expect(KEY_CHANGE_CAPSULE_MS).toBe(1000);
  });
});

describe('keyChangeCapsuleRemainingMs', () => {
  it('settled at once: the whole floor is left', () => {
    expect(keyChangeCapsuleRemainingMs(5000, 5000)).toBe(1000);
  });

  it('settled after 300 ms: 700 ms left', () => {
    expect(keyChangeCapsuleRemainingMs(5000, 5300)).toBe(700);
  });

  it('settled exactly at the floor: nothing left', () => {
    expect(keyChangeCapsuleRemainingMs(5000, 6000)).toBe(0);
  });

  it('settled after 8000 ms: nothing left, never negative', () => {
    expect(keyChangeCapsuleRemainingMs(5000, 13000)).toBe(0);
  });

  it('a clock that went backwards: never more than the floor', () => {
    expect(keyChangeCapsuleRemainingMs(5000, 4000)).toBe(1000);
  });

  it('a custom floor of 2000, settled after 500 ms: 1500 ms left', () => {
    expect(keyChangeCapsuleRemainingMs(5000, 5500, 2000)).toBe(1500);
  });
});

const PIANO = { transposition: 'C', label: 'Piano' } as const;
const TRUMPET = { transposition: 'Bb', label: 'Trumpet' } as const;
const ALTO = { transposition: 'Eb', label: 'Alto Sax' } as const;

describe('chartOpenCapsuleLabel (#452)', () => {
  it('C instrument: the concert key alone', () => {
    expect(chartOpenCapsuleLabel('f', PIANO)).toBe('Concert F');
    expect(chartOpenCapsuleLabel('ef', PIANO)).toBe('Concert E♭');
  });

  it('Bb instrument: concert first, then the written key for the instrument', () => {
    // The case that surfaced the issue: Browse lists F, the trumpet chart opens in G.
    expect(chartOpenCapsuleLabel('f', TRUMPET)).toBe('Concert F — G for trumpet');
  });

  it('Eb instrument, minor key, multi-word label lowercased', () => {
    expect(chartOpenCapsuleLabel('dm', ALTO)).toBe('Concert Dm — Bm for alto sax');
  });

  it('an override is just the effective key: whatever concert key is passed is announced', () => {
    expect(chartOpenCapsuleLabel('bf', TRUMPET)).toBe('Concert B♭ — C for trumpet');
  });

  it('empty key: empty label, caller shows nothing', () => {
    expect(chartOpenCapsuleLabel('', TRUMPET)).toBe('');
  });

  it('shows for two seconds', () => {
    expect(CHART_OPEN_CAPSULE_MS).toBe(2000);
  });
});
