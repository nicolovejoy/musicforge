import { describe, expect, it } from 'vitest';
import { BundleFormatError } from '@/utils/bundle';
import { CONNECT_DRIVE_TO_IMPORT } from '@/utils/bundleCopy';
import { importDoneLine, importErrorKind, importFailedLine } from './importCrumbLogic';

describe('importErrorKind', () => {
  it('maps the three kinds', () => {
    expect(importErrorKind(new BundleFormatError('bad zip'))).toBe('format');
    expect(importErrorKind(new Error(CONNECT_DRIVE_TO_IMPORT))).toBe('no-drive');
    expect(importErrorKind(new Error('boom'))).toBe('error');
    expect(importErrorKind('nope')).toBe('error');
  });
});

describe('import console lines', () => {
  it('formats a release import with rounded seconds', () => {
    expect(importDoneLine({ release: 'bundle-2', added: 845, revised: 0, skipped: 3, ms: 312400 }))
      .toBe('[import] bundle-2: 845 added, 0 revised, 3 skipped in 312 s');
  });
  it('names a non-release bundle "bundle"', () => {
    expect(importDoneLine({ added: 1, revised: 2, skipped: 3, ms: 600 }))
      .toBe('[import] bundle: 1 added, 2 revised, 3 skipped in 1 s');
  });
  it('formats a failure with its message', () => {
    expect(importFailedLine(40100, new Error('Not a bundle'))).toBe('[import] failed after 40 s: Not a bundle');
    expect(importFailedLine(0, 'x')).toBe('[import] failed after 0 s: x');
  });
});
