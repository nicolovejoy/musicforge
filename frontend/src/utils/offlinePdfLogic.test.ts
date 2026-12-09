import { describe, expect, it } from 'vitest';
import {
  CONNECT_STORAGE_TEXT,
  keptFileIds,
  pdfRowOfflineState,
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
