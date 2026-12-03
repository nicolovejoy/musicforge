import { useEffect, useId, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { PiCopyBold, PiCheckBold } from 'react-icons/pi';
import type { Group } from '@/types/group';
import { useDialogChrome } from '@/hooks/useDialogChrome';
import { bandJoinUrl } from './bandCodeLogic';

interface BandQRModalProps {
  group: Group;
  onClose: () => void;
}

/** Full-screen QR of `/join/:code` for a leader to hold up so a follower can
 *  scan it with a phone camera (#252 band onboarding). Generated client-side
 *  — no backend round trip, works the moment the band exists.
 *
 *  #416: dialog semantics, focus-on-open and the Tab trap come from
 *  useDialogChrome; Escape belongs to the modal stack (utils/dialogStack.ts),
 *  which is why this no longer owns a `window` keydown listener. */
export function BandQRModal({ group, onClose }: BandQRModalProps) {
  const joinUrl = bandJoinUrl(window.location.origin, group.code);
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [copied, setCopied] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialogChrome(panelRef, onClose);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable (non-secure context) — the URL text below is
         still selectable as a fallback */
    }
  };

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(joinUrl, { width: 1024, margin: 2 })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [joinUrl]);

  return (
    <div className="fixed inset-0 bg-black/90 flex items-center justify-center p-4 z-50">
      {/* QR sized to be scannable from across a room: ~60% of the smaller
          viewport dimension, never wider than the screen. */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-[min(85vw,62vh)] flex flex-col items-center"
      >
        <h2 id={titleId} className="text-2xl font-semibold text-ink-strong mb-1">{group.name}</h2>
        <p className="text-ink-muted text-base mb-6">Scan to join this band</p>

        <div className="bg-white p-4 rounded-none w-full aspect-square flex items-center justify-center">
          {error ? (
            <p className="text-danger-strong text-sm text-center px-4">Couldn't generate the QR code</p>
          ) : dataUrl ? (
            <img src={dataUrl} alt={`QR code to join ${group.name}`} className="w-full h-full" />
          ) : (
            <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-accent-strong" />
          )}
        </div>

        <div className="mt-6 w-full flex items-stretch border border-line-strong bg-surface">
          <input
            type="text"
            readOnly
            value={joinUrl}
            onFocus={(e) => e.currentTarget.select()}
            className="flex-1 min-w-0 bg-transparent px-3 py-2.5 text-base text-gray-200 font-mono outline-none"
            aria-label="Band join link"
          />
          <button
            onClick={copyLink}
            title="Copy link"
            aria-label="Copy link"
            className="px-3 flex items-center gap-1.5 border-l border-line-strong bg-surface-raised hover:bg-surface-active text-gray-200 text-sm font-medium transition-colors"
          >
            {copied ? <PiCheckBold className="text-live" /> : <PiCopyBold />}
            <span className="hidden sm:inline">{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>

        <button
          onClick={onClose}
          className="mt-3 w-full py-3 bg-accent-strong hover:bg-accent-press text-on-accent rounded-none font-medium transition-colors"
        >
          Done
        </button>
      </div>
    </div>
  );
}
