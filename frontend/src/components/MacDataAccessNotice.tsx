/**
 * #537: a one-time stripe in the installed app on a Mac, explaining the macOS
 * "Data Access Blocked" prompt. Thin shell over `macDataAccessNoticeLogic`.
 *
 * In normal flow above the page content, like the catalog and Drive stripes,
 * so it can never cover a chart. App.tsx passes `heldBack` while a viewer,
 * the follower view, the print route or What's New is up; held back is not
 * seen, so the stripe waits for the next plain page.
 */
import { useState } from 'react';
import { PiInfoBold } from 'react-icons/pi';
import { isMacDesktop, isStandaloneDisplayMode } from '@/utils/displayMode';
import {
  MAC_DATA_ACCESS_COPY,
  browserLocalStorage,
  markMacDataAccessNoticeSeen,
  readMacDataAccessNoticeSeen,
  shouldShowMacDataAccessNotice,
} from './macDataAccessNoticeLogic';

function readShow(): boolean {
  let macDesktop = false;
  try {
    macDesktop = isMacDesktop(navigator.userAgent, navigator.maxTouchPoints ?? 0);
  } catch {
    macDesktop = false;
  }
  return shouldShowMacDataAccessNotice({
    standalone: isStandaloneDisplayMode(),
    macDesktop,
    seen: readMacDataAccessNoticeSeen(browserLocalStorage()),
  });
}

export function MacDataAccessNotice({ heldBack }: { heldBack: boolean }) {
  const [show, setShow] = useState(readShow);

  if (!show || heldBack) return null;

  const dismiss = () => {
    setShow(false);
    markMacDataAccessNoticeSeen(browserLocalStorage());
  };

  return (
    <section
      aria-labelledby="mac-data-access-notice-title"
      className="mb-4 flex flex-wrap items-start gap-x-3 gap-y-2 rounded border border-line bg-panel px-4 py-3 text-sm print:hidden"
    >
      <PiInfoBold className="mt-0.5 flex-shrink-0 text-accent" aria-hidden="true" />
      <div className="flex-1 min-w-[12rem] space-y-1">
        <h2 id="mac-data-access-notice-title" className="font-semibold text-ink-strong">
          {MAC_DATA_ACCESS_COPY.title}
        </h2>
        <p className="text-ink">{MAC_DATA_ACCESS_COPY.body}</p>
      </div>
      <button
        type="button"
        onClick={dismiss}
        className="flex-shrink-0 rounded-full border border-line-strong px-3 py-1 text-xs font-medium text-ink-strong transition-colors hover:bg-surface-hover"
      >
        {MAC_DATA_ACCESS_COPY.dismiss}
      </button>
    </section>
  );
}
