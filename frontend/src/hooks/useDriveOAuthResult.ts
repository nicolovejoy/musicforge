import { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { UPLOAD_AFTER_CONNECT_PARAM, uploadAfterConnectFromCallback } from '@/storage/uploadAfterConnectLogic';

/** The message shown after Google redirects back with a failed consent flow. */
export const DRIVE_OAUTH_ERROR_MESSAGE =
  'Google Drive connection was cancelled or could not be completed. Try connecting again.';

/**
 * Consume the one-shot result written by the Drive OAuth callback.
 *
 * This hook belongs once, above the route tree. Keeping it there means a
 * callback that returns to Browse or SongForge gets the same feedback as one
 * that returns to Settings, and no route component can consume the query
 * before another route sees it. A return sent by Upload a PDF
 * (`afterConnect=upload-pdf`, #1019) is reported once, for the caller to open
 * the upload.
 *
 * The returned error remains until another Drive OAuth result arrives. The
 * router location is changed with replace so Back does not revisit the
 * callback URL; route state, unrelated query parameters and the hash survive.
 */
export interface DriveOAuthResult {
  error: string | null;
  dismiss: () => void;
  /** True when a callback returned to Settings before the page was ready. */
  pendingSettingsReturn: boolean;
  /** Acknowledge the one-shot request to open Library and storage after Settings mounts. */
  consumeSettingsReturn: () => void;
  /** Back from Google with Drive connected, sent there by Upload a PDF (`afterConnect=upload-pdf`). */
  pendingUploadAfterConnect: boolean;
  consumeUploadAfterConnect: () => void;
}

export function useDriveOAuthResult(): DriveOAuthResult {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const driveResult = searchParams.get('drive');
  const hasLegacyDriveCreate = searchParams.has('driveCreate');
  const uploadIntent = searchParams.has(UPLOAD_AFTER_CONNECT_PARAM);
  const [error, setError] = useState<string | null>(driveResult === 'error' ? DRIVE_OAUTH_ERROR_MESSAGE : null);
  const [pendingSettingsReturn, setPendingSettingsReturn] = useState(false);
  const [pendingUploadAfterConnect, setPendingUploadAfterConnect] = useState(false);
  const consumedLocation = useRef<string | null>(null);

  useEffect(() => {
    if (!hasLegacyDriveCreate && !uploadIntent && driveResult !== 'connected' && driveResult !== 'error') return;

    // React Strict Mode runs effects twice on mount. The second invocation
    // sees the same location snapshot before the replace navigation renders.
    // A location key distinguishes two separate OAuth attempts that happen to
    // return to the same URL, while also keeping Strict Mode's second effect
    // invocation on the same callback idempotent.
    const locationIdentity = location.key || `${location.pathname}${location.search}${location.hash}`;
    if (consumedLocation.current === locationIdentity) return;
    consumedLocation.current = locationIdentity;

    if (driveResult === 'connected' || driveResult === 'error') {
      startTransition(() => {
        setError(driveResult === 'error' ? DRIVE_OAUTH_ERROR_MESSAGE : null);
        if (location.pathname === '/settings') setPendingSettingsReturn(true);
        if (uploadAfterConnectFromCallback(searchParams)) setPendingUploadAfterConnect(true);
      });
    }
    const next = new URLSearchParams(searchParams);
    next.delete('drive');
    next.delete('driveCreate');
    next.delete(UPLOAD_AFTER_CONNECT_PARAM);
    void navigate(
      { search: next.toString(), hash: location.hash },
      { replace: true, state: location.state },
    );
  }, [driveResult, hasLegacyDriveCreate, uploadIntent, location.hash, location.key, location.pathname, location.search, location.state, navigate, searchParams]);

  // Reflect a callback result during the first render, then retain the value
  // after the replace navigation removes the query parameter.
  const dismiss = useCallback(() => setError(null), []);
  const consumeSettingsReturn = useCallback(() => setPendingSettingsReturn(false), []);
  const consumeUploadAfterConnect = useCallback(() => setPendingUploadAfterConnect(false), []);
  return {
    error: driveResult === 'error' ? DRIVE_OAUTH_ERROR_MESSAGE
      : driveResult === 'connected' ? null
        : error,
    dismiss,
    pendingSettingsReturn,
    consumeSettingsReturn,
    pendingUploadAfterConnect,
    consumeUploadAfterConnect,
  };
}
