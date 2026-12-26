// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { isTextEntryElement, computeNextHighlightIndex, getBrowseNavAction } from './browseNavigationLogic';

function el(tag: string, contentEditable = false): Element {
  const element = document.createElement(tag);
  if (contentEditable) {
    Object.defineProperty(element, 'isContentEditable', { value: true });
  }
  return element;
}

// --- isTextEntryElement ---

describe('isTextEntryElement', () => {
  it('input → true', () => {
    expect(isTextEntryElement(el('input'))).toBe(true);
  });

  it('textarea → true', () => {
    expect(isTextEntryElement(el('textarea'))).toBe(true);
  });

  it('contenteditable div → true', () => {
    expect(isTextEntryElement(el('div', true))).toBe(true);
  });

  it('plain div → false', () => {
    expect(isTextEntryElement(el('div'))).toBe(false);
  });

  it('null → false', () => {
    expect(isTextEntryElement(null)).toBe(false);
  });
});

// --- computeNextHighlightIndex ---

describe('computeNextHighlightIndex', () => {
  it('null + down → first row', () => {
    expect(computeNextHighlightIndex(null, 1, 5)).toBe(0);
  });

  it('null + up → first row (no wrap-to-end convention)', () => {
    expect(computeNextHighlightIndex(null, -1, 5)).toBe(0);
  });

  it('middle + down → increments', () => {
    expect(computeNextHighlightIndex(2, 1, 5)).toBe(3);
  });

  it('middle + up → decrements', () => {
    expect(computeNextHighlightIndex(2, -1, 5)).toBe(1);
  });

  it('last + down → clamps at last', () => {
    expect(computeNextHighlightIndex(4, 1, 5)).toBe(4);
  });

  it('first + up → clamps at first', () => {
    expect(computeNextHighlightIndex(0, -1, 5)).toBe(0);
  });

  it('stale index beyond a shrunk list + down → clamps into range', () => {
    expect(computeNextHighlightIndex(5, 1, 3)).toBe(2);
  });

  it('stale index beyond a shrunk list + up → clamps into range, not just decremented', () => {
    expect(computeNextHighlightIndex(5, -1, 3)).toBe(2);
  });
});

// --- getBrowseNavAction ---

describe('getBrowseNavAction', () => {
  it('#981: a held Cmd/Ctrl/Alt leaves the key to the browser (Cmd-Down scrolls, Alt-Left goes back)', () => {
    expect(getBrowseNavAction('ArrowDown', null, 1, 5, true)).toBeNull();
    expect(getBrowseNavAction('ArrowUp', null, 1, 5, true)).toBeNull();
    expect(getBrowseNavAction('Enter', null, 2, 5, true)).toBeNull();
    expect(getBrowseNavAction('Escape', null, 2, 5, true)).toBeNull();
  });

  it('ArrowDown from unselected → move to 0', () => {
    expect(getBrowseNavAction('ArrowDown', null, null, 5)).toEqual({ type: 'move', index: 0 });
  });

  it('ArrowUp from unselected → move to 0', () => {
    expect(getBrowseNavAction('ArrowUp', null, null, 5)).toEqual({ type: 'move', index: 0 });
  });

  it('ArrowDown from row 1 → move to 2', () => {
    expect(getBrowseNavAction('ArrowDown', null, 1, 5)).toEqual({ type: 'move', index: 2 });
  });

  it('Enter with a highlighted row → open', () => {
    expect(getBrowseNavAction('Enter', null, 2, 5)).toEqual({ type: 'open' });
  });

  it('Enter with nothing highlighted → null (let Home\'s search box run its own Enter handler)', () => {
    expect(getBrowseNavAction('Enter', null, null, 5)).toBeNull();
  });

  it('Escape with a highlighted row → clear', () => {
    expect(getBrowseNavAction('Escape', null, 2, 5)).toEqual({ type: 'clear' });
  });

  it('Escape with nothing highlighted → null', () => {
    expect(getBrowseNavAction('Escape', null, null, 5)).toBeNull();
  });

  it('empty list → null regardless of key', () => {
    expect(getBrowseNavAction('ArrowDown', null, null, 0)).toBeNull();
  });

  it('unrelated key → null', () => {
    expect(getBrowseNavAction('a', null, 1, 5)).toBeNull();
  });

  it('focus in the search input → null, arrow keys stay native', () => {
    const input = el('input');
    expect(getBrowseNavAction('ArrowDown', input, 1, 5)).toBeNull();
    expect(getBrowseNavAction('Enter', input, 1, 5)).toBeNull();
    expect(getBrowseNavAction('Escape', input, 1, 5)).toBeNull();
  });

  it('#1019: a focused control outside the list keeps its keys', () => {
    const button = el('button');
    expect(getBrowseNavAction('ArrowDown', button, null, 5)).toBeNull();
    expect(getBrowseNavAction('Enter', button, 2, 5)).toBeNull();
    expect(getBrowseNavAction('Escape', button, 2, 5)).toBeNull();
  });

  it('#1019: focus on the page itself or inside the list drives the highlight', () => {
    const list = el('div');
    const chip = el('button');
    list.append(chip);
    expect(getBrowseNavAction('ArrowDown', chip, null, 5, false, list)).toEqual({ type: 'move', index: 0 });
    expect(getBrowseNavAction('ArrowDown', document.body, null, 5)).toEqual({ type: 'move', index: 0 });
    expect(getBrowseNavAction('ArrowDown', document.documentElement, null, 5)).toEqual({ type: 'move', index: 0 });
  });

  it('final review I3: Enter on a focused button or link inside the list is its own, not the highlighted card\'s', () => {
    const list = el('div');
    const versions = el('button');
    const link = el('a');
    const plain = el('div');
    list.append(versions, link, plain);
    expect(getBrowseNavAction('Enter', versions, 2, 5, false, list)).toBeNull();
    expect(getBrowseNavAction('Enter', link, 2, 5, false, list)).toBeNull();
    // The arrows still move the highlight from there.
    expect(getBrowseNavAction('ArrowDown', versions, 2, 5, false, list)).toEqual({ type: 'move', index: 3 });
    // Focus on a non-control inside the list, or on the page, opens the highlighted card.
    expect(getBrowseNavAction('Enter', plain, 2, 5, false, list)).toEqual({ type: 'open' });
    expect(getBrowseNavAction('Enter', document.body, 2, 5, false, list)).toEqual({ type: 'open' });
  });

  // A chart (or the Groove Sync follower view) is up over Home: its viewer owns
  // the keys. Up/Down turn pages there since 2026-12-26, so Browse stands down.
  it('does nothing while a chart is open', () => {
    expect(getBrowseNavAction('ArrowDown', null, 1, 5, false, null, true)).toBeNull();
    expect(getBrowseNavAction('ArrowUp', null, 1, 5, false, null, true)).toBeNull();
    expect(getBrowseNavAction('Enter', null, 2, 5, false, null, true)).toBeNull();
    expect(getBrowseNavAction('Escape', null, 2, 5, false, null, true)).toBeNull();
    expect(getBrowseNavAction('ArrowDown', document.body, null, 5, false, null, true)).toBeNull();
  });

  it('acts as before with no chart open', () => {
    expect(getBrowseNavAction('ArrowDown', null, 1, 5, false, null, false)).toEqual({ type: 'move', index: 2 });
    expect(getBrowseNavAction('Enter', null, 2, 5, false, null, false)).toEqual({ type: 'open' });
  });
});
