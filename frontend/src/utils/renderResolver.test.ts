import { describe, it, expect } from 'vitest';
import { resolveRenderPath } from './renderResolver';
import type { SongSummary } from '@/types/catalog';
import type { MirroredScore, MirroredInclude } from '@/storage/scoreMirrorLogic';

const entry = { title: 'All of Me', song_id: 'aom', format: 'lilypond' } as SongSummary;
const score: MirroredScore = { key: 'drv:f1', fileId: 'f1', form: 'lilypond', version: 'v', updatedAt: 't', text: '\\version' };
const include: MirroredInclude = { includeVersion: 'abc', files: {} };

describe('resolveRenderPath', () => {
  it('mirror when on the switch with score and include', () => {
    expect(resolveRenderPath({ switchOn: true, engineOk: true, entry, score, include })).toEqual({ path: 'mirror', score, include });
  });
  it('hosted when off the switch even with a score', () => {
    expect(resolveRenderPath({ switchOn: false, engineOk: true, entry, score, include })).toEqual({ path: 'hosted', entry });
  });
  it('hosted when the engine is down and a hosted copy exists', () => {
    expect(resolveRenderPath({ switchOn: true, engineOk: false, entry, score, include })).toEqual({ path: 'hosted', entry });
  });
  it('drive-only when the engine is down and no hosted copy', () => {
    expect(resolveRenderPath({ switchOn: true, engineOk: false, score, include })).toEqual({ path: 'drive-only', score });
  });
  it('unavailable names the missing include', () => {
    expect(resolveRenderPath({ switchOn: true, engineOk: true, score })).toEqual({ path: 'unavailable', reason: 'no-include' });
  });
  it('unavailable with no score', () => {
    expect(resolveRenderPath({ switchOn: true, engineOk: true })).toEqual({ path: 'unavailable', reason: 'no-score' });
  });
});
