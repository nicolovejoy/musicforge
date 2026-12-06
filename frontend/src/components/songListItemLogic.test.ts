import { describe, it, expect } from 'vitest';
import { storedChartToSummary } from '@/storage/catalogMergeLogic';
import type { StoredChart } from '@/storage/driveTypes';
import type { Instrument, WrittenFor } from '@/types/catalog';
import { displayKeyWithMode, keyWithMode, pdfRowKeyLabel } from './songListItemLogic';

const PIANO: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };
const TRUMPET: Instrument = { id: 'trumpet', label: 'Trumpet', transposition: 'Bb', clef: 'treble' };

function pdfRow(defaultKey?: string, writtenFor?: WrittenFor) {
  const chart: StoredChart = {
    id: 'f1', title: 'Scan', format: 'pdf-upload', createdAt: 'c', updatedAt: 'u',
    ...(defaultKey !== undefined ? { defaultKey } : {}),
    ...(writtenFor ? { writtenFor } : {}),
  };
  return storedChartToSummary(chart, 'u1');
}

describe('displayKeyWithMode', () => {
  it('writes the concert key in the reader\'s pitch with its mode', () => {
    expect(displayKeyWithMode('ef', PIANO)).toBe('E♭ Major');
    expect(displayKeyWithMode('f', TRUMPET)).toBe('G Major');
    expect(displayKeyWithMode('gm', PIANO)).toBe('G Minor');
  });
});

describe('keyWithMode', () => {
  it('writes a key as it is, with its mode', () => {
    expect(keyWithMode('ef')).toBe('E♭ Major');
    expect(keyWithMode('am')).toBe('A Minor');
  });
});

describe('pdfRowKeyLabel', () => {
  it('is null with no key and no written-for', () => {
    expect(pdfRowKeyLabel(pdfRow())).toBeNull();
    expect(pdfRowKeyLabel(pdfRow(''))).toBeNull();
  });
  it('shows the key alone when it is concert or unset', () => {
    expect(pdfRowKeyLabel(pdfRow('ef'))).toBe('E♭ Major');
    expect(pdfRowKeyLabel(pdfRow('gm'))).toBe('G Minor');
    expect(pdfRowKeyLabel(pdfRow('c', 'C'))).toBe('C Major');
  });
  it('shows the key on the page, then what the PDF is written for (ruled 2026-12-05)', () => {
    // Stored concert F, written for B♭: the page says G.
    expect(pdfRowKeyLabel(pdfRow('f', 'Bb'))).toBe('G Major · B♭ part');
    expect(pdfRowKeyLabel(pdfRow('gm', 'Bb'))).toBe('A Minor · B♭ part');
    expect(pdfRowKeyLabel(pdfRow('ef', 'Eb'))).toBe('C Major · E♭ part');
  });
  it('shows the written-for label alone when there is no key', () => {
    expect(pdfRowKeyLabel(pdfRow('', 'bass'))).toBe('Bass clef');
  });
});
