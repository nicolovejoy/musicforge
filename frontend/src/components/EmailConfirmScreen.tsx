import { groundProps } from '@/utils/theme';
import copy from '@/content/emailConfirm.json';
import { useResendVerification } from '@/hooks/useResendVerification';
import { fillEmail } from './emailConfirmLogic';

interface EmailConfirmScreenProps {
  /** The account's address. */
  email: string;
  /** Sends the link; rejects when it could not. */
  onResend: () => Promise<void>;
  /** Go on to onboarding without confirming. */
  onContinue: () => void;
  onSignOut: () => void;
  /** The account's `metadata.creationTime`: a sign-up less than a cooldown
   *  ago starts the button in its cooldown, and one in the last 24 hours
   *  counts as a link sent. */
  createdAt?: string;
  /** The context's `confirmationSentThisLoad`: a link went to this account in
   *  this page load. With neither, the screen claims no link was sent. */
  sentThisLoad?: boolean;
}

/**
 * "Confirm your email" (#1097): full screen, after sign-up and before
 * onboarding, for an email-and-password account. Never a lock: "Continue for
 * now" always goes on. Presentational: the parent owns the mount and the three
 * actions.
 */
export function EmailConfirmScreen({ email, onResend, onContinue, onSignOut, createdAt, sentThisLoad }: EmailConfirmScreenProps) {
  const { ready, resend, linkKnown, buttonText, resultText } = useResendVerification(onResend, { createdAt, sentThisLoad });

  return (
    <div
      {...groundProps('studio')}
      className="fixed inset-0 bg-ground flex items-center justify-center p-6 z-50 overflow-y-auto"
    >
      <div className="max-w-lg w-full py-8">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-ink-strong mb-2">{copy.title}</h1>
          <p className="text-ink-muted mb-3 break-words">{fillEmail(linkKnown ? copy.sent : copy.unsent, email)}</p>
          <p className="text-ink-muted">{copy.later}</p>
        </div>

        <div className="space-y-4">
          <button
            type="button"
            onClick={onContinue}
            className="w-full py-3 rounded-none font-medium transition-all bg-accent-strong hover:bg-accent-press text-on-accent"
          >
            {copy.continue}
          </button>

          <button
            type="button"
            onClick={resend}
            disabled={!ready}
            className={`w-full py-3 rounded-none font-medium transition-all border-2 ${
              ready
                ? 'border-line-strong text-ink-strong hover:bg-surface-active'
                : 'border-line-strong text-ink-dim cursor-not-allowed'
            }`}
          >
            {buttonText}
          </button>
          <p aria-live="polite" className="min-h-[1.25rem] text-center text-sm text-ink-muted">
            {resultText}
          </p>
        </div>

        <div className="mt-6 min-w-0 text-center text-sm text-ink-muted">
          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[44px] px-3 underline hover:text-ink-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            {copy.signOut}
          </button>
        </div>
      </div>
    </div>
  );
}
