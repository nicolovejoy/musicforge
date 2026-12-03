import { describe, it, expect } from 'vitest';
import {
  deriveFollowerNames,
  chartHasLyrics,
  chordNamesShown,
} from './barstockViewerLogic';

describe('chordNamesShown (#1074)', () => {
  it('the stored choice with no tap', () => {
    expect(chordNamesShown('numerals', null, 'sng|Sunny', true)).toBe('numerals');
    expect(chordNamesShown('letters', null, 'sng|Sunny', true)).toBe('letters');
  });

  it('a tap on this song wins over the stored choice until it is stored', () => {
    expect(chordNamesShown('letters', { songKey: 'sng|Sunny', choice: 'numerals' }, 'sng|Sunny', true)).toBe('numerals');
  });

  it('a tap on another song never carries over', () => {
    expect(chordNamesShown('letters', { songKey: 'sng|Sunny', choice: 'numerals' }, 'sng2|Lush Life', true)).toBe('letters');
  });

  it('a chart with no usable key is letters, whatever is stored or tapped', () => {
    expect(chordNamesShown('numerals', { songKey: 'k', choice: 'numerals' }, 'k', false)).toBe('letters');
  });
});
import type { GrooveSyncSession, Participant } from '@/services/grooveSyncService';
import type { ParsedChart, ChartSection } from '@/types/songwriter';

describe('deriveFollowerNames', () => {
  const session = (leaderId: string, participants: Record<string, Pick<Participant, 'name'>>): GrooveSyncSession =>
    ({ leaderId, participants } as unknown as GrooveSyncSession);

  it('returns an empty array for a null session', () => {
    expect(deriveFollowerNames(null)).toEqual([]);
  });

  it('excludes the leader and returns the remaining names', () => {
    const out = deriveFollowerNames(session('leader-uid', {
      'leader-uid': { name: 'Eric' },
      'f1': { name: 'Nico' },
      'f2': { name: 'Sam' },
    }));
    expect(out).toEqual(['Nico', 'Sam']);
  });

  it('returns empty when the leader is the only participant', () => {
    expect(deriveFollowerNames(session('leader-uid', { 'leader-uid': { name: 'Eric' } }))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// chartHasLyrics (#267 P3 lead-in — gates the "Lyrics only" toggle)
// ---------------------------------------------------------------------------

describe('chartHasLyrics', () => {
  const chart = (sections: ChartSection[]): ParsedChart =>
    ({ title: '', author: '', key: 'C', tempo: null, timeSignature: '4/4', sections } as ParsedChart);

  it('is false for a chart with no sections', () => {
    expect(chartHasLyrics(chart([]))).toBe(false);
  });

  it('is false for a chart with only bars lines (instrumental)', () => {
    const sections: ChartSection[] = [
      { name: 'A', lines: [{ type: 'bars', content: '| C | G |', chords: ['C', 'G'] }] },
    ];
    expect(chartHasLyrics(chart(sections))).toBe(false);
  });

  it('is true when a lyrics line has real text', () => {
    const sections: ChartSection[] = [
      { name: 'A', lines: [
        { type: 'bars', content: '| C | G |', chords: ['C', 'G'] },
        { type: 'lyrics', content: '^Hello ^there' },
      ] },
    ];
    expect(chartHasLyrics(chart(sections))).toBe(true);
  });

  it('is false when the only lyrics line is caret-only placeholder', () => {
    const sections: ChartSection[] = [
      { name: 'A', lines: [
        { type: 'bars', content: '| C | G |', chords: ['C', 'G'] },
        { type: 'lyrics', content: '^ ^ ^' },
      ] },
    ];
    expect(chartHasLyrics(chart(sections))).toBe(false);
  });

  it('checks inheritedChords sections via their `lines` (content), not `inheritedChords`', () => {
    const sections: ChartSection[] = [
      {
        name: 'A (repeat)',
        inheritedChords: [{ type: 'bars', content: '| C | G |', chords: ['C', 'G'] }],
        lines: [{ type: 'lyrics', content: '^Second verse' }],
      },
    ];
    expect(chartHasLyrics(chart(sections))).toBe(true);
  });
});
