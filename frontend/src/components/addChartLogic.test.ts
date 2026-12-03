import { describe, it, expect } from 'vitest';
import { validatePdfFile } from './addChartLogic';

describe('validatePdfFile', () => {
  const pdf = (size: number, type = 'application/pdf') => ({ size, type, name: 'x.pdf' }) as File;
  it('accepts a small pdf', () => { expect(validatePdfFile(pdf(1000), 20_000)).toEqual({ ok: true }); });
  it('rejects the wrong type', () => { expect(validatePdfFile(pdf(10, 'image/png'), 20_000)).toEqual({ ok: false, reason: 'Choose a PDF file' }); });
  it('rejects over the cap', () => { expect(validatePdfFile(pdf(30_000), 20_000)).toEqual({ ok: false, reason: 'PDF must be 20 MB or smaller' }); });
});
