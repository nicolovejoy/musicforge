import { describe, it, expect } from 'vitest';
import {
  formatKey,
  getInstrumentById,
  isBarstockSong,
  normalizeAvailableOptions,
  INSTRUMENTS,
  type SongSummary,
} from './catalog';

describe('formatKey', () => {
  it('formats natural keys', () => {
    expect(formatKey('c')).toBe('C');
    expect(formatKey('d')).toBe('D');
    expect(formatKey('e')).toBe('E');
    expect(formatKey('f')).toBe('F');
    expect(formatKey('g')).toBe('G');
    expect(formatKey('a')).toBe('A');
    expect(formatKey('b')).toBe('B');
  });

  it('formats sharp keys', () => {
    expect(formatKey('cs')).toBe('C♯');
    expect(formatKey('fs')).toBe('F♯');
  });

  it('formats flat keys', () => {
    expect(formatKey('ef')).toBe('E♭');
    expect(formatKey('bf')).toBe('B♭');
    expect(formatKey('af')).toBe('A♭');
    expect(formatKey('df')).toBe('D♭');
    expect(formatKey('gf')).toBe('G♭');
  });

  it('handles uppercase input', () => {
    expect(formatKey('C')).toBe('C');
    expect(formatKey('EF')).toBe('E♭');
  });

  it('normalizes catalog flat notation (xb -> xf) before lookup', () => {
    expect(formatKey('ab')).toBe('A♭');
    expect(formatKey('bb')).toBe('B♭');
    expect(formatKey('eb')).toBe('E♭');
    expect(formatKey('db')).toBe('D♭');
    expect(formatKey('gb')).toBe('G♭');
  });

  it('normalizes catalog sharp notation (x# -> xs) before lookup', () => {
    expect(formatKey('c#')).toBe('C♯');
    expect(formatKey('f#')).toBe('F♯');
    expect(formatKey('g#')).toBe('G♯');
  });

  it('returns uppercase for unknown keys', () => {
    expect(formatKey('xyz')).toBe('XYZ');
  });
});

describe('getInstrumentById', () => {
  it('finds piano', () => {
    const instrument = getInstrumentById('piano');
    expect(instrument?.label).toBe('Piano');
    expect(instrument?.transposition).toBe('C');
    expect(instrument?.clef).toBe('treble');
  });

  it('finds trumpet (Bb instrument)', () => {
    const instrument = getInstrumentById('trumpet');
    expect(instrument?.label).toBe('Trumpet');
    expect(instrument?.transposition).toBe('Bb');
  });

  it('finds alto sax (Eb instrument)', () => {
    const instrument = getInstrumentById('alto-sax');
    expect(instrument?.label).toBe('Alto Sax');
    expect(instrument?.transposition).toBe('Eb');
  });

  it('finds bass (bass clef)', () => {
    const instrument = getInstrumentById('bass');
    expect(instrument?.clef).toBe('bass');
  });

  it('returns undefined for unknown instrument', () => {
    expect(getInstrumentById('unknown')).toBeUndefined();
  });

  it('returns undefined for empty string', () => {
    expect(getInstrumentById('')).toBeUndefined();
  });
});

describe('isBarstockSong', () => {
  it('returns true for barstock song with chart_content', () => {
    const song: SongSummary = {
      title: 'Test Song',
      default_key: 'ef',
      format: 'barstock',
      chart_content: 'Title: Test Song\nKey: Eb\n[Verse]\n| Eb | Ab |',
    };
    expect(isBarstockSong(song)).toBe(true);
  });

  it('returns false for standard song', () => {
    const song: SongSummary = {
      title: 'Standard Song',
      default_key: 'c',
      format: 'standard',
    };
    expect(isBarstockSong(song)).toBe(false);
  });

  it('returns false for barstock song with empty chart_content', () => {
    // Simulates a barstock song that hasn't been backfilled yet
    const song = {
      title: 'Old Song',
      default_key: 'bf',
      format: 'barstock',
      chart_content: '',
    } as SongSummary;
    expect(isBarstockSong(song)).toBe(false);
  });

  it('returns false when format is undefined', () => {
    const song: SongSummary = {
      title: 'Unknown Format',
      default_key: 'c',
    };
    expect(isBarstockSong(song)).toBe(false);
  });

  it('narrows type to BarstockSongSummary', () => {
    const song: SongSummary = {
      title: 'Test',
      default_key: 'ef',
      format: 'barstock',
      chart_content: 'Title: Test\nKey: Eb',
    };
    if (isBarstockSong(song)) {
      // TypeScript should allow accessing chart_content as string (not undefined)
      const content: string = song.chart_content;
      expect(content).toContain('Key: Eb');
    }
  });
});

describe('INSTRUMENTS constant', () => {
  it('contains expected number of instruments', () => {
    expect(INSTRUMENTS.length).toBe(10);
  });

  it('has unique ids', () => {
    const ids = INSTRUMENTS.map(i => i.id);
    const uniqueIds = new Set(ids);
    expect(uniqueIds.size).toBe(ids.length);
  });

  it('all instruments have required fields', () => {
    for (const instrument of INSTRUMENTS) {
      expect(instrument.id).toBeTruthy();
      expect(instrument.label).toBeTruthy();
      expect(['C', 'Bb', 'Eb']).toContain(instrument.transposition);
      expect(['treble', 'bass']).toContain(instrument.clef);
    }
  });
});

describe('normalizeAvailableOptions', () => {
  it('returns null for null/undefined', () => {
    expect(normalizeAvailableOptions(null)).toBeNull();
    expect(normalizeAvailableOptions(undefined)).toBeNull();
  });

  it('fills missing toggles with empty array', () => {
    const result = normalizeAvailableOptions({ choices: { singerGender: ['male', 'female'] } });
    expect(result).toEqual({
      toggles: [],
      choices: { singerGender: ['male', 'female'] },
    });
  });

  it('fills missing choices with empty object', () => {
    const result = normalizeAvailableOptions({ toggles: ['hideLyrics'] });
    expect(result).toEqual({
      toggles: ['hideLyrics'],
      choices: {},
    });
  });

  it('passes through fully-populated input', () => {
    const input = {
      toggles: ['hideLyrics'],
      choices: { alternateChords: ['hlrb', 'billevans'] },
    };
    expect(normalizeAvailableOptions(input)).toEqual(input);
  });

  it('fills both when both missing (empty Customizer)', () => {
    expect(normalizeAvailableOptions({})).toEqual({ toggles: [], choices: {} });
  });
});
