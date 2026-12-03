// #55: a follower's "End for everyone". The button sits in the follower
// view's toolbar beside Leave; a tap opens a confirmation that names everyone
// in the session and says plainly that it ends for all of them, leader
// included. The confirmation is the shared scrim Modal (useDialogChrome:
// dialogStack owns Escape, focus moves in, Tab is trapped, focus returns to
// the button), so over a chart it is the existing scrim, never a new surface.
import { useId, useRef, useState } from 'react';
import { PiStopCircleBold } from 'react-icons/pi';
import { Modal } from './Modal';
import { FOLLOWER_COPY } from '@/utils/grooveSyncFollowerCopy';

// Above the follower view (z-50) and its change toast (z-[60]).
const BACKDROP = 'fixed inset-0 bg-black/80 backdrop-blur-sm z-[70] flex items-center justify-center p-4';

export interface EndForEveryoneControlProps {
  /** The leader first, then everyone else (endConfirmNames). */
  names: readonly string[];
  onConfirm: () => Promise<void>;
}

export function EndForEveryoneControl({ names, onConfirm }: EndForEveryoneControlProps) {
  const [open, setOpen] = useState(false);
  const [ending, setEnding] = useState(false);
  const endingRef = useRef(false);
  const titleId = useId();

  const confirm = async () => {
    if (endingRef.current) return;
    endingRef.current = true;
    setEnding(true);
    try {
      await onConfirm();
    } finally {
      endingRef.current = false;
      setEnding(false);
      setOpen(false);
    }
  };

  return (
    <>
      {/* Below sm the label hides (the follower's toolbar row is already
          full at phone width); the name stays on the button. */}
      <button
        onClick={() => setOpen(true)}
        aria-label={FOLLOWER_COPY.endForEveryone}
        title={FOLLOWER_COPY.endForEveryone}
        className="flex items-center gap-2 px-3 py-2 bg-black/60 backdrop-blur-md text-ink-strong border-2 border-line rounded-full transition-colors hover:bg-surface-active"
      >
        <PiStopCircleBold aria-hidden="true" />
        <span className="hidden sm:inline text-sm font-medium">{FOLLOWER_COPY.endForEveryone}</span>
      </button>
      {open && (
        <Modal
          onClose={() => setOpen(false)}
          titleId={titleId}
          backdropClassName={BACKDROP}
          panelClassName="bg-panel border-2 border-line rounded-none w-full max-w-md shadow-2xl"
        >
          <div className="p-4 border-b border-line">
            <h3 id={titleId} className="text-lg font-bold text-ink-strong">{FOLLOWER_COPY.endConfirmTitle}</h3>
          </div>
          <div className="p-4 space-y-2 text-sm">
            <p className="text-ink-strong">{FOLLOWER_COPY.endConfirmBody}</p>
            <ul className="space-y-1">
              {names.map((name, i) => (
                <li key={i} className="text-ink-strong">
                  {i === 0 ? `${name} ${FOLLOWER_COPY.endConfirmLeaderMark}` : name}
                </li>
              ))}
            </ul>
          </div>
          <div className="p-4 border-t border-line flex gap-2">
            <button
              onClick={() => setOpen(false)}
              className="flex-1 py-2 bg-surface-raised hover:bg-surface-active text-ink-strong rounded-none font-medium transition-colors"
            >
              {FOLLOWER_COPY.endConfirmCancel}
            </button>
            <button
              onClick={confirm}
              disabled={ending}
              className="flex-1 py-2 bg-danger-tint hover:bg-red-500/20 border-2 border-danger-line text-danger rounded-none font-medium transition-colors disabled:opacity-50"
            >
              {FOLLOWER_COPY.endForEveryone}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
