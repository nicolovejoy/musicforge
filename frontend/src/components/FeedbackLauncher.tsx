// #391 ruling 3: fixed bottom-right ladybug launcher, navigation pages only.
// App.tsx mounts/unmounts this component entirely based on
// feedbackLauncherVisible — it never self-hides, so there's no route
// allowlist to keep in sync as routes are added. `offsetClass` (finding 3)
// is the one exception: App.tsx raises it on /songforge routes so it
// doesn't sit on top of SongwriterView's metronome floating control, which
// occupies the same fixed bottom-4/right-4 box.
import { useState } from 'react';
import { GiLadybug } from 'react-icons/gi';
import { Tooltip } from './Tooltip';
import { FeedbackModal } from './FeedbackModal';

const LABEL = 'Report issues or suggest improvements';

interface FeedbackLauncherProps {
  /** Tailwind bottom-offset class, e.g. 'bottom-4' or 'bottom-20'. Defaults
   *  to 'bottom-4' (see feedbackLauncherOffsetClass). */
  offsetClass?: string;
}

export function FeedbackLauncher({ offsetClass = 'bottom-4' }: FeedbackLauncherProps) {
  const [showModal, setShowModal] = useState(false);

  return (
    <>
      {/* The fixed box is this div, not the Tooltip's wrapper: Tooltip puts `relative` on its wrapper for the
          tooltip's own placement, and in the stylesheet `relative` comes after `fixed`, so a wrapper given
          both was laid out in the page's flow and moved 16 px up and left (under the window's bottom edge on
          wide Home).
          print:hidden — finding 4's second, independent guard: the
          predicate (feedbackLauncherVisible) already excludes the printable
          setlist route, but this stays correct even if a future print
          surface forgets to check it. */}
      <div data-feedback-launcher className={`fixed ${offsetClass} right-4 z-40 print:hidden`}>
        <Tooltip label={LABEL}>
          <button
            onClick={() => setShowModal(true)}
            aria-label={LABEL}
            className="w-14 h-14 flex items-center justify-center bg-panel hover:bg-surface-active border-2 border-line rounded-full text-ink-strong shadow-lg transition-colors"
          >
            <GiLadybug className="text-2xl" />
          </button>
        </Tooltip>
      </div>
      {showModal && <FeedbackModal onClose={() => setShowModal(false)} />}
    </>
  );
}
