import { useCallback, useEffect, useRef, useState } from 'react';
import {
  SHARE_LINK_NOTICE_MS,
  shareLinkNotice,
  shareSongLink,
} from '@/utils/shareSongLinkLogic';

export interface ShareLinkStatus {
  /** The "Link copied" toast, while it is up. */
  notice: { text: string; tone: 'ink' } | null;
  /** The address to copy by hand, when neither the share sheet nor the clipboard took it. */
  manualUrl: string | null;
}

/**
 * The state behind a viewer's "Share link" row, shared by PDFViewer and
 * BarstockViewer. `share` runs the decision in shareSongLinkLogic against the
 * real `navigator`; `status` and `dismissManual` feed `ShareLinkStatusDock`.
 */
export function useShareSongLink() {
  const [status, setStatus] = useState<ShareLinkStatus>({ notice: null, manualUrl: null });
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  const share = useCallback(async (title: string, url: string) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    const outcome = await shareSongLink(navigator, { title, url });
    const notice = shareLinkNotice(outcome);
    setStatus({ notice, manualUrl: outcome.kind === 'manual' ? outcome.url : null });
    if (notice) {
      timerRef.current = setTimeout(() => setStatus(s => ({ ...s, notice: null })), SHARE_LINK_NOTICE_MS);
    }
  }, []);

  const dismissManual = useCallback(() => setStatus(s => ({ ...s, manualUrl: null })), []);

  return { status, share, dismissManual };
}
