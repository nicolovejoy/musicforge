// frontend/src/utils/feedbackErrorMessage.ts
//
// #391: user-facing copy for a failed feedback submission, mapped by failure
// shape rather than shown raw — the server's own strings ("Unknown project",
// "Too many submissions, ...") are debugging text, not user copy. See the
// "Error handling" section of docs/archive.md
// for the ruling behind each case.

export type FeedbackErrorShape =
  | { kind: 'network' }
  | { kind: 'not-found' }
  | { kind: 'rate-limited'; retryAfterSeconds?: number }
  | { kind: 'validation'; message: string }
  | { kind: 'other'; status: number };

export function feedbackErrorMessage(shape: FeedbackErrorShape): string {
  switch (shape.kind) {
    case 'network':
      return "Couldn't reach the feedback server. Check your connection and try again.";
    case 'not-found':
      return "Feedback isn't set up correctly right now — nothing was lost. Try again in a bit, or email nico@musicforge.org.";
    case 'rate-limited': {
      const minutes =
        shape.retryAfterSeconds !== undefined ? Math.round(shape.retryAfterSeconds / 60) : undefined;
      const suffix =
        minutes !== undefined && Number.isFinite(minutes) && minutes > 0
          ? ` (about ${minutes} minute${minutes === 1 ? '' : 's'})`
          : '';
      return `You've sent a lot of feedback recently — please wait a few minutes and try again.${suffix}`;
    }
    case 'validation':
      return shape.message;
    case 'other':
      return `Request failed (${shape.status})`;
  }
}
