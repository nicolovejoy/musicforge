import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { trackHowItWorksView } from '@/services/telemetry';
import features from '@/content/features.json';
import { MAC_DATA_ACCESS_COPY } from './macDataAccessNoticeLogic';
import { PublicPageShell } from './PublicPageShell';

interface HowItWorksPageProps {
  /** Whether the visitor already has an account. Passed in rather than read
   *  from useAuth() so this component's module graph stays Firebase-free —
   *  see this file's test header for why. */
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

/** The three follower iPads in the Groove Sync diagram — one per section of
 *  the band, each seeing the same chart in its own key. */
const FOLLOWERS = [
  { instrument: 'Alto', keyLabel: 'E♭', y: 24 },
  { instrument: 'Tenor', keyLabel: 'B♭', y: 164 },
  { instrument: 'Piano', keyLabel: 'C', y: 304 },
] as const;

const DIAGRAM_ARIA_LABEL =
  "Groove Sync diagram: the leader's device shares one chart out to three follower devices — Alto sees E flat, Tenor sees B flat, Piano sees C";

/** One clean picture of the whole pitch: the leader's iPad fans a chart out
 *  to three followers, each labeled with a different key. Screens are white —
 *  a deliberate paper-over-dark-chart contrast — and the fan itself is forge
 *  orange. Pure inline SVG, no assets, scales with the page.
 *
 *  Two variants share the data and the visual language: the wide one fans
 *  left-to-right (sm and up), the narrow one stacks leader-over-followers so
 *  its type stays legible at phone widths — at 760 viewBox units the wide
 *  variant's labels render ~8 CSS px on a 390px screen, which is why the
 *  narrow variant exists rather than a media-queried font bump.
 */
function GrooveSyncDiagramWide({ className }: { className: string }) {
  return (
    <svg
      viewBox="0 0 760 440"
      role="img"
      aria-label={DIAGRAM_ARIA_LABEL}
      className={className}
    >
      <defs>
        <marker
          id="gs-arrowhead-wide"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--mf-accent)" />
        </marker>
      </defs>

      {/* Leader iPad (portrait) — the one with the orange edge. */}
      <g>
        <rect
          x="60"
          y="100"
          width="170"
          height="220"
          rx="14"
          fill="var(--mf-panel)"
          stroke="var(--mf-accent)"
          strokeWidth="2.5"
        />
        {/* White chart paper */}
        <rect x="72" y="112" width="146" height="196" rx="5" fill="#ffffff" />
        {/* Chart: title, then lines of music */}
        <line x1="86" y1="134" x2="172" y2="134" stroke="#334155" strokeWidth="3.5" />
        {[156, 174, 192, 210, 228, 246].map((y) => (
          <line key={y} x1="86" y1={y} x2="204" y2={y} stroke="#cbd5e1" strokeWidth="2.5" />
        ))}
        {/* The tap that starts it all */}
        <rect x="86" y="268" width="118" height="26" rx="5" fill="var(--mf-accent-strong)" />
        <text
          x="145"
          y="286"
          textAnchor="middle"
          fontSize="12.5"
          fontWeight="600"
          fill="var(--mf-on-accent)"
        >
          Share with band
        </text>
        <text
          x="145"
          y="352"
          textAnchor="middle"
          fontSize="17"
          fontWeight="600"
          fill="var(--mf-text-muted)"
        >
          The leader
        </text>
        <text x="145" y="374" textAnchor="middle" fontSize="15" fill="var(--mf-text-dim)">
          picks the song
        </text>
      </g>

      {/* The fan — one song going out to everyone at once. */}
      <path
        d="M 240 196 Q 410 118 546 72"
        fill="none"
        stroke="var(--mf-accent)"
        strokeWidth="2.5"
        markerEnd="url(#gs-arrowhead-wide)"
      />
      <path
        d="M 240 210 L 546 210"
        fill="none"
        stroke="var(--mf-accent)"
        strokeWidth="2.5"
        markerEnd="url(#gs-arrowhead-wide)"
      />
      <path
        d="M 240 224 Q 410 302 546 348"
        fill="none"
        stroke="var(--mf-accent)"
        strokeWidth="2.5"
        markerEnd="url(#gs-arrowhead-wide)"
      />

      {/* Follower iPads (landscape) — same chart, three different keys. */}
      {FOLLOWERS.map(({ instrument, keyLabel, y }) => (
        <g key={instrument}>
          <rect
            x="560"
            y={y}
            width="170"
            height="92"
            rx="10"
            fill="var(--mf-panel)"
            stroke="var(--mf-border-hover)"
            strokeWidth="2"
          />
          {/* White chart paper */}
          <rect x="569" y={y + 9} width="152" height="74" rx="4" fill="#ffffff" />
          {/* Chart: title + lines, the same shape as the leader's screen */}
          <line x1="581" y1={y + 26} x2="637" y2={y + 26} stroke="#334155" strokeWidth="3" />
          {[42, 56, 70].map((dy) => (
            <line
              key={dy}
              x1="581"
              y1={y + dy}
              x2="709"
              y2={y + dy}
              stroke="#cbd5e1"
              strokeWidth="2"
            />
          ))}
          {/* The key chip — the one thing that differs per stand. */}
          <rect x="674" y={y + 15} width="36" height="23" rx="4" fill="var(--mf-accent-strong)" />
          <text
            x="692"
            y={y + 32}
            textAnchor="middle"
            fontSize="15"
            fontWeight="700"
            fill="var(--mf-on-accent)"
          >
            {keyLabel}
          </text>
          <text
            x="645"
            y={y + 118}
            textAnchor="middle"
            fontSize="17"
            fontWeight="600"
            fill="var(--mf-text-muted)"
          >
            {instrument} — {keyLabel}
          </text>
        </g>
      ))}
    </svg>
  );
}

/** X offset of each follower iPad in the narrow (stacked) variant's bottom row. */
const NARROW_FOLLOWER_X = [10, 145, 280] as const;

function GrooveSyncDiagramNarrow({ className }: { className: string }) {
  return (
    <svg
      viewBox="0 0 400 448"
      role="img"
      aria-label={DIAGRAM_ARIA_LABEL}
      className={className}
    >
      <defs>
        <marker
          id="gs-arrowhead-narrow"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--mf-accent)" />
        </marker>
      </defs>

      {/* Leader iPad (portrait), centered on top. */}
      <g>
        <rect
          x="115"
          y="16"
          width="170"
          height="220"
          rx="14"
          fill="var(--mf-panel)"
          stroke="var(--mf-accent)"
          strokeWidth="2.5"
        />
        {/* White chart paper */}
        <rect x="127" y="28" width="146" height="196" rx="5" fill="#ffffff" />
        {/* Chart: title, then lines of music */}
        <line x1="141" y1="50" x2="227" y2="50" stroke="#334155" strokeWidth="3.5" />
        {[72, 90, 108, 126, 144, 162].map((y) => (
          <line key={y} x1="141" y1={y} x2="259" y2={y} stroke="#cbd5e1" strokeWidth="2.5" />
        ))}
        {/* The tap that starts it all */}
        <rect x="141" y="184" width="118" height="26" rx="5" fill="var(--mf-accent-strong)" />
        <text
          x="200"
          y="202"
          textAnchor="middle"
          fontSize="12.5"
          fontWeight="600"
          fill="var(--mf-on-accent)"
        >
          Share with band
        </text>
        <text
          x="343"
          y="114"
          textAnchor="middle"
          fontSize="17"
          fontWeight="600"
          fill="var(--mf-text-muted)"
        >
          The leader
        </text>
        <text x="343" y="136" textAnchor="middle" fontSize="15" fill="var(--mf-text-dim)">
          picks the song
        </text>
      </g>

      {/* The fan — down to the row of followers. */}
      <path
        d="M 176 242 Q 118 288 72 328"
        fill="none"
        stroke="var(--mf-accent)"
        strokeWidth="2.5"
        markerEnd="url(#gs-arrowhead-narrow)"
      />
      <path
        d="M 200 242 L 200 328"
        fill="none"
        stroke="var(--mf-accent)"
        strokeWidth="2.5"
        markerEnd="url(#gs-arrowhead-narrow)"
      />
      <path
        d="M 224 242 Q 282 288 328 328"
        fill="none"
        stroke="var(--mf-accent)"
        strokeWidth="2.5"
        markerEnd="url(#gs-arrowhead-narrow)"
      />

      {/* Follower iPads in a row — same chart, three different keys. */}
      {FOLLOWERS.map(({ instrument, keyLabel }, i) => {
        const x = NARROW_FOLLOWER_X[i];
        return (
          <g key={instrument}>
            <rect
              x={x}
              y="340"
              width="110"
              height="64"
              rx="8"
              fill="var(--mf-panel)"
              stroke="var(--mf-border-hover)"
              strokeWidth="2"
            />
            {/* White chart paper */}
            <rect x={x + 7} y="347" width="96" height="50" rx="3" fill="#ffffff" />
            {/* Chart: title + lines */}
            <line x1={x + 16} y1="362" x2={x + 48} y2="362" stroke="#334155" strokeWidth="2.5" />
            {[374, 386].map((y) => (
              <line key={y} x1={x + 16} y1={y} x2={x + 94} y2={y} stroke="#cbd5e1" strokeWidth="1.5" />
            ))}
            {/* The key chip — the one thing that differs per stand. */}
            <rect x={x + 70} y="352" width="28" height="18" rx="3" fill="var(--mf-accent-strong)" />
            <text
              x={x + 84}
              y="365.5"
              textAnchor="middle"
              fontSize="12.5"
              fontWeight="700"
              fill="var(--mf-on-accent)"
            >
              {keyLabel}
            </text>
            <text
              x={x + 55}
              y="428"
              textAnchor="middle"
              fontSize="16.5"
              fontWeight="600"
              fill="var(--mf-text-muted)"
            >
              {instrument} — {keyLabel}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** True from a page's view being counted until the microtask after it unmounts. */
let viewCounted = false;

/** Public value-story page (`/how-it-works`). It tells the pitch, then lists
 *  what the app does: setlist + band + Groove Sync together mean the leader
 *  picks a song and every device in the band shows the right chart in the right
 *  key. Header, nav and footer come from PublicPageShell; the feature notes are
 *  in src/content/features.json. Fully bundle-local (one inline SVG, no
 *  Firestore read, no API call), so it loads instantly for a signed-out
 *  visitor.
 */
export function HowItWorksPage({ signedIn = false, authLoading, buildTime, onOpenFeedback, embedded }: HowItWorksPageProps) {
  // Top of the funnel for the email link — fire-and-forget, once per visit.
  // A signed-in direct load draws this page in the light shell and then, when
  // the profile lands, in the app: one page unmounts and another mounts in the
  // same commit. `viewCounted` skips that second mount, and is cleared in a
  // microtask after an unmount (which runs after the commit's effects), so a
  // later visit, after the reader left and came back, counts again.
  useEffect(() => {
    if (!viewCounted) {
      viewCounted = true;
      trackHowItWorksView();
    }
    return () => {
      queueMicrotask(() => {
        viewCounted = false;
      });
    };
  }, []);

  return (
    <PublicPageShell current="how-it-works" wide embedded={embedded} buildTime={buildTime} signedIn={signedIn} authLoading={authLoading} onOpenFeedback={onOpenFeedback}>
      {/* The story — headline, three beats, and the diagram — then the feature
          notes, the Mac note and the call to action. The first two beats sit
          side by side at sm+. */}
      {/* The thesis */}
      <header className="text-center space-y-2">
        <p className="text-xs sm:text-sm font-semibold tracking-[0.2em] uppercase text-accent">
          How MusicForge works
        </p>
        <h1 className="text-3xl sm:text-4xl font-bold max-w-2xl mx-auto">
          The right chart, in your key, the moment the leader picks a song.
        </h1>
        <p className="text-base sm:text-lg text-ink-muted max-w-xl mx-auto">
          Three pieces add up to that: a songbook, a band, and Groove Sync.
        </p>
      </header>

      {/* Beats 1 + 2 — compact cards, side by side at sm+ so the page's
          height goes to the diagram instead. */}
      <div className="grid gap-4 sm:grid-cols-2 max-w-3xl mx-auto">
        <section className="border border-line rounded-sm p-4 sm:p-5 space-y-1.5">
          <h2 className="text-lg font-semibold">The songbook</h2>
          <p className="text-sm sm:text-base text-ink-muted">
            Over 700 jazz standards, every one available in your key as an engraved lead
            sheet — and many as a chord chart too.
          </p>
        </section>
        <section className="border border-line rounded-sm p-4 sm:p-5 space-y-1.5">
          <h2 className="text-lg font-semibold">The band</h2>
          <p className="text-sm sm:text-base text-ink-muted">
            One code — or one QR scan — and you&apos;re in. Share a setlist with your band
            and everyone can open it; only its owner edits it, and anyone can copy it.
          </p>
        </section>
      </div>

      {/* Beat 3 — Groove Sync, the payoff. At lg the story sits beside the
          diagram. */}
      <section className="text-center lg:text-left lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:gap-8 lg:items-center space-y-3 lg:space-y-0 max-w-3xl lg:max-w-none mx-auto">
        <div className="space-y-3">
          <div className="space-y-1.5">
            <p className="text-xs sm:text-sm font-semibold tracking-[0.2em] uppercase text-accent">
              The magic
            </p>
            <h2 className="text-2xl sm:text-3xl font-bold">Groove Sync</h2>
            <p className="text-base sm:text-lg text-ink-muted max-w-2xl mx-auto">
              The leader opens a song and taps Share with band. Every device following along
              shows that chart — transposed for its own player.
            </p>
          </div>
          <p className="text-sm sm:text-base text-ink-muted max-w-2xl mx-auto">
            Alto sees E♭. Tenor sees B♭. Piano sees concert. Nobody flips pages, nobody
            calls keys — the right chart is just there, on every stand.
          </p>
        </div>

        <div>
          <GrooveSyncDiagramWide className="hidden sm:block w-full h-auto max-w-xl mx-auto" />
          <GrooveSyncDiagramNarrow className="sm:hidden w-full h-auto max-w-sm mx-auto" />
        </div>
      </section>

      {/* What the app does: one note per feature, in src/content/features.json.
          Each sentence there was checked against the code. */}
      <section id="features" aria-labelledby="features-heading" className="flex flex-col gap-6 max-w-3xl mx-auto w-full">
        <h2 id="features-heading" className="text-2xl sm:text-3xl font-bold">{features.heading}</h2>
        <ul className="flex flex-col gap-5">
          {features.items.map((item) => (
            <li key={item.title} className="space-y-1.5">
              <h3 className="text-lg font-semibold">{item.title}</h3>
              <p className="text-sm sm:text-base text-ink-muted leading-relaxed">{item.text}</p>
            </li>
          ))}
        </ul>
      </section>

      {/* #537: the macOS "Data Access Blocked" prompt, in the same words as
          the installed app's one-time banner. */}
      <section className="border border-line rounded-sm p-4 sm:p-5 space-y-1.5 max-w-3xl mx-auto">
        <h2 className="text-lg font-semibold">{MAC_DATA_ACCESS_COPY.howItWorksHeading}</h2>
        <p className="text-sm sm:text-base text-ink-muted">
          {MAC_DATA_ACCESS_COPY.howItWorksLead} {MAC_DATA_ACCESS_COPY.body}
        </p>
      </section>

      {/* Get started — a section inside <main> now that the shell owns the
          page footer. Privacy and Terms are in the shell's nav. Left out
          inside the app: a reader already in MusicForge has nothing to open. */}
      {!embedded && (
        <section className="text-center space-y-2.5 pb-4">
          <p className="text-sm sm:text-base text-ink-muted max-w-md mx-auto">
            {signedIn
              ? 'You already have an account — open MusicForge to pick up where you left off.'
              : 'A free account is all it takes to get started.'}
          </p>
          <Link
            to="/"
            className="inline-block px-6 py-3 bg-accent-press hover:bg-accent-strong text-on-accent text-base font-semibold rounded-none transition-colors"
          >
            Get started →
          </Link>
        </section>
      )}
    </PublicPageShell>
  );
}
