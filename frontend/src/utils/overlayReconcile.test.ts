import { describe, it, expect } from 'vitest';
import { reconcile, isStale, type EditionSnapshot, type Override } from './overlayReconcile';

const octave = (delta: number, basis: EditionSnapshot): Override<number> => ({
  aspect: 'octave',
  value: delta,
  basis,
});
const language = (lang: string, basis: EditionSnapshot): Override<string> => ({
  aspect: 'language',
  value: lang,
  basis,
});

describe('reconcile', () => {
  it('key change wipes the WHOLE overlay (key is the universal dependency)', () => {
    const overlay: Override<unknown>[] = [
      octave(1, { key: 'c', octave: 0 }),
      language('french', { key: 'c', language: 'english' }),
    ];
    const fresh: EditionSnapshot = { key: 'd', octave: 0, language: 'english' };
    expect(reconcile(fresh, overlay)).toEqual([]);
  });

  it('an absolute aspect change drops only that aspect, others keep tracking', () => {
    const overlay: Override<unknown>[] = [
      octave(1, { key: 'c', octave: 0 }),
      language('french', { key: 'c', language: 'english' }),
    ];
    // Eric re-authored the language (english → spanish); key + octave unchanged.
    const fresh: EditionSnapshot = { key: 'c', octave: 0, language: 'spanish' };
    const survivors = reconcile(fresh, overlay);
    // octave rides along (key-only dep); language drops (its authored value moved).
    expect(survivors.map((o) => o.aspect)).toEqual(['octave']);
    expect(survivors[0].value).toBe(1);
  });

  it('octave rides along when Eric re-authors the octave (key unchanged)', () => {
    const overlay = [octave(1, { key: 'c', octave: 0 })];
    // Eric re-authored the octave (0 → 1); key unchanged → nudge survives (#190).
    const fresh: EditionSnapshot = { key: 'c', octave: 1, language: 'english' };
    const survivors = reconcile(fresh, overlay);
    expect(survivors).toHaveLength(1);
    expect(survivors[0].value).toBe(1);
    // basis refreshes to the new Edition key (octave is no longer a dependency).
    expect(survivors[0].basis).toEqual({ key: 'c' });
  });

  it('untouched overrides survive and get their basis refreshed', () => {
    const overlay = [language('french', { key: 'c', language: 'english' })];
    const fresh: EditionSnapshot = { key: 'c', octave: 0, language: 'english' };
    const survivors = reconcile(fresh, overlay);
    expect(survivors).toHaveLength(1);
    expect(survivors[0].value).toBe('french');
    // basis refreshed to the new Edition (key + the language dep).
    expect(survivors[0].basis).toEqual({ key: 'c', language: 'english' });
  });

  it('an unmodeled aspect is left alone unless the key changes', () => {
    const mystery: Override<string> = {
      aspect: 'someFutureAspect',
      value: 'x',
      basis: { key: 'c' },
    };
    // Unrelated octave re-author must not drop the unmodeled override.
    expect(reconcile({ key: 'c', octave: 5 }, [mystery])).toHaveLength(1);
    // But a key change still wipes it (universal root).
    expect(reconcile({ key: 'g', octave: 5 }, [mystery])).toEqual([]);
  });

  it('is pure — does not mutate the input overlay', () => {
    const overlay = [octave(1, { key: 'c', octave: 0 })];
    const snapshot = JSON.parse(JSON.stringify(overlay));
    reconcile({ key: 'c', octave: 9 }, overlay);
    expect(overlay).toEqual(snapshot);
  });
});

describe('isStale', () => {
  it('flags key change for any aspect', () => {
    expect(isStale(octave(1, { key: 'c', octave: 0 }), { key: 'ef', octave: 0 })).toBe(true);
    expect(isStale(language('fr', { key: 'c', language: 'en' }), { key: 'ef', language: 'en' })).toBe(true);
  });

  it('flags own-aspect change for an absolute aspect, ignores other-aspect change', () => {
    const ov = language('en', { key: 'c', language: 'en' });
    expect(isStale(ov, { key: 'c', language: 'es' })).toBe(true); // own changed
    expect(isStale(ov, { key: 'c', language: 'en', octave: 1 })).toBe(false); // other changed
  });

  it('octave (relative) is never stale unless the key changes', () => {
    const ov = octave(1, { key: 'c', octave: 0 });
    expect(isStale(ov, { key: 'c', octave: 5 })).toBe(false); // re-authored octave → rides along
    expect(isStale(ov, { key: 'g', octave: 0 })).toBe(true); // key change still clears it
  });
});
