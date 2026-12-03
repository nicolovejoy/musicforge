import type { SongSummary } from '@/types/catalog';
import type { MirroredScore, MirroredInclude } from '@/storage/scoreMirrorLogic';

export type RenderPath =
  | { path: 'mirror'; score: MirroredScore; include: MirroredInclude }
  | { path: 'hosted'; entry: SongSummary }
  /** No hosted copy and the engine cannot run: the ly_source route. */
  | { path: 'drive-only'; score: MirroredScore };

/**
 * Which route draws a chart. Pure: the caller does the lookups (the mirror
 * score by file id, or by chart id with the pristine copy first).
 * Mirror when the switch is on, the engine runs, and the score and its
 * include set are held; else the hosted row; else the Drive score alone;
 * else unavailable, naming the first missing thing.
 */
export function resolveRenderPath(input: {
  switchOn: boolean;
  engineOk: boolean;
  entry?: SongSummary;
  score?: MirroredScore;
  include?: MirroredInclude;
}): RenderPath | { path: 'unavailable'; reason: 'no-score' | 'no-include' | 'engine' } {
  const { switchOn, engineOk, entry, score, include } = input;
  if (switchOn && engineOk && score && include) return { path: 'mirror', score, include };
  if (entry) return { path: 'hosted', entry };
  if (!score) return { path: 'unavailable', reason: 'no-score' };
  // The engine is up and the switch is on but the include set is missing:
  // the ly_source route would not help, the mirror is incomplete.
  if (switchOn && engineOk && !include) return { path: 'unavailable', reason: 'no-include' };
  return { path: 'drive-only', score };
}
