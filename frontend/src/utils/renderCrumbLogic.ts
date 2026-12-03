// Render crumbs (#911): a console line for every render on the render switch,
// and the fields of the engrave_fallback event sent when a chart the device
// could have engraved went to the server instead. Pure; renderChart emits.

import type { EngineErrorKind } from '@/engine/lilypond/lilypondEngineLogic';
import type { PdfLoadSource } from './pdfRetryLogic';

/**
 * Why the server drew a chart the device held: an engine error kind, or
 * `sick-score` (this score already crashed or timed out the engine this
 * session), `engine-down` (the engine's session health is down), `no-include`
 * (the score is mirrored, its Include set is not) or `not-mirrored` (a Drive
 * row the mirror does not hold yet).
 */
export type FallbackReason = EngineErrorKind | 'sick-score' | 'engine-down' | 'no-include' | 'not-mirrored';

/** One engrave_fallback, before the beacon stringifies it. */
export interface EngraveFallbackEvent {
  title: string;
  reason: FallbackReason;
  exitCode?: number;
  /** logTail() of the engine's log lines; omitted when empty. */
  logTail?: string;
  includeVersion?: string;
  engineBuild: string;
  /** Which kind of open asked (tap, prefetch, follow, switch). */
  source?: PdfLoadSource;
  /** From the start of the render to the hand-off to the server. */
  ms: number;
}

/** What one render on the switch came to, for its console line. */
export type RenderOutcome =
  | { kind: 'engraved'; ms: number; cached: boolean }
  | { kind: 'fallback'; reason: FallbackReason; exitCode?: number }
  /** A hosted chart with no mirrored score: drawn by the server, not a fallback. */
  | { kind: 'not-in-library' }
  /** The device holds the owner's score but not the catalog's current one: the server draws, no fault. */
  | { kind: 'library-behind' }
  /** The device library is off: the owner's score is passed over and the server draws, by choice and not a fault. */
  | { kind: 'library-off' }
  /** A score error with no hosted copy: nothing went to the server. */
  | { kind: 'failed-here'; reason: EngineErrorKind; exitCode?: number };

const MAX_TAIL = 300;
const TAIL_LINES = 3;

/** The last three non-empty log lines joined with `\n`, the last 300 characters of that. */
export function logTail(logs: readonly string[], scrub: readonly string[] = []): string {
  // Names are replaced before the trim, so a cut cannot leave a fragment of one.
  const clean = (text: string) => scrub.reduce((t, name) => (name ? t.split(name).join('score') : t), text);
  const lines = logs
    .flatMap((entry) => clean(entry).split('\n'))
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '');
  return lines.slice(-TAIL_LINES).join('\n').slice(-MAX_TAIL);
}

const withExit = (reason: string, exitCode: number | undefined) =>
  exitCode === undefined ? reason : `${reason}, exit ${exitCode}`;

/** `[render] <title>: …`, one shape per outcome. */
export function renderConsoleLine(title: string, outcome: RenderOutcome): string {
  const prefix = `[render] ${title}: `;
  switch (outcome.kind) {
    case 'engraved':
      return `${prefix}engraved here ${outcome.cached ? '(cached) ' : ''}${Math.round(outcome.ms)} ms`;
    case 'fallback':
      return `${prefix}server (fallback: ${withExit(outcome.reason, outcome.exitCode)})`;
    case 'not-in-library':
      return `${prefix}server (not in your library)`;
    case 'library-behind':
      return `${prefix}server (device copy not current yet)`;
    case 'library-off':
      return `${prefix}server (device library off)`;
    case 'failed-here':
      return `${prefix}failed here (${withExit(outcome.reason, outcome.exitCode)})`;
  }
}

/** `(title, reason) => boolean`: true the first time a pair is seen by this deduper. */
export function createFallbackDeduper(): (title: string, reason: FallbackReason) => boolean {
  const seen = new Map<string, Set<FallbackReason>>();
  return (title, reason) => {
    let reasons = seen.get(title);
    if (!reasons) seen.set(title, (reasons = new Set()));
    if (reasons.has(reason)) return false;
    reasons.add(reason);
    return true;
  };
}
