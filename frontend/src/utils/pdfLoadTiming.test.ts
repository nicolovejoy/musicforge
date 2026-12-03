import { describe, it, expect, beforeEach } from 'vitest';
import {
  PDF_LOAD_TIMING_CAP,
  aliasPdfLoadTiming,
  beginPdfLoadTiming,
  notePdfDownloaded,
  pdfLoadOkEvent,
  pdfLoadTimingSize,
  resetPdfLoadTiming,
  takePdfLoadTiming,
  type PdfLoadTimingRecord,
} from './pdfLoadTiming';

const rec = (over: Partial<PdfLoadTimingRecord> = {}): PdfLoadTimingRecord => ({
  title: 'All of Me',
  source: 'tap',
  startedAt: 1000,
  generatedAt: 1400,
  cached: true,
  serverMs: 12,
  ...over,
});

beforeEach(() => resetPdfLoadTiming());

describe('pdfLoadOkEvent', () => {
  it('derives generate / download / render / total from the stage timestamps', () => {
    expect(pdfLoadOkEvent(rec({ downloadedAt: 2000 }), 2600)).toEqual({
      title: 'All of Me',
      source: 'tap',
      cached: true,
      serverMs: 12,
      generateMs: 400,
      downloadMs: 600,
      renderMs: 600,
      ms: 1600,
    });
  });

  it('browse path (no explicit download): downloadMs absent, renderMs runs from generatedAt', () => {
    const e = pdfLoadOkEvent(rec(), 3000);
    expect(e.downloadMs).toBeUndefined();
    expect(e.renderMs).toBe(1600);
    expect(e.ms).toBe(2000);
  });

  it('prefetch: completes at download, no renderMs', () => {
    const e = pdfLoadOkEvent(rec({ source: 'prefetch', downloadedAt: 2000 }), 2000, false);
    expect(e.renderMs).toBeUndefined();
    expect(e.downloadMs).toBe(600);
    expect(e.ms).toBe(1000);
  });

  it('carries the backend flags through and rounds every duration', () => {
    const e = pdfLoadOkEvent(rec({ cached: false, serverMs: 5123.6, generatedAt: 1400.4 }), 2600.9);
    expect(e.cached).toBe(false);
    expect(e.serverMs).toBe(5124);
    expect(e.generateMs).toBe(400);
    expect(e.ms).toBe(1601);
  });

  it('carries engravedHere only for a chart engraved on this device (Task 3.5)', () => {
    expect(pdfLoadOkEvent(rec({ engravedHere: true }), 2000).engravedHere).toBe(true);
    expect('engravedHere' in pdfLoadOkEvent(rec(), 2000)).toBe(false);
    expect('engravedHere' in pdfLoadOkEvent(rec({ engravedHere: false }), 2000)).toBe(false);
  });

  it('never reports a negative duration (clock skew / reordered stamps)', () => {
    const e = pdfLoadOkEvent(rec({ downloadedAt: 1300 }), 1200);
    expect(e.downloadMs).toBe(0);
    expect(e.renderMs).toBe(0);
    expect(e.ms).toBe(200);
  });
});

describe('registry', () => {
  it('take returns the record once and then nothing (once-per-open)', () => {
    beginPdfLoadTiming('https://s3/a.pdf', rec());
    expect(takePdfLoadTiming('https://s3/a.pdf')).toEqual(rec());
    expect(takePdfLoadTiming('https://s3/a.pdf')).toBeUndefined();
  });

  it('take with onlySource leaves a record of another source in place (prefetch vs tap on one URL)', () => {
    beginPdfLoadTiming('https://s3/same.pdf', rec({ source: 'tap' }));
    expect(takePdfLoadTiming('https://s3/same.pdf', 'prefetch')).toBeUndefined();
    expect(pdfLoadTimingSize()).toBe(1);
    expect(takePdfLoadTiming('https://s3/same.pdf', 'tap')?.source).toBe('tap');
    expect(pdfLoadTimingSize()).toBe(0);
  });

  it('notePdfDownloaded stamps the record and is a no-op for unknown keys', () => {
    beginPdfLoadTiming('k', rec());
    notePdfDownloaded('unknown', 5);
    notePdfDownloaded('k', 1900);
    expect(takePdfLoadTiming('k')?.downloadedAt).toBe(1900);
  });

  it('alias moves the record to the blob URL', () => {
    beginPdfLoadTiming('https://s3/a.pdf', rec());
    aliasPdfLoadTiming('https://s3/a.pdf', 'blob:1');
    expect(takePdfLoadTiming('https://s3/a.pdf')).toBeUndefined();
    expect(takePdfLoadTiming('blob:1')).toEqual(rec());
  });

  it('alias is a no-op when nothing was recorded, or the keys are equal', () => {
    aliasPdfLoadTiming('missing', 'blob:1');
    expect(pdfLoadTimingSize()).toBe(0);
    beginPdfLoadTiming('k', rec());
    aliasPdfLoadTiming('k', 'k');
    expect(takePdfLoadTiming('k')).toEqual(rec());
  });

  it('ignores empty keys', () => {
    beginPdfLoadTiming('', rec());
    beginPdfLoadTiming(undefined, rec());
    expect(pdfLoadTimingSize()).toBe(0);
  });

  it('evicts the oldest entries past the cap so abandoned opens cannot leak', () => {
    for (let i = 0; i < PDF_LOAD_TIMING_CAP + 5; i++) {
      beginPdfLoadTiming(`k${i}`, rec({ startedAt: i }));
    }
    expect(pdfLoadTimingSize()).toBe(PDF_LOAD_TIMING_CAP);
    expect(takePdfLoadTiming('k0')).toBeUndefined();
    expect(takePdfLoadTiming('k4')).toBeUndefined();
    expect(takePdfLoadTiming('k5')?.startedAt).toBe(5);
  });

  it('re-recording the same key counts as newest, not as its original slot', () => {
    beginPdfLoadTiming('first', rec({ startedAt: 1 }));
    for (let i = 0; i < PDF_LOAD_TIMING_CAP - 1; i++) {
      beginPdfLoadTiming(`k${i}`, rec());
    }
    beginPdfLoadTiming('first', rec({ startedAt: 2 })); // now newest
    beginPdfLoadTiming('one-more', rec()); // evicts k0, not 'first'
    expect(takePdfLoadTiming('first')?.startedAt).toBe(2);
    expect(takePdfLoadTiming('k0')).toBeUndefined();
  });
});
