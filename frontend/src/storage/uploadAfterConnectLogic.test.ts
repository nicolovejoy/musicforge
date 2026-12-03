import { describe, expect, it } from 'vitest';
import {
  nextUploadStep,
  pdfDropAction,
  uploadAfterConnectFromCallback,
  uploadIntentLive,
  uploadPdfOffered,
  uploadReturnPath,
} from './uploadAfterConnectLogic';

const S = ['connected', 'connecting', 'disconnected', 'error', 'unconfigured'] as const;

describe('nextUploadStep (#1019)', () => {
  it('no intent does nothing; any intent opens the dialog once Drive reads connected', () => {
    for (const s of S) expect(nextUploadStep(null, s)).toEqual({ intent: null, act: null });
    for (const i of ['tapped', 'returned', 'connecting'] as const) {
      expect(nextUploadStep(i, 'connected')).toEqual({ intent: null, act: 'open-dialog' });
    }
  });

  it('a tap waits for a running probe, connects when Drive is not connected, and gives up on a build without Drive', () => {
    expect(nextUploadStep('tapped', 'connecting')).toEqual({ intent: 'tapped', act: null });
    expect(nextUploadStep('tapped', 'disconnected')).toEqual({ intent: null, act: 'connect' });
    expect(nextUploadStep('tapped', 'error')).toEqual({ intent: null, act: 'connect' });
    expect(nextUploadStep('tapped', 'unconfigured')).toEqual({ intent: null, act: null });
  });

  it('back from Google, it waits through the unprobed status and the probe, and never connects again', () => {
    expect(nextUploadStep('returned', 'disconnected')).toEqual({ intent: 'returned', act: null });
    expect(nextUploadStep('returned', 'connecting')).toEqual({ intent: 'connecting', act: null });
    expect(nextUploadStep('connecting', 'connecting')).toEqual({ intent: 'connecting', act: null });
    for (const s of ['disconnected', 'error', 'unconfigured'] as const) {
      expect(nextUploadStep('connecting', s)).toEqual({ intent: null, act: null });
    }
    expect(nextUploadStep('returned', 'error')).toEqual({ intent: null, act: null });
    expect(nextUploadStep('returned', 'unconfigured')).toEqual({ intent: null, act: null });
  });
});

describe('the upload intent in the return path (#1019)', () => {
  it('rides the return path, keeping the query and hash', () => {
    expect(uploadReturnPath({ pathname: '/', search: '', hash: '' })).toBe('/?afterConnect=upload-pdf');
    expect(uploadReturnPath({ pathname: '/', search: '?a=1&afterConnect=old', hash: '#h' })).toBe('/?a=1&afterConnect=upload-pdf#h');
  });

  it('counts only with drive=connected', () => {
    expect(uploadAfterConnectFromCallback(new URLSearchParams('drive=connected&afterConnect=upload-pdf'))).toBe(true);
    expect(uploadAfterConnectFromCallback(new URLSearchParams('drive=error&afterConnect=upload-pdf'))).toBe(false);
    expect(uploadAfterConnectFromCallback(new URLSearchParams('afterConnect=upload-pdf'))).toBe(false);
    expect(uploadAfterConnectFromCallback(new URLSearchParams('drive=connected'))).toBe(false);
  });

  it('is offered unless the build has no Drive', () => {
    expect(S.filter(uploadPdfOffered)).toEqual(['connected', 'connecting', 'disconnected', 'error']);
  });
});

describe('uploadIntentLive (#1019)', () => {
  it('is live on any page with the menu bar, no chart open or loading', () => {
    expect(uploadIntentLive({ chartOpen: false, chartLoading: false, editorOpen: false })).toBe(true);
    expect(uploadIntentLive({ chartOpen: true, chartLoading: false, editorOpen: false })).toBe(false);
    expect(uploadIntentLive({ chartOpen: false, chartLoading: true, editorOpen: false })).toBe(false);
    expect(uploadIntentLive({ chartOpen: false, chartLoading: false, editorOpen: true })).toBe(false);
  });
});

describe('pdfDropAction (chart import Phase 2)', () => {
  const at = (status: (typeof S)[number], live = true, dialogOpen = false) => pdfDropAction({ live, status, dialogOpen });

  it('takes a drop with the menu bar up, Drive connected and no dialog open', () => {
    expect(at('connected')).toBe('accept');
  });

  it('ignores a drop over a chart or the editor, under a dialog, or while Drive is probing or absent', () => {
    expect(at('connected', false)).toBe('ignore');
    expect(at('connected', true, true)).toBe('ignore');
    expect(at('connecting')).toBe('ignore');
    expect(at('unconfigured')).toBe('ignore');
    expect(at('disconnected', false)).toBe('ignore');
    expect(at('error', true, true)).toBe('ignore');
  });

  it('asks for Drive when it is not connected or in error', () => {
    expect(at('disconnected')).toBe('needs-drive');
    expect(at('error')).toBe('needs-drive');
  });
});
