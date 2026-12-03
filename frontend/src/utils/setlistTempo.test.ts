import { describe, it, expect } from 'vitest';
import { tempoBadge } from './setlistTempo';
import type { SetlistItem } from '@/types/setlist';

function item(overrides: Partial<SetlistItem> = {}): SetlistItem {
  return {
    id: 'i1',
    songTitle: 'Test Song',
    position: 0,
    notes: null,
    ...overrides,
  };
}

function withTempo(tempoBpm: number): SetlistItem {
  return item({
    rendition: { title: 'Test Song', concertKey: 'c', octaveOffset: 0, tempoBpm },
  });
}

describe('tempoBadge', () => {
  it('returns null when no override and no catalog tempo', () => {
    expect(tempoBadge(item(), null)).toBeNull();
    expect(tempoBadge(item(), undefined)).toBeNull();
  });

  it('shows catalog default (grey) when no override', () => {
    expect(tempoBadge(item(), 120)).toEqual({ bpm: 120, state: 'default', hasOverride: false });
  });

  it('override equal to catalog reads as default', () => {
    expect(tempoBadge(withTempo(120), 120)).toEqual({ bpm: 120, state: 'default', hasOverride: true });
  });

  it('override below catalog reads slower', () => {
    expect(tempoBadge(withTempo(100), 120)).toEqual({ bpm: 100, state: 'slower', hasOverride: true });
  });

  it('override above catalog reads faster', () => {
    expect(tempoBadge(withTempo(140), 120)).toEqual({ bpm: 140, state: 'faster', hasOverride: true });
  });

  it('override with no catalog tempo shows the number, state default', () => {
    expect(tempoBadge(withTempo(90), null)).toEqual({ bpm: 90, state: 'default', hasOverride: true });
  });

  it('reads legacy params.tempoBpm string overrides', () => {
    const legacy = item({ params: { tempoBpm: '95' } });
    expect(tempoBadge(legacy, 120)).toEqual({ bpm: 95, state: 'slower', hasOverride: true });
  });
});
