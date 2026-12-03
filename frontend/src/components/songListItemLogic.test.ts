import { describe, it, expect } from 'vitest';
import { storedChartToSummary } from '@/storage/catalogMergeLogic';
import type { StoredChart } from '@/storage/driveTypes';
import type { Instrument, WrittenFor } from '@/types/catalog';
import { displayKeyWithMode, pdfRowKeyLabel } from './songListItemLogic';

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

describe('pdfRowKeyLabel', () => {
  it('is null with no key and no written-for', () => {
    expect(pdfRowKeyLabel(pdfRow(), PIANO)).toBeNull();
    expect(pdfRowKeyLabel(pdfRow(''), PIANO)).toBeNull();
  });
  it('shows the key alone when it is concert or unset', () => {
    expect(pdfRowKeyLabel(pdfRow('ef'), PIANO)).toBe('E♭ Major');
    expect(pdfRowKeyLabel(pdfRow('gm'), PIANO)).toBe('G Minor');
    expect(pdfRowKeyLabel(pdfRow('c', 'C'), PIANO)).toBe('C Major');
  });
  it('adds what the PDF is written for, after the key in the reader\'s pitch', () => {
    expect(pdfRowKeyLabel(pdfRow('f', 'Bb'), TRUMPET)).toBe('G Major · B♭ part');
    expect(pdfRowKeyLabel(pdfRow('f', 'Bb'), PIANO)).toBe('F Major · B♭ part');
  });
  it('shows the written-for label alone when there is no key', () => {
    expect(pdfRowKeyLabel(pdfRow('', 'bass'), PIANO)).toBe('Bass clef');
  });
});
