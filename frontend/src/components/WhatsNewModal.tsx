import { useEffect, useId, useRef } from 'react';
import { PiXBold, PiMusicNotesFill, PiPencilSimpleFill } from 'react-icons/pi';
import { formatKey } from '@/types/catalog';
import type { CatalogChanges } from '@/hooks/useWhatsNew';
import { useDialogChrome } from '@/hooks/useDialogChrome';

interface WhatsNewModalProps {
  changes: CatalogChanges;
  onClose: () => void;
  onOpenSong?: (title: string) => void;
}

export function WhatsNewModal({ changes, onClose, onOpenSong }: WhatsNewModalProps) {
  const { newSongs, updatedSongs } = changes;
  const totalChanges = newSongs.length + updatedSongs.length;
  const gotItRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  // #416: dialog semantics, focus-on-open and the Tab trap. The container's own
  // onKeyDown is gone: Escape belongs to the modal stack
  // (utils/dialogStack.ts), and the Enter branch it also carried was never
  // doing any work — "Got it" is focused on mount and a focused button already
  // fires its own click on Enter, so the branch only risked closing twice.
  useDialogChrome(panelRef, onClose);

  // Declared after the hook call on purpose: effects run in declaration order,
  // so the hook's initial focus (the X, being the first focusable) lands first
  // and this pulls focus onto "Got it" — the affordance that was here before
  // #416 and the one a keyboard user wants.
  useEffect(() => {
    gotItRef.current?.focus();
  }, []);

  return (
    <div className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-panel border-2 border-line rounded-none max-w-md w-full max-h-[80vh] flex flex-col"
      >
        {/* Header */}
        <div className="flex justify-between items-center p-4 border-b border-line">
          <h2 id={titleId} className="text-lg font-semibold text-ink-strong">
            Updated Charts
          </h2>
          <button
            onClick={onClose}
            className="p-1 hover:bg-surface-raised rounded-none text-ink-muted"
            aria-label="Close"
          >
            <PiXBold className="text-lg" />
          </button>
        </div>

        {/* Content */}
        <div className="overflow-y-auto p-4 space-y-4">
          {totalChanges === 0 && (
            <p className="text-ink-muted text-sm text-center py-4">
              All charts are up to date.
            </p>
          )}
          {newSongs.length > 0 && (
            <div>
              <div className="flex items-center gap-2 mb-2">
                <PiMusicNotesFill className="text-accent" />
                <h3 className="text-sm font-medium text-accent">
                  New Songs ({newSongs.length})
                </h3>
              </div>
              <ul className="space-y-1">
                {newSongs.map(song => (
                  <li key={song.title} className="flex items-baseline gap-2 text-sm">
                    {onOpenSong ? (
                      <button onClick={() => onOpenSong(song.title)} className="text-ink-strong hover:text-accent transition-colors text-left">
                        {song.title}
                      </button>
                    ) : (
                      <span className="text-ink-strong">{song.title}</span>
                    )}
                    <span className="text-ink-dim">{formatKey(song.default_key)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {updatedSongs.length > 0 && (
            <div>
              <div className="flex items-center gap-2 mb-2">
                <PiPencilSimpleFill className="text-ink-muted" />
                <h3 className="text-sm font-medium text-ink-muted">
                  Modified Songs ({updatedSongs.length})
                </h3>
              </div>
              <ul className="space-y-1">
                {updatedSongs.map(song => (
                  <li key={song.title} className="flex items-baseline gap-2 text-sm">
                    {onOpenSong ? (
                      <button onClick={() => onOpenSong(song.title)} className="text-ink-strong hover:text-accent transition-colors text-left">
                        {song.title}
                      </button>
                    ) : (
                      <span className="text-ink-strong">{song.title}</span>
                    )}
                    <span className="text-ink-dim">{formatKey(song.default_key)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-line">
          <button
            ref={gotItRef}
            onClick={onClose}
            className="w-full py-2 bg-accent-strong hover:bg-accent-press text-on-accent font-medium rounded-none transition-colors"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
