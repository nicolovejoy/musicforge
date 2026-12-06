import { describe, it, expect } from 'vitest';
import { formatKey, type SongSummary, type WrittenFor } from '@/types/catalog';
import { draftFromRow } from './pdfDetailsLogic';
import { pdfKeyLabel, pdfKeyInSentence, pdfKeyOnThePage, viewedKeyText } from './pdfKeyLogic';

// A PDF's key is stored in concert (`default_key`, API form) beside what it is written for (`written_for`).
const pdf = (default_key: string, written_for?: WrittenFor) =>
  ({ title: 'Wave', default_key, written_for, format: 'pdf-upload', pdf_file_id: 'a', song_id: 'drv:a' }) as SongSummary;
const score = (default_key: string) => ({ title: 'Wave', default_key, format: 'standard', song_id: 'h1' }) as SongSummary;

describe('pdfKeyOnThePage', () => {
  it('is the stored key for a PDF written for concert, or with nothing said', () => {
    expect(pdfKeyOnThePage(pdf('gm', 'C'))).toBe('gm');
    expect(pdfKeyOnThePage(pdf('ef'))).toBe('ef');
  });
  it('writes a concert key back up for a B♭ or E♭ part, as printed', () => {
    expect(pdfKeyOnThePage(pdf('gm', 'Bb'))).toBe('am');
    expect(pdfKeyOnThePage(pdf('f', 'Bb'))).toBe('g');
    expect(pdfKeyOnThePage(pdf('ef', 'Eb'))).toBe('c');
  });
  it('leaves a bass clef PDF in concert', () => {
    expect(pdfKeyOnThePage(pdf('bf', 'bass'))).toBe('bf');
  });
  it('is null with no key', () => {
    expect(pdfKeyOnThePage(pdf('', 'Bb'))).toBeNull();
  });
  it('spells a sharp-side page key as Edit details\' key field does (flats: the 24 choices)', () => {
    const cases: [string, WrittenFor, string][] = [
      ['fs', 'Bb', 'af'], // concert F♯ major, B♭ part: G♯ on the page, offered as A♭
      ['b', 'Bb', 'df'], // concert B major, B♭ part: C♯, offered as D♭
      ['a', 'Eb', 'gf'], // concert A major, E♭ part: F♯, offered as G♭
    ];
    for (const [concert, writtenFor, page] of cases) {
      expect(pdfKeyOnThePage(pdf(concert, writtenFor))).toBe(page);
      // The label and the Edit details field agree.
      expect(pdfKeyOnThePage(pdf(concert, writtenFor))).toBe(draftFromRow(pdf(concert, writtenFor)).pageKey);
    }
    expect(pdfKeyLabel(pdf('fs', 'Bb'), formatKey)).toBe('A♭ · B♭ part');
  });
});

describe('pdfKeyLabel', () => {
  it('joins the key on the page and what the PDF is written for, in the format given', () => {
    expect(pdfKeyLabel(pdf('gm', 'Bb'), formatKey)).toBe('Am · B♭ part');
    expect(pdfKeyLabel(pdf('gm', 'C'), formatKey)).toBe('Gm');
  });
  it('is the written-for label alone with no key, null with neither', () => {
    expect(pdfKeyLabel(pdf('', 'bass'), formatKey)).toBe('Bass clef');
    expect(pdfKeyLabel(pdf(''), formatKey)).toBeNull();
  });
});

describe('pdfKeyInSentence', () => {
  it('names the key on the page, the part in brackets when not concert', () => {
    expect(pdfKeyInSentence(pdf('gm', 'Bb'))).toBe('Am (B♭ part)');
    expect(pdfKeyInSentence(pdf('gm'))).toBe('Gm');
  });
  it('is null with no key', () => {
    expect(pdfKeyInSentence(pdf('', 'Bb'))).toBeNull();
  });
});

describe('viewedKeyText (History, Home recents)', () => {
  it('a PDF row shows the key on its page and its part, whatever key the view recorded', () => {
    expect(viewedKeyText('gm', pdf('gm', 'Bb'))).toBe('Am · B♭ part');
    expect(viewedKeyText('', pdf('gm', 'Bb'))).toBe('Am · B♭ part');
    expect(viewedKeyText('gm', pdf('', 'C'))).toBe('');
  });
  it('a score, or a row no longer found, shows the recorded concert key as before', () => {
    expect(viewedKeyText('ef', score('c'))).toBe('E♭');
    expect(viewedKeyText('ef', undefined)).toBe('E♭');
  });
});
