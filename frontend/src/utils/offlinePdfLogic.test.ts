import { describe, expect, it } from 'vitest';
import type { PdfHead } from '@/storage/scoreMirrorLogic';
import {
  CONNECT_STORAGE_TEXT,
  hasPdfLine,
  keptFileIds,
  keptPdfTitleOf,
  keptSizeBytes,
  keptSizeShown,
  pdfRowOfflineState,
  pdfRowRef,
  pdfRowSaved,
  pdfSaveTargets,
  samePdfHeads,
  uploadedPdfOpenFailureText,
} from './offlinePdfLogic';

const NOT_SAVED = 'This PDF is not saved on this device. Open it again when you are online.';
const CONNECT = 'Connect your storage to open this chart.';
const STATUSES = ['error', 'disconnected', 'unconfigured', 'connecting', 'connected'] as const;

describe('uploadedPdfOpenFailureText (call 13 as amended)', () => {
  it('the connect text is the old sentence, unchanged', () => expect(CONNECT_STORAGE_TEXT).toBe(CONNECT));
  it.each(STATUSES)('no store, offline, status %s: not saved', (status) => {
    expect(uploadedPdfOpenFailureText({ cause: 'noStore' }, { status, online: false })).toBe(NOT_SAVED);
  });
  it.each(STATUSES)('no store, online, status %s: connect your storage', (status) => {
    expect(uploadedPdfOpenFailureText({ cause: 'noStore' }, { status, online: true })).toBe(CONNECT);
  });
  it.each([true, false])('a network failure with a store, online %s: not saved', (online) => {
    expect(uploadedPdfOpenFailureText({ cause: 'drive', kind: 'network' }, { status: 'connected', online })).toBe(NOT_SAVED);
  });
  it.each(['unauthorized', 'quota', 'invalid', 'unknown', 'not_found'] as const)('Drive error %s keeps its own message', (kind) => {
    expect(uploadedPdfOpenFailureText({ cause: 'drive', kind }, { status: 'connected', online: true })).toBeNull();
  });
});

describe('pdfRowOfflineState', () => {
  const pdf = { format: 'pdf-upload', pdf_file_id: 'f1' } as const;
  it('notSaved only for an uploaded PDF with no kept copy while on the kept listing', () => {
    expect(pdfRowOfflineState(pdf, new Set(), 'kept')).toBe('notSaved');
    expect(pdfRowOfflineState(pdf, new Set(['f1']), 'kept')).toBe('opens');
    expect(pdfRowOfflineState(pdf, new Set(), 'drive')).toBe('opens');
    expect(pdfRowOfflineState(pdf, new Set(), 'none')).toBe('opens');
  });
  it('opens until the device\'s PDFs have been read (kept is null), whatever the source', () => {
    expect(pdfRowOfflineState(pdf, null, 'kept')).toBe('opens');
    expect(pdfRowOfflineState(pdf, null, 'drive')).toBe('opens');
    expect(pdfRowOfflineState(pdf, null, 'none')).toBe('opens');
  });
  it('a song of a PDF with many songs follows the PDF file', () => {
    expect(pdfRowOfflineState({ format: 'pdf-upload', pdf_file_id: 'book' }, new Set(['book']), 'kept')).toBe('opens');
  });
  it('a score is never notSaved', () => {
    for (const format of ['standard', 'custom', 'barstock'] as const) {
      expect(pdfRowOfflineState({ format, pdf_file_id: undefined }, new Set(), 'kept')).toBe('opens');
    }
  });
  it('a kept copy of another version still opens (it shows as last saved)', () => {
    expect(pdfRowOfflineState(pdf, keptFileIds([{ fileId: 'f1' }]), 'kept')).toBe('opens');
  });
});

const MB = 1024 * 1024;
const head = (fileId: string, over: Partial<PdfHead> = {}): PdfHead => ({ fileId, bytes: 1, lastUsedAt: 1, ...over });

describe('pdfRowRef', () => {
  it('names the file, and the version when the row has one', () => {
    expect(pdfRowRef({ pdf_file_id: 'f1', chart_sha256: 'h1' })).toEqual({ fileId: 'f1', version: 'h1' });
    expect(pdfRowRef({ pdf_file_id: 'f1' })).toEqual({ fileId: 'f1' });
  });
  it('is null for a row with no file id', () => {
    expect(pdfRowRef({})).toBeNull();
    expect(pdfRowRef({ pdf_file_id: null })).toBeNull();
    expect(pdfRowRef({ pdf_file_id: '' })).toBeNull();
  });
});

describe('pdfRowSaved', () => {
  it('needs a head of the file that was saved (has pinnedAt)', () => {
    expect(pdfRowSaved({ fileId: 'f1' }, [head('f1', { pinnedAt: 5 })])).toBe(true);
    expect(pdfRowSaved({ fileId: 'f1' }, [head('f1')])).toBe(false);
    expect(pdfRowSaved({ fileId: 'f1' }, [head('f2', { pinnedAt: 5 })])).toBe(false);
    expect(pdfRowSaved({ fileId: 'f1' }, [])).toBe(false);
  });
  it('a row that names a version needs that version; a row with none takes any saved copy', () => {
    const saved = [head('f1', { pinnedAt: 5, version: 'old' })];
    expect(pdfRowSaved({ fileId: 'f1', version: 'new' }, saved)).toBe(false);
    expect(pdfRowSaved({ fileId: 'f1', version: 'old' }, saved)).toBe(true);
    expect(pdfRowSaved({ fileId: 'f1' }, saved)).toBe(true);
  });
});

describe('pdfSaveTargets', () => {
  it('groups the songs of one collection into one target, in first-seen order', () => {
    const rows = [
      { fileId: 'a', title: 'one' },
      { fileId: 'coll', title: 'two' },
      { fileId: 'coll', title: 'three' },
      { fileId: 'b', title: 'four' },
    ];
    expect(pdfSaveTargets(rows)).toEqual([
      { fileId: 'a', rows: [rows[0]] },
      { fileId: 'coll', rows: [rows[1], rows[2]] },
      { fileId: 'b', rows: [rows[3]] },
    ]);
  });
  it('is empty for no rows', () => expect(pdfSaveTargets([])).toEqual([]));
});

describe('keptSizeBytes', () => {
  it('counts a collection once however many of its songs are rows, plus a single PDF', () => {
    const rows = [{ fileId: 'coll' }, { fileId: 'coll' }, { fileId: 'solo' }];
    const heads = [head('coll', { pinnedAt: 1, bytes: 10 * MB }), head('solo', { pinnedAt: 1, bytes: 2 * MB })];
    expect(keptSizeBytes(rows, heads)).toBe(12 * MB);
  });
  it('an unsaved head counts nothing, nor does a file no row names', () => {
    const rows = [{ fileId: 'coll' }];
    expect(keptSizeBytes(rows, [head('coll', { bytes: 10 * MB })])).toBe(0);
    expect(keptSizeBytes(rows, [head('other', { pinnedAt: 1, bytes: 10 * MB })])).toBe(0);
  });
});

describe('keptPdfTitleOf', () => {
  it('is the collection\'s title for a song of a PDF with many songs, else the song\'s', () => {
    expect(keptPdfTitleOf({ title: 'Second Song', collection_title: 'Gig Book' })).toBe('Gig Book');
    expect(keptPdfTitleOf({ title: 'Solo' })).toBe('Solo');
  });
});

describe('hasPdfLine', () => {
  it('is true only when an expected entry names a PDF', () => {
    expect(hasPdfLine([])).toBe(false);
    expect(hasPdfLine([{}, {}])).toBe(false);
    expect(hasPdfLine([{}, { pdf: { fileId: 'f1' } }])).toBe(true);
  });
});

describe('samePdfHeads', () => {
  const head: PdfHead = { fileId: 'f1', version: 'v', bytes: 3, lastUsedAt: 1, pinnedAt: 2, title: 'T' };
  it('is true for the same list read twice', () => {
    expect(samePdfHeads([head], [{ ...head }])).toBe(true);
    expect(samePdfHeads([], [])).toBe(true);
  });
  it('is false when any field, the order or the length differs', () => {
    for (const change of [{ fileId: 'f2' }, { version: 'w' }, { bytes: 4 }, { lastUsedAt: 9 }, { pinnedAt: undefined }, { title: 'U' }]) {
      expect(samePdfHeads([head], [{ ...head, ...change }])).toBe(false);
    }
    const other = { ...head, fileId: 'f2' };
    expect(samePdfHeads([head, other], [other, head])).toBe(false);
    expect(samePdfHeads([head], [head, other])).toBe(false);
  });
});

describe('keptSizeShown', () => {
  it('shows the size line on a saved or partly saved setlist that keeps some bytes', () => {
    expect(keptSizeShown('saved', 2 * MB)).toBe(true);
    expect(keptSizeShown('partial', 1)).toBe(true);
  });
  it('hides it when nothing is kept, so it never reads "about 0 KB"', () => {
    expect(keptSizeShown('saved', 0)).toBe(false);
    expect(keptSizeShown('partial', 0)).toBe(false);
  });
  it('hides it in every other state', () => {
    expect(keptSizeShown('idle', 2 * MB)).toBe(false);
    expect(keptSizeShown('caching', 2 * MB)).toBe(false);
  });
});
