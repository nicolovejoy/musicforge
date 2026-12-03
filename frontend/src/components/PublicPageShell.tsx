import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import shell from '@/content/publicShell.json';

import type { PublicPageId } from '@/utils/publicPageFrameLogic';

export type { PublicPageId };

interface PublicPageShellProps {
  /** Which page is showing: its nav link gets aria-current="page". */
  current: PublicPageId;
  /** Build stamp shown in the footer (the same value every public page's footer shows). */
  buildTime: string;
  /** The page is drawn inside the app (a signed-in person with a profile):
   *  under the app's TopNav and inside the app's own <main>. The shell then
   *  has no ground, brand or back link of its own, and uses a <div> where the
   *  standalone shell has a <main>. The page nav and the footer stay. */
  embedded?: boolean;
  /** Standalone only. Back link reads "Back to the app" when signed in (a
   *  person with no profile yet, who gets this shell rather than the app),
   *  "Sign in" otherwise; both go to "/". */
  signedIn?: boolean;
  /** Standalone only. The sign-in state is not known yet (a direct load,
   *  before auth settles). The back link then shows no label, since either
   *  one could be wrong; the slot keeps its height so the header does not
   *  jump. */
  authLoading?: boolean;
  /** Opens the in-app feedback modal. Passed only for a signed-in visitor;
   *  without it the footer link is a mailto, because the feedback widget
   *  needs an account. */
  onOpenFeedback?: () => void;
  /** Max width 1100px instead of 880px (How it works uses it). */
  wide?: boolean;
  /** Rendered inside <main> (a <div> when embedded). */
  children: ReactNode;
}

const FOOTER_LINK = 'inline-flex items-center min-h-[44px] text-[15px] text-ink-hover underline-offset-2 hover:underline';
const NAV_LINK = 'inline-flex items-center min-h-[44px] text-[15px] underline-offset-4 hover:underline';

/** Shared frame for the public pages (/about, /how-it-works, /privacy,
 *  /terms), in two forms.
 *
 *  Standalone (signed out, sign-in not known yet, or no profile yet): the
 *  light shell, a header with the MusicForge brand (a link home), the back
 *  link and the page nav, a <main> for the page's content, and a footer with
 *  Feedback and the build stamp. App.tsx returns it before the app shell, so
 *  it renders with no Firebase round trip.
 *
 *  Embedded (signed in with a profile): the same page nav, content and footer
 *  inside the app, under its TopNav. The page nav sits at the top of the
 *  content, and the brand and back link are left out since TopNav carries both.
 *
 *  Either way this takes `signedIn` and `onOpenFeedback` as props and imports
 *  nothing that touches Firebase. Copy is in src/content/publicShell.json. */
export function PublicPageShell({ current, buildTime, embedded, signedIn, authLoading, onOpenFeedback, wide, children }: PublicPageShellProps) {
  const width = wide ? 'max-w-[1100px]' : 'max-w-[880px]';
  // Standalone, the shell pads its own columns; embedded, the app's <main> already does.
  const gutter = embedded ? '' : 'px-4 sm:px-6';

  const pageNav = (
    <nav aria-label={shell.navLabel} className="flex flex-wrap gap-x-6">
      {shell.pages.map((page) => (
        <Link
          key={page.id}
          to={page.path}
          aria-current={page.id === current ? 'page' : undefined}
          className={`${NAV_LINK} ${page.id === current ? 'text-ink-strong font-semibold underline' : 'text-ink-muted hover:text-ink-hover'}`}
        >
          {page.label}
        </Link>
      ))}
    </nav>
  );

  const footer = (
    <footer className="border-t border-line">
      <div className={`${width} mx-auto ${gutter} pt-4 pb-10 flex flex-wrap gap-x-6 gap-y-2 items-center justify-between`}>
        {onOpenFeedback ? (
          <button type="button" onClick={onOpenFeedback} className={FOOTER_LINK}>{shell.feedbackLabel}</button>
        ) : (
          <a href={`mailto:${shell.feedbackFallbackEmail}`} className={FOOTER_LINK}>{shell.feedbackLabel}</a>
        )}
        <p className="font-mono text-xs text-ink-dim">{shell.buildStampPrefix} {buildTime}</p>
      </div>
    </footer>
  );

  if (embedded) {
    return (
      <div className="text-ink-strong">
        <div className={`${width} mx-auto`}>{pageNav}</div>
        <div className={`${width} mx-auto pt-6 sm:pt-10 pb-8 flex flex-col gap-12 sm:gap-16`}>
          {children}
        </div>
        {footer}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-ground text-ink-strong">
      <header className="border-b border-line">
        <div className={`${width} mx-auto ${gutter} pt-4 flex flex-col`}>
          <div className="flex flex-wrap gap-3 items-center justify-between">
            <Link to={shell.brandPath} className="inline-flex items-center min-h-[44px] font-bold text-lg tracking-tight">
              {shell.brand}
            </Link>
            {authLoading ? (
              <span aria-hidden="true" className="inline-block min-h-[44px]" />
            ) : (
              <Link to={shell.backPath} className="inline-flex items-center min-h-[44px] text-[15px] text-ink-muted hover:text-ink-hover">
                {signedIn ? shell.backLabelSignedIn : shell.backLabelSignedOut}
              </Link>
            )}
          </div>
          {pageNav}
        </div>
      </header>

      <main className={`${width} mx-auto ${gutter} pt-10 sm:pt-14 pb-8 flex flex-col gap-12 sm:gap-16`}>
        {children}
      </main>

      {footer}
    </div>
  );
}
