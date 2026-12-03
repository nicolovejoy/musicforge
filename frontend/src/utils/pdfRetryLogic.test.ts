import { describe, it, expect } from 'vitest';
import {
  shouldRetryGenerate,
  shouldRetryWithFreshToken,
  retryDelayMs,
  outcomeStatus,
  classifyStatus,
  classifyOutcome,
  pdfLoadFailureMessage,
  pdfLoadError,
  isPdfLoadError,
  failureKindOf,
  failureStatusOf,
  needsTelemetry,
  pdfLoadBeaconKind,
  PDF_RETRY_DELAY_MS,
  PDF_MAX_RETRIES,
  PDF_GENERATE_TIMEOUT_MS,
  type AttemptOutcome,
} from './pdfRetryLogic';

const http = (status: number): AttemptOutcome => ({ kind: 'http', status });
const network: AttemptOutcome = { kind: 'network' };
const timeout: AttemptOutcome = { kind: 'timeout' };

describe('shouldRetryGenerate — which failures earn a second attempt', () => {
  it('retries every 5xx', () => {
    for (const status of [500, 502, 503, 504, 599]) {
      expect(shouldRetryGenerate(http(status), 0)).toBe(true);
    }
  });

  it('never retries a 4xx — a 400 is deterministic and a retry only hides the bug', () => {
    for (const status of [400, 401, 403, 404, 408, 422, 429, 499]) {
      expect(shouldRetryGenerate(http(status), 0)).toBe(false);
    }
  });

  it('never retries a 2xx/3xx outcome (they are not failures)', () => {
    for (const status of [200, 204, 301, 304]) {
      expect(shouldRetryGenerate(http(status), 0)).toBe(false);
    }
  });

  it('retries network errors and timeouts', () => {
    expect(shouldRetryGenerate(network, 0)).toBe(true);
    expect(shouldRetryGenerate(timeout, 0)).toBe(true);
  });

  it('caps at ONE retry — the second failure is final even when retryable', () => {
    expect(PDF_MAX_RETRIES).toBe(1);
    for (const outcome of [network, timeout, http(500)]) {
      expect(shouldRetryGenerate(outcome, 0)).toBe(true);
      expect(shouldRetryGenerate(outcome, 1)).toBe(false);
      expect(shouldRetryGenerate(outcome, 2)).toBe(false);
    }
  });

  it('honors an explicit maxRetries override', () => {
    expect(shouldRetryGenerate(http(500), 1, 3)).toBe(true);
    expect(shouldRetryGenerate(http(500), 3, 3)).toBe(false);
    expect(shouldRetryGenerate(http(500), 0, 0)).toBe(false);
  });
});

describe('shouldRetryWithFreshToken: a 401 while signed in earns one attempt with a new token', () => {
  it('retries the first 401 when someone is signed in', () => {
    expect(shouldRetryWithFreshToken(http(401), 0, true)).toBe(true);
  });

  it('does not retry signed out: there is no token to refresh', () => {
    expect(shouldRetryWithFreshToken(http(401), 0, false)).toBe(false);
  });

  it('is final after one retry', () => {
    expect(shouldRetryWithFreshToken(http(401), 1, true)).toBe(false);
  });

  it('leaves every other outcome to shouldRetryGenerate', () => {
    for (const outcome of [http(400), http(403), http(404), http(500), network, timeout]) {
      expect(shouldRetryWithFreshToken(outcome, 0, true)).toBe(false);
    }
  });
});

describe('retryDelayMs', () => {
  it('waits ~1s before the single retry', () => {
    expect(retryDelayMs(0)).toBe(PDF_RETRY_DELAY_MS);
    expect(PDF_RETRY_DELAY_MS).toBe(1000);
  });

  it('doubles for later attempts (headroom if the cap ever rises)', () => {
    expect(retryDelayMs(1)).toBe(2000);
    expect(retryDelayMs(2)).toBe(4000);
  });

  it('clamps a negative attempt to the base delay', () => {
    expect(retryDelayMs(-1)).toBe(PDF_RETRY_DELAY_MS);
  });
});

describe('timeout budget', () => {
  it('mirrors the iOS 20s stuck-load timeout (#171)', () => {
    expect(PDF_GENERATE_TIMEOUT_MS).toBe(20_000);
  });
});

describe('classification', () => {
  it('maps statuses to kinds', () => {
    expect(classifyStatus(404)).toBe('missing');
    expect(classifyStatus(400)).toBe('client');
    expect(classifyStatus(403)).toBe('client');
    expect(classifyStatus(500)).toBe('server');
    expect(classifyStatus(503)).toBe('server');
    expect(classifyStatus(200)).toBe('unknown');
  });

  it('maps outcomes to kinds', () => {
    expect(classifyOutcome(timeout)).toBe('timeout');
    expect(classifyOutcome(network)).toBe('network');
    expect(classifyOutcome(http(500))).toBe('server');
    expect(classifyOutcome(http(404))).toBe('missing');
  });

  it('reports a status only for http outcomes', () => {
    expect(outcomeStatus(http(503))).toBe(503);
    expect(outcomeStatus(network)).toBeUndefined();
    expect(outcomeStatus(timeout)).toBeUndefined();
  });
});

describe('pdfLoadBeaconKind — coarse kind for the #363 beacon', () => {
  it('is http whenever a status is present, regardless of classified kind', () => {
    expect(pdfLoadBeaconKind(500, 'server')).toBe('http');
    expect(pdfLoadBeaconKind(404, 'missing')).toBe('http');
    expect(pdfLoadBeaconKind(403, 'client')).toBe('http');
  });

  it('is timeout when there is no status and the failure was classified as timeout', () => {
    expect(pdfLoadBeaconKind(undefined, 'timeout')).toBe('timeout');
  });

  it('falls back to network for everything else without a status', () => {
    expect(pdfLoadBeaconKind(undefined, 'network')).toBe('network');
    expect(pdfLoadBeaconKind(undefined, 'unknown')).toBe('network');
  });
});

describe('pdfLoadFailureMessage — honest copy', () => {
  it('does NOT blame the catalog for a server failure', () => {
    const msg = pdfLoadFailureMessage('Autumn Leaves', 'server');
    expect(msg).not.toContain('catalog');
    expect(msg).toContain('server');
    expect(msg).toContain('retry');
    expect(msg).toContain('Autumn Leaves');
  });

  it('does NOT blame the catalog for a timeout', () => {
    const msg = pdfLoadFailureMessage('Autumn Leaves', 'timeout');
    expect(msg).not.toContain('catalog');
    expect(msg).toContain('retry');
  });

  it('points at the connection for a network failure', () => {
    const msg = pdfLoadFailureMessage('Sunny', 'network');
    expect(msg).not.toContain('catalog');
    expect(msg).toMatch(/connection/i);
  });

  it('keeps the catalog message for a genuine 404', () => {
    expect(pdfLoadFailureMessage('Ghost Song', 'missing'))
      .toBe('Could not load "Ghost Song". Check if it exists in the catalog.');
  });

  it('falls back to the catalog message for unclassified errors', () => {
    expect(pdfLoadFailureMessage('Ghost Song', 'unknown'))
      .toBe('Could not load "Ghost Song". Check if it exists in the catalog.');
  });

  it('tells the user a 4xx will not fix itself', () => {
    const msg = pdfLoadFailureMessage('Água de Beber', 'client');
    expect(msg).toContain('Água de Beber');
    expect(msg).toMatch(/won't help/);
  });
});

describe('PdfLoadError carrier', () => {
  const err = pdfLoadError('boom', {
    stage: 'generate', kind: 'server', status: 500, elapsedMs: 1234, reported: true,
  });

  it('is a real Error with the message intact', () => {
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe('boom');
  });

  it('round-trips its classification', () => {
    expect(isPdfLoadError(err)).toBe(true);
    expect(failureKindOf(err)).toBe('server');
    expect(failureStatusOf(err)).toBe(500);
    expect(err.pdfLoad.stage).toBe('generate');
    expect(err.pdfLoad.elapsedMs).toBe(1234);
  });

  it('treats foreign errors as unknown, not as a load failure', () => {
    expect(isPdfLoadError(new Error('plain'))).toBe(false);
    expect(isPdfLoadError('a string')).toBe(false);
    expect(isPdfLoadError(null)).toBe(false);
    expect(isPdfLoadError({ pdfLoad: { stage: 'generate' } })).toBe(false);
    expect(failureKindOf(new Error('plain'))).toBe('unknown');
    expect(failureStatusOf(new Error('plain'))).toBeUndefined();
  });

  it('needsTelemetry is false only for an already-reported load failure', () => {
    expect(needsTelemetry(err)).toBe(false);
    expect(needsTelemetry(new Error('plain'))).toBe(true);
    expect(needsTelemetry(pdfLoadError('x', {
      stage: 'download', kind: 'client', status: 403, elapsedMs: 1, reported: false,
    }))).toBe(true);
  });
});
