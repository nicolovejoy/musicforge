import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { groundProps } from '@/utils/theme';
import { choiceClasses } from './ui/choiceClasses';
import gate from '@/content/consentGate.json';
import { HEARD_CHOICES, buildHeardAbout, type HeardAbout } from '@/utils/consentGateLogic';

interface ConsentGateProps {
  need: 'first' | 'renew';
  initialEmailOptIn: boolean;
  onAgree: (answer: { heardAbout?: HeardAbout; emailOptIn?: boolean }) => void;
  /** Leave without agreeing (the wrong Google account). Records nothing. */
  onSignOut: () => void;
  /** The signed-in account's email, shown so the person can tell which one. */
  signedInAs?: string | null;
}

/**
 * The full-screen sign-up consent gate (#580). Presentational: the parent owns
 * the write and the mount. "first" asks how the person heard of MusicForge
 * (required) and about email (opt-in); "renew" only asks for the new terms.
 */
export function ConsentGate({ need, initialEmailOptIn, onAgree, onSignOut, signedInAs }: ConsentGateProps) {
  const [choice, setChoice] = useState<string | null>(null);
  const [detail, setDetail] = useState('');
  const [emailOptIn, setEmailOptIn] = useState(initialEmailOptIn);
  const agreed = useRef(false);

  const copy = need === 'first' ? gate.first : gate.renew;
  const picked = HEARD_CHOICES.find((c) => c.id === choice);
  const canSubmit = need === 'renew' || picked !== undefined;

  const handleAgree = () => {
    if (!canSubmit || agreed.current) return;
    agreed.current = true;
    if (need === 'renew') {
      onAgree({});
      return;
    }
    const heardAbout = buildHeardAbout(choice, detail);
    onAgree(heardAbout ? { heardAbout, emailOptIn } : { emailOptIn });
  };

  return (
    <div
      {...groundProps('studio')}
      className="fixed inset-0 bg-ground flex items-center justify-center p-6 z-50 overflow-y-auto"
    >
      <div className="max-w-lg w-full py-8">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-ink-strong mb-2">{copy.title}</h1>
          <p className="text-ink-muted mb-3">{copy.intro}</p>
          <Link to="/terms" className="text-accent underline">
            {copy.termsLink}
          </Link>
        </div>

        <div className="space-y-6">
          {need === 'first' && (
            <>
              <div>
                <p id="consent-heard-question" className="text-sm font-medium text-ink-hover mb-3">
                  {gate.first.question}
                </p>
                <div
                  role="radiogroup"
                  aria-labelledby="consent-heard-question"
                  className="flex flex-wrap gap-2"
                >
                  {HEARD_CHOICES.map((c) => (
                    <label
                      key={c.id}
                      className={`px-3 py-1.5 rounded-none border-2 text-sm transition-all cursor-pointer focus-within:ring-2 focus-within:ring-focus ${choiceClasses(
                        choice === c.id,
                      )}`}
                    >
                      <input
                        type="radio"
                        name="consent-heard"
                        value={c.id}
                        checked={choice === c.id}
                        onChange={() => {
                          if (c.id !== choice) setDetail('');
                          setChoice(c.id);
                        }}
                        className="sr-only"
                      />
                      {c.label}
                    </label>
                  ))}
                </div>
              </div>

              {picked?.detailLabel && (
                <div>
                  <label
                    htmlFor="consent-heard-detail"
                    className="block text-sm font-medium text-ink-hover mb-2"
                  >
                    {picked.detailLabel}
                  </label>
                  <input
                    id="consent-heard-detail"
                    type="text"
                    value={detail}
                    onChange={(e) => setDetail(e.target.value)}
                    className="w-full px-4 py-3 bg-surface-raised border-2 border-line-strong rounded-none text-ink-strong placeholder-ink-dim focus:outline-none focus:border-accent focus:ring-1 focus:ring-focus"
                  />
                </div>
              )}

              <label className="flex items-start gap-3 text-sm text-ink-hover cursor-pointer">
                <input
                  type="checkbox"
                  checked={emailOptIn}
                  onChange={(e) => setEmailOptIn(e.target.checked)}
                  className="mt-1"
                />
                <span>{gate.first.emailLabel}</span>
              </label>
            </>
          )}

          <button
            onClick={handleAgree}
            disabled={!canSubmit}
            className={`w-full py-3 rounded-none font-medium transition-all ${
              canSubmit
                ? 'bg-accent-strong hover:bg-accent-press text-on-accent'
                : 'bg-surface-active text-ink-dim cursor-not-allowed'
            }`}
          >
            {copy.button}
          </button>
        </div>

        {/* A way out for someone who signed in with the wrong account. Quiet on
            purpose: it records nothing and never agrees. */}
        <div className="mt-6 min-w-0 text-center text-sm text-ink-muted">
          {signedInAs && (
            <p className="break-words">{gate.signedInAs.replace('{email}', () => signedInAs)}</p>
          )}
          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[44px] px-3 underline hover:text-ink-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            {gate.signOut}
          </button>
        </div>
      </div>
    </div>
  );
}
