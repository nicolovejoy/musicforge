import { describe, it, expect } from 'vitest';
import type { SetlistItem } from '@/types/setlist';
import {
  appendItem,
  appendItemUniqueByTitle,
  applyRenditionPatch,
  newCompositionRendition,
  patchItemRendition,
  reindex,
  removeItemById,
  setItemNotes,
} from './setlistItemsLogic';
import { buildRenditionPatch } from '@/components/chartOptionsLogic';

/**
 * The item mutations (#294), as pure functions over a FRESH server array.
 *
 * The load-bearing property in every case below is the same one #292 pinned for
 * the reorder: a row the mutation does not address comes back untouched, with the
 * server's fields — so a band note autosaved between the caller's snapshot and
 * the write survives. Before #294 each of these writes rebuilt the whole array
 * from the caller's stale copy and erased it.
 */

function row(id: string, position: number, notes: string | null = null): SetlistItem {
  return {
    id,
    songTitle: `Song ${id}`,
    position,
    notes,
    rendition: { title: `Song ${id}`, concertKey: '', octaveOffset: 0 },
  };
}

/** The server's copy — a bandmate typed a note on item-2 a second ago. */
const FRESH = [row('item-1', 0), row('item-2', 1, 'Eric takes the bridge'), row('item-3', 2)];

describe('reindex', () => {
  it('rewrites position from the array index', () => {
    expect(reindex([row('a', 7), row('b', 7)]).map((i) => i.position)).toEqual([0, 1]);
  });

  it('does not mutate its input', () => {
    const input = [row('a', 5)];
    reindex(input);
    expect(input[0].position).toBe(5);
  });
});

describe('appendItem', () => {
  it('takes position from the FRESH length, not the caller', () => {
    // The old code read `setlist.items.length` from a snapshot taken before the
    // write, so two concurrent adds landed on the same position.
    const next = appendItem(row('new', 0))(FRESH)!;
    expect(next.map((i) => i.id)).toEqual(['item-1', 'item-2', 'item-3', 'new']);
    expect(next[3].position).toBe(3);
  });

  it('carries a note written since the caller\'s snapshot', () => {
    // MUTATION GUARD: build the array from a stale copy instead and this is null.
    const next = appendItem(row('new', 0))(FRESH)!;
    expect(next[1].notes).toBe('Eric takes the bridge');
  });

  it('appends to an empty setlist at position 0', () => {
    expect(appendItem(row('new', 9))([])![0].position).toBe(0);
  });
});

describe('appendItemUniqueByTitle', () => {
  it('appends when the title is absent', () => {
    const next = appendItemUniqueByTitle(row('new', 0))(FRESH)!;
    expect(next.map((i) => i.id)).toEqual(['item-1', 'item-2', 'item-3', 'new']);
  });

  it('returns null — no write at all — when the title is already present', () => {
    // Two publishes in flight at once used to both see an absent title and write
    // two rows, because the check ran against a pre-write snapshot.
    const dup: SetlistItem = { ...row('other', 0), songTitle: 'Song item-2' };
    expect(appendItemUniqueByTitle(dup)(FRESH)).toBeNull();
  });
});

describe('removeItemById', () => {
  it('drops the addressed row and reindexes the rest', () => {
    const next = removeItemById('item-1')(FRESH)!;
    expect(next.map((i) => i.id)).toEqual(['item-2', 'item-3']);
    expect(next.map((i) => i.position)).toEqual([0, 1]);
  });

  it('leaves a surviving row\'s note intact', () => {
    expect(removeItemById('item-1')(FRESH)![0].notes).toBe('Eric takes the bridge');
  });

  it('returns null when the row is already gone — idempotent, not an error', () => {
    // Another member removed it first. The caller wanted it absent and it is;
    // throwing would surface an alert for a no-op, and writing would bump
    // updatedAt (which reorders every setlist list) for nothing.
    expect(removeItemById('item-9')(FRESH)).toBeNull();
  });
});

describe('patchItemRendition', () => {
  it('touches only the addressed row', () => {
    const next = patchItemRendition('item-1', { concertKey: 'ef' })(FRESH)!;
    expect(next[0].rendition!.concertKey).toBe('ef');
    expect(next[1]).toBe(FRESH[1]); // same object — untouched, note and all
  });

  it('a note written between snapshot and key change SURVIVES', () => {
    // THE CLOSE GATE case for updateItem: the viewer's key/octave/tempo writes
    // run on exactly the surface where a bandmate is typing a note.
    const next = patchItemRendition('item-1', { octaveOffset: 1 })(FRESH)!;
    expect(next[1].notes).toBe('Eric takes the bridge');
  });

  it('returns null when the row is gone', () => {
    expect(patchItemRendition('item-9', { concertKey: 'c' })(FRESH)).toBeNull();
  });
});

describe('applyRenditionPatch', () => {
  it('normalizes concertKey to API form (#240)', () => {
    const patched = applyRenditionPatch(row('a', 0), { concertKey: 'Ebm' });
    expect(patched.rendition!.concertKey).toBe('efm');
  });

  it('tempoBpm null clears the override, undefined leaves it alone', () => {
    const withTempo: SetlistItem = {
      ...row('a', 0),
      rendition: { title: 'Song a', concertKey: 'c', octaveOffset: 0, tempoBpm: 140 },
    };
    expect(applyRenditionPatch(withTempo, { tempoBpm: null }).rendition!.tempoBpm).toBeUndefined();
    expect(applyRenditionPatch(withTempo, { octaveOffset: 1 }).rendition!.tempoBpm).toBe(140);
  });

  it('a chart-options patch replaces the chart options and keeps the barstock presentation keys', () => {
    const withOptions: SetlistItem = {
      ...row('a', 0),
      rendition: {
        title: 'Song a', concertKey: 'c', octaveOffset: 0,
        options: { singerGender: 'female', hideLyrics: true, barstockTextScale: '1.2', barstockShowBarlines: false },
      },
    };
    const next = applyRenditionPatch(withOptions, { options: { hideLyrics: false } });
    expect(next.rendition!.options).toEqual({ hideLyrics: false, barstockTextScale: '1.2', barstockShowBarlines: false });
  });

  it('a Chart Options patch built with an explicit off stores false on the item (#987)', () => {
    const patch = buildRenditionPatch(
      {
        concertKey: 'c',
        octaveOffset: 0,
        enabledToggles: new Set(['noIntro']),
        explicitOff: new Set(['hideLyrics']),
        choiceValues: {},
      },
      { isMinor: false, choiceDefaults: {} },
    );
    const next = applyRenditionPatch(row('a', 0), patch);
    expect(next.rendition!.options).toEqual({ noIntro: true, hideLyrics: false });
  });

  it('a presentation-only patch (text prefs save) merges and leaves the chart options alone', () => {
    const withOptions: SetlistItem = {
      ...row('a', 0),
      rendition: {
        title: 'Song a', concertKey: 'c', octaveOffset: 0,
        options: { alternateChords: 'dfb', barstockTextScale: '1.0' },
      },
    };
    const next = applyRenditionPatch(withOptions, {
      options: { barstockTextScale: '1.4', barstockSpacing: '60', barstockShowBarlines: true },
    });
    expect(next.rendition!.options).toEqual({
      alternateChords: 'dfb', barstockTextScale: '1.4', barstockSpacing: '60', barstockShowBarlines: true,
    });
  });

  it('seeds a rendition from legacy top-level fields and drops the mirrors', () => {
    const legacy = {
      id: 'a', songTitle: 'Song a', position: 0, notes: null,
      concertKey: 'bf', octaveOffset: -1,
    } as unknown as SetlistItem;
    const next = applyRenditionPatch(legacy, { octaveOffset: 0 });
    expect(next.rendition!.concertKey).toBe('bf');
    expect(next.rendition!.octaveOffset).toBe(0);
    expect('concertKey' in next).toBe(false);
    expect('octaveOffset' in next).toBe(false);
  });
});

describe('setItemNotes', () => {
  it('sets the addressed note and leaves every other row identical', () => {
    const next = setItemNotes('item-1', 'head twice')(FRESH)!;
    expect(next[0].notes).toBe('head twice');
    expect(next[1]).toBe(FRESH[1]);
  });

  it('clears with null', () => {
    expect(setItemNotes('item-2', null)(FRESH)![1].notes).toBeNull();
  });

  it('THROWS when the item is gone — unlike its neighbours', () => {
    // The editor holds the typed text as the only copy of it, so a silent no-op
    // would discard a sentence with no signal at all.
    expect(() => setItemNotes('item-9', 'x')(FRESH)).toThrow(/Setlist item not found/i);
  });
});

describe('newCompositionRendition (#319)', () => {
  // The row "Add to My Compositions" writes used to hardcode `concertKey: ''`.
  // That is the standing empty-concertKey defect: `resolveItemKey` reads '' as
  // "no key", so the row held no key of record and every reader silently fell
  // back to the catalog — while an interchange export dropped the key outright.
  it('carries the composition authored key, in canonical API form', () => {
    const r = newCompositionRendition('Tempted to Use AI', 'Fm');
    expect(r).toEqual({ title: 'Tempted to Use AI', concertKey: 'fm', octaveOffset: 0 });
  });

  it('normalizes every chart-form spelling the Key: header can hold', () => {
    // The header is chart form ('Bb', 'F#m', 'E♭'); storage is API form (#240).
    expect(newCompositionRendition('t', 'Bb').concertKey).toBe('bf');
    expect(newCompositionRendition('t', 'F#m').concertKey).toBe('fsm');
    expect(newCompositionRendition('t', 'E♭').concertKey).toBe('ef');
    expect(newCompositionRendition('t', 'C minor').concertKey).toBe('cm');
  });

  it('is idempotent on a key that already arrives in API form', () => {
    expect(newCompositionRendition('t', 'efm').concertKey).toBe('efm');
  });

  it('leaves the empty key empty rather than inventing one', () => {
    // A chart with no `Key:` header has no key to record. Guessing here would
    // be worse than the fallback readers already do against the catalog.
    expect(newCompositionRendition('t', '').concertKey).toBe('');
  });

  it('enters at concert pitch — octave is never nil-as-auto', () => {
    expect(newCompositionRendition('t', 'g').octaveOffset).toBe(0);
  });
});

// Rendition propagation review, leak 3: docs/superpowers/specs/2026-09-25-rendition-propagation-review.md
// Fixed by the options rule in applyRenditionPatch: chart options are
// replaced, barstock presentation keys are kept.
describe('LEAK 3: turning a Chart Options toggle off is saved to the setlist item', () => {
  it('a no-toggles modal patch clears hideLyrics on the item', () => {
    const withHideLyrics: SetlistItem = {
      ...row('a', 0),
      rendition: {
        title: 'Song a', concertKey: 'c', octaveOffset: 0,
        options: { hideLyrics: true },
      },
    };
    // Exactly what the modal emits when the user switches the last toggle off.
    const patch = buildRenditionPatch(
      { concertKey: 'c', octaveOffset: 0, enabledToggles: new Set(), choiceValues: {} },
      { isMinor: false, choiceDefaults: {} },
    );
    const next = applyRenditionPatch(withHideLyrics, patch);
    expect(
      next.rendition!.options?.hideLyrics,
      `LEAK 3: hideLyrics survived a toggle-off patch (patch.options = ${JSON.stringify(patch.options)})`,
    ).toBeFalsy(); // absent or explicit false: either fix shape passes
  });
});
