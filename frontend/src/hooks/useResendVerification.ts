import { useEffect, useRef, useState } from 'react';
import copy from '@/content/emailConfirm.json';
import {
  RESEND_COOLDOWN_MS,
  type ResendStatus,
  canResend,
  linkKnownSent,
  resendCooldownSeed,
  resendCopyKeys,
} from '@/components/emailConfirmLogic';

/**
 * #1097: the send button's behaviour, shared by the confirm screen and the
 * confirm line: pending, the result, and a cooldown after every attempt (a
 * failed one included: Firebase's refusal is usually its own rate limit). An
 * account made less than a cooldown ago starts in the cooldown, from its
 * sign-up's own send. `createdAt` is the Firebase `metadata.creationTime`
 * string; `sentThisLoad` is the context's `confirmationSentThisLoad`.
 *
 * `linkKnown` is whether a link is known to have gone to this account
 * (`linkKnownSent`); the screen and the line choose their text by it, and the
 * button reads "Send the link" until it is, "Resend the link" after.
 */
export function useResendVerification(
  onResend: () => Promise<void>,
  opts: { createdAt?: string; sentThisLoad?: boolean } = {},
) {
  const { createdAt, sentThisLoad = false } = opts;
  // The clock read once, at mount: the 24 hours do not need to run out live.
  const [mountedAt] = useState(() => Date.now());
  const [status, setStatus] = useState<ResendStatus>('idle');
  const [lastSentAt, setLastSentAt] = useState<number | null>(() => resendCooldownSeed(createdAt, mountedAt));
  const [now, setNow] = useState<number>(mountedAt);
  const [sentHere, setSentHere] = useState(false);
  const [sentWasFirst, setSentWasFirst] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    if (lastSentAt === null) return;
    const wait = Math.max(0, lastSentAt + RESEND_COOLDOWN_MS - Date.now());
    const timer = setTimeout(() => setNow(Date.now()), wait);
    return () => clearTimeout(timer);
  }, [lastSentAt]);

  const linkKnown = linkKnownSent({ linkSent: sentThisLoad || sentHere, createdAt, now: mountedAt });
  const ready = status !== 'sending' && canResend(lastSentAt, now);

  const resend = () => {
    const at = Date.now();
    if (busy.current || !canResend(lastSentAt, at)) return;
    busy.current = true;
    const first = !linkKnown;
    setStatus('sending');
    setLastSentAt(at);
    setNow(at);
    onResend().then(
      () => {
        setSentWasFirst(first);
        setSentHere(true);
        setStatus('sent');
      },
      () => setStatus('failed'),
    ).finally(() => {
      busy.current = false;
    });
  };

  const keys = resendCopyKeys({ linkKnown, status, sentWasFirst });
  return {
    status,
    ready,
    resend,
    linkKnown,
    buttonText: copy[keys.button],
    /** What the always-mounted `aria-live` line under the button says. A
     *  cooldown alone (the sign-up's own send) says nothing. */
    resultText: keys.result ? copy[keys.result] : '',
  };
}
