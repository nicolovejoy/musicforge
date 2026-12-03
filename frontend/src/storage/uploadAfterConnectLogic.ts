// Upload a PDF without Google Drive connected (#1019, Phase 4, decision 12).
//
// Tapping Upload a PDF with Drive not connected starts the connect, and the upload dialog opens once Drive reads
// connected. The intent rides Google's return URL (`?afterConnect=upload-pdf`), not sessionStorage: it then exists
// only on the page Google returns to, so a Back from Google's page cannot leave a flag that fires on some later
// connect. One tap never makes a second trip to Google: after a return, any status but 'connected' drops the intent.
import type { ConnectionStatus } from './driveConnectionLogic';

export const UPLOAD_AFTER_CONNECT_PARAM = 'afterConnect';
export const UPLOAD_AFTER_CONNECT_VALUE = 'upload-pdf';

/** Where Google sends the person back after a connect Upload a PDF started: this page, with the intent in its query
 *  (replacing any earlier afterConnect), search and hash kept. */
export function uploadReturnPath(location: { pathname: string; search: string; hash: string }): string {
  const params = new URLSearchParams(location.search);
  params.set(UPLOAD_AFTER_CONNECT_PARAM, UPLOAD_AFTER_CONNECT_VALUE);
  return `${location.pathname}?${params.toString()}${location.hash}`;
}

/** The callback landed with drive=connected and the intent. */
export function uploadAfterConnectFromCallback(params: URLSearchParams): boolean {
  return params.get('drive') === 'connected'
    && params.get(UPLOAD_AFTER_CONNECT_PARAM) === UPLOAD_AFTER_CONNECT_VALUE;
}

/** 'tapped': tapped while Drive's probe ran. 'returned': back from Google with Drive connected, this page's probe not
 *  seen yet (the status starts 'disconnected', and StorageProvider resets to it before probing). 'connecting': a probe
 *  is under way after a return, or a connect finished in this page. */
export type UploadIntent = 'tapped' | 'returned' | 'connecting' | null;

export interface UploadStep { intent: UploadIntent; act: 'open-dialog' | 'connect' | null }

export function nextUploadStep(intent: UploadIntent, status: ConnectionStatus): UploadStep {
  if (intent === null) return { intent: null, act: null };
  if (status === 'connected') return { intent: null, act: 'open-dialog' };
  if (intent === 'tapped') {
    if (status === 'connecting') return { intent: 'tapped', act: null };
    if (status === 'disconnected' || status === 'error') return { intent: null, act: 'connect' };
    return { intent: null, act: null };
  }
  if (intent === 'returned') {
    if (status === 'disconnected') return { intent: 'returned', act: null };
    if (status === 'connecting') return { intent: 'connecting', act: null };
    return { intent: null, act: null };
  }
  // 'connecting'
  if (status === 'connecting') return { intent: 'connecting', act: null };
  return { intent: null, act: null };
}

/** Upload a PDF shows unless this build has no Drive OAuth client. */
export function uploadPdfOffered(status: ConnectionStatus): boolean {
  return status !== 'unconfigured';
}

/** The intent may still act: the menu bar is up (not the SongForge editor), no chart is open and none is on its way. */
export function uploadIntentLive(x: { chartOpen: boolean; chartLoading: boolean; editorOpen: boolean }): boolean {
  return !x.chartOpen && !x.chartLoading && !x.editorOpen;
}

/** What a file drop on the page does (chart import Phase 2, Decision 14): taken while the menu bar is up and no dialog
 *  is open, with Drive connected; with Drive not connected or in error, a line says to connect it first; else nothing
 *  (Drive still probing, or a build without Drive). */
export type PdfDropAction = 'accept' | 'needs-drive' | 'ignore';

export function pdfDropAction(x: { live: boolean; status: ConnectionStatus; dialogOpen: boolean }): PdfDropAction {
  if (!x.live || x.dialogOpen) return 'ignore';
  if (x.status === 'connected') return 'accept';
  if (x.status === 'disconnected' || x.status === 'error') return 'needs-drive';
  return 'ignore';
}
