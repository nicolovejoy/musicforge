import { describe, it, expect } from 'vitest';
import type { HeldBook } from '@/utils/removeBookLogic';
import {
  OUTLINE_WAIT_MS, addHoldLine, canAddFile, handOffNow, ownTitle, readAction, readHoldLine, uploadFailureLine, validatePdfFile,
} from './addChartLogic';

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
  it('is off for a file refused at the read (the same bytes as a held PDF)', () => {
    expect(canAddFile({ ...base, refused: true })).toBe(false);
    expect(canAddFile({ ...base, refused: false })).toBe(true);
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

const BOOK: HeldBook = { id: 'abc', title: 'Country Book', sha256: 'a'.repeat(64), songCount: 246, lineCount: 0 };
const OLDER = { kind: 'olderBook', book: BOOK } as const;
const LOOKS = { kind: 'looksLike', book: BOOK } as const;
const SAME = { kind: 'sameBytes', title: 'Country Book' } as const;

describe('readAction', () => {
  it('refuses the same bytes, even for a file that holds many songs', () => {
    expect(readAction({ hold: SAME, manySongs: false, busy: false })).toBe('refuse');
    expect(readAction({ hold: SAME, manySongs: true, busy: false })).toBe('refuse');
  });
  it('hands a held title or a near match to the import list, where the remove flow lives', () => {
    expect(readAction({ hold: OLDER, manySongs: false, busy: false })).toBe('handOff');
    expect(readAction({ hold: LOOKS, manySongs: false, busy: false })).toBe('handOff');
  });
  it('hands a PDF with many songs over with no hold, and a plain file stays', () => {
    expect(readAction({ hold: null, manySongs: true, busy: false })).toBe('handOff');
    expect(readAction({ hold: null, manySongs: false, busy: false })).toBe('proceed');
  });
  it('lets an upload that is running finish: nothing is decided while busy', () => {
    expect(readAction({ hold: SAME, manySongs: false, busy: true })).toBe('proceed');
    expect(readAction({ hold: OLDER, manySongs: true, busy: true })).toBe('proceed');
    expect(readAction({ hold: null, manySongs: true, busy: true })).toBe('proceed');
  });
});

describe('readHoldLine', () => {
  it('is the same-bytes sentence for that hold only', () => {
    expect(readHoldLine(SAME)).toBe('You already have this exact file, as Country Book.');
    expect(readHoldLine(OLDER)).toBeNull();
    expect(readHoldLine(LOOKS)).toBeNull();
    expect(readHoldLine(null)).toBeNull();
  });
});

describe('addHoldLine', () => {
  it('refuses the same bytes and a held title, each with its sentence', () => {
    expect(addHoldLine(SAME)).toBe('You already have this exact file, as Country Book.');
    expect(addHoldLine(OLDER)).toBe(
      'You have a PDF called Country Book with 246 songs. Give this one another title, or remove that PDF first.',
    );
  });
  it('does not check a typed near match, or no hold', () => {
    expect(addHoldLine(LOOKS)).toBeNull();
    expect(addHoldLine(null)).toBeNull();
  });
});

describe('ownTitle', () => {
  it('is the read\'s title, else the file name\'s', () => {
    expect(ownTitle('St. Louis Blues', 'St Louis Blues - G.pdf')).toBe('St. Louis Blues');
    expect(ownTitle(undefined, 'Blue_Bossa.pdf')).toBe('Blue Bossa');
    expect(ownTitle('  ', 'Blue_Bossa.pdf')).toBe('Blue Bossa');
  });
});

describe('uploadFailureLine', () => {
  it('names the held PDF for a DuplicateBytesError, as it came or after crossing mutate', () => {
    const e = Object.assign(new Error('x'), { name: 'DuplicateBytesError', title: 'Country Book' });
    expect(uploadFailureLine(e, 'Typed')).toBe('You already have this exact file, as Country Book.');
    expect(uploadFailureLine(Object.assign(new Error('x'), { name: 'DuplicateBytesError' }), 'Typed')).toBe(
      'You already have this exact file, as this PDF.',
    );
  });
  it('names the labels for a DuplicateTitleError, the typed title when it names none', () => {
    expect(uploadFailureLine(Object.assign(new Error('x'), { name: 'DuplicateTitleError', title: 'Wave' }), 'Typed')).toBe(
      'You already have Wave with this key and written for. Change one of them.',
    );
    expect(uploadFailureLine(Object.assign(new Error('x'), { name: 'DuplicateTitleError' }), ' Typed ')).toBe(
      'You already have Typed with this key and written for. Change one of them.',
    );
  });
  it('is the connection line for anything else', () => {
    expect(uploadFailureLine(new Error('offline'), 'Typed')).toBe('Upload failed. Check your connection and try again.');
    expect(uploadFailureLine('nope', 'Typed')).toBe('Upload failed. Check your connection and try again.');
  });
});
