import { describe, expect, it } from 'vitest';
import { getInstrumentById, isWrittenFor } from '@/types/catalog';
import {
  PAGE_KEY_CHOICES,
  WRITTEN_FOR_VALUES,
  concertKeyOfPageKey,
  detailsFromDraft,
  savedDetailsKey,
  draftFromRow,
  pageKeyChoice,
  pageKeyOfConcertKey,
  rowShowsSavedDetails,
  withSavedDetails,
  writtenForDefault,
  writtenForParts,
} from './pdfDetailsLogic';

const instrument = (id: string) => getInstrumentById(id) ?? null;

describe('writtenForParts', () => {
  it('maps each value to a transposition and clef', () => {
    expect(writtenForParts('C')).toEqual({ transposition: 'C', clef: 'treble' });
    expect(writtenForParts(undefined)).toEqual({ transposition: 'C', clef: 'treble' });
    expect(writtenForParts(null)).toEqual({ transposition: 'C', clef: 'treble' });
    expect(writtenForParts('Bb')).toEqual({ transposition: 'Bb', clef: 'treble' });
    expect(writtenForParts('Eb')).toEqual({ transposition: 'Eb', clef: 'treble' });
    expect(writtenForParts('bass')).toEqual({ transposition: 'C', clef: 'bass' });
  });
});

describe('isWrittenFor', () => {
  it('accepts the four values only', () => {
    for (const v of WRITTEN_FOR_VALUES) expect(isWrittenFor(v)).toBe(true);
    expect(isWrittenFor('F')).toBe(false);
    expect(isWrittenFor('')).toBe(false);
    expect(isWrittenFor(2)).toBe(false);
  });
});

describe('writtenForDefault', () => {
  it('follows the instrument', () => {
    expect(writtenForDefault(instrument('trumpet'))).toBe('Bb');
    expect(writtenForDefault(instrument('alto-sax'))).toBe('Eb');
    expect(writtenForDefault(instrument('bass'))).toBe('bass');
    expect(writtenForDefault(instrument('trombone'))).toBe('bass');
    expect(writtenForDefault(instrument('piano'))).toBe('C');
    expect(writtenForDefault(null)).toBe('C');
  });
});

describe('PAGE_KEY_CHOICES', () => {
  it('holds the 24 keys in order', () => {
    expect(PAGE_KEY_CHOICES).toEqual([
      'c', 'df', 'd', 'ef', 'e', 'f', 'gf', 'g', 'af', 'a', 'bf', 'b',
      'cm', 'csm', 'dm', 'efm', 'em', 'fm', 'fsm', 'gm', 'gsm', 'am', 'bfm', 'bm',
    ]);
    expect(new Set(PAGE_KEY_CHOICES).size).toBe(24);
  });
});

describe('pageKeyChoice', () => {
  it('respells to the choice that names the key', () => {
    const cases: Array<[string, string]> = [
      ['cs', 'df'], ['fs', 'gf'], ['gs', 'af'], ['ds', 'ef'], ['as', 'bf'],
      ['dfm', 'csm'], ['gfm', 'fsm'], ['afm', 'gsm'], ['dsm', 'efm'], ['asm', 'bfm'],
      ['Eb', 'ef'], ['ef', 'ef'], ['', ''],
    ];
    for (const [input, want] of cases) expect(pageKeyChoice(input)).toBe(want);
  });
});

describe('concert and page keys', () => {
  it('reads a concert key off the page', () => {
    expect(concertKeyOfPageKey('g', 'Bb')).toBe('f');
    expect(concertKeyOfPageKey('c', 'Eb')).toBe('ef');
    expect(concertKeyOfPageKey('em', 'Bb')).toBe('dm');
    expect(concertKeyOfPageKey('d', 'bass')).toBe('d');
    expect(concertKeyOfPageKey('d', 'C')).toBe('d');
    expect(concertKeyOfPageKey('', 'Bb')).toBe('');
  });

  it('writes a concert key as the page shows it', () => {
    expect(pageKeyOfConcertKey('f', 'Bb')).toBe('g');
    expect(pageKeyOfConcertKey('ef', 'Eb')).toBe('c');
    expect(pageKeyOfConcertKey('e', 'Bb')).toBe('gf');
    expect(pageKeyOfConcertKey('', 'Bb')).toBe('');
  });

  it('round-trips every choice for every written-for value', () => {
    for (const w of WRITTEN_FOR_VALUES) {
      for (const k of PAGE_KEY_CHOICES) {
        expect(pageKeyOfConcertKey(concertKeyOfPageKey(k, w), w)).toBe(k);
      }
    }
  });
});

describe('draftFromRow and detailsFromDraft', () => {
  it('builds a draft with the key as the page shows it', () => {
    expect(draftFromRow({ title: 'Wave', composer: null, default_key: 'f', written_for: 'Bb' })).toEqual({
      title: 'Wave', composer: '', writtenFor: 'Bb', pageKey: 'g',
    });
  });

  it('defaults to concert with no key', () => {
    expect(draftFromRow({ title: 'Wave', composer: 'Jobim', default_key: '' })).toEqual({
      title: 'Wave', composer: 'Jobim', writtenFor: 'C', pageKey: '',
    });
  });

  it('saves trimmed text and the key as concert', () => {
    const out = detailsFromDraft({ title: ' Wave ', composer: '  ', writtenFor: 'Bb', pageKey: 'g' });
    expect(out).toEqual({ title: 'Wave', writtenFor: 'Bb', key: 'f' });
    expect('composer' in out).toBe(false);
  });

  it('leaves the key out when none is set, and keeps a composer', () => {
    const out = detailsFromDraft({ title: 'Wave', composer: ' Jobim ', writtenFor: 'C', pageKey: '' });
    expect(out).toEqual({ title: 'Wave', composer: 'Jobim', writtenFor: 'C' });
    expect('key' in out).toBe(false);
  });
});

describe('withSavedDetails and rowShowsSavedDetails', () => {
  const row = { title: 'Wave', default_key: 'f', song_id: 'drv:f1' };
  const saved = { title: 'Wave 2', composer: 'Jobim', key: 'g', writtenFor: 'Bb' as const };

  it('lays the saved details over a row that has not caught up, keeping its other fields', () => {
    expect(withSavedDetails(row, saved)).toEqual({
      title: 'Wave 2', composer: 'Jobim', default_key: 'g', written_for: 'Bb', song_id: 'drv:f1',
    });
  });

  it('returns the row itself with nothing saved, or once the row shows what was saved', () => {
    expect(withSavedDetails(row, undefined)).toBe(row);
    const caughtUp = { title: 'Wave 2', composer: 'Jobim', default_key: 'g', written_for: 'Bb' as const };
    expect(rowShowsSavedDetails(caughtUp, saved)).toBe(true);
    expect(withSavedDetails(caughtUp, saved)).toBe(caughtUp);
  });

  it('reads an absent composer, key or written for as the saved empty ones', () => {
    const plain = { title: 'Wave', default_key: '' };
    expect(rowShowsSavedDetails(plain, { title: 'Wave', writtenFor: 'C' })).toBe(true);
    expect(rowShowsSavedDetails(plain, { title: 'Wave', writtenFor: 'Eb' })).toBe(false);
    expect(withSavedDetails({ ...row, composer: 'Jobim' }, { title: 'Wave', writtenFor: 'C' }))
      .toMatchObject({ composer: null, default_key: '', written_for: 'C' });
  });
});

describe('savedDetailsKey', () => {
  it('a song of a PDF with many songs is keyed by its entry, so two songs on one page do not share a key', () => {
    const one = { song_id: 'drv:abc#p5-5', collection_id: 'abc', collection_entry_id: 'e1' };
    expect(savedDetailsKey(one)).toBe('abc/e1');
    expect(savedDetailsKey({ ...one, collection_entry_id: 'e2' })).toBe('abc/e2');
  });
  it('any other row by its song id', () => {
    expect(savedDetailsKey({ song_id: 'drv:f1' })).toBe('drv:f1');
    expect(savedDetailsKey({})).toBe('');
  });
});
