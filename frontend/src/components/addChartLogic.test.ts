import { describe, it, expect } from 'vitest';
import { OUTLINE_WAIT_MS, canAddFile, handOffNow, validatePdfFile } from './addChartLogic';

describe('validatePdfFile', () => {
  const pdf = (size: number, type = 'application/pdf') => ({ size, type, name: 'x.pdf' }) as File;
  it('accepts a small pdf', () => { expect(validatePdfFile(pdf(1000), 20_000)).toEqual({ ok: true }); });
  it('rejects the wrong type', () => { expect(validatePdfFile(pdf(10, 'image/png'), 20_000)).toEqual({ ok: false, reason: 'Choose a PDF file' }); });
  it('rejects over the cap', () => { expect(validatePdfFile(pdf(30_000), 20_000)).toEqual({ ok: false, reason: 'PDF must be 20 MB or smaller' }); });
});

describe('OUTLINE_WAIT_MS', () => {
  it('is five seconds', () => { expect(OUTLINE_WAIT_MS).toBe(5000); });
});

describe('canAddFile', () => {
  const base = { hasFile: true, title: 'Wave', busy: false, read: 'settled' as const };
  it('needs a file, a title, no upload running, and the read settled or waited out', () => {
    expect(canAddFile(base)).toBe(true);
    expect(canAddFile({ ...base, read: 'waited' })).toBe(true);
    expect(canAddFile({ ...base, read: 'pending' })).toBe(false);
    expect(canAddFile({ ...base, hasFile: false })).toBe(false);
    expect(canAddFile({ ...base, title: '   ' })).toBe(false);
    expect(canAddFile({ ...base, busy: true })).toBe(false);
  });
});

describe('handOffNow', () => {
  it('hands a PDF with many songs over when no upload is running', () => {
    expect(handOffNow({ manySongs: true, busy: false })).toBe(true);
  });
  it('waits while an upload runs, and never hands over a PDF of one song', () => {
    expect(handOffNow({ manySongs: true, busy: true })).toBe(false);
    expect(handOffNow({ manySongs: false, busy: false })).toBe(false);
  });
});
