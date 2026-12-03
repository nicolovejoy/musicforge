import { choiceClasses } from '@/components/ui/choiceClasses';
// #391: ported from iBuild4you's Loop widget (ibuild4you/components/FeedbackWidget.tsx)
// with zero ibuild4you dependency — restyled to MusicForge's tokens, wired to
// the ring buffer (feedbackContext.ts) via feedbackCapture.ts's structural
// outline, and given MusicForge-specific error copy (feedbackErrorMessage.ts).
// See docs/archive.md.
import { useEffect, useRef, useState } from 'react';
import {
  buildFeedbackPayload,
  validateFeedbackInput,
  MAX_FEEDBACK_BODY_CHARS,
  type FeedbackContext,
  type FeedbackType,
} from '@/utils/feedbackPayload';
import { buildPageCapture, OUTLINE_MAX_CHARS, type PageCapture } from '@/utils/feedbackCapture';
import { getRecentFeedbackContext, formatFeedbackContext } from '@/utils/feedbackContext';
import { feedbackErrorMessage } from '@/utils/feedbackErrorMessage';
import { useAuth } from '@/contexts/AuthContext';

const TYPES: ReadonlyArray<{ value: FeedbackType; label: string }> = [
  { value: 'bug', label: 'Bug' },
  { value: 'idea', label: 'Idea' },
  { value: 'other', label: 'Other' },
];

interface FeedbackWidgetProps {
  /** Ruling 6 — defaults to 'musicforge'; no caller in this codebase overrides it. */
  projectId?: string;
  /** Ruling 6 — defaults to the ibuild4you prod endpoint. */
  endpoint?: string;
  defaultType?: FeedbackType;
  className?: string;
  /** #149 (ibuild4you): opaque signed token — v1 never passes this. Kept in
   *  the type so a future PR can fill it in without touching the wire code;
   *  unlike upstream, MusicForge always shows the email field regardless
   *  (ruling 7 — editable, optional, never hidden). */
  identityAssertion?: string;
}

type Status = 'idle' | 'submitting' | 'sent' | 'error';

/** The capture that rides along with a submission: the structural DOM
 *  outline (buildPageCapture) with the ring buffer's recent-activity digest
 *  prepended, both inside capture.outline's 4000-char server cap — there is
 *  no separate `context` field on the wire (see the design doc). */
function composeCapture(doc: Document, loc: { pathname: string }): PageCapture {
  const structural = buildPageCapture(doc, loc);
  const activity = formatFeedbackContext(getRecentFeedbackContext());
  // Only prepend the separator when there's an activity digest to separate
  // from the structural outline — an empty buffer (a fresh session, or one
  // that never called sendTelemetry) used to leave a bare "\n\n---\n" stuck
  // on the front (finding 8).
  const outline = (activity ? `${activity}\n\n---\n` : '') + structural.outline;
  return { ...structural, outline: outline.slice(0, OUTLINE_MAX_CHARS) };
}

export function FeedbackWidget({
  projectId = 'musicforge',
  endpoint = 'https://ibuild4you.com/api/feedback',
  defaultType = 'bug',
  className = '',
  identityAssertion,
}: FeedbackWidgetProps) {
  const { user } = useAuth();
  const [type, setType] = useState<FeedbackType>(defaultType);
  const [body, setBody] = useState('');
  const [submitterEmail, setSubmitterEmail] = useState(() => user?.email ?? '');
  const [website, setWebsite] = useState(''); // honeypot — must stay empty
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState<string | null>(null);
  // #72 (ibuild4you): structural + activity snapshot rides along by default —
  // it's previewable below and the maker is already mid-explicit-action.
  const [includeCapture, setIncludeCapture] = useState(true);
  const [capturePreview, setCapturePreview] = useState<string | null>(null);
  const renderedAtRef = useRef<number>(0);

  useEffect(() => {
    renderedAtRef.current = Date.now();
  }, []);

  const reset = () => {
    setBody('');
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const validation = validateFeedbackInput({ projectId, type, body, submitterEmail });
    if (!validation.ok) {
      setError(validation.message);
      return;
    }

    const ctx: FeedbackContext = {
      pageUrl: window.location.href,
      userAgent: navigator.userAgent,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      renderedAt: renderedAtRef.current || Date.now(),
    };
    const capture = includeCapture ? composeCapture(document, window.location) : null;
    const payload = {
      ...buildFeedbackPayload({ projectId, type, body, submitterEmail }, ctx, capture, identityAssertion),
      website, // honeypot — from state so a bot filling the field gets caught
    };

    setStatus('submitting');
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        if (res.status === 404) {
          setError(feedbackErrorMessage({ kind: 'not-found' }));
        } else if (res.status === 429) {
          const retryAfterHeader = res.headers.get('Retry-After');
          const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : undefined;
          setError(feedbackErrorMessage({ kind: 'rate-limited', retryAfterSeconds }));
        } else if (res.status === 400) {
          const data = await res.json().catch(() => ({}));
          setError(
            feedbackErrorMessage({
              kind: 'validation',
              message: data.error || 'Please describe your feedback',
            }),
          );
        } else {
          setError(feedbackErrorMessage({ kind: 'other', status: res.status }));
        }
        setStatus('error');
        return;
      }
      setStatus('sent');
      reset();
    } catch {
      // fetch itself threw — endpoint unreachable / offline.
      setStatus('error');
      setError(feedbackErrorMessage({ kind: 'network' }));
    }
  };

  if (status === 'sent') {
    // Finding 6: renderedAtRef is otherwise set once, in the mount effect
    // above. "Send another" re-enters the form without remounting, so
    // without this the second submission's _ts would still read the first
    // render's time — an increasingly stale value the longer the maker
    // waits before writing the follow-up report.
    const handleSendAnother = () => {
      renderedAtRef.current = Date.now();
      setStatus('idle');
    };
    return (
      <div className={`space-y-2 ${className}`} role="status">
        <p className="text-sm text-ink-strong">Thanks — got it.</p>
        <button type="button" onClick={handleSendAnother} className="text-xs text-accent hover:underline">
          Send another
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className={`space-y-3 ${className}`}
      aria-label="Send feedback"
      // The widget excludes itself from its own page capture.
      data-loop-redact=""
    >
      <div className="flex gap-1">
        {TYPES.map((t) => (
          <button
            key={t.value}
            type="button"
            onClick={() => setType(t.value)}
            aria-pressed={type === t.value}
            className={`flex-1 rounded-none border-2 px-2 py-1.5 text-xs transition-colors ${
              choiceClasses(type === t.value)
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <label className="block">
        <span className="sr-only">Feedback</span>
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="What's up?"
          rows={4}
          maxLength={MAX_FEEDBACK_BODY_CHARS}
          className="w-full resize-y bg-surface border-2 border-line rounded-none px-3 py-2 text-sm text-ink-strong placeholder-ink-dim focus:outline-none focus:border-accent-strong transition-colors"
        />
      </label>

      <label className="block">
        <span className="sr-only">Email (optional)</span>
        <input
          type="email"
          value={submitterEmail}
          onChange={(e) => setSubmitterEmail(e.target.value)}
          placeholder="Email (optional, for follow-up)"
          className="w-full bg-surface border-2 border-line rounded-none px-3 py-2 text-sm text-ink-strong placeholder-ink-dim focus:outline-none focus:border-accent-strong transition-colors"
        />
      </label>

      {/* Honeypot — visually and accessibility hidden. Real users don't fill
          it; bots usually do. A non-empty `website` is silently 200'd by the
          server. */}
      <input
        type="text"
        name="website"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        value={website}
        onChange={(e) => setWebsite(e.target.value)}
        style={{ position: 'absolute', left: '-9999px', width: '1px', height: '1px', opacity: 0 }}
      />

      {/* #72 (ibuild4you) consent moment, #391 copy: the preview shows the
          exact text that would be sent — the consent artifact IS the payload. */}
      <div className="space-y-1">
        <label className="flex items-center gap-2 text-xs text-ink-muted">
          <input type="checkbox" checked={includeCapture} onChange={(e) => setIncludeCapture(e.target.checked)} />
          Include a snapshot of this page and your recent activity
        </label>
        {includeCapture && (
          <details
            onToggle={(e) => {
              if ((e.target as HTMLDetailsElement).open) {
                const cap = composeCapture(document, window.location);
                setCapturePreview(`${cap.route} — ${cap.title}\n${cap.outline}`);
              }
            }}
          >
            <summary className="cursor-pointer text-xs text-accent hover:underline">What&apos;s included?</summary>
            <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap rounded-none border border-line bg-surface p-2 text-[10px] leading-tight text-ink-dim">
              {capturePreview ?? ''}
            </pre>
          </details>
        )}
      </div>

      {error && (
        <p className="text-xs text-danger" role="alert">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={status === 'submitting'}
        className="w-full bg-accent-strong hover:bg-accent-press disabled:opacity-50 disabled:cursor-not-allowed text-on-accent rounded-none px-3 py-2 text-sm font-medium transition-colors"
      >
        {status === 'submitting' ? 'Sending…' : 'Send feedback'}
      </button>
    </form>
  );
}

export default FeedbackWidget;
