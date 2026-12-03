// frontend/src/utils/feedbackErrorMessage.test.ts
import { describe, it, expect } from 'vitest';
import { feedbackErrorMessage } from './feedbackErrorMessage';

describe('feedbackErrorMessage (#391)', () => {
  it('network: fetch itself threw', () => {
    expect(feedbackErrorMessage({ kind: 'network' })).toBe(
      "Couldn't reach the feedback server. Check your connection and try again.",
    );
  });

  it('not-found: 404, MusicForge-side misconfiguration — the one place an email is shown', () => {
    expect(feedbackErrorMessage({ kind: 'not-found' })).toBe(
      "Feedback isn't set up correctly right now — nothing was lost. Try again in a bit, or email nico@musicforge.org.",
    );
  });

  it('rate-limited: no Retry-After — no parenthetical', () => {
    expect(feedbackErrorMessage({ kind: 'rate-limited' })).toBe(
      "You've sent a lot of feedback recently — please wait a few minutes and try again.",
    );
  });

  it('rate-limited: Retry-After present, rounds to minutes, plural', () => {
    expect(feedbackErrorMessage({ kind: 'rate-limited', retryAfterSeconds: 180 })).toBe(
      "You've sent a lot of feedback recently — please wait a few minutes and try again. (about 3 minutes)",
    );
  });

  it('rate-limited: exactly one minute, singular', () => {
    expect(feedbackErrorMessage({ kind: 'rate-limited', retryAfterSeconds: 60 })).toBe(
      "You've sent a lot of feedback recently — please wait a few minutes and try again. (about 1 minute)",
    );
  });

  it('rate-limited: Retry-After of 0 or negative — no parenthetical, not "(about 0 minutes)"', () => {
    expect(feedbackErrorMessage({ kind: 'rate-limited', retryAfterSeconds: 0 })).not.toContain('(about');
    expect(feedbackErrorMessage({ kind: 'rate-limited', retryAfterSeconds: -5 })).not.toContain('(about');
  });

  it('rate-limited: unparseable Retry-After (NaN) — no "(about NaN minutes)"', () => {
    expect(feedbackErrorMessage({ kind: 'rate-limited', retryAfterSeconds: NaN })).not.toContain('NaN');
  });

  it('validation: server disagreed with client validation — shows its message as-is', () => {
    expect(feedbackErrorMessage({ kind: 'validation', message: 'Please describe your feedback' })).toBe(
      'Please describe your feedback',
    );
  });

  it('other: any other non-2xx — existing fallback shape', () => {
    expect(feedbackErrorMessage({ kind: 'other', status: 500 })).toBe('Request failed (500)');
    expect(feedbackErrorMessage({ kind: 'other', status: 502 })).toBe('Request failed (502)');
  });
});
