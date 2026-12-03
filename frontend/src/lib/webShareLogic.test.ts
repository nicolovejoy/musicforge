// Task 3 (pre-freeze B-builds, docs/archive.md Gap 1): Web Share
// Level 2 for the PDF viewer's download button. `navigator.share({files})`
// was verified present with `canShare({files:[pdf]})` -> true in Chrome 151
// against prod, but neither API exists on every browser, and `canShare` can
// itself throw (some implementations reject unsupported MIME types instead
// of just returning false). All of that lives here, pure, so PDFViewer just
// asks a yes/no question and never touches `navigator` error handling
// directly.
import { describe, it, expect, vi } from 'vitest';
import { canSharePdfFile, buildPdfShareFile, isUserCancelledShare, type ShareCapableNavigator } from './webShareLogic';

function pdfFile(): File {
  return new File([new Blob(['%PDF-1.4'])], 'Chart.pdf', { type: 'application/pdf' });
}

describe('canSharePdfFile', () => {
  it('is true when share and canShare exist and canShare says yes', () => {
    const nav: ShareCapableNavigator = {
      share: vi.fn(),
      canShare: vi.fn().mockReturnValue(true),
    };
    expect(canSharePdfFile(nav, pdfFile())).toBe(true);
  });

  it('is false when navigator.share does not exist', () => {
    const nav: ShareCapableNavigator = {
      canShare: vi.fn().mockReturnValue(true),
    };
    expect(canSharePdfFile(nav, pdfFile())).toBe(false);
  });

  it('is false when navigator.canShare does not exist', () => {
    const nav: ShareCapableNavigator = {
      share: vi.fn(),
    };
    expect(canSharePdfFile(nav, pdfFile())).toBe(false);
  });

  it('is false when canShare returns false', () => {
    const nav: ShareCapableNavigator = {
      share: vi.fn(),
      canShare: vi.fn().mockReturnValue(false),
    };
    expect(canSharePdfFile(nav, pdfFile())).toBe(false);
  });

  it('is false, not throwing, when canShare itself throws', () => {
    const nav: ShareCapableNavigator = {
      share: vi.fn(),
      canShare: vi.fn().mockImplementation(() => {
        throw new Error('unsupported');
      }),
    };
    expect(() => canSharePdfFile(nav, pdfFile())).not.toThrow();
    expect(canSharePdfFile(nav, pdfFile())).toBe(false);
  });

  it('neither share nor canShare present (plain desktop browser) -> false', () => {
    expect(canSharePdfFile({}, pdfFile())).toBe(false);
  });

  // MUTATION GUARD: swap the `&&` gate for `||`, or drop the `canShare(...)`
  // call and just return `true` once both functions exist, and this still
  // passes every case above (both functions exist here too) but goes green
  // on real browsers that declare the API without actually being able to
  // share a PDF. Pin that canShare is genuinely CALLED with the file.
  it('calls canShare with exactly {files: [file]}', () => {
    const canShare = vi.fn().mockReturnValue(true);
    const nav: ShareCapableNavigator = { share: vi.fn(), canShare };
    const file = pdfFile();
    canSharePdfFile(nav, file);
    expect(canShare).toHaveBeenCalledWith({ files: [file] });
  });
});

describe('buildPdfShareFile', () => {
  it('builds a File with the given filename and application/pdf type', () => {
    const blob = new Blob(['%PDF-1.4']);
    const file = buildPdfShareFile(blob, 'Autumn Leaves.pdf');
    expect(file.name).toBe('Autumn Leaves.pdf');
    expect(file.type).toBe('application/pdf');
  });
});

describe('isUserCancelledShare', () => {
  it('AbortError (dismissing the share sheet) is a user cancel', () => {
    const err = new DOMException('The user aborted a request.', 'AbortError');
    expect(isUserCancelledShare(err)).toBe(true);
  });

  it('NotAllowedError is NOT a user cancel (falls back to download — iOS Safari can throw this when transient activation expires mid-fetch, not just on real cancel)', () => {
    const err = new DOMException('Not allowed', 'NotAllowedError');
    expect(isUserCancelledShare(err)).toBe(false);
  });

  it('any other error name is NOT a user cancel (falls back to download)', () => {
    const err = new DOMException('boom', 'DataError');
    expect(isUserCancelledShare(err)).toBe(false);
  });

  it('a plain non-error value is not a user cancel', () => {
    expect(isUserCancelledShare('nope')).toBe(false);
    expect(isUserCancelledShare(null)).toBe(false);
    expect(isUserCancelledShare(undefined)).toBe(false);
  });
});
