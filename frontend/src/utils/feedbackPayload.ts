// frontend/src/utils/feedbackPayload.ts
//
// #391: ported from iBuild4you's Loop widget (ibuild4you/lib/feedback/payload.ts),
// with FeedbackType and normalizeEmail inlined — the upstream file imports
// them from '@/lib/types' and '@/lib/email/normalize', neither of which
// exists in MusicForge. See docs/archive.md.
import type { PageCapture } from './feedbackCapture';

// Inlined from ibuild4you/lib/types/index.ts:223.
export type FeedbackType = 'bug' | 'idea' | 'other';

// Inlined from ibuild4you/lib/email/normalize.ts:7-9 — canonical trim+lowercase.
// Kept private here rather than shared, since MusicForge has no email-identity
// module this would otherwise belong to.
function normalizeEmail(email: string | null | undefined): string {
  return (email ?? '').trim().toLowerCase();
}

// Mirror server-side cap (iBuild4you's app/api/feedback/route.ts — a repo
// this codebase does not own, kept in sync by convention).
export const MAX_FEEDBACK_BODY_CHARS = 5000;

const ALLOWED_TYPES: ReadonlyArray<FeedbackType> = ['bug', 'idea', 'other'];

// Loose email shape — the server is the source of truth, this only catches
// the obvious "missed the @" mistake before the round-trip.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface FeedbackInput {
  projectId: string;
  type: FeedbackType;
  body: string;
  submitterEmail?: string;
}

export interface FeedbackContext {
  pageUrl: string;
  userAgent: string;
  viewport: string;
  renderedAt: number;
}

export interface FeedbackPayload {
  projectId: string;
  type: FeedbackType;
  body: string;
  submitterEmail?: string;
  pageUrl: string;
  userAgent: string;
  viewport: string;
  website: ''; // honeypot — must stay empty; bots fill it
  _ts: number; // render time; server checks min/max age
  capture?: PageCapture;
  identityAssertion?: string;
}

export type ValidationResult =
  | { ok: true }
  | { ok: false; field: 'projectId' | 'type' | 'body' | 'submitterEmail'; message: string };

export function validateFeedbackInput(input: FeedbackInput): ValidationResult {
  if (!input.projectId || !input.projectId.trim()) {
    return { ok: false, field: 'projectId', message: 'Project is required' };
  }
  if (!ALLOWED_TYPES.includes(input.type)) {
    return { ok: false, field: 'type', message: 'Type must be bug, idea, or other' };
  }
  const trimmed = (input.body ?? '').trim();
  if (!trimmed) {
    return { ok: false, field: 'body', message: 'Please describe your feedback' };
  }
  if (trimmed.length > MAX_FEEDBACK_BODY_CHARS) {
    return {
      ok: false,
      field: 'body',
      message: `Please keep feedback under ${MAX_FEEDBACK_BODY_CHARS} characters`,
    };
  }
  if (input.submitterEmail && input.submitterEmail.trim()) {
    if (!EMAIL_RE.test(input.submitterEmail.trim())) {
      return { ok: false, field: 'submitterEmail', message: 'Email looks invalid' };
    }
  }
  return { ok: true };
}

export function buildFeedbackPayload(
  input: FeedbackInput,
  ctx: FeedbackContext,
  capture?: PageCapture | null,
  identityAssertion?: string | null,
): FeedbackPayload {
  const submitterEmail = normalizeEmail(input.submitterEmail) || undefined;
  return {
    projectId: input.projectId.trim(),
    type: input.type,
    body: input.body.trim(),
    ...(submitterEmail ? { submitterEmail } : {}),
    pageUrl: ctx.pageUrl,
    userAgent: ctx.userAgent,
    viewport: ctx.viewport,
    website: '',
    _ts: ctx.renderedAt,
    ...(capture ? { capture } : {}),
    ...(identityAssertion ? { identityAssertion } : {}),
  };
}
