import { Link } from 'react-router-dom';
import content from '@/content/about.json';
import { toSongSlug } from '@/utils/songSlug';
import { PublicPageShell } from './PublicPageShell';

interface WhoMakesItPageProps {
  /** Build stamp shown in the footer (the same value every public page's footer shows). */
  buildTime: string;
  /** Opens the in-app feedback modal. Passed only for a signed-in visitor;
   *  without it the footer link is a mailto, because the feedback widget
   *  needs an account. */
  onOpenFeedback?: () => void;
  /** Signed in: the back link reads "Back to the app"; otherwise "Sign in". */
  signedIn?: boolean;
  /** Sign-in state not known yet; the shell shows no back link until it is. */
  authLoading?: boolean;
  /** Drawn inside the app (signed in with a profile): the shell drops its
   *  brand, back link and own background. */
  embedded?: boolean;
}

const BODY_LINK = 'text-accent underline';
const H2 = 'text-[22px] font-semibold pb-3 border-b border-line';

/** Public "who makes MusicForge" page (`/about`). Signed out it renders
 *  before the app shell (same carve-out as /privacy and /terms: no Firestore
 *  read, no API call); signed in it renders inside the app, `embedded`. The header, nav and footer come
 *  from PublicPageShell. All copy is in src/content/about.json. The Settings
 *  About row opens it. */
export function WhoMakesItPage({ buildTime, onOpenFeedback, signedIn, authLoading, embedded }: WhoMakesItPageProps) {
  const { people, project, copyright } = content;
  return (
    <PublicPageShell current="about" embedded={embedded} buildTime={buildTime} signedIn={signedIn} authLoading={authLoading} onOpenFeedback={onOpenFeedback}>
      <section className="flex flex-col gap-4">
        <p className="font-mono text-xs tracking-[0.08em] uppercase text-accent">{content.eyebrow}</p>
        <h1 className="text-[32px] sm:text-[44px] leading-[1.1] font-bold tracking-tight">{content.title}</h1>
        <p className="max-w-[640px] text-[17px] sm:text-[19px] leading-relaxed text-ink">{content.lede}</p>
      </section>

      <section className="flex flex-col gap-6">
        <h2 className={H2}>{people.heading}</h2>
        <figure className="flex flex-col gap-3">
          <img
            src="/images/about-eric-and-nico.jpg"
            alt={people.photoAlt}
            width={1481}
            height={856}
            loading="lazy"
            className="w-full h-auto block rounded-[4px]"
          />
          <figcaption className="text-sm text-ink-muted">{people.photoCaption}</figcaption>
        </figure>
        <div className="flex flex-wrap gap-6">
          {people.bios.map((bio) => (
            <article
              key={bio.name}
              className="flex-[1_1_320px] min-w-0 border border-line rounded-md p-6 flex flex-col gap-4 bg-ground"
            >
              <div className="flex flex-col gap-1">
                <h3 className="text-[22px] font-semibold">{bio.name}</h3>
                <p className="font-mono text-xs tracking-[0.06em] uppercase text-ink-muted">{bio.role}</p>
              </div>
              <p className="text-base leading-relaxed text-ink-muted">{bio.text}</p>
              {bio.links.length > 0 && (
                <div className="flex flex-wrap gap-x-5">
                  {bio.links.map((link) => (
                    <a
                      key={link.href}
                      href={link.href}
                      className="inline-flex items-center min-h-[44px] text-[15px] text-accent underline"
                    >
                      {link.label}
                    </a>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-4">
        <h2 className={H2}>{project.heading}</h2>
        <p className="max-w-[680px] text-[17px] leading-relaxed text-ink">{project.paragraph1}</p>
        <p className="max-w-[680px] text-[17px] leading-relaxed text-ink">
          {project.paragraph2Before}
          <Link to={`/song/${toSongSlug(project.chartLinkTitle)}`} className={BODY_LINK}>
            {project.chartLinkLabel}
          </Link>
          {project.paragraph2After}
        </p>
      </section>

      <section className="flex flex-col gap-4">
        <h2 className={H2}>{copyright.heading}</h2>
        <p className="max-w-[680px] text-base leading-relaxed text-ink">{copyright.fairUse}</p>
        <p className="max-w-[680px] text-[15px] leading-relaxed text-ink-muted">
          {copyright.takedownBefore}
          <a href={`mailto:${copyright.takedownEmail}`} className={BODY_LINK}>{copyright.takedownEmail}</a>
          {copyright.takedownAfter}
        </p>
      </section>
    </PublicPageShell>
  );
}
