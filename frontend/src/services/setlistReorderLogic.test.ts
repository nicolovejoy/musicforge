import { describe, it, expect } from 'vitest';
import contract from '../../../tests/fixtures/setlist-reorder-contract.json';
import { applyReorder } from './setlistReorderLogic';
import type { SetlistItem } from '@/types/setlist';

/**
 * The reorder rule (#292), driven by the SAME fixture
 * the retired iOS suite (SetlistReorderContractTests.swift) read. A divergence here was
 * two devices disagreeing about where a concurrently added song lands.
 */

function item(id: string, position: number, notes: string | null = null): SetlistItem {
  return {
    id,
    songTitle: `Song ${id}`,
    position,
    notes,
    rendition: { title: `Song ${id}`, concertKey: '', octaveOffset: 0 },
  };
}

describe('applyReorder — the shared contract', () => {
  for (const c of contract.cases) {
    it(`${c.name} (${c.why})`, () => {
      const fresh = c.fresh.map((id, i) => item(id, i));
      const result = applyReorder(fresh, c.ordered);
      expect(result.map((r) => r.id)).toEqual(c.expected);
      // position is always the array index, in every case.
      expect(result.map((r) => r.position)).toEqual(c.expected.map((_, i) => i));
    });
  }
});

describe('applyReorder — the fresh row is what gets written', () => {
  it('carries the SERVER note, not the stale one the dragger was holding', () => {
    // THE BUG (#292). The dragger's snapshot has item b with no note; a
    // bandmate typed one a second ago. Reordering must not erase it.
    const fresh = [item('a', 0), item('b', 1, 'Eric takes the bridge'), item('c', 2)];
    const result = applyReorder(fresh, ['c', 'b', 'a']);
    expect(result.find((r) => r.id === 'b')?.notes).toBe('Eric takes the bridge');
  });

  it('does not mutate the fresh array it was handed', () => {
    const fresh = [item('a', 0), item('b', 1)];
    applyReorder(fresh, ['b', 'a']);
    expect(fresh.map((r) => r.id)).toEqual(['a', 'b']);
    expect(fresh.map((r) => r.position)).toEqual([0, 1]);
  });

  it('preserves every other field of a moved row', () => {
    const fresh: SetlistItem[] = [
      { ...item('a', 0), isSetBreak: true },
      { ...item('b', 1), songID: 'sid-b' },
    ];
    const result = applyReorder(fresh, ['b', 'a']);
    expect(result[0]).toEqual({ ...fresh[1], position: 0 });
    expect(result[1]).toEqual({ ...fresh[0], position: 1 });
  });
});
