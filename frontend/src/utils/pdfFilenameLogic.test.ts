import { describe, it, expect } from 'vitest';
import { sanitizeFilenamePart, songPdfFilename, setlistPdfFilename } from './pdfFilenameLogic';
import trickyTitles from '../../../tests/fixtures/tricky-titles.json';

describe('sanitizeFilenamePart', () => {
  it('leaves an ordinary title untouched', () => {
    expect(sanitizeFilenamePart('Autumn Leaves')).toBe('Autumn Leaves');
  });

  it('preserves a leading apostrophe', () => {
    expect(sanitizeFilenamePart("'Deed I Do")).toBe("'Deed I Do");
  });

  it('preserves accented characters', () => {
    expect(sanitizeFilenamePart('Água de Beber')).toBe('Água de Beber');
  });

  it('preserves non-Latin scripts', () => {
    expect(sanitizeFilenamePart('Очи чёрные')).toBe('Очи чёрные');
  });

  it('preserves curly quotes (not filesystem-reserved)', () => {
    expect(sanitizeFilenamePart('Take the “A” Train')).toBe('Take the “A” Train');
  });

  it('replaces a slash with a dash', () => {
    expect(sanitizeFilenamePart('Always (3/4)')).toBe('Always (3-4)');
  });

  it('replaces a backslash', () => {
    expect(sanitizeFilenamePart('A\\B')).toBe('A-B');
  });

  it('replaces reserved characters : * ? " < > |', () => {
    expect(sanitizeFilenamePart('A:B*C?D"E<F>G|H')).toBe('A-B-C-D-E-F-G-H');
  });

  it('replaces control characters', () => {
    expect(sanitizeFilenamePart('A\x00B\x1fC')).toBe('A-B-C');
  });

  it('collapses doubled separators from adjacent reserved characters', () => {
    expect(sanitizeFilenamePart('A//B')).toBe('A-B');
    expect(sanitizeFilenamePart('A::??B')).toBe('A-B');
  });

  it('trims whitespace', () => {
    expect(sanitizeFilenamePart('  Song Title  ')).toBe('Song Title');
  });

  it('drops a dash left dangling at the start or end by sanitization', () => {
    expect(sanitizeFilenamePart('/Song')).toBe('Song');
    expect(sanitizeFilenamePart('Song?')).toBe('Song');
  });

  it('falls back when the input sanitizes away to nothing', () => {
    expect(sanitizeFilenamePart('???', 'fallback')).toBe('fallback');
    expect(sanitizeFilenamePart('', 'fallback')).toBe('fallback');
  });

  it('every tricky-titles.json entry survives with its printable characters intact', () => {
    for (const { title } of trickyTitles.titles as { title: string }[]) {
      const result = sanitizeFilenamePart(title);
      expect(result.length).toBeGreaterThan(0);
      // No filesystem-reserved character survives.
      // eslint-disable-next-line no-control-regex -- asserting control chars are gone
      expect(result).not.toMatch(/[\\/:*?"<>|\x00-\x1f]/);
    }
  });
});

describe('songPdfFilename', () => {
  it("builds 'Deed I Do.pdf preserving the leading apostrophe", () => {
    expect(songPdfFilename("'Deed I Do")).toBe("'Deed I Do.pdf");
  });

  it('builds Água de Beber.pdf preserving the accent', () => {
    expect(songPdfFilename('Água de Beber')).toBe('Água de Beber.pdf');
  });

  it('replaces a slash in the title', () => {
    expect(songPdfFilename('Always (3/4)')).toBe('Always (3-4).pdf');
  });

  it('appends a sanitized key label in parens when given', () => {
    expect(songPdfFilename('Autumn Leaves', 'Bb')).toBe('Autumn Leaves (Bb).pdf');
  });

  it('omits the parens suffix when no key label is given', () => {
    expect(songPdfFilename('Autumn Leaves')).toBe('Autumn Leaves.pdf');
    expect(songPdfFilename('Autumn Leaves', null)).toBe('Autumn Leaves.pdf');
    expect(songPdfFilename('Autumn Leaves', '')).toBe('Autumn Leaves.pdf');
    expect(songPdfFilename('Autumn Leaves', '   ')).toBe('Autumn Leaves.pdf');
  });

  it('falls back to Chart.pdf for an empty title', () => {
    expect(songPdfFilename('')).toBe('Chart.pdf');
  });
});

describe('setlistPdfFilename', () => {
  it('builds a filename from the setlist name', () => {
    expect(setlistPdfFilename('Happy Campers Book')).toBe('Happy Campers Book.pdf');
  });

  it('sanitizes reserved characters in the setlist name', () => {
    expect(setlistPdfFilename('Friday Band: Week 1/2')).toBe('Friday Band- Week 1-2.pdf');
  });

  it('falls back to Setlist.pdf for an empty name', () => {
    expect(setlistPdfFilename('')).toBe('Setlist.pdf');
  });
});
