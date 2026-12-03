import { useCallback, useEffect, useRef, useState } from 'react';
import type { ConnectionStatus } from '@/storage/driveConnectionLogic';
import {
  nextUploadStep,
  uploadPdfOffered,
  uploadReturnPath,
  type UploadIntent,
  type UploadStep,
} from '@/storage/uploadAfterConnectLogic';

/**
 * Upload a PDF in the menu bar, on every page (#1019 Phase 5; Phase 4, decision 12): connected opens the dialog; otherwise the tap connects Google
 * Drive first, with the intent riding the OAuth return URL, and the dialog opens once Drive reads connected. The
 * steps live in `nextUploadStep`; this hook runs them against Drive's status.
 */
export function useUploadPdf(input: {
  status: ConnectionStatus;
  connect: (returnTo?: string) => Promise<void>;
  /** The menu bar is up with no chart open or on its way. Not live drops a pending intent, never pauses it: nothing
   *  opens by itself over a chart (#977). */
  live: boolean;
  /** useDriveOAuthResult().pendingUploadAfterConnect */
  returnedFromConnect: boolean;
  /** useDriveOAuthResult().consumeUploadAfterConnect */
  consumeReturn: () => void;
  /** App's openAddChart */
  openDialog: () => void;
}): {
  /** Absent only when uploadPdfOffered(status) is false. */
  onUploadPdf: (() => void) | undefined;
  /** Drive is not connected: the button's title says it connects first. */
  needsDrive: boolean;
  /** The last connect this hook started failed before reaching Google. A new tap clears it. */
  connectFailed: boolean;
  /** Hide the failed-connect line until the next failure. */
  dismissConnectFailed: () => void;
} {
  const { status, connect, live, returnedFromConnect, consumeReturn, openDialog } = input;
  const [intent, setIntent] = useState<UploadIntent>(null);
  const [connectFailed, setConnectFailed] = useState(false);
  // A connect this hook started and has not heard back from: a second tap meanwhile starts nothing.
  const starting = useRef(false);

  const startConnect = useCallback(() => {
    if (starting.current) return;
    starting.current = true;
    setConnectFailed(false);
    // In production the page is leaving for Google when this settles. The 'connecting' intent set here serves the
    // e2e seam only, where connect() flips Drive to connected with no redirect; a page restored from the
    // back-forward cache drops it (the pageshow effect below).
    connect(uploadReturnPath(window.location)).then(
      () => { starting.current = false; setIntent('connecting'); },
      () => { starting.current = false; setConnectFailed(true); },
    );
  }, [connect]);

  const run = useCallback((step: UploadStep) => {
    setIntent(step.intent);
    if (step.act === 'open-dialog') openDialog();
    else if (step.act === 'connect') startConnect();
  }, [openDialog, startConnect]);

  // Back from Google's page in Safari can restore this page as it left, with the intent set and the status stuck at
  // 'connecting': the old page keeps no intent.
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      starting.current = false;
      setIntent(null);
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  useEffect(() => {
    if (!live) {
      if (returnedFromConnect) consumeReturn();
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the step follows Drive's status and the route, external stores with no event of their own to hook (as SongRoute's catalog resolve)
      if (intent !== null) setIntent(null);
      return;
    }
    const current: UploadIntent = intent ?? (returnedFromConnect ? 'returned' : null);
    if (current === null) return;
    if (intent === null) consumeReturn();
    run(nextUploadStep(current, status));
  }, [intent, live, returnedFromConnect, status, consumeReturn, run]);

  const onUploadPdf = useCallback(() => {
    setConnectFailed(false);
    run(nextUploadStep('tapped', status));
  }, [run, status]);

  const dismissConnectFailed = useCallback(() => setConnectFailed(false), []);

  return {
    onUploadPdf: uploadPdfOffered(status) ? onUploadPdf : undefined,
    // 'connecting' is the load probe as often as a connect: an account that has Drive must not read "connect first".
    needsDrive: status === 'disconnected' || status === 'error',
    connectFailed: connectFailed && status !== 'connected',
    dismissConnectFailed,
  };
}
