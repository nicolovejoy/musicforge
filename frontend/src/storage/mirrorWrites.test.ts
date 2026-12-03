import { describe, expect, it } from 'vitest';
import { InMemoryScoreMirror } from './scoreMirror';
import { noteMirrorWrites, takeMirrorWrites } from './mirrorWrites';

describe('mirror writes made outside a sync', () => {
  it('are kept per mirror, in order, until taken once', () => {
    const a = new InMemoryScoreMirror();
    const b = new InMemoryScoreMirror();
    expect(takeMirrorWrites(a)).toEqual([]);
    noteMirrorWrites(a, ['drv:1', 'drv:2']);
    noteMirrorWrites(b, ['drv:9']);
    noteMirrorWrites(a, []);
    noteMirrorWrites(a, ['drv:1']);
    expect(takeMirrorWrites(a)).toEqual(['drv:1', 'drv:2', 'drv:1']);
    expect(takeMirrorWrites(a)).toEqual([]);
    expect(takeMirrorWrites(b)).toEqual(['drv:9']);
  });
});
