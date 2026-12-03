import { useAuth } from '@/contexts/AuthContext';
import copy from '@/content/emailConfirm.json';
import { useResendVerification } from '@/hooks/useResendVerification';
import { Button } from './ui/Button';
import { fillEmail } from './emailConfirmLogic';

/**
 * #1097: the line that asks an unconfirmed account to confirm its email, with
 * a small send button. In Settings under Account and where a
 * share with a band is refused. Renders nothing unless the context says this
 * account is asked (a `{ user }`-only context says nothing, so nothing shows).
 */
export function ConfirmEmailLine() {
  const auth = useAuth();
  if (auth.needsEmailConfirmation !== true || !auth.user) return null;
  return (
    <ConfirmEmailLineBody
      email={auth.user.email ?? ''}
      createdAt={auth.user.metadata?.creationTime}
      sentThisLoad={auth.confirmationSentThisLoad === true}
      onResend={auth.resendVerification}
    />
  );
}

function ConfirmEmailLineBody({ email, createdAt, sentThisLoad, onResend }: {
  email: string;
  createdAt: string | undefined;
  sentThisLoad: boolean;
  onResend: () => Promise<void>;
}) {
  const { ready, resend, linkKnown, buttonText, resultText } = useResendVerification(onResend, { createdAt, sentThisLoad });
  return (
    <div className="space-y-2">
      <p className="text-sm text-ink-strong break-words">
        {linkKnown ? fillEmail(copy.line, email) : copy.lineUnsent}
      </p>
      <Button variant="secondary" size="sm" onClick={resend} disabled={!ready}>
        {buttonText}
      </Button>
      <p aria-live="polite" className="min-h-[1.25rem] text-sm text-ink-muted">
        {resultText}
      </p>
    </div>
  );
}
