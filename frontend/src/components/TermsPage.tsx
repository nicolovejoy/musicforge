import { useEffect } from 'react';
import content from '@/content/terms.json';
import { PublicPageShell } from './PublicPageShell';

interface TermsPageProps {
  /** Which address opened the page. `/privacy` shows the same page, scrolled
   *  to the Privacy part, with Privacy marked current in the page nav. */
  part?: 'terms' | 'privacy';
  /** Passed in rather than read from useAuth(), same reason as
   *  HowItWorksPage: keeps this component's module graph Firebase-free so it
   *  can render before the auth/profile guards in App.tsx resolve. */
  signedIn?: boolean;
  /** Sign-in state not known yet; the shell shows no back link until it is. */
  authLoading?: boolean;
  /** Build stamp for the shell's footer (the same value every public page's footer shows). */
  buildTime: string;
  /** Opens the in-app feedback modal. Passed only for a signed-in visitor;
   *  without it the shell's footer link is a mailto. */
  onOpenFeedback?: () => void;
  /** Drawn inside the app (signed in with a profile): the shell drops its
   *  brand, back link and own background. */
  embedded?: boolean;
}

const LIMITED_USE_SENTENCE =
  "MusicForge's use and transfer to any other app of information received from Google APIs will "
  + 'adhere to the Google API Services User Data Policy, including the Limited Use requirements.';

const GOOGLE_POLICY_URL = 'https://developers.google.com/terms/api-services-user-data-policy';

/** All copy lives in src/content/terms.json so it can be edited without
 *  touching JSX. */

interface ContentSection {
  id?: string;
  title: string;
  paragraphs?: string[];
  bullets?: string[];
}

/** Paragraph copy is plain text in terms.json; any https address in it
 *  becomes a link (2026-11-16, for the link to Eric's repo). */
const LINKABLE = /(https:\/\/[^\s)]+)/;

function Paragraph({ text }: { text: string }) {
  return (
    <p>
      {text.split(LINKABLE).map((part, i) => (
        part.startsWith('https://')
          ? <a key={i} href={part} target="_blank" rel="noreferrer" className="underline hover:text-ink-hover break-words">{part.replace('https://', '')}</a>
          : <span key={i}>{part}</span>
      ))}
    </p>
  );
}

/** An empty contactEmail in terms.json means there is no direct contact
 *  channel for a signed-out visitor; the fallback line shows then. */
export function ContactLine({ email }: { email: string }) {
  if (!email) {
    return <p>Use the Send feedback button once signed in.</p>;
  }
  return (
    <p>
      Email{' '}
      <a href={`mailto:${email}`} className="text-accent underline">
        {email}
      </a>
    </p>
  );
}

function Section({ section }: { section: ContentSection }) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-lg font-semibold">{section.title}</h3>
      <div className="text-sm sm:text-base text-ink-muted space-y-2">
        {section.paragraphs?.map((text) => <Paragraph key={text} text={text} />)}
        {section.bullets && (
          <ul className="list-disc list-inside space-y-1">
            {section.bullets.map((text) => <li key={text}>{text}</li>)}
          </ul>
        )}
        {section.id === 'drive' && (
          <p>
            {LIMITED_USE_SENTENCE}{' '}
            <a href={GOOGLE_POLICY_URL} target="_blank" rel="noreferrer" className="text-accent underline">
              Google API Services User Data Policy
            </a>
            .
          </p>
        )}
        {section.id === 'contact' && <ContactLine email={content.contactEmail} />}
      </div>
    </section>
  );
}

const PART_HEADING = 'text-xs sm:text-sm font-semibold tracking-[0.2em] uppercase text-accent scroll-mt-4';

/** The one Terms and privacy page (Nico, 2026-11-16: one page, terms then
 *  privacy). `/terms` (#511) and `/privacy` both draw it; `/privacy` is the
 *  address on the Google OAuth consent screen (#474, #505), so it keeps
 *  working and opens at the Privacy part. Signed out it renders before the
 *  app shell, as /how-it-works does; signed in it renders inside the app
 *  (`embedded`). Either way it sits in PublicPageShell for the nav and footer
 *  and stays bundle-local: no Firestore read, no API call. */
export function TermsPage({ part = 'terms', signedIn = false, authLoading, buildTime, onOpenFeedback, embedded }: TermsPageProps) {
  useEffect(() => {
    if (part === 'privacy') document.getElementById('privacy')?.scrollIntoView?.();
  }, [part]);

  return (
    <PublicPageShell current={part} embedded={embedded} buildTime={buildTime} signedIn={signedIn} authLoading={authLoading} onOpenFeedback={onOpenFeedback}>
      <div className="space-y-5">
        <header className="text-center space-y-2">
          <h1 className="text-3xl sm:text-4xl font-bold">Terms and privacy</h1>
          <p className="text-sm text-ink-dim">Last updated {content.lastUpdated}</p>
        </header>

        <div className="space-y-5 max-w-2xl mx-auto">
          <h2 id="terms" className={PART_HEADING}>Terms</h2>
          {(content.sections as ContentSection[]).map((section) => <Section key={section.title} section={section} />)}
          <h2 id="privacy" className={`${PART_HEADING} pt-6`}>Privacy</h2>
          {(content.privacySections as ContentSection[]).map((section) => <Section key={section.title} section={section} />)}
        </div>
      </div>
    </PublicPageShell>
  );
}
